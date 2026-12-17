/**
 * 视觉工作台 · 插件更新逻辑（dshmarket 公共同源更新 API v1）。
 *
 * 这里只调用同源相对路径 `/dsh-market/api/v1/*` 中的能力发现、检查、更新与操作查询接口，
 * 不调用任何旧版市场路由或直接下载/安装代码。所有网络与轮询函数都支持依赖注入，
 * 便于用假 fetch 与假时钟做单元测试，也便于组件在卸载时中止。
 */

export const PACKAGE_NAME = 'dsh-visual-workbench'
export const API_SCHEMA = 'dsh-market/update-api/v1'
export const API_PREFIX = '/dsh-market/api/v1'
export const CAPABILITIES_PATH = '/dsh-market/api/v1/capabilities'
export const UPDATES_PATH = '/dsh-market/api/v1/updates'
export const OPERATIONS_PATH = '/dsh-market/api/v1/operations'

// 可信的固定 GitHub Release 地址：接口缺失、本地来源或版本无法识别时引导用户手动获取最新版本。
// 使用 releases/latest 而非写死版本号，避免后续检查仍指向旧版本。
export const RELEASE_ASSET_NAME = 'dsh-visual-workbench.tgz'
export const REPO_URL = 'https://github.com/WuMingZe01/ecommerce-visual-workbench'
export const RELEASES_URL = `${REPO_URL}/releases`
export const RELEASE_PAGE_URL = `${REPO_URL}/releases/latest`
export const RELEASE_ASSET_URL = `${REPO_URL}/releases/latest/download/${RELEASE_ASSET_NAME}`

export const OPERATION_STATES = ['queued', 'running', 'succeeded', 'failed', 'cancelled', 'rolled-back']
export const POLL_INTERVAL_MS = 1500
export const UPDATE_TIMEOUT_MS = 180000
export const REQUEST_TIMEOUT_MS = 45000

// 稳定失败码的中文说明；未列出的码回退为通用提示并保留原码。
const FAILURE_HINTS = {
  UPDATE_FAILED: '市场更新失败，请稍后重试。',
  UPDATE_TIMEOUT: '市场更新超时，操作可能仍在执行。',
  UPDATE_REJECTED: '市场拒绝了本次更新请求。',
  UPDATE_FORBIDDEN: '请求被宿主同源或登录保护拒绝，请在 DSH 页面内重试。',
  OPERATION_BUSY: '市场正有另一个插件操作正在进行，请稍后重试。',
  AGENTS_RUNNING: '有正在运行的 Agent，市场会在其空闲后重试。',
  AGENT_DRAIN_UNSUPPORTED: '当前宿主不支持等待 Agent 空闲后再更新。',
  AGENT_BARRIER_LOST: 'Agent 在更新开始前恢复运行，本次未修改插件，可重试。',
  TARGET_CHANGED: '更新期间目标版本发生变化，请重新检查更新。',
  RELEASE_TOO_FRESH: '该版本尚未满足市场发布等待期，请稍后再试（本控件不会强制跳过）。',
  VERSION_UNCHANGED: '市场中未发现更高的可更新版本，请稍后重新检查。',
  RESOLVED_VERSION_MISMATCH: '实际解析到的版本低于目标版本，市场已恢复更新前版本；请等待镜像同步后重试。',
  DOWNGRADE_DETECTED: '检测到版本降级风险，市场已阻止并恢复原版本；请核对安装来源后重新安装。',
  PLUGIN_NOT_INSTALLED: '当前 DSH 配置中未找到该插件，可能未安装或安装来源不受市场管理。',
  'market-self-update': '社区市场无法在宿主保护下更新自身。',
  'already-installed': '目标版本已安装，无需重复更新。',
  'bundle-in-use': '插件文件正被占用，请关闭占用程序或重启 DSH 后重试。',
  'not-removable': '插件文件无法移除，请检查权限或文件占用后重试。',
  'stop-profile': '当前配置无法停止以完成更新，请重启 DSH 后重试。',
  'management-required': '该插件由宿主管理，无法通过市场直接更新。',
  'incompatible-version': '目标版本与当前 DSH 不兼容，已停止更新。',
  'update-incomplete': '上次更新未完成；请重启 DSH 后由市场继续处理。',
  INVALID_RESPONSE: '市场返回了无法确认的响应，未确认更新已开始。',
  CAPABILITIES_MISSING: '当前 DSH 未提供可用的插件市场更新接口。',
  CAPABILITIES_UNSUPPORTED: '当前市场更新接口能力不完整，已停止提交更新。',
  CAPABILITIES_FAILED: '无法读取市场能力信息，未提交更新请求。',
  NETWORK_ERROR: '无法连接 DSH 市场服务，请确认 dshmarket 可用后重试。',
  INVALID_OPERATION: '缺少有效的更新操作编号。'
}

const RETRYABLE_CODES = new Set([
  'AGENTS_RUNNING',
  'AGENT_BARRIER_LOST',
  'TARGET_CHANGED',
  'OPERATION_BUSY',
  'RELEASE_TOO_FRESH',
  'VERSION_UNCHANGED',
  'RESOLVED_VERSION_MISMATCH',
  'UPDATE_TIMEOUT',
  'NETWORK_ERROR'
])

