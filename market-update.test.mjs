/**
 * 视觉工作台 · 插件更新逻辑测试（node --test market-update.test.mjs）。
 * 覆盖：市场能力缺失、版本比较、检查与更新请求约束、成功核实、失败与伪成功、超时与中止。
 * 全部使用假 fetch 与假时钟，不访问真实市场接口，也不执行任何安装或重启。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  API_PREFIX,
  API_SCHEMA,
  CAPABILITIES_PATH,
  OPERATIONS_PATH,
  PACKAGE_NAME,
  POLL_INTERVAL_MS,
  RELEASE_ASSET_NAME,
  RELEASE_ASSET_URL,
  RELEASE_PAGE_URL,
  REPO_URL,
  REQUEST_TIMEOUT_MS,
  UPDATES_PATH,
  UPDATE_TIMEOUT_MS,
  buildCapabilitiesRequest,
  buildCheckRequest,
  buildOperationRequest,
  buildStartUpdateRequest,
  checkForUpdate,
  classifyUpdateCheck,
  compareVersions,
  evaluateOperation,
  failureText,
  isForwardVersion,
  operationBelongsToBoot,
  parseCapabilities,
  parseCheckPayload,
  parseOperationPayload,
  parseStartUpdatePayload,
  parseVersion,
  describeStartFailure,
  requestJson,
  startUpdate,
  watchOperation
} from './market-update.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const readText = (name) => readFileSync(join(HERE, name), 'utf8')

function jsonResponse(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body
  }
}

function htmlResponse(status) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => {
      throw new SyntaxError('Unexpected token < in JSON')
    }
  }
}

function capabilitiesPayload(patch = {}) {
  const base = {
    schema: API_SCHEMA,
    apiVersion: 1,
    stability: 'beta',
    marketVersion: '1.88.2',
    runtime: 'web',
    bootId: 'boot-1',
    features: { check: true, update: true, progress: true },
    endpoints: { updates: UPDATES_PATH, operations: OPERATIONS_PATH },
    restart: { supported: false }
  }
  const merged = { ...base, ...patch }
  if (patch.features) merged.features = { ...base.features, ...patch.features }
  if (patch.endpoints) merged.endpoints = { ...patch.endpoints }
  return merged
}

function checkPayload(patch = {}, pkgPatch = {}) {
  const base = {
    schema: API_SCHEMA,
    package: {
      name: PACKAGE_NAME,
      source: 'npm',
      installedVersion: '1.0.2',
      latestVersion: '1.1.0',
      updateAvailable: true,
      channelSwitch: null,
      ...pkgPatch
    }
  }
  return { ...base, ...patch }
}

function operationPayload(opPatch = {}) {
  return {
    schema: API_SCHEMA,
    operation: {
      operationId: 'boot-1-update-1',
      packageName: PACKAGE_NAME,
      state: 'succeeded',
      beforeVersion: '1.0.2',
      installedVersion: '1.1.0',
      outcome: { refreshRequired: false, restartRequired: false },
      failure: null,
      ...opPatch
    }
  }
}

function createMockFetch(handler) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    const call = {
      url,
      method: init.method || 'GET',
      headers: { ...(init.headers || {}) },
      body: init.body,
      credentials: init.credentials,
      cache: init.cache,
      signal: init.signal
    }
    calls.push(call)
    return handler(call, calls)
  }
  return { fetchImpl, calls }
}

// ───────────────────────────── 能力缺失 / 未收录 / 非 npm 来源 ─────────────────────────────

test('capabilities：缺少能力或接口不存在时不误报可更新', async () => {
  assert.equal(parseCapabilities(null).ok, false)
  assert.equal(parseCapabilities({}).reason, 'schema_mismatch')
  assert.equal(parseCapabilities(capabilitiesPayload({ schema: 'dsh-market/update-api/v2' })).reason, 'schema_mismatch')
  assert.equal(parseCapabilities(capabilitiesPayload({ apiVersion: 2 })).reason, 'api_version')
  for (const feature of ['check', 'update', 'progress']) {
    const result = parseCapabilities(capabilitiesPayload({ features: { [feature]: false } }))
    assert.equal(result.ok, false, feature)
    assert.equal(result.reason, 'feature_missing', feature)
  }
  assert.equal(parseCapabilities(capabilitiesPayload({ features: { progress: undefined } })).reason, 'feature_missing')
  assert.equal(
    parseCapabilities(capabilitiesPayload({ endpoints: { updates: '/dsh-market/api/v1/legacy-updates' } })).reason,
    'endpoints_mismatch'
  )
  assert.equal(
    parseCapabilities(capabilitiesPayload({ endpoints: { operations: '/other/operations' } })).reason,
    'endpoints_mismatch'
  )
  assert.equal(parseCapabilities(capabilitiesPayload({ endpoints: {} })).reason, 'endpoints_mismatch')

  const ok = parseCapabilities(capabilitiesPayload())
  assert.equal(ok.ok, true)
  assert.equal(ok.capabilities.apiVersion, 1)
  assert.equal(ok.capabilities.stability, 'beta')
  assert.equal(ok.capabilities.bootId, 'boot-1')
  assert.equal(ok.capabilities.endpoints.updates, UPDATES_PATH)
  assert.equal(ok.capabilities.endpoints.operations, OPERATIONS_PATH)
  assert.equal(ok.capabilities.restartSupported, false)

  // 旧宿主 / 未安装市场：capabilities 返回 404 网页 → 不可用，且不调用更新接口
  const missing = createMockFetch(() => htmlResponse(404))
  const unavailable = await checkForUpdate({ fetchImpl: missing.fetchImpl })
  assert.equal(unavailable.status, 'unavailable')
  assert.equal(unavailable.canUpdate, false)
  assert.equal(unavailable.releaseUrl, RELEASE_ASSET_URL)
  assert.match(unavailable.message, /GitHub Releases/)
  assert.ok(!unavailable.message.includes('已是最新'))
  assert.equal(missing.calls.length, 1)
  assert.equal(missing.calls[0].url, CAPABILITIES_PATH)

  // 能力接口存在但版本不匹配
  const mismatch = createMockFetch(() => jsonResponse(200, capabilitiesPayload({ apiVersion: 2 })))
  const unsupported = await checkForUpdate({ fetchImpl: mismatch.fetchImpl })
  assert.equal(unsupported.status, 'unavailable')
  assert.equal(unsupported.reason, 'api_version')
  assert.equal(unsupported.canUpdate, false)
  assert.ok(!unsupported.message.includes('已是最新'))
  assert.equal(mismatch.calls.length, 1)

  // 网络错误
  const broken = createMockFetch(() => {
    throw new TypeError('Failed to fetch')
  })
  const network = await checkForUpdate({ fetchImpl: broken.fetchImpl })
  assert.equal(network.status, 'unavailable')
  assert.equal(network.canUpdate, false)
  assert.match(network.message, /GitHub Releases/)

  // 没有 fetch 能力
  const noFetch = await checkForUpdate({ fetchImpl: null })
  assert.equal(noFetch.status, 'unavailable')
  assert.equal(noFetch.canUpdate, false)
})

test('未收录 / 包名不符 / 非 npm 来源都不会给出“已是最新”', async () => {
  const capsOk = capabilitiesPayload()

  const notListed = createMockFetch((call) => {
    if (call.url === CAPABILITIES_PATH) return jsonResponse(200, capsOk)
    return jsonResponse(404, { schema: API_SCHEMA, error: 'plugin is not installed' })
  })
  const notListedResult = await checkForUpdate({ fetchImpl: notListed.fetchImpl })
  assert.equal(notListedResult.status, 'not_listed')
  assert.equal(notListedResult.canUpdate, false)
  assert.equal(notListedResult.releaseUrl, RELEASE_ASSET_URL)
  assert.match(notListedResult.message, /GitHub Releases/)
  assert.ok(!notListedResult.message.includes('已是最新'))
  assert.equal(notListed.calls.length, 2)
  assert.equal(notListed.calls[1].url, `${UPDATES_PATH}?name=${PACKAGE_NAME}&force=1`)

  const wrongName = createMockFetch((call) => {
    if (call.url === CAPABILITIES_PATH) return jsonResponse(200, capsOk)
    return jsonResponse(200, checkPayload({}, { name: 'other-plugin' }))
  })
  const wrongNameResult = await checkForUpdate({ fetchImpl: wrongName.fetchImpl })
  assert.equal(wrongNameResult.status, 'invalid_response')
  assert.equal(wrongNameResult.reason, 'package_mismatch')
  assert.equal(wrongNameResult.canUpdate, false)
  assert.ok(!wrongNameResult.message.includes('已是最新'))

  const unknownSource = createMockFetch((call) => {
    if (call.url === CAPABILITIES_PATH) return jsonResponse(200, capsOk)
    return jsonResponse(200, checkPayload({}, { source: 'mystery' }))
  })
  const unknownSourceResult = await checkForUpdate({ fetchImpl: unknownSource.fetchImpl })
  assert.equal(unknownSourceResult.status, 'not_npm')
  assert.equal(unknownSourceResult.canUpdate, false)
  assert.ok(!unknownSourceResult.message.includes('已是最新'))

  for (const source of ['linked', 'local', 'generation', 'github']) {
    const parsed = parseCheckPayload(checkPayload({}, { source }))
    assert.equal(parsed.ok, true)
    const classified = classifyUpdateCheck(parsed.pkg, null)
    assert.equal(classified.status, 'not_npm', source)
    assert.equal(classified.canUpdate, false, source)
    assert.equal(classified.releaseUrl, RELEASE_ASSET_URL, source)
    assert.match(classified.message, /GitHub Releases/, source)
    assert.ok(!classified.message.includes('已是最新'), source)
  }

  // 更新检查接口返回 500 或非 JSON
  const failedCheck = createMockFetch((call) => {
    if (call.url === CAPABILITIES_PATH) return jsonResponse(200, capsOk)
    return htmlResponse(502)
  })
  const failedCheckResult = await checkForUpdate({ fetchImpl: failedCheck.fetchImpl })
  assert.equal(failedCheckResult.status, 'unavailable')
  assert.equal(failedCheckResult.canUpdate, false)
  assert.ok(!failedCheckResult.message.includes('已是最新'))
})

// ───────────────────────────── 版本比较与分类 ─────────────────────────────

test('版本比较：数值比较、预发布优先级与无法识别输入', () => {
  assert.equal(parseVersion('1.0.2').normalized, '1.0.2')
  assert.equal(parseVersion('v1.1.0').normalized, '1.1.0')
  assert.equal(parseVersion(' 1.10.0 ').minor, 10)
  assert.equal(parseVersion('1.1.0-beta.1').normalized, '1.1.0-beta.1')
  assert.deepEqual(parseVersion('1.1.0-beta.1').prerelease, ['beta', '1'])
  for (const bad of ['', '   ', 'latest', '1.0', '1.0.2.3', '1.x.0', '^1.0.0', null, undefined, 100, {}]) {
    assert.equal(parseVersion(bad), null, String(bad))
  }
  assert.equal(parseVersion('1.1.0-'), null)

  assert.ok(compareVersions('1.10.0', '1.9.0') > 0)
  assert.ok(compareVersions('1.9.0', '1.10.0') < 0)
  assert.ok(compareVersions('1.0.2', '1.1.0') < 0)
  assert.equal(compareVersions('1.1.0', 'v1.1.0'), 0)
  assert.equal(compareVersions('1.0.0-beta.2', '1.0.0-beta.11') < 0, true)
  assert.equal(compareVersions('1.0.0-alpha', '1.0.0-alpha.1') < 0, true)
  assert.equal(compareVersions('1.0.0-alpha', '1.0.0-beta') < 0, true)
  assert.equal(compareVersions('1.0.0-rc.1', '1.0.0') < 0, true)
  assert.equal(compareVersions('1.0.0', '1.0.0-rc.1') > 0, true)
  assert.equal(compareVersions('bad', '1.0.0'), null)
  assert.equal(compareVersions(null, null), null)

  assert.equal(isForwardVersion('1.0.2', '1.1.0'), true)
  assert.equal(isForwardVersion('1.1.0', '1.1.0'), false)
  assert.equal(isForwardVersion('1.2.0', '1.1.0'), false)
  assert.equal(isForwardVersion('1.0.2', 'not-a-version'), false)
  assert.equal(isForwardVersion('dev', '1.1.0'), false)
})

test('更新分类：只有前进版本 + npm 来源 + 市场明确可更新才允许更新', () => {
  const parsed = parseCheckPayload(checkPayload())
  assert.equal(parsed.ok, true)
  const available = classifyUpdateCheck(parsed.pkg, null)
  assert.equal(available.status, 'update_available')
  assert.equal(available.canUpdate, true)
  assert.equal(available.installedVersion, '1.0.2')
  assert.equal(available.latestVersion, '1.1.0')
  assert.equal(available.releaseUrl, RELEASE_ASSET_URL)
  assert.equal(available.releasePageUrl, RELEASE_PAGE_URL)
  assert.equal('releaseVersion' in available, false)

  // 市场未标记可更新，即使候选版本更高也不能当作已是最新，也不能提交更新
  const notOffered = classifyUpdateCheck(
    parseCheckPayload(checkPayload({}, { updateAvailable: false })).pkg,
    null
  )
  assert.equal(notOffered.status, 'blocked')
  assert.equal(notOffered.canUpdate, false)
  assert.ok(!notOffered.message.includes('已是最新'))

  // 标记可更新但候选版本不高于已安装：拦截
  for (const latestVersion of ['1.0.2', '1.0.1', '0.9.0']) {
    const blocked = classifyUpdateCheck(
      parseCheckPayload(checkPayload({}, { latestVersion })).pkg,
      null
    )
    assert.equal(blocked.status, 'blocked', latestVersion)
    assert.equal(blocked.canUpdate, false, latestVersion)
    assert.ok(!blocked.message.includes('已是最新'), latestVersion)
  }

  // 版本无法识别（含 null / 空串 / 预发布文本之外的乱码）：不得报最新
  for (const pkgPatch of [
    { latestVersion: null },
    { latestVersion: '' },
    { latestVersion: 'latest' },
    { installedVersion: null },
    { installedVersion: 'dev-build' }
  ]) {
    const unknown = classifyUpdateCheck(parseCheckPayload(checkPayload({}, pkgPatch)).pkg, null)
    assert.equal(unknown.status, 'unknown_version', JSON.stringify(pkgPatch))
    assert.equal(unknown.canUpdate, false, JSON.stringify(pkgPatch))
    assert.match(unknown.message, /无法识别/, JSON.stringify(pkgPatch))
    assert.ok(!unknown.message.includes('已是最新'), JSON.stringify(pkgPatch))
  }

  // 真正的最新：安装版本等于市场版本且市场未标记可更新
  const latest = classifyUpdateCheck(
    parseCheckPayload(checkPayload({}, { installedVersion: '1.1.0', latestVersion: '1.1.0', updateAvailable: false })).pkg,
    null
  )
  assert.equal(latest.status, 'up_to_date')
  assert.equal(latest.canUpdate, false)
  assert.match(latest.message, /已是最新版本/)

  // 已安装版本更高（例如本地开发版）
  const ahead = classifyUpdateCheck(
    parseCheckPayload(checkPayload({}, { installedVersion: '1.2.0', latestVersion: '1.1.0', updateAvailable: false })).pkg,
    null
  )
  assert.equal(ahead.status, 'up_to_date')
  assert.equal(ahead.ahead, true)
  assert.equal(ahead.canUpdate, false)

  // 通道切换字段仅展示提示，不触发自动换源
  const channel = classifyUpdateCheck(
    parseCheckPayload(checkPayload({}, { updateAvailable: false, channelSwitch: '1.0.0' })).pkg,
    null
  )
  assert.equal(channel.channelSwitch, '1.0.0')
  assert.equal(channel.canUpdate, false)
})

test('检查更新：只发送同源 GET 请求，不提交任何变更', async () => {
  const mock = createMockFetch((call) => {
    if (call.url === CAPABILITIES_PATH) return jsonResponse(200, capabilitiesPayload())
    if (call.url === `${UPDATES_PATH}?name=${PACKAGE_NAME}&force=1`) return jsonResponse(200, checkPayload())
    throw new Error(`unexpected url ${call.url}`)
  })
  const result = await checkForUpdate({ fetchImpl: mock.fetchImpl })
  assert.equal(result.status, 'update_available')
  assert.equal(result.canUpdate, true)
  assert.equal(result.capabilities.bootId, 'boot-1')
  assert.equal(mock.calls.length, 2)
  assert.deepEqual(mock.calls.map((call) => call.method), ['GET', 'GET'])
  assert.equal(mock.calls[0].url, CAPABILITIES_PATH)
  assert.equal(mock.calls[1].url, `${UPDATES_PATH}?name=${PACKAGE_NAME}&force=1`)
  for (const call of mock.calls) {
    assert.ok(call.url.startsWith(API_PREFIX), call.url)
    assert.equal(call.body, undefined)
  }
})

// ───────────────────────────── 请求构造 ─────────────────────────────

test('请求构造：路径同源、POST 仅含 packageName、不携带 force 或换源字段', () => {
  assert.equal(CAPABILITIES_PATH, `${API_PREFIX}/capabilities`)
  assert.equal(UPDATES_PATH, `${API_PREFIX}/updates`)
  assert.equal(OPERATIONS_PATH, `${API_PREFIX}/operations`)

  const caps = buildCapabilitiesRequest()
  assert.equal(caps.url, '/dsh-market/api/v1/capabilities')
  assert.equal(caps.init.method, 'GET')

  const check = buildCheckRequest()
  assert.equal(check.url, '/dsh-market/api/v1/updates?name=dsh-visual-workbench&force=1')
  assert.equal(check.init.method, 'GET')

  const start = buildStartUpdateRequest()
  assert.equal(start.url, '/dsh-market/api/v1/updates')
  assert.equal(start.init.method, 'POST')
  assert.equal(start.init.headers['Content-Type'], 'application/json')
  assert.deepEqual(JSON.parse(start.init.body), { packageName: 'dsh-visual-workbench' })
  assert.ok(!('force' in JSON.parse(start.init.body)))
  assert.ok(!('channelSwitch' in JSON.parse(start.init.body)))
  assert.equal(start.init.body, '{"packageName":"dsh-visual-workbench"}')

  const operation = buildOperationRequest('boot-1-update-2')
  assert.equal(operation.url, '/dsh-market/api/v1/operations?operationId=boot-1-update-2')
  assert.equal(operation.init.method, 'GET')
  assert.equal(
    buildOperationRequest('a b&c').url,
    '/dsh-market/api/v1/operations?operationId=a%20b%26c'
  )
})

// ───────────────────────────── 提交更新：成功 / 失败 / 伪成功 ─────────────────────────────

test('提交更新：能力校验通过后才 POST，202 返回操作编号', async () => {
  const nested = createMockFetch((call) => {
    if (call.url === CAPABILITIES_PATH) return jsonResponse(200, capabilitiesPayload())
    if (call.url === UPDATES_PATH && call.method === 'POST') {
      return jsonResponse(202, {
        schema: API_SCHEMA,
        operation: { operationId: 'boot-1-update-7', packageName: PACKAGE_NAME, state: 'queued' }
      })
    }
    throw new Error(`unexpected ${call.method} ${call.url}`)
  })
  const started = await startUpdate({ fetchImpl: nested.fetchImpl })
  assert.equal(started.ok, true)
  assert.equal(started.operationId, 'boot-1-update-7')
  assert.equal(started.bootId, 'boot-1')
  assert.equal(nested.calls.length, 2)
  assert.equal(nested.calls[0].url, CAPABILITIES_PATH)
  assert.equal(nested.calls[1].url, UPDATES_PATH)
  assert.equal(nested.calls[1].method, 'POST')
  assert.equal(nested.calls[1].headers['Content-Type'], 'application/json')
  assert.equal(nested.calls[1].body, '{"packageName":"dsh-visual-workbench"}')

  // 顶层 operationId 形式也兼容
  const flat = createMockFetch((call) => {
    if (call.url === CAPABILITIES_PATH) return jsonResponse(200, capabilitiesPayload())
    return jsonResponse(202, { schema: API_SCHEMA, operationId: 'boot-1-update-8' })
  })
  const flatStarted = await startUpdate({ fetchImpl: flat.fetchImpl })
  assert.equal(flatStarted.ok, true)
  assert.equal(flatStarted.operationId, 'boot-1-update-8')

  // 能力校验失败时不发送 POST
  const noCaps = createMockFetch(() => jsonResponse(404, { error: 'not found' }))
  const refused = await startUpdate({ fetchImpl: noCaps.fetchImpl })
  assert.equal(refused.ok, false)
  assert.equal(refused.code, 'CAPABILITIES_MISSING')
  assert.equal(noCaps.calls.length, 1)
  assert.ok(noCaps.calls.every((call) => call.method === 'GET'))

  const incompleteCaps = createMockFetch(() =>
    jsonResponse(200, capabilitiesPayload({ features: { update: false } }))
  )
  const unsupported = await startUpdate({ fetchImpl: incompleteCaps.fetchImpl })
  assert.equal(unsupported.ok, false)
  assert.equal(unsupported.code, 'CAPABILITIES_UNSUPPORTED')
  assert.equal(incompleteCaps.calls.length, 1)
})

test('提交更新：HTTP 失败、缺 operationId 与伪成功都不算成功', async () => {
  assert.deepEqual(parseStartUpdatePayload({ schema: API_SCHEMA, operationId: '' }), {
    ok: false,
    reason: 'missing_operation_id'
  })
  assert.equal(parseStartUpdatePayload({ schema: API_SCHEMA, ok: false }).reason, 'missing_operation_id')
  assert.equal(parseStartUpdatePayload(null).reason, 'schema_mismatch')
  assert.equal(
    parseStartUpdatePayload({ schema: API_SCHEMA, operation: { operationId: 'x', packageName: 'other' } }).reason,
    'package_mismatch'
  )
  assert.equal(
    parseStartUpdatePayload({ schema: API_SCHEMA, operation: { operationId: 'x', packageName: PACKAGE_NAME, state: 'weird' } }).reason,
    'state_invalid'
  )

  const makeStart = (postStatus, postBody) =>
    createMockFetch((call) => {
      if (call.url === CAPABILITIES_PATH) return jsonResponse(200, capabilitiesPayload())
      return jsonResponse(postStatus, postBody)
    })

  const cases = [
    {
      status: 409,
      body: { schema: API_SCHEMA, error: 'busy', failure: { code: 'OPERATION_BUSY', message: 'busy', retryable: true } },
      code: 'OPERATION_BUSY',
      retryable: true
    },
    {
      status: 409,
      body: { schema: API_SCHEMA, error: 'another operation is running' },
      code: 'OPERATION_BUSY',
      retryable: true
    },
    {
      status: 403,
      body: { schema: API_SCHEMA, error: 'untrusted origin' },
      code: 'UPDATE_FORBIDDEN',
      retryable: false
    },
    {
      status: 404,
      body: { schema: API_SCHEMA, error: 'plugin is not installed' },
      code: 'PLUGIN_NOT_INSTALLED',
      retryable: false
    },
    {
      status: 400,
      body: { schema: API_SCHEMA, error: 'invalid package name' },
      code: 'UPDATE_REJECTED',
      retryable: false
    },
    {
      status: 400,
      body: { schema: API_SCHEMA, error: 'refused', failure: { code: 'UPDATE_REJECTED', message: 'refused', retryable: false } },
      code: 'UPDATE_REJECTED',
      retryable: false
    },
    {
      status: 500,
      body: { schema: API_SCHEMA, error: 'boom' },
      code: 'UPDATE_FAILED',
      retryable: false
    }
  ]
  for (const item of cases) {
    const mock = makeStart(item.status, item.body)
    const result = await startUpdate({ fetchImpl: mock.fetchImpl })
    assert.equal(result.ok, false, `${item.status} ${JSON.stringify(item.body)}`)
    assert.equal(result.code, item.code)
    assert.equal(result.retryable, item.retryable)
    assert.ok(result.message.length > 0)
    assert.equal(mock.calls.filter((call) => call.method === 'POST').length, 1)
  }

  // 伪成功：2xx 但没有 operationId（例如 {ok:false} / 旧响应）
  const fakeOk = makeStart(200, { schema: API_SCHEMA, ok: false, error: 'refused' })
  const fakeOkResult = await startUpdate({ fetchImpl: fakeOk.fetchImpl })
  assert.equal(fakeOkResult.ok, false)
  assert.equal(fakeOkResult.code, 'INVALID_RESPONSE')

  const fakeSucceeded = makeStart(202, { ok: true, schema: API_SCHEMA })
  const fakeSucceededResult = await startUpdate({ fetchImpl: fakeSucceeded.fetchImpl })
  assert.equal(fakeSucceededResult.ok, false)
  assert.equal(fakeSucceededResult.code, 'INVALID_RESPONSE')

  // 2xx 但返回网页（非 JSON）
  const htmlOk = makeStart(202, null)
  const htmlFetch = createMockFetch((call) => {
    if (call.url === CAPABILITIES_PATH) return jsonResponse(200, capabilitiesPayload())
    return htmlResponse(202)
  })
  const htmlResult = await startUpdate({ fetchImpl: htmlFetch.fetchImpl })
  assert.equal(htmlResult.ok, false)
  assert.equal(htmlResult.code, 'INVALID_RESPONSE')
  assert.equal(htmlOk.calls.length, 0)

  const failureInfo = describeStartFailure(409, { failure: { code: 'OPERATION_BUSY', message: 'busy', retryable: true } })
  assert.equal(failureInfo.code, 'OPERATION_BUSY')
  assert.match(failureText('OPERATION_BUSY'), /稍后重试/)
  assert.match(failureText('RELEASE_TOO_FRESH'), /等待期/)
  assert.match(failureText('SOMETHING_NEW', 'detail'), /SOMETHING_NEW/)
})

// ───────────────────────────── 操作判定：成功 / 失败 / 伪成功 ─────────────────────────────

test('操作响应解析：包名、状态与字段校验', () => {
  const ok = parseOperationPayload(operationPayload())
  assert.equal(ok.ok, true)
  assert.equal(ok.operation.operationId, 'boot-1-update-1')
  assert.equal(ok.operation.state, 'succeeded')
  assert.equal(ok.operation.beforeVersion, '1.0.2')
  assert.equal(ok.operation.installedVersion, '1.1.0')
  assert.deepEqual(ok.operation.outcome, { refreshRequired: false, restartRequired: false })

  assert.equal(parseOperationPayload(null).reason, 'schema_mismatch')
  assert.equal(parseOperationPayload({ schema: API_SCHEMA }).reason, 'operation_missing')
  assert.equal(parseOperationPayload(operationPayload({ operationId: '' })).reason, 'operation_id_missing')
  assert.equal(parseOperationPayload(operationPayload({ packageName: 'other' })).reason, 'package_mismatch')
  assert.equal(parseOperationPayload(operationPayload({ state: 'paused' })).reason, 'state_invalid')
  for (const state of ['queued', 'running', 'succeeded', 'failed', 'cancelled', 'rolled-back']) {
    assert.equal(parseOperationPayload(operationPayload({ state })).ok, true, state)
  }
  assert.equal(operationBelongsToBoot('boot-1-update-3', 'boot-1'), true)
  assert.equal(operationBelongsToBoot('boot-2-update-3', 'boot-1'), false)
  assert.equal(operationBelongsToBoot('boot-1-update-3', ''), true)
  assert.equal(operationBelongsToBoot('', 'boot-1'), false)
})

test('成功判定：必须核实安装版本，伪成功与回退全部拦截', () => {
  const succeeded = evaluateOperation(
    parseOperationPayload(
      operationPayload({
        outcome: { refreshRequired: true, restartRequired: false }
      })
    ).operation,
    { operationId: 'boot-1-update-1', bootId: 'boot-1', targetVersion: '1.1.0', beforeVersion: '1.0.2' }
  )
  assert.equal(succeeded.finished, true)
  assert.equal(succeeded.status, 'succeeded')
  assert.equal(succeeded.installedVersion, '1.1.0')
  assert.match(succeeded.message, /更新成功/)
  assert.match(succeeded.message, /1\.1\.0/)
  assert.match(succeeded.message, /1\.0\.2/)
  assert.match(succeeded.guidance, /重新加载/)
  assert.match(succeeded.guidance, /不会自动/)
  assert.equal(succeeded.restartRequired, false)

  const restart = evaluateOperation(
    parseOperationPayload(
      operationPayload({
        installedVersion: '1.1.1',
        outcome: { refreshRequired: false, restartRequired: true }
      })
    ).operation,
    { operationId: 'boot-1-update-1', targetVersion: '1.1.0', beforeVersion: '1.0.2' }
  )
  assert.equal(restart.status, 'succeeded')
  assert.match(restart.message, /1\.1\.1/)
  assert.match(restart.guidance, /需要重启/)
  assert.match(restart.guidance, /不会自动重启/)
  assert.equal(restart.restartRequired, true)

  const plain = evaluateOperation(
    parseOperationPayload(operationPayload()).operation,
    { operationId: 'boot-1-update-1', targetVersion: '1.1.0', beforeVersion: '1.0.2' }
  )
  assert.equal(plain.status, 'succeeded')
  assert.match(plain.guidance, /不会自动/)

  // 伪成功 1：状态 succeeded，但安装版本未变化
  const unchanged = evaluateOperation(
    parseOperationPayload(operationPayload({ installedVersion: '1.0.2' })).operation,
    { operationId: 'boot-1-update-1', targetVersion: '1.1.0', beforeVersion: '1.0.2' }
  )
  assert.equal(unchanged.finished, true)
  assert.equal(unchanged.status, 'verify_failed')
  assert.equal(unchanged.code, 'INSTALLED_UNCHANGED')
  assert.ok(!unchanged.message.includes('更新成功'))
  assert.match(unchanged.message, /未高于更新前/)
  assert.match(unchanged.guidance, /重启/)

  // 伪成功 2：安装版本低于目标版本
  const below = evaluateOperation(
    parseOperationPayload(operationPayload({ installedVersion: '1.0.9' })).operation,
    { operationId: 'boot-1-update-1', targetVersion: '1.1.0', beforeVersion: '1.0.2' }
  )
  assert.equal(below.status, 'verify_failed')
  assert.equal(below.code, 'INSTALLED_BELOW_TARGET')
  assert.match(below.message, /低于目标版本/)

  // 伪成功 3：未返回可识别的安装版本
  const unverifiable = evaluateOperation(
    parseOperationPayload(operationPayload({ installedVersion: '' })).operation,
    { operationId: 'boot-1-update-1', targetVersion: '1.1.0', beforeVersion: '1.0.2' }
  )
  assert.equal(unverifiable.status, 'verify_failed')
  assert.equal(unverifiable.code, 'UNVERIFIABLE_VERSION')

  // 伪成功 4：没有可核对的参照版本
  const noReference = evaluateOperation(
    parseOperationPayload(operationPayload({ beforeVersion: '', installedVersion: '1.1.0' })).operation,
    {}
  )
  assert.equal(noReference.status, 'verify_failed')
  assert.equal(noReference.code, 'NO_REFERENCE_VERSION')

  // 未知状态不当成功
  const unknown = evaluateOperation({ state: 'mystery', operationId: 'boot-1-update-1' }, { operationId: 'boot-1-update-1' })
  assert.equal(unknown.status, 'failed')
  assert.equal(unknown.code, 'UNKNOWN_STATE')

  // 操作编号或宿主进程不匹配
  const mismatch = evaluateOperation(
    parseOperationPayload(operationPayload()).operation,
    { operationId: 'boot-1-update-2', bootId: 'boot-1' }
  )
  assert.equal(mismatch.status, 'lost')
  const stale = evaluateOperation(
    parseOperationPayload(operationPayload()).operation,
    { operationId: 'boot-1-update-1', bootId: 'boot-2' }
  )
  assert.equal(stale.status, 'stale')
  assert.equal(stale.code, 'STALE_OPERATION')
})

test('失败、取消与回滚：状态与失败码映射，且给出重载/重启指引但不重启应用', () => {
  const failureCases = [
    ['RELEASE_TOO_FRESH', true, /等待期/],
    ['VERSION_UNCHANGED', true, /未发现更高/],
    ['RESOLVED_VERSION_MISMATCH', true, /恢复更新前版本/],
    ['DOWNGRADE_DETECTED', false, /降级风险/],
    ['TARGET_CHANGED', true, /目标版本发生变化/],
    ['OPERATION_BUSY', true, /另一个插件操作/],
    ['AGENTS_RUNNING', true, /Agent/],
    ['AGENT_DRAIN_UNSUPPORTED', false, /不支持/],
    ['AGENT_BARRIER_LOST', true, /未修改插件/],
    ['PLUGIN_NOT_INSTALLED', false, /未找到该插件/],
    ['UPDATE_FORBIDDEN', false, /同源或登录保护/],
    ['UPDATE_REJECTED', false, /拒绝/],
    ['UPDATE_TIMEOUT', true, /超时/],
    ['update-incomplete', false, /重启 DSH/],
    ['bundle-in-use', false, /占用/]
  ]
  for (const [code, retryable, pattern] of failureCases) {
    const info = evaluateOperation(
      parseOperationPayload(
        operationPayload({
          state: 'failed',
          installedVersion: '1.0.2',
          failure: { code, message: 'market detail', retryable }
        })
      ).operation,
      { operationId: 'boot-1-update-1', targetVersion: '1.1.0', beforeVersion: '1.0.2' }
    )
    assert.equal(info.finished, true, code)
    assert.equal(info.status, 'failed', code)
    assert.equal(info.code, code, code)
    assert.equal(info.retryable, retryable, code)
    assert.ok(!info.message.includes('更新成功'), code)
    assert.match(info.message, pattern, code)
    assert.match(info.guidance, /重启 DSH/, code)
    assert.match(info.guidance, /不会自动/, code)
  }

  // 运行中状态不是终态，带进度提示
  for (const state of ['queued', 'running']) {
    const pending = evaluateOperation(
      parseOperationPayload(
        operationPayload({
          state,
          installedVersion: '1.0.2',
          progress: { phase: state, percent: 42, detail: 'resolving' }
        })
      ).operation,
      { operationId: 'boot-1-update-1' }
    )
    assert.equal(pending.finished, false, state)
    assert.equal(pending.status, 'pending', state)
  }
  const running = evaluateOperation(
    parseOperationPayload(
      operationPayload({
        state: 'running',
        installedVersion: '1.0.2',
        progress: { phase: 'resolving', percent: 42.4, detail: 'resolving dsh-visual-workbench' }
      })
    ).operation,
    { operationId: 'boot-1-update-1' }
  )
  assert.match(running.message, /42%/)
  assert.match(running.message, /resolving dsh-visual-workbench/)
  assert.equal(running.guidance, '')

  const cancelled = evaluateOperation(
    parseOperationPayload(operationPayload({ state: 'cancelled', installedVersion: '1.0.2' })).operation,
    { operationId: 'boot-1-update-1' }
  )
  assert.equal(cancelled.finished, true)
  assert.equal(cancelled.status, 'cancelled')
  assert.ok(!cancelled.message.includes('更新成功'))
  assert.match(cancelled.guidance, /不会自动/)

  const rolledBack = evaluateOperation(
    parseOperationPayload(operationPayload({ state: 'rolled-back', installedVersion: '1.0.2' })).operation,
    { operationId: 'boot-1-update-1' }
  )
  assert.equal(rolledBack.status, 'rolled_back')
  assert.match(rolledBack.message, /已回滚/)
  assert.match(rolledBack.message, /1\.0\.2/)
  assert.match(rolledBack.guidance, /重启 DSH/)
  assert.match(rolledBack.guidance, /不会自动/)
})

// ───────────────────────────── 轮询：成功 / 失败 / 恢复 / 404 ─────────────────────────────

test('轮询：运行中到成功、失败、404 与网络恢复', async () => {
  const sleepNoop = async () => {}

  const seqPayloads = [
    operationPayload({ state: 'running', installedVersion: '1.0.2', progress: { percent: 10, detail: 'downloading' } }),
    operationPayload({ state: 'succeeded', installedVersion: '1.1.0', outcome: { refreshRequired: true, restartRequired: false } })
  ]
  const progress = []
  const successMock = createMockFetch(() => jsonResponse(200, seqPayloads.shift()))
  const success = await watchOperation({
    operationId: 'boot-1-update-1',
    bootId: 'boot-1',
    targetVersion: '1.1.0',
    beforeVersion: '1.0.2',
    fetchImpl: successMock.fetchImpl,
    sleep: sleepNoop,
    onProgress(info) {
      progress.push(info)
    }
  })
  assert.equal(success.status, 'succeeded')
  assert.equal(success.finished, true)
  assert.equal(success.installedVersion, '1.1.0')
  assert.match(success.guidance, /重新加载/)
  assert.equal(progress.length, 1)
  assert.equal(progress[0].status, 'pending')
  assert.equal(successMock.calls.length, 2)
  assert.equal(successMock.calls[0].url, `${OPERATIONS_PATH}?operationId=boot-1-update-1`)
  assert.equal(successMock.calls[0].method, 'GET')

  // 失败终态
  const failedMock = createMockFetch(() =>
    jsonResponse(
      200,
      operationPayload({
        state: 'failed',
        installedVersion: '1.0.2',
        failure: { code: 'RESOLVED_VERSION_MISMATCH', message: 'resolved lower', retryable: true }
      })
    )
  )
  const failed = await watchOperation({
    operationId: 'boot-1-update-1',
    fetchImpl: failedMock.fetchImpl,
    sleep: sleepNoop,
    targetVersion: '1.1.0',
    beforeVersion: '1.0.2'
  })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.code, 'RESOLVED_VERSION_MISMATCH')
  assert.ok(!failed.message.includes('更新成功'))
  assert.equal(failedMock.calls.length, 1)

  // 操作记录不存在（例如宿主重启）
  const lostMock = createMockFetch(() => jsonResponse(404, { schema: API_SCHEMA, error: 'not found' }))
  const lost = await watchOperation({
    operationId: 'boot-1-update-1',
    fetchImpl: lostMock.fetchImpl,
    sleep: sleepNoop
  })
  assert.equal(lost.status, 'lost')
  assert.equal(lost.code, 'OPERATION_NOT_FOUND')
  assert.match(lost.guidance, /不会自动/)
  assert.equal(lostMock.calls.length, 1)

  // 无效响应不是成功
  const invalidMock = createMockFetch(() => jsonResponse(200, { schema: API_SCHEMA, operation: { state: 'nope' } }))
  const invalid = await watchOperation({ operationId: 'boot-1-update-1', fetchImpl: invalidMock.fetchImpl, sleep: sleepNoop })
  assert.equal(invalid.status, 'failed')
  assert.equal(invalid.code, 'INVALID_RESPONSE')

  // 返回了别的操作编号
  const mismatchMock = createMockFetch(() =>
    jsonResponse(200, operationPayload({ operationId: 'boot-1-update-99', state: 'succeeded' }))
  )
  const mismatch = await watchOperation({ operationId: 'boot-1-update-1', fetchImpl: mismatchMock.fetchImpl, sleep: sleepNoop })
  assert.equal(mismatch.status, 'lost')
  assert.equal(mismatch.code, 'OPERATION_MISMATCH')

  // 宿主归属不匹配：不发请求直接停止
  const staleMock = createMockFetch(() => jsonResponse(200, operationPayload()))
  const stale = await watchOperation({
    operationId: 'boot-2-update-1',
    bootId: 'boot-1',
    fetchImpl: staleMock.fetchImpl,
    sleep: sleepNoop
  })
  assert.equal(stale.status, 'stale')
  assert.equal(staleMock.calls.length, 0)

  // 一次网络错误后恢复：继续轮询直到成功
  let attempt = 0
  const recoveringMock = createMockFetch(() => {
    attempt += 1
    if (attempt === 1) throw new TypeError('transient network error')
    return jsonResponse(200, operationPayload({ state: 'succeeded', installedVersion: '1.1.0' }))
  })
  const recovered = await watchOperation({
    operationId: 'boot-1-update-1',
    bootId: 'boot-1',
    targetVersion: '1.1.0',
    beforeVersion: '1.0.2',
    fetchImpl: recoveringMock.fetchImpl,
    sleep: sleepNoop
  })
  assert.equal(recovered.status, 'succeeded')
  assert.equal(recoveringMock.calls.length, 2)

  // 暂停：第一次 running 后返回伪成功（未变化）→ verify_failed
  const fakeSuccessMock = createMockFetch(() =>
    jsonResponse(200, operationPayload({ state: 'succeeded', installedVersion: '1.0.2' }))
  )
  const fakeSuccess = await watchOperation({
    operationId: 'boot-1-update-1',
    bootId: 'boot-1',
    targetVersion: '1.1.0',
    beforeVersion: '1.0.2',
    fetchImpl: fakeSuccessMock.fetchImpl,
    sleep: sleepNoop
  })
  assert.equal(fakeSuccess.status, 'verify_failed')
  assert.ok(!fakeSuccess.message.includes('更新成功'))
})

// ───────────────────────────── 超时与中止 ─────────────────────────────

test('轮询：截止时间到达后超时结束，并给出重载/重启指引', async () => {
  let clock = 1000
  const now = () => clock
  const sleep = async (ms) => {
    clock += ms
  }
  const mock = createMockFetch(() =>
    jsonResponse(
      200,
      operationPayload({
        state: 'running',
        installedVersion: '1.0.2',
        progress: { percent: 30, detail: 'still working' }
      })
    )
  )
  const result = await watchOperation({
    operationId: 'boot-1-update-1',
    bootId: 'boot-1',
    targetVersion: '1.1.0',
    beforeVersion: '1.0.2',
    fetchImpl: mock.fetchImpl,
    timeoutMs: 400,
    pollIntervalMs: 150,
    now,
    sleep
  })
  assert.equal(result.finished, true)
  assert.equal(result.status, 'timeout')
  assert.equal(result.code, 'WAIT_TIMEOUT')
  assert.match(result.message, /超时/)
  assert.match(result.guidance, /重启 DSH/)
  assert.match(result.guidance, /不会自动/)
  assert.ok(mock.calls.length >= 1 && mock.calls.length <= 5, `poll count ${mock.calls.length}`)
  assert.equal(clock, 1400)

  // 截止时间前到达终态仍正常成功
  let clock2 = 0
  let calls2 = 0
  const fastMock = createMockFetch(() => {
    calls2 += 1
    if (calls2 === 1) return jsonResponse(200, operationPayload({ state: 'running', installedVersion: '1.0.2' }))
    return jsonResponse(200, operationPayload({ state: 'succeeded', installedVersion: '1.1.0' }))
  })
  const fast = await watchOperation({
    operationId: 'boot-1-update-1',
    bootId: 'boot-1',
    targetVersion: '1.1.0',
    beforeVersion: '1.0.2',
    fetchImpl: fastMock.fetchImpl,
    timeoutMs: 1000,
    pollIntervalMs: 100,
    now: () => clock2,
    sleep: async (ms) => {
      clock2 += ms
    }
  })
  assert.equal(fast.status, 'succeeded')
  assert.equal(fastMock.calls.length, 2)

  // 默认常量保持合理范围
  assert.ok(POLL_INTERVAL_MS > 0 && POLL_INTERVAL_MS < UPDATE_TIMEOUT_MS)
  assert.ok(UPDATE_TIMEOUT_MS >= 60000)
})

test('轮询：预中止、轮询中中止与请求中止都及时结束', async () => {
  // 预中止：不发起任何请求
  const controller = new AbortController()
  controller.abort()
  const mockA = createMockFetch(() => jsonResponse(200, operationPayload({ state: 'running' })))
  const preAborted = await watchOperation({
    operationId: 'boot-1-update-1',
    fetchImpl: mockA.fetchImpl,
    signal: controller.signal,
    sleep: async () => {}
  })
  assert.equal(preAborted.status, 'aborted')
  assert.match(preAborted.guidance, /不会自动/)
  assert.equal(mockA.calls.length, 0)

  // 轮询休眠期间中止：下一轮开始即结束
  const controllerB = new AbortController()
  let callsB = 0
  const mockB = createMockFetch(() => {
    callsB += 1
    return jsonResponse(
      200,
      operationPayload({ state: 'running', installedVersion: '1.0.2', progress: { percent: 5 } })
    )
  })
  const midAborted = await watchOperation({
    operationId: 'boot-1-update-1',
    fetchImpl: mockB.fetchImpl,
    signal: controllerB.signal,
    sleep: async () => {
      controllerB.abort()
    },
    timeoutMs: 60000,
    pollIntervalMs: 100
  })
  assert.equal(midAborted.status, 'aborted')
  assert.equal(callsB, 1)

  // 请求本身因中止被拒绝（AbortError）
  const controllerC = new AbortController()
  let callsC = 0
  const mockC = async () => {
    callsC += 1
    controllerC.abort()
    const error = new Error('aborted')
    error.name = 'AbortError'
    throw error
  }
  const fetchAborted = await watchOperation({
    operationId: 'boot-1-update-1',
    fetchImpl: mockC,
    signal: controllerC.signal,
    sleep: async () => {}
  })
  assert.equal(fetchAborted.status, 'aborted')
  assert.equal(callsC, 1)
  assert.match(fetchAborted.message, /停止等待/)

  // 提交前中止：startUpdate 返回 aborted，且不发送 POST
  const controllerD = new AbortController()
  controllerD.abort()
  const mockD = createMockFetch((call) => {
    if (call.url === CAPABILITIES_PATH) return jsonResponse(200, capabilitiesPayload())
    return jsonResponse(202, { schema: API_SCHEMA, operationId: 'boot-1-update-1' })
  })
  const startAborted = await startUpdate({ fetchImpl: mockD.fetchImpl, signal: controllerD.signal })
  assert.equal(startAborted.ok, false)
  assert.equal(startAborted.aborted, true)
  assert.equal(mockD.calls.length, 0)

  // 请求阶段被中止：POST 发出但等待被中断，未确认成功
  const controllerE = new AbortController()
  const mockE = createMockFetch((call) => {
    if (call.url === CAPABILITIES_PATH) return jsonResponse(200, capabilitiesPayload())
    controllerE.abort()
    const error = new Error('aborted')
    error.name = 'AbortError'
    throw error
  })
  const postAborted = await startUpdate({ fetchImpl: mockE.fetchImpl, signal: controllerE.signal })
  assert.equal(postAborted.ok, false)
  assert.equal(postAborted.aborted, true)
  assert.match(postAborted.message, /可能已在市场执行/)
})

// ───────────────────────────── 静态契约 ─────────────────────────────

test('静态契约：只用公共 v1 接口、不自动提交、不自动重启、可信链接与作用域样式', () => {
  const moduleSource = readText('market-update.mjs')
  const componentSource = readText('PluginUpdate.jsx')
  const workbenchSource = readText('VisualWorkbench.jsx')
  const css = readText('visual-workbench.css')

  // 固定可信 GitHub Release 链接：指向 releases/latest，不写死版本号
  assert.equal(REPO_URL, 'https://github.com/WuMingZe01/ecommerce-visual-workbench')
  assert.equal(RELEASE_ASSET_NAME, 'dsh-visual-workbench.tgz')
  assert.equal(RELEASE_PAGE_URL, 'https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/latest')
  assert.equal(
    RELEASE_ASSET_URL,
    'https://github.com/WuMingZe01/ecommerce-visual-workbench/releases/latest/download/dsh-visual-workbench.tgz'
  )
  assert.equal(REQUEST_TIMEOUT_MS, 45000)
  assert.ok(!moduleSource.includes('RELEASE_VERSION'))
  assert.ok(!moduleSource.includes('releases/tag/'))
  assert.ok(!componentSource.includes('RELEASE_VERSION'))
  assert.ok(!componentSource.includes('v1.1.0'))
  assert.ok(componentSource.includes('查看最新版本'))
  assert.ok(componentSource.includes('最新安装包'))

  // 模块内不出现旧版市场变更路由，也不直接调用下载/安装或重启接口
  assert.ok(!moduleSource.includes("'/dsh-market/update'"))
  assert.ok(!moduleSource.includes('/dsh-market/update?'))
  assert.ok(!moduleSource.includes("'/dsh-market/restart'"))
  assert.ok(!moduleSource.includes('/dsh-market/api/v1/restart'))
  assert.ok(!moduleSource.includes('rollback'))
  assert.ok(!componentSource.includes("'/dsh-market/"))

  // 接口只使用约定的三条路径
  for (const call of [buildCapabilitiesRequest(), buildCheckRequest(), buildStartUpdateRequest(), buildOperationRequest('x')]) {
    assert.ok(call.url.startsWith(`${API_PREFIX}/`), call.url)
  }

  // POST 只在用户点击处理函数里调用一次，检查流程与 useEffect 不提交更新
  assert.equal((componentSource.match(/startUpdate\(/g) || []).length, 1)
  assert.match(componentSource, /onClick=\{handleStartUpdate\}/)
  assert.match(componentSource, /onClick=\{handleCheck\}/)
  const effectBlocks = componentSource.match(/React\.useEffect\([\s\S]*?\}, \[\]\)/g) || []
  assert.equal(effectBlocks.length, 1)
  assert.ok(!effectBlocks[0].includes('startUpdate'))
  assert.ok(!effectBlocks[0].includes('checkForUpdate'))
  assert.ok(!effectBlocks[0].includes('watchOperation'))
  assert.ok(effectBlocks[0].includes('abort()'))

  // 组件不自行刷新页面或重启应用
  for (const forbidden of ['location.reload', 'location.href', 'window.close', 'restart(', 'rollback(']) {
    assert.ok(!componentSource.includes(forbidden), forbidden)
  }
  assert.ok(componentSource.includes('不会自动重载或重启'))
  assert.ok(componentSource.includes('检查更新'))
  assert.ok(componentSource.includes('更新到 '))

  // 外链均使用 https 且带 noopener noreferrer
  const anchors = componentSource.match(/<a\b[\s\S]*?>/g) || []
  assert.ok(anchors.length >= 2)
  for (const anchor of anchors) {
    assert.match(anchor, /target="_blank"/)
    assert.match(anchor, /rel="noopener noreferrer"/)
    assert.match(anchor, /referrerPolicy="no-referrer"/)
  }
  assert.ok(componentSource.includes('href={RELEASE_ASSET_URL}'))
  assert.ok(componentSource.includes('href={RELEASE_PAGE_URL}'))

  // 工作台顶部操作区接入，且原有刷新与密钥按钮仍在
  assert.ok(workbenchSource.includes("import PluginUpdate from './PluginUpdate.jsx'"))
  assert.ok(workbenchSource.includes('<PluginUpdate />'))
  assert.ok(workbenchSource.indexOf('<PluginUpdate />') < workbenchSource.indexOf("appState && appState.configured ? '更新密钥'"))
  assert.ok(workbenchSource.includes('onClick={handleRefresh}'))

  // 样式全部在 .vwb 作用域下，窄屏有专门规则
  assert.ok(css.includes('.vwb .vwb-update-panel'))
  assert.ok(css.includes('.vwb .vwb-btn.is-update'))
  assert.ok(css.includes('@media (max-width: 640px)'))
  assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length)
  const updateBlock = css.slice(css.indexOf('插件更新控件'), css.indexOf('@media (max-width: 1080px)'))
  assert.ok(updateBlock.length > 500)
  for (const line of updateBlock.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.endsWith('{') || trimmed.startsWith('/*')) continue
    for (const part of trimmed.slice(0, -1).split(',')) {
      const selector = part.trim()
      if (!selector) continue
      assert.ok(selector.includes('.vwb'), `样式选择器未限定在 .vwb：${selector}`)
    }
  }
})

// requestJson 的边界行为（供界面错误归类使用）
test('requestJson：网络错误、HTTP 错误、非 JSON 与无 fetch 的归类', async () => {
  const noFetch = await requestJson(null, buildCapabilitiesRequest())
  assert.equal(noFetch.ok, false)
  assert.equal(noFetch.error.code, 'NO_FETCH')

  const network = await requestJson(async () => {
    throw new TypeError('fetch failed')
  }, buildCapabilitiesRequest())
  assert.equal(network.ok, false)
  assert.equal(network.error.code, 'NETWORK_ERROR')

  const http = await requestJson(async () => jsonResponse(503, { error: 'down' }), buildCapabilitiesRequest())
  assert.equal(http.ok, false)
  assert.equal(http.status, 503)
  assert.equal(http.error.code, 'HTTP_ERROR')
  assert.deepEqual(http.data, { error: 'down' })

  const nonJson = await requestJson(async () => htmlResponse(200), buildCapabilitiesRequest())
  assert.equal(nonJson.ok, false)
  assert.equal(nonJson.error.code, 'NON_JSON')

  const ok = await requestJson(async () => jsonResponse(200, { schema: API_SCHEMA }), buildCapabilitiesRequest())
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.data, { schema: API_SCHEMA })
})

test('requestJson：fetch 或读取 JSON 悬挂时按超时结束，清理计时器并保留外部中止', async () => {
  let hangingSignal = null
  const fetchStarted = Date.now()
  const fetchHang = await requestJson(
    (url, init) => {
      hangingSignal = init.signal
      return new Promise(() => {})
    },
    buildCapabilitiesRequest(),
    { timeoutMs: 20 }
  )
  assert.equal(fetchHang.ok, false)
  assert.equal(fetchHang.timedOut, true)
  assert.equal(fetchHang.aborted, false)
  assert.equal(fetchHang.error.code, 'TIMEOUT')
  assert.equal(Boolean(hangingSignal && hangingSignal.aborted), true)
  assert.ok(Date.now() - fetchStarted < 460, `elapsed ${Date.now() - fetchStarted}`)

  const jsonStarted = Date.now()
  const jsonHang = await requestJson(
    async () => ({ status: 200, ok: true, json: () => new Promise(() => {}) }),
    buildCapabilitiesRequest(),
    { timeoutMs: 20 }
  )
  assert.equal(jsonHang.ok, false)
  assert.equal(jsonHang.timedOut, true)
  assert.equal(jsonHang.error.code, 'TIMEOUT')
  assert.ok(Date.now() - jsonStarted < 460, `elapsed ${Date.now() - jsonStarted}`)

  // 原始外部中止仍优先返回 aborted，而不是超时
  const controller = new AbortController()
  const abortTimer = setTimeout(() => controller.abort(), 10)
  const aborted = await requestJson(
    () => new Promise(() => {}),
    buildCapabilitiesRequest(),
    { timeoutMs: 500, signal: controller.signal }
  )
  clearTimeout(abortTimer)
  assert.equal(aborted.ok, false)
  assert.equal(aborted.aborted, true)
  assert.equal(aborted.timedOut, false)
  assert.equal(aborted.error.code, 'ABORTED')
})

test('watchOperation：查询请求无响应时按 deadline 返回 timeout，不会挂起越过截止时间', async () => {
  let calls = 0
  const started = Date.now()
  const result = await watchOperation({
    operationId: 'one-update-1',
    bootId: 'one',
    timeoutMs: 40,
    pollIntervalMs: 1,
    fetchImpl: () => {
      calls += 1
      return new Promise(() => {})
    }
  })
  const elapsed = Date.now() - started
  assert.equal(result.finished, true)
  assert.equal(result.status, 'timeout')
  assert.equal(result.code, 'WAIT_TIMEOUT')
  assert.match(result.message, /超时/)
  assert.match(result.guidance, /重启 DSH/)
  assert.equal(calls, 1)
  assert.ok(elapsed < 460, `elapsed ${elapsed}`)
})

test('检查与提交：请求不响应时超时结束，且提交不重发 POST', async () => {
  const checkStarted = Date.now()
  const checked = await checkForUpdate({
    fetchImpl: () => new Promise(() => {}),
    requestTimeoutMs: 20
  })
  assert.equal(checked.status, 'unavailable')
  assert.equal(checked.canUpdate, false)
  assert.match(checked.message, /超时/)
  assert.ok(!checked.message.includes('已是最新'))
  assert.ok(Date.now() - checkStarted < 460, `elapsed ${Date.now() - checkStarted}`)

  let posts = 0
  const fetchImpl = async (url, init = {}) => {
    if (url === CAPABILITIES_PATH) return jsonResponse(200, capabilitiesPayload())
    if (url === UPDATES_PATH && init.method === 'POST') {
      posts += 1
      return new Promise(() => {})
    }
    throw new Error(`unexpected ${init.method || 'GET'} ${url}`)
  }
  const startStarted = Date.now()
  const started = await startUpdate({ fetchImpl, requestTimeoutMs: 20 })
  assert.equal(started.ok, false)
  assert.equal(started.aborted, false)
  assert.equal(started.code, 'UPDATE_TIMEOUT')
  assert.equal(posts, 1)
  assert.match(started.message, /超时/)
  assert.ok(Date.now() - startStarted < 460, `elapsed ${Date.now() - startStarted}`)
})