const CAPABILITY_MESSAGES = {
  invalid: '当前 DSH 未提供可用的插件市场更新接口，无法在插件内检查更新。可前往 GitHub Releases 获取安装包。',
  schema_mismatch: '当前市场的更新接口版本不匹配，无法在插件内检查更新。请升级 dshmarket 或前往 GitHub Releases 获取安装包。',
  api_version: '当前市场的更新接口版本不受支持（需要 v1），无法在插件内检查更新。',
  feature_missing: '当前市场的更新接口缺少检查、更新或进度能力，无法在插件内更新。请升级 dshmarket 或前往 GitHub Releases 获取安装包。',
  endpoints_mismatch: '当前市场的更新接口路径与预期不一致，已停止调用。请升级 dshmarket 或前往 GitHub Releases 获取安装包。'
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function versionText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** 解析版本号为 semver 结构；无法识别时返回 null（调用方不得当作“最新”）。 */
export function parseVersion(value) {
  const text = versionText(value)
  if (!text) return null
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text)
  if (!match) return null
  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  if (![major, minor, patch].every((part) => Number.isSafeInteger(part) && part >= 0)) return null
  const prerelease = match[4] ? match[4].split('.').filter(Boolean) : []
  if (match[4] && prerelease.length === 0) return null
  return {
    raw: text,
    normalized: `${major}.${minor}.${patch}${prerelease.length ? `-${prerelease.join('.')}` : ''}`,
    major,
    minor,
    patch,
    prerelease
  }
}

function comparePrerelease(a, b) {
  if (a.length === 0 && b.length === 0) return 0
  if (a.length === 0) return 1
  if (b.length === 0) return -1
  const length = Math.min(a.length, b.length)
  for (let index = 0; index < length; index += 1) {
    const left = a[index]
    const right = b[index]
    if (left === right) continue
    const leftNumeric = /^\d+$/.test(left)
    const rightNumeric = /^\d+$/.test(right)
    if (leftNumeric && rightNumeric) return Number(left) < Number(right) ? -1 : 1
    if (leftNumeric) return -1
    if (rightNumeric) return 1
    return left < right ? -1 : 1
  }
  if (a.length === b.length) return 0
  return a.length < b.length ? -1 : 1
}

/** 比较两个版本号：返回 -1/0/1；任一版本无法识别时返回 null。 */
export function compareVersions(a, b) {
  const left = typeof a === 'object' && a !== null ? a : parseVersion(a)
  const right = typeof b === 'object' && b !== null ? b : parseVersion(b)
  if (!left || !right) return null
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1
  }
  return comparePrerelease(left.prerelease || [], right.prerelease || [])
}

/** 判断 latest 是否为高于 installed 的前进版本；无法识别时返回 false。 */
export function isForwardVersion(installed, latest) {
  const order = compareVersions(latest, installed)
  return order !== null && order > 0
}

// ───────────────────────────── 请求构造 ─────────────────────────────

export function buildCapabilitiesRequest() {
  return {
    url: CAPABILITIES_PATH,
    init: {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store'
    }
  }
}

export function buildCheckRequest() {
  return {
    url: `${UPDATES_PATH}?name=${encodeURIComponent(PACKAGE_NAME)}&force=1`,
    init: {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store'
    }
  }
}

/** 更新提交体固定只含 packageName：不带 force、不带通道切换，也不代替用户确认。 */
export function buildStartUpdateRequest() {
  return {
    url: UPDATES_PATH,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ packageName: PACKAGE_NAME })
    }
  }
}

export function buildOperationRequest(operationId) {
  return {
    url: `${OPERATIONS_PATH}?operationId=${encodeURIComponent(typeof operationId === 'string' ? operationId : '')}`,
    init: {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store'
    }
  }
}

/**
 * 统一发起同源 JSON 请求；网络错误、非 JSON、超时与中止分别归类，不抛异常给界面。
 * 超时使用 Promise.race 同时覆盖 fetch 与 response.json()，并在 finally 清理计时器与中止监听。
 */
export async function requestJson(fetchImpl, request, options = {}) {
  const { signal } = options
  const rawTimeout = options.timeoutMs
  const timeoutMs =
    typeof rawTimeout === 'number' && Number.isFinite(rawTimeout) && rawTimeout >= 0 ? rawTimeout : null
  if (signal && signal.aborted) {
    return {
      ok: false,
      status: 0,
      data: null,
      aborted: true,
      timedOut: false,
      error: { code: 'ABORTED', message: '已中止请求' }
    }
  }
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      status: 0,
      data: null,
      aborted: false,
      timedOut: false,
      error: { code: 'NO_FETCH', message: '当前环境不支持同源网络请求' }
    }
  }

  const internal = timeoutMs !== null && typeof AbortController === 'function' ? new AbortController() : null
  const init = { ...(request && request.init ? request.init : {}) }
  if (internal) init.signal = internal.signal
  else if (signal) init.signal = signal

  const forwardAbort = () => {
    if (internal && !internal.signal.aborted) internal.abort()
  }
  if (internal && signal) {
    if (signal.aborted) forwardAbort()
    else if (typeof signal.addEventListener === 'function') signal.addEventListener('abort', forwardAbort, { once: true })
  }

  let timedOut = false
  let timer = null
  let abortHandler = null
  const timeoutResult = () => ({
    ok: false,
    status: 0,
    data: null,
    aborted: false,
    timedOut: true,
    error: { code: 'TIMEOUT', message: '市场接口请求超时' }
  })
  const abortedResult = () => ({
    ok: false,
    status: 0,
    data: null,
    aborted: true,
    timedOut: false,
    error: { code: 'ABORTED', message: '已中止请求' }
  })

  const work = (async () => {
    let response = null
    try {
      response = await fetchImpl(request.url, init)
    } catch (err) {
      if (timedOut) return timeoutResult()
      // 真实 fetch 在 signal 中止时会以 AbortError 拒绝，统一视为中止而不是网络失败。
      const aborted =
        Boolean(signal && signal.aborted) || Boolean(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'))
      if (aborted) return abortedResult()
      return {
        ok: false,
        status: 0,
        data: null,
        aborted: false,
        timedOut: false,
        error: { code: 'NETWORK_ERROR', message: '无法连接 DSH 市场服务，请确认 dshmarket 可用后重试' }
      }
    }
    if (timedOut) return timeoutResult()
    const status = response && Number.isInteger(response.status) ? response.status : 0
    const okStatus = Boolean(response && response.ok === true) || (status >= 200 && status < 300)
    let data = null
    let parsed = false
    if (response && typeof response.json === 'function') {
      try {
        data = await response.json()
        parsed = true
      } catch (err) {
        if (timedOut) return timeoutResult()
        if (signal && signal.aborted) return abortedResult()
        parsed = false
      }
    }
    if (timedOut) return timeoutResult()
    if (!okStatus) {
      const code = status === 404 ? 'HTTP_NOT_FOUND' : status === 403 ? 'HTTP_FORBIDDEN' : 'HTTP_ERROR'
      return {
        ok: false,
        status,
        data: parsed ? data : null,
        aborted: false,
        timedOut: false,
        error: { code, message: `市场接口返回 HTTP ${status}`, httpStatus: status }
      }
    }
    if (!parsed) {
      return {
        ok: false,
        status,
        data: null,
        aborted: false,
        timedOut: false,
        error: { code: 'NON_JSON', message: '市场接口返回了无法解析的内容', httpStatus: status }
      }
    }
    return { ok: true, status, data, aborted: false, timedOut: false, error: null }
  })()

  const timeoutMarker = {}
  const abortMarker = {}
  const racers = [work]
  if (timeoutMs !== null) {
    racers.push(
      new Promise((resolve) => {
        timer = setTimeout(() => {
          timedOut = true
          resolve(timeoutMarker)
          forwardAbort()
        }, timeoutMs)
      })
    )
  }
  if (signal) {
    racers.push(
      new Promise((resolve) => {
        abortHandler = () => resolve(abortMarker)
        if (signal.aborted) abortHandler()
        else if (typeof signal.addEventListener === 'function') {
          signal.addEventListener('abort', abortHandler, { once: true })
        }
      })
    )
  }

  try {
    const outcome = await Promise.race(racers)
    if (outcome === timeoutMarker) return timeoutResult()
    if (outcome === abortMarker) return abortedResult()
    return outcome
  } finally {
    if (timer !== null) clearTimeout(timer)
    if (signal && abortHandler && typeof signal.removeEventListener === 'function') {
      signal.removeEventListener('abort', abortHandler)
    }
    if (internal && signal && typeof signal.removeEventListener === 'function') {
      signal.removeEventListener('abort', forwardAbort)
    }
  }
}

// ───────────────────────────── 能力与检查解析 ─────────────────────────────

/** 校验 capabilities：schema、apiVersion、features 与固定 endpoints 缺一不可。 */
export function parseCapabilities(data) {
  if (!isRecord(data)) return { ok: false, reason: 'invalid' }
  if (data.schema !== API_SCHEMA) return { ok: false, reason: 'schema_mismatch' }
  if (data.apiVersion !== 1) return { ok: false, reason: 'api_version' }
  const features = isRecord(data.features) ? data.features : {}
  if (features.check !== true || features.update !== true || features.progress !== true) {
    return { ok: false, reason: 'feature_missing' }
  }
  const endpoints = isRecord(data.endpoints) ? data.endpoints : {}
  if (endpoints.updates !== UPDATES_PATH || endpoints.operations !== OPERATIONS_PATH) {
    return { ok: false, reason: 'endpoints_mismatch' }
  }
  return {
    ok: true,
    capabilities: {
      apiVersion: 1,
      stability: typeof data.stability === 'string' ? data.stability : '',
      runtime: data.runtime === 'desktop' || data.runtime === 'web' ? data.runtime : '',
      bootId: typeof data.bootId === 'string' ? data.bootId.trim() : '',
      features: { check: true, update: true, progress: true },
      endpoints: { updates: UPDATES_PATH, operations: OPERATIONS_PATH },
      restartSupported: isRecord(data.restart) ? data.restart.supported === true : false
    }
  }
}

/** 校验 GET /updates 响应，必须确认包名与字段类型；版本号保留原文本交给分类函数判断。 */
export function parseCheckPayload(data) {
  if (!isRecord(data) || data.schema !== API_SCHEMA) return { ok: false, reason: 'schema_mismatch' }
  const pkg = isRecord(data.package) ? data.package : null
  if (!pkg) return { ok: false, reason: 'package_missing' }
  if (pkg.name !== PACKAGE_NAME) return { ok: false, reason: 'package_mismatch' }
  const source = typeof pkg.source === 'string' ? pkg.source.trim() : ''
  if (!source) return { ok: false, reason: 'source_missing' }
  return {
    ok: true,
    pkg: {
      name: PACKAGE_NAME,
      source,
      installedVersion: versionText(pkg.installedVersion),
      latestVersion: versionText(pkg.latestVersion),
      updateAvailable: pkg.updateAvailable === true,
      channelSwitch: pkg.channelSwitch === undefined ? null : pkg.channelSwitch
    }
  }
}

function releaseLinks() {
  return {
    releaseUrl: RELEASE_ASSET_URL,
    releasePageUrl: RELEASE_PAGE_URL,
    releasesUrl: RELEASES_URL
  }
}

function sourceMessage(source) {
  if (source === 'linked' || source === 'local' || source === 'file') {
    return '当前为本地链接或开发目录安装，社区市场无法直接更新此来源。请前往 GitHub Releases 获取 dsh-visual-workbench.tgz，或改为通过社区市场安装。'
  }
  if (source === 'generation') {
    return '当前为宿主预置或生成安装，不能在本页直接更新。请前往 GitHub Releases 获取 dsh-visual-workbench.tgz。'
  }
  if (source === 'github') {
    return '当前为 Git 源安装，本控件仅支持社区市场 npm 来源的更新。请前往 GitHub Releases 获取 dsh-visual-workbench.tgz。'
  }
  return `当前安装来源（${source || '未知'}）不支持在插件内直接更新。请前往 GitHub Releases 获取 dsh-visual-workbench.tgz。`
}

/**
 * 对市场返回的单个包信息分类：
 * 只有来源为 npm、包名已确认、版本可识别、目标严格大于已安装且市场明确 updateAvailable 时才允许更新。
 * 其余情况绝不返回“已是最新”。
 */
export function classifyUpdateCheck(pkg, capabilities = null) {
  const source = typeof pkg.source === 'string' ? pkg.source.trim() : ''
  const installedText = versionText(pkg.installedVersion)
  const latestText = versionText(pkg.latestVersion)
  const updateAvailable = pkg.updateAvailable === true
  const channelSwitch = pkg.channelSwitch === undefined ? null : pkg.channelSwitch
  const info = {
    installedVersion: installedText,
    latestVersion: latestText,
    source,
    updateAvailable,
    channelSwitch,
    canUpdate: false,
    capabilities,
    ...releaseLinks()
  }

  if (source !== 'npm') {
    return { ...info, status: 'not_npm', message: sourceMessage(source) }
  }

  const installed = parseVersion(installedText)
  const latest = parseVersion(latestText)
  if (!installed || !latest) {
    return {
      ...info,
      status: 'unknown_version',
      message: `市场返回的版本信息无法识别（已安装：${installedText || '未知'}，市场候选：${latestText || '未知'}），无法判断是否需要更新。请前往 GitHub Releases 核对版本。`
    }
  }

  const order = compareVersions(latest, installed)
  const normalizedInfo = { ...info, installedVersion: installed.normalized, latestVersion: latest.normalized }

  if (updateAvailable) {
    if (order > 0) {
      return {
        ...normalizedInfo,
        status: 'update_available',
        canUpdate: true,
        message: `发现可用更新：${installed.normalized} → ${latest.normalized}。`
      }
    }
    return {
      ...normalizedInfo,
      status: 'blocked',
      message: `市场标记可更新，但候选版本 ${latest.normalized} 并不高于已安装版本 ${installed.normalized}，为避免误更新已暂停。请前往 GitHub Releases 核对版本。`
    }
  }

  if (order > 0) {
    return {
      ...normalizedInfo,
      status: 'blocked',
      message: `市场暂未将 ${latest.normalized} 标记为可更新（可能处于发布等待期、未通过兼容性检查或未收录），当前无法直接更新。请稍后重新检查或前往 GitHub Releases 获取安装包。`
    }
  }
  if (order === 0) {
    return {
      ...normalizedInfo,
      status: 'up_to_date',
      message: `当前已安装 ${installed.normalized}，已是最新版本。`
    }
  }
  return {
    ...normalizedInfo,
    status: 'up_to_date',
    ahead: true,
    message: `当前已安装 ${installed.normalized}，高于市场版本 ${latest.normalized}（可能为本地开发版），无需更新。`
  }
}

/** 检查更新：先确认市场能力，再读取单包版本；不发送任何变更请求。 */
function requestTimeoutFrom(options) {
  const raw = options && options.requestTimeoutMs
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : REQUEST_TIMEOUT_MS
}

export async function checkForUpdate(options = {}) {
  const fetchImpl = options.fetchImpl === undefined ? globalThis.fetch : options.fetchImpl
  const { signal } = options
  const requestTimeoutMs = requestTimeoutFrom(options)
  const base = {
    installedVersion: '',
    latestVersion: '',
    source: '',
    updateAvailable: false,
    channelSwitch: null,
    canUpdate: false,
    capabilities: null,
    ...releaseLinks()
  }

  const capRes = await requestJson(fetchImpl, buildCapabilitiesRequest(), {
    signal,
    timeoutMs: requestTimeoutMs
  })
  if (capRes.aborted) return { ...base, status: 'aborted', message: '已取消检查更新。' }
  if (!capRes.ok) {
    const missing = capRes.status === 404 || capRes.error?.code === 'NON_JSON'
    return {
      ...base,
      status: 'unavailable',
      reason: missing ? 'not_available' : 'request_failed',
      message: missing
        ? CAPABILITY_MESSAGES.invalid
        : `${capRes.error?.message || '检查更新失败'}，无法在插件内检查更新。可前往 GitHub Releases 获取安装包。`
    }
  }
  const cap = parseCapabilities(capRes.data)
  if (!cap.ok) {
    return {
      ...base,
      status: 'unavailable',
      reason: cap.reason,
      message: CAPABILITY_MESSAGES[cap.reason] || CAPABILITY_MESSAGES.invalid
    }
  }

  const checkRes = await requestJson(fetchImpl, buildCheckRequest(), {
    signal,
    timeoutMs: requestTimeoutMs
  })
  if (checkRes.aborted) {
    return { ...base, status: 'aborted', capabilities: cap.capabilities, message: '已取消检查更新。' }
  }
  if (!checkRes.ok) {
    if (checkRes.status === 404) {
      return {
        ...base,
        capabilities: cap.capabilities,
        status: 'not_listed',
        reason: 'not_listed',
        message: '社区市场未收录或未返回该插件的版本信息，无法判断是否有更新。请前往 GitHub Releases 查看并获取安装包。'
      }
    }
    return {
      ...base,
      capabilities: cap.capabilities,
      status: 'unavailable',
      reason: checkRes.error?.code || 'request_failed',
      message: `检查更新失败：${checkRes.error?.message || '市场接口异常'}。可前往 GitHub Releases 获取安装包。`
    }
  }

  const parsed = parseCheckPayload(checkRes.data)
  if (!parsed.ok) {
    return {
      ...base,
      capabilities: cap.capabilities,
      status: 'invalid_response',
      reason: parsed.reason,
      message: '市场返回的插件信息无法识别，无法判断是否需要更新。请前往 GitHub Releases 核对版本。'
    }
  }
  return classifyUpdateCheck(parsed.pkg, cap.capabilities)
}

// ───────────────────────────── 更新提交与失败说明 ─────────────────────────────

export function failureText(code, detail) {
  const key = typeof code === 'string' ? code.trim() : ''
  const base = FAILURE_HINTS[key] || `市场更新失败${key ? `（${key}）` : ''}，请稍后重试。`
  const extra = typeof detail === 'string' ? detail.trim().slice(0, 200) : ''
  if (!extra || extra === base) return base
  return `${base}：${extra}`
}

/** 把 POST /updates 的失败响应（含 HTTP 状态）转换为稳定的失败码与中文提示。 */
export function describeStartFailure(status, data, error) {
  const failure = isRecord(data) && isRecord(data.failure) ? data.failure : null
  const rawCode = failure && typeof failure.code === 'string' ? failure.code.trim() : ''
  let code = rawCode
  if (!code) {
    if (status === 404) code = 'PLUGIN_NOT_INSTALLED'
    else if (status === 403) code = 'UPDATE_FORBIDDEN'
    else if (status === 409) code = 'OPERATION_BUSY'
    else if (status === 400) code = 'UPDATE_REJECTED'
    else if (status === 0 && error && error.code === 'TIMEOUT') code = 'UPDATE_TIMEOUT'
    else if (status === 0 && error && error.code === 'NETWORK_ERROR') code = 'NETWORK_ERROR'
    else if (error && error.code === 'NON_JSON') code = 'INVALID_RESPONSE'
    else if (status === 0 && error && error.code === 'NO_FETCH') code = 'NETWORK_ERROR'
    else code = 'UPDATE_FAILED'
  }
  const detail =
    (failure && typeof failure.message === 'string' && failure.message.trim()) ||
    (isRecord(data) && typeof data.error === 'string' && data.error.trim()) ||
    ''
  const retryable =
    failure && typeof failure.retryable === 'boolean' ? failure.retryable : RETRYABLE_CODES.has(code)
  return {
    code,
    retryable,
    httpStatus: typeof status === 'number' ? status : 0,
    message: failureText(code, detail)
  }
}

/** 解析 POST /updates 的 2xx 响应：必须拿到有效 operationId，否则视为未确认成功。 */
export function parseStartUpdatePayload(data) {
  if (!isRecord(data) || data.schema !== API_SCHEMA) return { ok: false, reason: 'schema_mismatch' }
  const nested = isRecord(data.operation) ? data.operation : null
  const topId = typeof data.operationId === 'string' ? data.operationId.trim() : ''
  const nestedId = nested && typeof nested.operationId === 'string' ? nested.operationId.trim() : ''
  const operationId = topId || nestedId
  if (!operationId) return { ok: false, reason: 'missing_operation_id' }
  if (nested) {
    if (typeof nested.packageName === 'string' && nested.packageName !== PACKAGE_NAME) {
      return { ok: false, reason: 'package_mismatch' }
    }
    if (typeof nested.state === 'string' && !OPERATION_STATES.includes(nested.state)) {
      return { ok: false, reason: 'state_invalid' }
    }
  }
  return {
    ok: true,
    operationId,
    state: nested && typeof nested.state === 'string' ? nested.state : 'queued'
  }
}

/** 解析 GET /operations 响应并归一字段；包名不符或状态未知视为无效响应。 */
export function parseOperationPayload(data) {
  if (!isRecord(data) || data.schema !== API_SCHEMA) return { ok: false, reason: 'schema_mismatch' }
  const op = isRecord(data.operation) ? data.operation : null
  if (!op) return { ok: false, reason: 'operation_missing' }
  const operationId = typeof op.operationId === 'string' ? op.operationId.trim() : ''
  if (!operationId) return { ok: false, reason: 'operation_id_missing' }
  if (op.packageName !== PACKAGE_NAME) return { ok: false, reason: 'package_mismatch' }
  const state = typeof op.state === 'string' ? op.state.trim() : ''
  if (!OPERATION_STATES.includes(state)) return { ok: false, reason: 'state_invalid' }

  const outcome = isRecord(op.outcome) ? op.outcome : {}
  const failureRaw = isRecord(op.failure) ? op.failure : null
  const failure = failureRaw
    ? {
        code: typeof failureRaw.code === 'string' ? failureRaw.code.trim() : '',
        message: typeof failureRaw.message === 'string' ? failureRaw.message.trim().slice(0, 400) : '',
        retryable: failureRaw.retryable === true
      }
    : null

  let progress = null
  if (isRecord(op.progress)) {
    const rawPercent = op.progress.percent
    const percent =
      typeof rawPercent === 'number' && Number.isFinite(rawPercent)
        ? Math.min(100, Math.max(0, Math.round(rawPercent)))
        : null
    progress = {
      phase: typeof op.progress.phase === 'string' ? op.progress.phase : '',
      percent,
      detail: typeof op.progress.detail === 'string' ? op.progress.detail.slice(0, 200) : ''
    }
  }

  return {
    ok: true,
    operation: {
      operationId,
      packageName: PACKAGE_NAME,
      state,
      beforeVersion: versionText(op.beforeVersion),
      installedVersion: versionText(op.installedVersion),
      outcome: {
        refreshRequired: outcome.refreshRequired === true,
        restartRequired: outcome.restartRequired === true
      },
      failure,
      progress
    }
  }
}

/** 操作编号内嵌宿主 bootId：能力信息提供 bootId 时，验证操作确实属于当前宿主进程。 */
export function operationBelongsToBoot(operationId, bootId) {
  if (typeof operationId !== 'string' || !operationId.trim()) return false
  const boot = typeof bootId === 'string' ? bootId.trim() : ''
  if (!boot) return true
  return operationId.trim().startsWith(`${boot}-update-`)
}

// ───────────────────────────── 操作状态判定 ─────────────────────────────

export function evaluateOperation(operation, context = {}) {
  const op = isRecord(operation) ? operation : {}
  const state = typeof op.state === 'string' ? op.state : ''
  const expectedId = typeof context.operationId === 'string' ? context.operationId : ''
  const bootId = typeof context.bootId === 'string' ? context.bootId : ''
  const targetText = versionText(context.targetVersion)
  const beforeText = versionText(op.beforeVersion) || versionText(context.beforeVersion)
  const installedText = versionText(op.installedVersion)
  const outcome = {
    refreshRequired: Boolean(op.outcome && op.outcome.refreshRequired === true),
    restartRequired: Boolean(op.outcome && op.outcome.restartRequired === true)
  }
  const progress = isRecord(op.progress) ? op.progress : null
  const base = {
    finished: false,
    status: 'pending',
    code: '',
    state,
    operationId: typeof op.operationId === 'string' ? op.operationId : expectedId,
    beforeVersion: beforeText,
    installedVersion: installedText,
    targetVersion: targetText,
    refreshRequired: outcome.refreshRequired,
    restartRequired: outcome.restartRequired,
    retryable: false,
    progress,
    message: '',
    guidance: ''
  }

  if (expectedId && op.operationId !== expectedId) {
    return {
      ...base,
      finished: true,
      status: 'lost',
      code: 'OPERATION_MISMATCH',
      message: '市场返回了不匹配的更新操作记录，已停止等待。',
      guidance: '请重新检查已安装版本；如界面异常，请重启 DSH 后确认。本页面不会自动重载或重启 DSH。'
    }
  }
  if (bootId && !operationBelongsToBoot(op.operationId, bootId)) {
    return {
      ...base,
      finished: true,
      status: 'stale',
      code: 'STALE_OPERATION',
      message: '该更新操作属于其他宿主进程，结果已忽略。',
      guidance: '请重新检查已安装版本。'
    }
  }

  if (state === 'queued' || state === 'running') {
    let message = state === 'queued' ? '更新已排队，等待市场执行…' : '市场正在执行更新…'
    if (state === 'running' && progress) {
      const bits = []
      if (typeof progress.percent === 'number') bits.push(`${progress.percent}%`)
      if (progress.detail) bits.push(progress.detail)
      if (bits.length) message = `正在更新（${bits.join('，')}）…`
    }
    return { ...base, message }
  }

  if (state === 'failed') {
    const failure = isRecord(op.failure) ? op.failure : {}
    const code = typeof failure.code === 'string' && failure.code.trim() ? failure.code.trim() : 'UPDATE_FAILED'
    const detail = typeof failure.message === 'string' ? failure.message : ''
    return {
      ...base,
      finished: true,
      status: 'failed',
      code,
      retryable: failure.retryable === true || RETRYABLE_CODES.has(code),
      message: failureText(code, detail),
      guidance: '请稍后重新检查已安装版本；如更新过程中已发生文件变更、界面异常或需要恢复，请重启 DSH 后重试。本页面不会自动重载或重启 DSH。'
    }
  }

  if (state === 'cancelled') {
    return {
      ...base,
      finished: true,
      status: 'cancelled',
      code: 'CANCELLED',
      retryable: true,
      message: '更新已取消，插件未被市场变更。',
      guidance: '可重新检查后再次更新；本页面不会自动重载或重启 DSH。'
    }
  }

  if (state === 'rolled-back') {
    return {
      ...base,
      finished: true,
      status: 'rolled_back',
      code: 'ROLLED_BACK',
      retryable: true,
      message: `更新失败并已回滚${beforeText ? `到 ${beforeText}` : '到原版本'}。`,
      guidance: '请重新检查已安装版本；若界面显示异常，请重启 DSH 后重试。本页面不会自动重载或重启 DSH。'
    }
  }

  if (state === 'succeeded') {
    const installed = parseVersion(installedText)
    const target = parseVersion(targetText)
    const before = parseVersion(beforeText)
    const verifyGuidance = '请重新检查已安装版本；如界面异常，请重启 DSH 后确认。本页面不会自动重载或重启 DSH。'
    if (!installed) {
      return {
        ...base,
        finished: true,
        status: 'verify_failed',
        code: 'UNVERIFIABLE_VERSION',
        message: '市场报告操作已结束，但未返回可识别的已安装版本，无法确认更新生效。',
        guidance: verifyGuidance
      }
    }
    if (before && compareVersions(installed, before) <= 0) {
      return {
        ...base,
        finished: true,
        status: 'verify_failed',
        code: 'INSTALLED_UNCHANGED',
        message: `市场报告操作已结束，但安装版本仍为 ${installed.normalized}（未高于更新前的 ${before.normalized}），未确认升级成功。`,
        guidance: verifyGuidance
      }
    }
    if (target && compareVersions(installed, target) < 0) {
      return {
        ...base,
        finished: true,
        status: 'verify_failed',
        code: 'INSTALLED_BELOW_TARGET',
        message: `市场报告操作已结束，但核实到的安装版本为 ${installed.normalized}，低于目标版本 ${target.normalized}，更新未生效或已回退。`,
        guidance: verifyGuidance
      }
    }
    if (!target && !before) {
      return {
        ...base,
        finished: true,
        status: 'verify_failed',
        code: 'NO_REFERENCE_VERSION',
        message: `市场报告操作已结束，但缺少可用于核对的版本信息（安装版本 ${installed.normalized}），无法确认升级结果。`,
        guidance: verifyGuidance
      }
    }
    const fromText = beforeText || (before ? before.normalized : '')
    let guidance
    if (outcome.restartRequired) {
      guidance = `需要重启：请完全退出并重新启动 DSH，新版本将在重启后生效。本页面不会自动重启 DSH。${outcome.refreshRequired ? '（重启前也可先重新加载当前页面）' : ''}`
    } else if (outcome.refreshRequired) {
      guidance = '需要重新加载：请刷新或重新加载当前 DSH 页面，以加载新版本。本页面不会自动刷新或重启 DSH。'
    } else {
      guidance = '如界面尚未显示新版本，请重新加载当前页面或重启 DSH。本页面不会自动重载或重启 DSH。'
    }
    return {
      ...base,
      finished: true,
      status: 'succeeded',
      code: '',
      message: `更新成功：已安装 ${installed.normalized}${fromText ? `（更新前 ${fromText}）` : ''}。`,
      guidance
    }
  }

  return {
    ...base,
    finished: true,
    status: 'failed',
    code: 'UNKNOWN_STATE',
    message: `市场返回了未知的更新状态：${state || '空'}。`,
    guidance: '请重新检查已安装版本；如界面异常，请重启 DSH 后确认。本页面不会自动重载或重启 DSH。'
  }
}

// ───────────────────────────── 更新提交与轮询 ─────────────────────────────

/**
 * 提交更新：先重新确认市场能力（不满足则不提交 POST），再发送仅含 packageName 的请求。
 * 该函数必须由用户明确点击“更新到 x.y.z”后调用，检查更新流程不会调用它。
 */
export async function startUpdate(options = {}) {
  const fetchImpl = options.fetchImpl === undefined ? globalThis.fetch : options.fetchImpl
  const { signal } = options
  const requestTimeoutMs = requestTimeoutFrom(options)
  const capRes = await requestJson(fetchImpl, buildCapabilitiesRequest(), {
    signal,
    timeoutMs: requestTimeoutMs
  })
  if (capRes.aborted) {
    return {
      ok: false,
      aborted: true,
      code: 'ABORTED',
      retryable: true,
      message: '已取消提交更新请求。',
      releaseUrl: RELEASE_ASSET_URL
    }
  }
  if (!capRes.ok) {
    const missing = capRes.status === 404 || capRes.error?.code === 'NON_JSON'
    return {
      ok: false,
      aborted: false,
      code: missing ? 'CAPABILITIES_MISSING' : 'CAPABILITIES_FAILED',
      retryable: false,
      message: missing
        ? CAPABILITY_MESSAGES.invalid
        : `${capRes.error?.message || '无法读取市场能力信息'}，未提交更新请求。`,
      releaseUrl: RELEASE_ASSET_URL
    }
  }
  const cap = parseCapabilities(capRes.data)
  if (!cap.ok) {
    return {
      ok: false,
      aborted: false,
      code: 'CAPABILITIES_UNSUPPORTED',
      retryable: false,
      message: CAPABILITY_MESSAGES[cap.reason] || CAPABILITY_MESSAGES.invalid,
      releaseUrl: RELEASE_ASSET_URL
    }
  }

  const postRes = await requestJson(fetchImpl, buildStartUpdateRequest(), {
    signal,
    timeoutMs: requestTimeoutMs
  })
  if (postRes.aborted) {
    return {
      ok: false,
      aborted: true,
      code: 'ABORTED',
      retryable: true,
      message: '已停止等待更新请求；更新可能已在市场执行，请稍后检查已安装版本。',
      releaseUrl: RELEASE_ASSET_URL
    }
  }
  if (!postRes.ok) {
    return {
      ok: false,
      aborted: false,
      ...describeStartFailure(postRes.status, postRes.data, postRes.error),
      releaseUrl: RELEASE_ASSET_URL
    }
  }
  const parsed = parseStartUpdatePayload(postRes.data)
  if (!parsed.ok) {
    return {
      ok: false,
      aborted: false,
      code: 'INVALID_RESPONSE',
      retryable: false,
      httpStatus: postRes.status,
      message: failureText('INVALID_RESPONSE', '未拿到更新操作编号，未确认更新已开始。'),
      releaseUrl: RELEASE_ASSET_URL
    }
  }
  return {
    ok: true,
    aborted: false,
    operationId: parsed.operationId,
    bootId: cap.capabilities.bootId,
    capabilities: cap.capabilities
  }
}

function defaultSleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal && signal.aborted) {
      resolve()
      return
    }
    let timer = null
    const finish = () => {
      if (timer !== null) clearTimeout(timer)
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', finish)
      }
      resolve()
    }
    timer = setTimeout(finish, Math.max(0, ms))
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', finish, { once: true })
    }
  })
}

/**
 * 轮询更新操作直到终态，带截止时间、宿主归属校验、中止与卸载清理支持。
 * 只有 evaluateOperation 独立核实安装版本后才返回 succeeded。
 */
export async function watchOperation(options = {}) {
  const {
    operationId,
    targetVersion = '',
    beforeVersion = '',
    bootId = '',
    fetchImpl = globalThis.fetch,
    signal,
    timeoutMs = UPDATE_TIMEOUT_MS,
    pollIntervalMs = POLL_INTERVAL_MS,
    now = () => Date.now(),
    sleep = defaultSleep,
    onProgress = null
  } = options
  const safeTimeout =
    typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs >= 0 ? timeoutMs : UPDATE_TIMEOUT_MS
  const safeInterval =
    typeof pollIntervalMs === 'number' && Number.isFinite(pollIntervalMs) && pollIntervalMs > 0
      ? pollIntervalMs
      : POLL_INTERVAL_MS

  const context = {
    operationId: typeof operationId === 'string' ? operationId.trim() : '',
    bootId: typeof bootId === 'string' ? bootId : '',
    targetVersion,
    beforeVersion
  }
  const base = {
    finished: true,
    status: 'pending',
    code: '',
    state: '',
    operationId: context.operationId,
    beforeVersion: context.beforeVersion,
    installedVersion: '',
    targetVersion: context.targetVersion,
    refreshRequired: false,
    restartRequired: false,
    retryable: false,
    progress: null,
    message: '',
    guidance: ''
  }
  const abortedResult = () => ({
    ...base,
    status: 'aborted',
    code: 'ABORTED',
    message: '已停止等待更新结果，更新可能仍在市场继续执行。',
    guidance: '请稍后重新检查已安装版本；本页面不会自动重载或重启 DSH。'
  })
  const timeoutResult = (detail = '') => ({
    ...base,
    status: 'timeout',
    code: 'WAIT_TIMEOUT',
    message: `等待更新结果超时${detail ? `（${detail}）` : ''}。更新可能仍在市场执行。`,
    guidance: '请稍后重新检查已安装版本；如更新仍未完成或界面异常，请重启 DSH 后查看。本页面不会自动重载或重启 DSH。'
  })
  if (!context.operationId) {
    return {
      ...base,
      status: 'failed',
      code: 'INVALID_OPERATION',
      message: '缺少有效的更新操作编号，无法等待更新结果。',
      guidance: '请重新检查已安装版本；本页面不会自动重载或重启 DSH。'
    }
  }
  if (signal && signal.aborted) return abortedResult()
  if (context.bootId && !operationBelongsToBoot(context.operationId, context.bootId)) {
    return {
      ...base,
      status: 'stale',
      code: 'STALE_OPERATION',
      message: '该更新操作属于其他宿主进程，已停止等待。',
      guidance: '请重新检查已安装版本。'
    }
  }

  const deadline = now() + safeTimeout
  let lastError = ''
  while (true) {
    if (signal && signal.aborted) return abortedResult()
    const remainingForRequest = Math.max(0, deadline - now())
    const res = await requestJson(fetchImpl, buildOperationRequest(context.operationId), {
      signal,
      timeoutMs: remainingForRequest
    })
    if (signal && signal.aborted) return abortedResult()

    if (res.aborted) {
      return abortedResult()
    }
    if (res.timedOut || res.error?.code === 'TIMEOUT') {
      return timeoutResult(res.error?.message || '')
    } else if (res.ok) {
      const parsed = parseOperationPayload(res.data)
      if (!parsed.ok) {
        return {
          ...base,
          status: 'failed',
          code: 'INVALID_RESPONSE',
          message: '市场返回了无法识别的更新状态，已停止等待。',
          guidance: '请重新检查已安装版本；如界面异常，请重启 DSH 后确认。本页面不会自动重载或重启 DSH。'
        }
      }
      const info = evaluateOperation(parsed.operation, context)
      if (info.finished) return info
      if (typeof onProgress === 'function') {
        try {
          onProgress(info)
        } catch (ignored) {
          /* 进度回调异常不应中断轮询 */
        }
      }
    } else if (res.status === 404) {
      return {
        ...base,
        status: 'lost',
        code: 'OPERATION_NOT_FOUND',
        message: '未找到该更新操作记录（可能 DSH 已重启或操作已过期），无法确认更新结果。',
        guidance: '请重新检查已安装版本；如界面异常，请重启 DSH 后确认。本页面不会自动重载或重启 DSH。'
      }
    } else {
      lastError = res.error && res.error.message ? res.error.message : `查询更新状态失败（HTTP ${res.status}）`
    }

    if (now() >= deadline) {
      return timeoutResult(lastError)
    }
    const remaining = deadline - now()
    try {
      await sleep(Math.max(0, Math.min(safeInterval, remaining)), signal)
    } catch (err) {
      if (signal && signal.aborted) return abortedResult()
      /* 注入的 sleep 异常时继续下一轮，由截止时间兜底 */
    }
  }
}
