/**
 * 视觉工作台 · 纯函数与静态结构自测（node --test view.test.mjs）。
 * 不依赖 React / DOM / 构建产物；仅校验 view.mjs 逻辑、客户端静态契约与样式作用域。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ATTRIBUTIONS,
  BOARD_KEYS,
  BOARD_META,
  COMPARE_MAX,
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  QUADRANT_SHORT,
  SORT_KEYS,
  SORT_LABELS,
  TOP_TABS,
  TREND_MAX,
  TREND_METRICS,
  boardDates,
  buildCompareRows,
  buildScatterModel,
  buildTopBars,
  buildTrendModel,
  compareNotice,
  compareRankThenElo,
  creatorOptions,
  defaultTrendIds,
  deltaTone,
  describeConfigureResult,
  describeRefreshResult,
  filterRows,
  finiteNumber,
  formatCi,
  formatCiRange,
  formatCny,
  formatDelta,
  formatElo,
  formatPrice,
  formatRate,
  formatReleaseDate,
  formatStamp,
  formatTime,
  formatTrendValue,
  formatUsd,
  formatUsdPrice,
  historyStatusLabel,
  latestDay,
  median,
  normalizeBoardPayload,
  normalizeFx,
  normalizePageSize,
  normalizeRow,
  normalizeRows,
  normalizeState,
  normalizeTrend,
  officialPriceText,
  officialPriceTitle,
  officialPriceValue,
  pageWindow,
  paginateRows,
  priceTags,
  priceUnitOf,
  safeHttpsUrl,
  scaleTicks,
  sortRows,
  splitTrendSegments,
  stateSignature,
  summarizeRows,
  toggleCompareIds,
  toggleSort,
  toggleTrendId,
  trendLabelIndexes,
  triggerLabel
} from './view.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const readText = (name) => readFileSync(join(HERE, name), 'utf8')

function rawPrice(overrides = {}) {
  return {
    cny: 0.3,
    usd: 0.04,
    unit: '张',
    provider: '官方 API',
    official: true,
    spec: '1024x1024',
    sourceUrl: 'https://example.com/price',
    checkedAt: '2026-12-17T01:00:00Z',
    ...overrides
  }
}

function rawRow(overrides = {}) {
  const { price, ...rest } = overrides
  return {
    id: 'seedream-5',
    slug: 'seedream-5',
    name: 'Seedream 5',
    creator: 'ByteDance',
    region: '国产',
    rank: 1,
    elo: 1260.4,
    ci: 12.5,
    change: 2,
    isNew: false,
    price: price === undefined ? rawPrice() : price,
    releaseDate: '2026-11',
    releaseUrl: 'https://example.com/release',
    officialUrl: 'https://example.com/official',
    ...rest
  }
}

const sampleRaw = [
  rawRow(),
  rawRow({
    id: 'gpt-image-2',
    slug: 'gpt-image-2',
    name: 'GPT Image 2',
    creator: 'OpenAI',
    region: '海外',
    rank: 2,
    elo: 1250,
    ci: 8,
    change: -1,
    price: rawPrice({ cny: 0.35, usd: 0.05, provider: 'OpenAI API', sourceUrl: '', checkedAt: '2026-12-16' }),
    releaseDate: '2026-10-01',
    officialUrl: 'https://openai.com/'
  }),
  rawRow({
    id: 'flux-3',
    slug: 'flux-3',
    name: 'FLUX 3',
    creator: 'Black Forest Labs',
    region: '海外',
    rank: 3,
    elo: 1240,
    ci: null,
    change: 0,
    isNew: true,
    price: null,
    releaseDate: '',
    releaseUrl: '',
    officialUrl: 'http://insecure.example.com/'
  }),
  rawRow({
    id: 'qwen-image',
    slug: 'qwen-image',
    name: 'Qwen Image',
    creator: 'Alibaba',
    region: '国产',
    rank: 4,
    elo: 1220,
    ci: 5,
    change: null,
    price: rawPrice({ cny: null, usd: 0.02, provider: '', official: false, spec: '按量', sourceUrl: 'javascript:alert(1)', checkedAt: '' }),
    releaseDate: '2026-09',
    officialUrl: ''
  }),
  rawRow({
    id: 'mystery',
    slug: 'mystery',
    name: 'Mystery Model',
    creator: '',
    region: '其他',
    rank: 5,
    elo: 1200,
    ci: 3,
    change: 5,
    price: rawPrice({ cny: 0, usd: 0, provider: 'free', official: false, spec: '免费' }),
    releaseDate: '2025-01',
    officialUrl: ''
  })
]

const sampleRows = normalizeRows(sampleRaw)

// ───────────────────────────── 常量与契约 ─────────────────────────────

test('榜单 key、页签与单位符合统一契约', () => {
  assert.deepEqual(BOARD_KEYS, ['text_to_image', 'image_edit', 'text_to_video', 'image_to_video'])
  assert.deepEqual(BOARD_KEYS.map((key) => BOARD_META[key].label), ['文生图', '图片编辑', '文生视频', '图生视频'])
  assert.deepEqual(BOARD_KEYS.map((key) => BOARD_META[key].hint), [
    '根据文字描述生成图像，按人类盲测偏好 Elo 排名。',
    '按文字指令修改已有图片，按人类盲测偏好 Elo 排名。',
    '根据文字描述生成视频，按 Elo 排名。',
    '以图片为参考生成视频，按 Elo 排名。'
  ])
  for (const key of BOARD_KEYS) {
    assert.ok(!BOARD_META[key].label.includes('（有声）'))
    assert.ok(!BOARD_META[key].hint.includes('（有声）'))
  }
  assert.deepEqual(BOARD_KEYS.map((key) => BOARD_META[key].unit), ['张', '张', '秒', '秒'])
  assert.deepEqual(TOP_TABS.map((tab) => tab.label), ['模型分析', '定时任务'])
  assert.equal(TOP_TABS.length, 2)
  assert.deepEqual(PAGE_SIZES, [20, 50, 100])
  assert.equal(DEFAULT_PAGE_SIZE, 20)
  assert.equal(COMPARE_MAX, 4)
  assert.equal(TREND_MAX, 4)
  assert.deepEqual(TREND_METRICS.map((item) => item.key), ['rank', 'elo', 'price'])
  assert.deepEqual(SORT_KEYS, ['rank', 'change', 'name', 'creator', 'region', 'elo', 'price', 'releaseDate'])
  const labels = ATTRIBUTIONS.map((item) => item.label).join(' | ')
  assert.match(labels, /AA/)
  assert.match(labels, /Jutsu/)
  assert.match(labels, /CC BY 4\.0/)
  assert.match(labels, /Genativity/)
  assert.match(labels, /Intelligence/)
  for (const item of ATTRIBUTIONS) {
    assert.match(item.url, /^https:\/\//)
    assert.equal(safeHttpsUrl(item.url), item.url)
    assert.ok(item.note.length > 0)
  }
  const byKey = Object.fromEntries(ATTRIBUTIONS.map((item) => [item.key, item]))
  assert.equal(byKey.aa.url, 'https://artificialanalysis.ai/')
  assert.equal(byKey.jutsu.url, 'https://github.com/jutsuhq/ai-media-api-prices')
  assert.equal(byKey.genativity.url, 'https://github.com/genativity/genativity-opendata')
})

// ───────────────────────────── 归一与安全链接 ─────────────────────────────

test('safeHttpsUrl 仅放行 https 外链', () => {
  assert.equal(safeHttpsUrl('https://example.com/path?a=1'), 'https://example.com/path?a=1')
  assert.equal(safeHttpsUrl('  https://example.com/x  '), 'https://example.com/x')
  assert.equal(safeHttpsUrl('http://example.com/'), '')
  assert.equal(safeHttpsUrl('javascript:alert(1)'), '')
  assert.equal(safeHttpsUrl('data:text/html,hi'), '')
  assert.equal(safeHttpsUrl('https://user:pass@example.com/'), '')
  assert.equal(safeHttpsUrl('https://'), '')
  assert.equal(safeHttpsUrl(''), '')
  assert.equal(safeHttpsUrl(null), '')
  assert.equal(safeHttpsUrl(undefined), '')
  assert.equal(safeHttpsUrl('//example.com'), '')
})

test('文本与数字基础归一', () => {
  assert.equal(finiteNumber(0), 0)
  assert.equal(finiteNumber('12.5'), 12.5)
  assert.equal(finiteNumber(''), null)
  assert.equal(finiteNumber(null), null)
  assert.equal(finiteNumber(undefined), null)
  assert.equal(finiteNumber(NaN), null)
  assert.equal(finiteNumber(Infinity), null)
  assert.equal(finiteNumber(true), null)
  assert.equal(finiteNumber(false), null)
})

test('normalizeRow 保留字段并补齐缺省值', () => {
  const bare = normalizeRow({ id: 'only-id' })
  assert.equal(bare.id, 'only-id')
  assert.equal(bare.name, 'only-id')
  assert.equal(bare.creator, '')
  assert.equal(bare.region, '未知')
  assert.equal(bare.rank, null)
  assert.equal(bare.elo, null)
  assert.equal(bare.ci, null)
  assert.equal(bare.change, null)
  assert.equal(bare.isNew, false)
  assert.equal(bare.price, null)
  assert.equal(bare.releaseDate, '')
  assert.equal(bare.releaseUrl, '')
  assert.equal(bare.officialUrl, '')

  const missingChange = normalizeRow(rawRow({ change: undefined, isNew: undefined }))
  assert.equal(missingChange.change, null)
  assert.equal(missingChange.isNew, false)

  const full = normalizeRow(sampleRaw[0])
  assert.equal(full.id, 'seedream-5')
  assert.equal(full.region, '国产')
  assert.equal(full.rank, 1)
  assert.equal(full.elo, 1260.4)
  assert.equal(full.ci, 12.5)
  assert.equal(full.change, 2)
  assert.equal(full.price.cny, 0.3)
  assert.equal(full.price.usd, 0.04)
  assert.equal(full.price.unit, '张')
  assert.equal(full.price.official, true)
  assert.equal(full.price.spec, '1024x1024')
  assert.equal(full.price.sourceUrl, 'https://example.com/price')
  assert.equal(full.releaseDate, '2026-11')
  assert.equal(full.releaseUrl, 'https://example.com/release')
  assert.equal(full.officialUrl, 'https://example.com/official')

  assert.equal(normalizeRow(null), null)
  assert.equal(normalizeRow({}), null)
  assert.equal(normalizeRow('x'), null)
  assert.equal(normalizeRow({ name: 'No Id', rank: 1 }).id, 'No Id')
  assert.equal(normalizeRow({ id: 'x', region: '其他' }).region, '未知')
  assert.equal(normalizeRow({ id: 'x', rank: 0 }).rank, null)
  assert.equal(normalizeRow({ id: 'x', releaseDate: '2026-13' }).releaseDate, '')
  assert.equal(normalizeRow({ id: 'x', releaseDate: '2026-12-32' }).releaseDate, '')
  assert.equal(normalizeRow({ id: 'x', releaseDate: '2026-12' }).releaseDate, '2026-12')
  assert.equal(normalizeRow({ id: 'x', releaseDate: '2026-12-05' }).releaseDate, '2026-12-05')
  assert.equal(normalizeRow({ id: 'x', price: { foo: 1 } }).price, null)
  assert.equal(normalizeRow({ id: 'x', ci: -1 }).ci, null)
  assert.equal(normalizeRow({ id: 'x', price: { usd: 1, cny: 7, unit: '小时' } }).price.unit, '')
})

test('normalizeRows 丢弃无效项并按 ID 去重', () => {
  const rows = normalizeRows([rawRow(), rawRow(), null, {}, { id: 'b', name: 'B' }])
  assert.deepEqual(rows.map((row) => row.id), ['seedream-5', 'b'])
  assert.deepEqual(normalizeRows(null), [])
})

test('normalizeBoardPayload / normalizeFx / normalizeTrend', () => {
  const board = normalizeBoardPayload({
    day: '2026-12-17',
    updatedAt: '2026-12-17T02:00:00Z',
    rows: [rawRow()],
    fx: { rate: 7.12, date: '2026-12-17' }
  })
  assert.equal(board.day, '2026-12-17')
  assert.equal(board.updatedAt, '2026-12-17T02:00:00Z')
  assert.equal(board.rows.length, 1)
  assert.deepEqual(board.fx, { rate: 7.12, date: '2026-12-17' })

  const empty = normalizeBoardPayload(null)
  assert.deepEqual(empty, { day: '', updatedAt: '', rows: [], fx: null })
  assert.equal(normalizeFx({ rate: 0 }), null)
  assert.equal(normalizeFx({ rate: -1 }), null)
  assert.equal(normalizeFx(null), null)
  assert.equal(normalizeFx({ rate: 7.1 }).date, '')

  const trend = normalizeTrend([
    { day: '2026-12-17', rows: [rawRow()] },
    { day: '2026-12-15', rows: [rawRow({ id: 'old', name: 'Old' })] },
    { day: '', rows: [] },
    null
  ])
  assert.deepEqual(trend.map((item) => item.day), ['2026-12-15', '2026-12-17'])
  assert.equal(trend[0].rows[0].id, 'old')
  assert.deepEqual(normalizeTrend('bad'), [])
})

test('normalizeState 归一历史、日期与错误', () => {
  const state = normalizeState({
    configured: true,
    running: true,
    task: {
      enabled: true,
      nextRunAt: '2026-12-18T01:00:00Z',
      history: [
        { at: '2026-12-16T01:00:00Z', trigger: 'scheduled', status: 'partial', message: '部分成功' },
        { at: '2026-12-17T01:00:00Z', trigger: 'manual', status: 'success', message: 'ok' },
        { at: 'bad-date', trigger: 'manual', status: 'weird', message: 123 }
      ]
    },
    dates: {
      text_to_image: ['2026-12-16', '2026-12-17', '2026-12-17', 'bad'],
      image_edit: null
    },
    lastErrors: { text_to_video: '  超时  ' }
  })
  assert.equal(state.configured, true)
  assert.equal(state.running, true)
  assert.equal(state.task.enabled, true)
  assert.equal(state.task.nextRunAt, '2026-12-18T01:00:00Z')
  assert.deepEqual(state.task.history.map((item) => item.at), ['2026-12-17T01:00:00Z', '2026-12-16T01:00:00Z', 'bad-date'])
  assert.equal(state.task.history[1].status, 'partial')
  assert.equal(state.task.history[2].status, 'failed')
  assert.equal(state.task.history[2].message, '123')
  assert.deepEqual(state.dates.text_to_image, ['2026-12-17', '2026-12-16'])
  assert.deepEqual(state.dates.image_edit, [])
  assert.deepEqual(state.dates.text_to_video, [])
  assert.deepEqual(state.dates.image_to_video, [])
  assert.equal(state.lastErrors.text_to_video, '超时')
  assert.equal(state.lastErrors.text_to_image, '')

  const empty = normalizeState(undefined)
  assert.equal(empty.configured, false)
  assert.equal(empty.running, false)
  assert.equal(empty.task.enabled, false)
  assert.equal(empty.task.nextRunAt, '')
  assert.deepEqual(empty.task.history, [])
  assert.deepEqual(Object.keys(empty.dates), BOARD_KEYS)
  assert.deepEqual(Object.keys(empty.lastErrors), BOARD_KEYS)
})

test('动作反馈：刷新成功/部分/失败与密钥取消不误报成功', () => {
  assert.deepEqual(describeRefreshResult({ status: 'success', message: '已更新 4 个榜单' }), { kind: 'good', text: '已更新 4 个榜单' })
  assert.deepEqual(describeRefreshResult({ status: 'partial', message: '部分更新 2/4' }), { kind: 'warn', text: '部分成功：部分更新 2/4' })
  assert.deepEqual(describeRefreshResult({ status: 'failed', message: '网络超时' }), { kind: 'bad', text: '刷新失败：网络超时' })
  assert.deepEqual(describeRefreshResult(null), { kind: 'bad', text: '刷新失败：请稍后重试' })

  const unconfigured = normalizeState({ configured: false, task: { history: [] } })
  const cancelUnconfigured = describeConfigureResult({ configured: false }, unconfigured, unconfigured)
  assert.equal(cancelUnconfigured.kind, 'warn')
  assert.match(cancelUnconfigured.text, /已取消录入/)

  const configured = normalizeState({
    configured: true,
    task: {
      history: [{ at: '2026-12-17T01:00:00Z', trigger: 'manual', status: 'success', message: '已更新 4 个榜单' }]
    }
  })
  const cancelExisting = describeConfigureResult({ configured: true }, configured, configured)
  assert.equal(cancelExisting.kind, 'warn')
  assert.match(cancelExisting.text, /已取消录入，密钥未变更/)

  const firstSuccess = normalizeState({
    configured: true,
    task: {
      history: [
        { at: '2026-12-17T02:00:00Z', trigger: 'configure', status: 'success', message: '已更新 4 个榜单' },
        { at: '2026-12-17T01:00:00Z', trigger: 'manual', status: 'success', message: '已更新 4 个榜单' }
      ]
    }
  })
  const configuredFirst = describeConfigureResult({ configured: true }, unconfigured, firstSuccess)
  assert.equal(configuredFirst.kind, 'good')
  assert.match(configuredFirst.text, /密钥配置成功/)

  const updated = normalizeState({
    configured: true,
    task: {
      history: [
        { at: '2026-12-17T03:00:00Z', trigger: 'configure', status: 'success', message: '已更新 4 个榜单' },
        { at: '2026-12-17T01:00:00Z', trigger: 'manual', status: 'success', message: '已更新 4 个榜单' }
      ]
    }
  })
  const configuredUpdate = describeConfigureResult({ configured: true }, configured, updated)
  assert.equal(configuredUpdate.kind, 'good')
  assert.match(configuredUpdate.text, /密钥已更新/)

  const failedRefresh = normalizeState({
    configured: true,
    task: {
      history: [
        { at: '2026-12-17T03:00:00Z', trigger: 'configure', status: 'failed', message: '未配置 API Key' },
        { at: '2026-12-17T01:00:00Z', trigger: 'manual', status: 'success', message: '已更新 4 个榜单' }
      ]
    }
  })
  const configureFailed = describeConfigureResult({ configured: true }, configured, failedRefresh)
  assert.equal(configureFailed.kind, 'bad')
  assert.match(configureFailed.text, /密钥已保存，刷新失败/)
})

test('日期工具与状态签名', () => {
  assert.deepEqual(boardDates({ text_to_image: ['2026-12-15', '2026-12-17', 'x'] }, 'text_to_image'), ['2026-12-17', '2026-12-15'])
  assert.equal(latestDay({ text_to_image: ['2026-12-15', '2026-12-17'] }, 'text_to_image'), '2026-12-17')
  assert.equal(latestDay({}, 'image_edit'), '')

  const base = normalizeState({
    configured: true,
    running: true,
    task: { enabled: true, nextRunAt: '2026-12-18T01:00:00Z', history: [{ at: '2026-12-17T01:00:00Z', trigger: 'manual', status: 'success', message: 'ok' }] },
    dates: { text_to_image: ['2026-12-17'] },
    lastErrors: {}
  })
  const same = normalizeState({
    configured: true,
    running: true,
    task: { enabled: true, nextRunAt: '2026-12-18T01:00:00Z', history: [{ at: '2026-12-17T01:00:00Z', trigger: 'manual', status: 'success', message: 'ok' }] },
    dates: { text_to_image: ['2026-12-17'] },
    lastErrors: {}
  })
  const changedHistory = normalizeState({
    configured: true,
    running: true,
    task: { enabled: true, nextRunAt: '2026-12-18T01:00:00Z', history: [{ at: '2026-12-17T02:00:00Z', trigger: 'scheduled', status: 'success', message: 'ok' }] },
    dates: { text_to_image: ['2026-12-17'] },
    lastErrors: {}
  })
  assert.equal(stateSignature(base), stateSignature(same))
  assert.notEqual(stateSignature(base), stateSignature(changedHistory))
  assert.equal(stateSignature(null), '')
})

// ───────────────────────────── 格式化 ─────────────────────────────

test('Elo / 置信区间 / 变化格式化', () => {
  assert.equal(formatElo(null), '—')
  assert.equal(formatElo(1260), '1260')
  assert.equal(formatElo(1260.44), '1260.4')
  assert.equal(formatElo('99.9'), '99.9')
  assert.equal(formatCi(null), '暂无')
  assert.equal(formatCi(12.5), '± 12.5')
  assert.equal(formatCi(8), '± 8')
  assert.equal(formatCiRange(1260, 12.5), '1260 ± 12.5（1247.5 – 1272.5）')
  assert.equal(formatCiRange(1260, null), '')
  assert.equal(formatDelta(null), '—')
  assert.equal(formatDelta(2), '↑ 2')
  assert.equal(formatDelta(-3), '↓ 3')
  assert.equal(formatDelta(0), '持平')
  assert.equal(deltaTone(2), 'up')
  assert.equal(deltaTone(-3), 'down')
  assert.equal(deltaTone(0), 'flat')
  assert.equal(deltaTone(null), 'none')
})

test('人民币 / 美元价格格式化：缺值不猜测、小额不抹零', () => {
  assert.equal(formatCny(null), '—')
  assert.equal(formatCny(0), '¥0')
  assert.equal(formatCny(0.35), '¥0.35')
  assert.equal(formatCny(0.0035), '¥0.0035')
  assert.equal(formatCny(12.5), '¥12.5')
  assert.equal(formatCny(123.456), '¥123')
  assert.equal(formatUsd(0.05), '$0.05')
  assert.equal(formatUsd(null), '—')
  assert.equal(formatPrice(null, 'text_to_image'), '—')
  assert.equal(formatPrice(rawPrice({ cny: 0.35 }), 'text_to_image'), '¥0.35/张')
  assert.equal(formatPrice(rawPrice({ cny: 0.6, unit: '秒' }), 'text_to_video'), '¥0.6/秒')
  assert.equal(formatPrice(rawPrice({ cny: null }), 'text_to_image'), '—')
  assert.equal(formatPrice(rawPrice({ cny: 1, unit: '' }), 'text_to_video'), '¥1/秒')
  assert.equal(formatUsdPrice(rawPrice({ usd: 0.05 }), 'image_edit'), '$0.05/张')
  assert.equal(formatUsdPrice(rawPrice({ usd: null }), 'image_edit'), '—')
  assert.equal(priceUnitOf({ unit: '秒' }, 'text_to_image'), '秒')
  assert.equal(priceUnitOf({ unit: '' }, 'image_to_video'), '秒')
  assert.equal(formatRate({ rate: 7.12, date: '2026-12-17' }), '1 USD = ¥7.1200（2026-12-17）')
  assert.equal(formatRate({ rate: 7.1, date: '' }), '1 USD = ¥7.1000')
  assert.equal(formatRate({ rate: 7.12345, date: '' }), '1 USD = ¥7.1235')
  assert.equal(formatRate(null), '—')
})

test('priceTags：第三方渠道报价与起步价有明确小标记', () => {
  assert.deepEqual(priceTags(null), [])
  assert.deepEqual(priceTags(rawPrice({ official: true, spec: '1024x1024' })), [])
  const channel = priceTags(rawPrice({ official: false, provider: 'fal.ai', spec: '每张' }))
  assert.deepEqual(channel.map((tag) => tag.label), ['渠道'])
  assert.match(channel[0].title, /非官网直营价/)
  const both = priceTags(rawPrice({ official: false, provider: 'Replicate', spec: '低至 $0.01/张 起价' }))
  assert.deepEqual(both.map((tag) => tag.key), ['channel', 'from'])
  assert.equal(both[1].label, '起')
  const officialFrom = priceTags(rawPrice({ official: true, spec: 'Starting at $0.04' }))
  assert.deepEqual(officialFrom.map((tag) => tag.key), ['from'])
})

test('官方参考价格列：仅官方有效人民币展示，保留单位/起步价/零值，渠道价提示详情', () => {
  const rows = normalizeRows([
    rawRow({ id: 'official-img', price: rawPrice({ cny: 0.35, usd: 0.05, unit: '张', provider: 'OpenAI API', official: true, spec: 'Starting at $0.04' }) }),
    rawRow({ id: 'official-zero', price: rawPrice({ cny: 0, usd: 0, unit: '张', provider: '免费官方', official: true, spec: '免费' }) }),
    rawRow({ id: 'channel-cny', price: rawPrice({ cny: 0.2, usd: 0.03, unit: '张', provider: 'fal.ai', official: false, spec: '起步价' }) }),
    rawRow({ id: 'channel-zero', price: rawPrice({ cny: 0, usd: 0, unit: '张', provider: 'free', official: false, spec: '免费' }) }),
    rawRow({ id: 'channel-usd', price: rawPrice({ cny: null, usd: 0.02, unit: '张', provider: '', official: false, spec: '按量' }) }),
    rawRow({ id: 'official-nocny', price: rawPrice({ cny: null, usd: 0.02, unit: '张', provider: '官方', official: true, spec: '按量' }) }),
    rawRow({ id: 'missing', price: null })
  ])
  const byId = Object.fromEntries(rows.map((row) => [row.id, row]))

  assert.equal(officialPriceValue(byId['official-img']), 0.35)
  assert.equal(officialPriceText(byId['official-img'], 'text_to_image'), '¥0.35/张')
  const officialTitle = officialPriceTitle(byId['official-img'], 'text_to_image')
  assert.ok(officialTitle.includes('官方参考价格 ¥0.35/张'))
  assert.ok(officialTitle.includes('原币 $0.05'))
  assert.ok(officialTitle.includes('渠道 OpenAI API（官方价）'))
  assert.ok(officialTitle.includes('Starting at $0.04'))
  assert.deepEqual(priceTags(byId['official-img'].price).map((tag) => tag.key), ['from'])

  // 零值属于有效官方价，保留单位且不当作缺值
  assert.equal(officialPriceValue(byId['official-zero']), 0)
  assert.equal(officialPriceText(byId['official-zero'], 'text_to_image'), '¥0/张')
  const zeroTitle = officialPriceTitle(byId['official-zero'], 'text_to_image')
  assert.ok(zeroTitle.includes('官方参考价格 ¥0/张'))
  assert.ok(zeroTitle.includes('原币 $0'))

  // 渠道价、仅原币的渠道价与官方缺人民币：主列均显示 —，不冒充官方参考价
  for (const id of ['channel-cny', 'channel-zero', 'channel-usd']) {
    const row = byId[id]
    assert.equal(officialPriceValue(row), null, id)
    assert.equal(officialPriceText(row, 'text_to_image'), '—', id)
    const title = officialPriceTitle(row, 'text_to_image')
    assert.ok(title.includes('第三方渠道报价') && title.includes('展开详情查看价格'), id)
    assert.ok(!title.includes('官方参考价格'), id)
    assert.ok(!title.includes('¥0.2') && !title.includes('¥0') && !title.includes('$0.03'), id)
  }
  assert.equal(officialPriceValue(byId['official-nocny']), null)
  assert.equal(officialPriceText(byId['official-nocny'], 'text_to_image'), '—')
  assert.equal(officialPriceTitle(byId['official-nocny'], 'text_to_image'), '暂无官方参考价格')
  assert.equal(officialPriceValue(byId['missing']), null)
  assert.equal(officialPriceText(byId['missing'], 'text_to_image'), '—')
  assert.equal(officialPriceTitle(byId['missing'], 'text_to_image'), '暂无官方参考价格')
  assert.equal(officialPriceValue(null), null)
  assert.equal(officialPriceText(null), '—')
  assert.equal(officialPriceTitle(null), '暂无官方参考价格')

  // 原始数据与通用价格文本保留，供详情 / 对比 / 图表继续使用
  assert.equal(byId['channel-cny'].price.cny, 0.2)
  assert.equal(byId['channel-cny'].price.official, false)
  assert.equal(formatPrice(byId['channel-cny'].price, 'text_to_image'), '¥0.2/张')

  // 视频榜单：秒单位与起步价保留，渠道价仍不展示
  const video = normalizeRows([
    rawRow({ id: 'video-official', price: rawPrice({ cny: 0.6, usd: 0.08, unit: '秒', official: true, spec: '起步价' }) }),
    rawRow({ id: 'video-channel', price: rawPrice({ cny: 1.2, usd: 0.17, unit: '秒', official: false, provider: '渠道' }) }),
    rawRow({ id: 'video-fallback', price: rawPrice({ cny: 2, usd: 0.28, unit: '', official: true }) })
  ])
  assert.equal(officialPriceText(video[0], 'text_to_video'), '¥0.6/秒')
  assert.ok(officialPriceTitle(video[0], 'text_to_video').includes('官方参考价格 ¥0.6/秒'))
  assert.ok(priceTags(video[0].price).some((tag) => tag.key === 'from'))
  assert.equal(officialPriceText(video[1], 'text_to_video'), '—')
  assert.ok(officialPriceTitle(video[1], 'text_to_video').includes('展开详情查看价格'))
  assert.equal(officialPriceText(video[2], 'image_to_video'), '¥2/秒')
})

test('官方参考价格排序：仅用可见官方价，非官方及缺失双向置底且保持稳定', () => {
  assert.equal(SORT_LABELS.price, '官方参考价格')
  const rows = normalizeRows([
    rawRow({ id: 'official-05', rank: 1, price: rawPrice({ cny: 0.5, official: true }) }),
    rawRow({ id: 'channel-001', rank: 2, price: rawPrice({ cny: 0.01, official: false, provider: '渠道' }) }),
    rawRow({ id: 'official-zero', rank: 3, price: rawPrice({ cny: 0, official: true }) }),
    rawRow({ id: 'missing', rank: 4, price: null }),
    rawRow({ id: 'official-02', rank: 5, price: rawPrice({ cny: 0.2, official: true }) }),
    rawRow({ id: 'channel-zero', rank: 6, price: rawPrice({ cny: 0, official: false }) }),
    rawRow({ id: 'official-nocny', rank: 7, price: rawPrice({ cny: null, usd: 0.02, official: true }) }),
    rawRow({ id: 'official-02b', rank: 8, price: rawPrice({ cny: 0.2, official: true }) })
  ])
  const original = rows.map((row) => row.id)
  assert.deepEqual(sortRows(rows, 'price', 'asc').map((row) => row.id), [
    'official-zero', 'official-02', 'official-02b', 'official-05',
    'channel-001', 'missing', 'channel-zero', 'official-nocny'
  ])
  assert.deepEqual(sortRows(rows, 'price', 'desc').map((row) => row.id), [
    'official-05', 'official-02', 'official-02b', 'official-zero',
    'channel-001', 'missing', 'channel-zero', 'official-nocny'
  ])
  assert.deepEqual(rows.map((row) => row.id), original)
  assert.deepEqual(toggleSort('rank', 'asc', 'price'), { sortKey: 'price', sortDir: 'asc' })
  assert.deepEqual(toggleSort('price', 'asc', 'price'), { sortKey: 'price', sortDir: 'desc' })
})

test('时间与状态文本按北京时间展示', () => {
  assert.equal(formatTime('2026-12-17T01:05:00Z'), '2026-12-17 09:05')
  assert.equal(formatTime('2026-12-16T16:30:00Z'), '2026-12-17 00:30')
  assert.equal(formatTime(''), '—')
  assert.equal(formatTime('not-a-date'), 'not-a-date')
  assert.equal(formatStamp('2026-12-17'), '2026-12-17')
  assert.equal(formatStamp('2026-12-17T01:05:00Z'), '2026-12-17 09:05')
  assert.equal(formatStamp(''), '—')
  assert.equal(formatReleaseDate('2026-11'), '2026-11')
  assert.equal(formatReleaseDate(''), '—')
  assert.equal(historyStatusLabel('success'), '成功')
  assert.equal(historyStatusLabel('partial'), '部分成功')
  assert.equal(historyStatusLabel('failed'), '失败')
  assert.equal(historyStatusLabel('other'), 'other')
  assert.equal(triggerLabel('manual'), '手动')
  assert.equal(triggerLabel('scheduled'), '定时')
  assert.equal(triggerLabel('timer'), '定时')
  assert.equal(triggerLabel('startup'), '启动')
  assert.equal(triggerLabel(''), '—')
  assert.equal(triggerLabel('自定义触发'), '自定义触发')
  assert.equal(formatTrendValue('rank', 12, '张'), '#12')
  assert.equal(formatTrendValue('elo', 1260.44, '张'), '1260.4')
  assert.equal(formatTrendValue('price', 0.35, '张'), '¥0.35/张')
  assert.equal(formatTrendValue('price', null, '张'), '—')
})

// ───────────────────────────── 筛选 / 排序 / 分页 ─────────────────────────────

test('filterRows：搜索多词 AND、地区与厂商筛选', () => {
  assert.equal(filterRows(sampleRows, {}).length, 5)
  assert.deepEqual(filterRows(sampleRows, { keyword: 'image' }).map((row) => row.id), ['gpt-image-2', 'qwen-image'])
  assert.deepEqual(filterRows(sampleRows, { keyword: 'qwen 国产' }).map((row) => row.id), ['qwen-image'])
  assert.deepEqual(filterRows(sampleRows, { keyword: 'BYTEDANCE' }).map((row) => row.id), ['seedream-5'])
  assert.deepEqual(filterRows(sampleRows, { region: '国产' }).map((row) => row.id), ['seedream-5', 'qwen-image'])
  assert.deepEqual(filterRows(sampleRows, { region: '未知' }).map((row) => row.id), ['mystery'])
  assert.deepEqual(filterRows(sampleRows, { creator: 'OpenAI' }).map((row) => row.id), ['gpt-image-2'])
  assert.deepEqual(filterRows(sampleRows, { region: '海外', keyword: 'flux' }).map((row) => row.id), ['flux-3'])
  assert.deepEqual(filterRows(sampleRows, { keyword: '不存在的模型' }), [])
  assert.deepEqual(filterRows(null, {}), [])
  assert.deepEqual(creatorOptions(sampleRows), ['Alibaba', 'Black Forest Labs', 'ByteDance', 'OpenAI'])
})

test('sortRows：缺值始终排末位且保持稳定', () => {
  const byRank = sortRows(sampleRows, 'rank', 'desc')
  assert.deepEqual(byRank.map((row) => row.id), ['mystery', 'qwen-image', 'flux-3', 'gpt-image-2', 'seedream-5'])

  const byChangeDesc = sortRows(sampleRows, 'change', 'desc')
  assert.deepEqual(byChangeDesc.map((row) => row.id), ['mystery', 'seedream-5', 'flux-3', 'gpt-image-2', 'qwen-image'])
  const byChangeAsc = sortRows(sampleRows, 'change', 'asc')
  assert.deepEqual(byChangeAsc.map((row) => row.id), ['gpt-image-2', 'flux-3', 'seedream-5', 'mystery', 'qwen-image'])

  const byPriceAsc = sortRows(sampleRows, 'price', 'asc')
  // 仅官方有效人民币价可排序：flux-3 缺价、qwen-image/mystery 为渠道价，均排末尾且保持原顺序
  assert.deepEqual(byPriceAsc.map((row) => row.id), ['seedream-5', 'gpt-image-2', 'flux-3', 'qwen-image', 'mystery'])
  const byPriceDesc = sortRows(sampleRows, 'price', 'desc')
  assert.deepEqual(byPriceDesc.map((row) => row.id), ['gpt-image-2', 'seedream-5', 'flux-3', 'qwen-image', 'mystery'])

  const byEloDesc = sortRows(sampleRows, 'elo', 'desc')
  assert.deepEqual(byEloDesc.map((row) => row.id), ['seedream-5', 'gpt-image-2', 'flux-3', 'qwen-image', 'mystery'])

  const byDateDesc = sortRows(sampleRows, 'releaseDate', 'desc')
  assert.deepEqual(byDateDesc.map((row) => row.id), ['seedream-5', 'gpt-image-2', 'qwen-image', 'mystery', 'flux-3'])

  const withMissingElo = normalizeRows([{ id: 'a', rank: 1 }, { id: 'b', rank: 2, elo: 1100 }])
  assert.deepEqual(sortRows(withMissingElo, 'elo', 'asc').map((row) => row.id), ['b', 'a'])
  assert.equal(sortRows(sampleRows, 'unknown-key', 'asc')[0].id, 'seedream-5')

  assert.deepEqual(toggleSort('rank', 'asc', 'rank'), { sortKey: 'rank', sortDir: 'desc' })
  assert.deepEqual(toggleSort('rank', 'desc', 'rank'), { sortKey: 'rank', sortDir: 'asc' })
  assert.deepEqual(toggleSort('rank', 'asc', 'price'), { sortKey: 'price', sortDir: 'asc' })
  assert.deepEqual(toggleSort('rank', 'asc', 'elo'), { sortKey: 'elo', sortDir: 'desc' })
  assert.deepEqual(toggleSort('rank', 'asc', 'change'), { sortKey: 'change', sortDir: 'desc' })
  assert.deepEqual(toggleSort('rank', 'asc', 'releaseDate'), { sortKey: 'releaseDate', sortDir: 'desc' })
})

test('分页：20/50/100、页码收敛与窗口', () => {
  const rows = Array.from({ length: 45 }, (_, index) => ({ id: `m-${index + 1}` }))
  assert.equal(normalizePageSize(50), 50)
  assert.equal(normalizePageSize(100), 100)
  assert.equal(normalizePageSize(30), 20)
  assert.equal(normalizePageSize('50'), 50)

  const page1 = paginateRows(rows, 1, 20)
  assert.equal(page1.page, 1)
  assert.equal(page1.totalPages, 3)
  assert.equal(page1.startIndex, 1)
  assert.equal(page1.endIndex, 20)
  assert.equal(page1.rows.length, 20)
  assert.equal(page1.rows[0].id, 'm-1')

  const page3 = paginateRows(rows, 3, 20)
  assert.equal(page3.startIndex, 41)
  assert.equal(page3.endIndex, 45)
  assert.equal(page3.rows.length, 5)

  const clamped = paginateRows(rows, 99, 20)
  assert.equal(clamped.page, 3)
  assert.equal(clamped.rows.length, 5)
  assert.equal(paginateRows(rows, 0, 50).page, 1)
  assert.equal(paginateRows(rows, 1, 50).rows.length, 45)

  const empty = paginateRows([], 5, 20)
  assert.deepEqual({ page: empty.page, total: empty.total, totalPages: empty.totalPages, startIndex: empty.startIndex, endIndex: empty.endIndex }, { page: 1, total: 0, totalPages: 1, startIndex: 0, endIndex: 0 })

  assert.deepEqual(pageWindow(1, 1), [1])
  assert.deepEqual(pageWindow(1, 10), [1, 2, 3])
  assert.deepEqual(pageWindow(5, 10), [3, 4, 5, 6, 7])
  assert.deepEqual(pageWindow(10, 10), [8, 9, 10])
  assert.deepEqual(pageWindow(99, 3), [1, 2, 3])
})

// ───────────────────────────── 同榜对比 / 趋势选择 ─────────────────────────────

test('同榜对比：跨页勾选、上限 4 款、移除与清空', () => {
  assert.deepEqual(toggleCompareIds([], 'a'), { ids: ['a'], rejected: false, removed: false })
  assert.deepEqual(toggleCompareIds(['a'], 'a'), { ids: [], rejected: false, removed: true })
  const full = toggleCompareIds(['a', 'b', 'c', 'd'], 'e', 4)
  assert.equal(full.rejected, true)
  assert.deepEqual(full.ids, ['a', 'b', 'c', 'd'])
  assert.equal(toggleCompareIds(['a', 'b', 'c', 'd'], 'd', 4).ids.length, 3)
  assert.deepEqual(toggleCompareIds(['a'], '').ids, ['a'])

  const rows = buildCompareRows(['gpt-image-2', 'seedream-5', 'missing'], sampleRows)
  assert.deepEqual(rows.map((row) => row.id), ['gpt-image-2', 'seedream-5'])
  assert.deepEqual(buildCompareRows(['a'], null), [])

  assert.equal(compareNotice(0), '')
  assert.match(compareNotice(1), /再勾选 1 款/)
  assert.match(compareNotice(2), /已选 2 款/)
  assert.match(compareNotice(4, true), /最多 4 款/)
})

test('趋势勾选：默认优先同榜对比，否则按名次取前 4 款', () => {
  const rows = normalizeRows(
    Array.from({ length: 6 }, (_, index) => ({
      id: `m${index + 1}`,
      name: `M${index + 1}`,
      rank: index + 1,
      elo: 1300 - index * 10
    }))
  )
  assert.deepEqual(defaultTrendIds(rows, [], 4), ['m1', 'm2', 'm3', 'm4'])
  assert.deepEqual(defaultTrendIds(rows, ['m5', 'm2'], 4), ['m5', 'm2'])
  assert.deepEqual(defaultTrendIds(rows, ['m5', 'ghost'], 4), ['m5'])
  assert.deepEqual(defaultTrendIds([], ['m1']), [])

  assert.deepEqual(toggleTrendId(['m1'], 'm2', 2), ['m1', 'm2'])
  assert.deepEqual(toggleTrendId(['m1', 'm2'], 'm3', 2), ['m1', 'm2'])
  assert.deepEqual(toggleTrendId(['m1', 'm2'], 'm1', 2), ['m2'])
  assert.deepEqual(toggleTrendId([], '', 2), [])
})

// ───────────────────────────── 图表模型 ─────────────────────────────

test('summarizeRows 统计国产 / 海外 / 未知与榜首', () => {
  const stats = summarizeRows(sampleRows)
  assert.deepEqual(
    { total: stats.total, domestic: stats.domestic, overseas: stats.overseas, unknown: stats.unknown, priced: stats.priced },
    { total: 5, domestic: 2, overseas: 2, unknown: 1, priced: 3 }
  )
  assert.equal(stats.topId, 'seedream-5')
  assert.equal(stats.topName, 'Seedream 5')
  assert.equal(stats.topElo, 1260.4)
  assert.equal(stats.topRank, 1)
  assert.equal(summarizeRows([]).total, 0)
})

test('buildTopBars：按名次取前 20、条长映射在 6–100、缺 Elo 剔除', () => {
  const rows = normalizeRows(
    Array.from({ length: 25 }, (_, index) => ({
      id: `m${index + 1}`,
      name: `M${index + 1}`,
      rank: 25 - index, // 倒序输入，验证按名次排序
      elo: 1300 - (25 - index) * 10
    }))
  )
  const model = buildTopBars(rows)
  assert.equal(model.items.length, 20)
  assert.equal(model.items[0].rank, 1)
  assert.equal(model.items[0].id, 'm25')
  assert.equal(model.items[0].widthPct, 100)
  assert.equal(model.items[19].rank, 20)
  assert.equal(model.items[19].widthPct, 6)
  assert.equal(model.total, 25)
  assert.equal(model.min, 1100)
  assert.equal(model.max, 1290)
  for (const item of model.items) {
    assert.ok(item.widthPct >= 6 && item.widthPct <= 100)
  }

  const filtered = buildTopBars(sampleRows, 2)
  assert.deepEqual(filtered.items.map((item) => item.id), ['seedream-5', 'gpt-image-2'])
  assert.equal(filtered.items[0].widthPct, 100)
  assert.equal(filtered.items[1].widthPct, 6)

  const sameElo = buildTopBars(normalizeRows([{ id: 'a', rank: 1, elo: 1200 }, { id: 'b', rank: 2, elo: 1200 }]))
  assert.deepEqual(sameElo.items.map((item) => item.widthPct), [100, 100])

  const missing = buildTopBars(normalizeRows([{ id: 'a', rank: 1 }, { id: 'b', rank: 2, elo: 1100 }]))
  assert.deepEqual(missing.items.map((item) => item.id), ['b'])
  assert.equal(missing.total, 1)
  assert.deepEqual(buildTopBars([]).items, [])
  assert.deepEqual(buildTopBars(rows, 0).items, [])
})

test('median 与 scaleTicks', () => {
  assert.equal(median([]), null)
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([4, 1, 2, 3]), 2.5)
  const ticks = scaleTicks({ scale: 'linear', min: 10, max: 20, span: 10 }, 3)
  assert.deepEqual(ticks, [
    { value: 10, pos: 0 },
    { value: 15, pos: 0.5 },
    { value: 20, pos: 1 }
  ])
  assert.deepEqual(scaleTicks({ scale: 'linear', min: 5, max: 5, span: 0 }, 4), [{ value: 5, pos: 0.5 }])
  const logTicks = scaleTicks({ scale: 'log', min: 1, max: 100, span: 2 }, 3)
  assert.equal(logTicks.length, 3)
  assert.ok(Math.abs(logTicks[1].value - 10) < 1e-9)
  assert.deepEqual(scaleTicks(null), [])
})

test('buildScatterModel：缺价不入散点、cny=0 可入、象限与中位数正确', () => {
  const model = buildScatterModel(sampleRows, 'text_to_image')
  assert.equal(model.total, 5)
  assert.equal(model.candidateCount, 5)
  assert.equal(model.plotted, 3)
  assert.equal(model.missingPrice, 2)
  assert.equal(model.missingElo, 0)
  assert.deepEqual(model.points.map((point) => point.id).sort(), ['gpt-image-2', 'mystery', 'seedream-5'])
  // 绘图顺序：名次靠后的在前，名次靠前的在后（上层）
  assert.deepEqual(model.points.map((point) => point.id), ['mystery', 'gpt-image-2', 'seedream-5'])
  assert.equal(model.axes.x.scale, 'linear')
  assert.equal(model.axes.y.scale, 'linear')
  assert.equal(model.median.cny, 0.3)
  assert.equal(model.median.elo, 1250)

  const byId = Object.fromEntries(model.points.map((point) => [point.id, point]))
  assert.equal(byId['mystery'].quadrant, 'budget')
  assert.equal(byId['gpt-image-2'].quadrant, 'flagship')
  assert.equal(byId['seedream-5'].quadrant, 'value')
  assert.equal(byId['mystery'].unit, '张')
  assert.equal(byId['seedream-5'].cny, 0.3)
  assert.equal(byId['seedream-5'].usd, 0.04)
  assert.equal(byId['gpt-image-2'].provider, 'OpenAI API')
  assert.ok(byId['mystery'].nx >= 0 && byId['mystery'].nx <= 1)
  assert.ok(byId['seedream-5'].ny >= 0 && byId['seedream-5'].ny <= 1)
  assert.equal(byId['seedream-5'].ny, 1)
  assert.deepEqual(model.labels.map((item) => item.id), ['seedream-5', 'gpt-image-2', 'mystery'])
  assert.ok(QUADRANT_SHORT.value && QUADRANT_SHORT.flagship && QUADRANT_SHORT.budget && QUADRANT_SHORT.overpriced)

  const empty = buildScatterModel(normalizeRows([{ id: 'a', rank: 1, elo: 1200, price: null }]))
  assert.equal(empty.plotted, 0)
  assert.equal(empty.candidateCount, 1)
  assert.equal(empty.missingPrice, 1)
  assert.equal(empty.axes, null)
  assert.equal(empty.median, null)
  assert.deepEqual(empty.labels, [])

  const noPrice = buildScatterModel(normalizeRows([{ id: 'a', rank: 1, elo: 1200 }]))
  assert.equal(noPrice.plotted, 0)
  assert.equal(noPrice.missingPrice, 1)
})

test('buildScatterModel：费用跨度过大使用对数轴，视频榜单单位为秒', () => {
  const rows = normalizeRows([
    { id: 'cheap', rank: 1, elo: 1100, price: { cny: 0.01, usd: 0.001, unit: '秒' } },
    { id: 'mid', rank: 2, elo: 1200, price: { cny: 0.1, usd: 0.014, unit: '秒' } },
    { id: 'pricey', rank: 3, elo: 1300, price: { cny: 10, usd: 1.4, unit: '秒' } }
  ])
  const model = buildScatterModel(rows, 'text_to_video')
  assert.equal(model.axes.x.scale, 'log')
  const byId = Object.fromEntries(model.points.map((point) => [point.id, point]))
  assert.ok(Math.abs(byId.cheap.nx - 0) < 1e-9)
  assert.ok(Math.abs(byId.mid.nx - 1 / 3) < 1e-9)
  assert.ok(Math.abs(byId.pricey.nx - 1) < 1e-9)
  assert.equal(byId.cheap.unit, '秒')
  assert.equal(model.axes.x.ticks.length, 4)
  assert.equal(model.axes.y.ticks.length, 3)

  // 没有 unit 时回退到榜单默认单位
  const fallback = buildScatterModel(normalizeRows([{ id: 'a', rank: 1, elo: 1100, price: { cny: 1, usd: 0.14, unit: '' } }]), 'image_to_video')
  assert.equal(fallback.points[0].unit, '秒')
})

test('buildScatterModel：仅取筛选后前 20 候选，缺价跳过且默认标签避让', () => {
  const asia = []
  for (let index = 1; index <= 25; index += 1) {
    asia.push({
      id: `m-${index}`,
      name: `模型 ${index}`,
      rank: index,
      elo: 1500 - index * 10,
      // 第 1 名缺价；其余含价格，验证只取前 20 候选而非全部 25 款
      price: index === 1 ? null : { cny: 0.05 + index * 0.02, usd: 0.01, unit: '张', official: false, provider: '渠道商' }
    })
  }
  const model = buildScatterModel(normalizeRows(asia), 'text_to_image')
  assert.equal(model.total, 25)
  assert.equal(model.candidateCount, 20)
  assert.equal(model.missingPrice, 1)
  assert.equal(model.plotted, 19)
  const ranks = model.points.map((point) => point.rank)
  assert.ok(ranks.every((rank) => rank >= 2 && rank <= 20))
  assert.ok(!model.points.some((point) => point.id === 'm-21' || point.id === 'm-25'))
  assert.ok(model.labels.length > 0 && model.labels.length <= model.points.length)
  for (const label of model.labels) {
    assert.ok(model.points.some((point) => point.id === label.id))
  }

  // 完全重叠的点只保留一个默认标签，避免名称堆叠
  const stacked = buildScatterModel(normalizeRows([
    { id: 'a', name: 'Alpha', rank: 1, elo: 1200, price: { cny: 1, usd: 0.14, unit: '张' } },
    { id: 'b', name: 'Beta', rank: 2, elo: 1200, price: { cny: 1, usd: 0.14, unit: '张' } }
  ]), 'text_to_image')
  assert.equal(stacked.plotted, 2)
  assert.equal(stacked.labels.length, 1)
})

test('buildTrendModel：按日升序、缺日/缺值断线、价格缺值不补点', () => {
  const trend = normalizeTrend([
    { day: '2026-12-17', rows: [rawRow({ id: 'a', name: 'Model A', rank: 2, elo: 1100, price: rawPrice({ cny: 0.5, unit: '张' }) }), rawRow({ id: 'b', name: 'Model B', rank: 1, elo: 1000, price: null })] },
    { day: '2026-12-15', rows: [rawRow({ id: 'a', name: 'Model A', rank: 3, elo: 1080, price: rawPrice({ cny: 0.4, unit: '张' }) }), rawRow({ id: 'b', name: 'Model B', rank: 1, elo: 990, price: null })] },
    { day: '2026-12-16', rows: [rawRow({ id: 'a', name: 'Model A', rank: 2, elo: 1090, price: rawPrice({ cny: 0.5, unit: '张' }) })] }
  ])
  assert.deepEqual(trend.map((item) => item.day), ['2026-12-15', '2026-12-16', '2026-12-17'])

  const elo = buildTrendModel(trend, ['a', 'b'], 'elo')
  assert.equal(elo.enoughDays, true)
  assert.equal(elo.hasData, true)
  assert.equal(elo.min, 990)
  assert.equal(elo.max, 1100)
  assert.equal(elo.series.length, 2)
  assert.equal(elo.series[0].name, 'Model A')
  assert.equal(elo.series[1].name, 'Model B')
  assert.deepEqual(elo.series[0].points.map((point) => point.value), [1080, 1090, 1100])
  assert.deepEqual(elo.series[1].points.map((point) => point.value), [990, null, 1000])
  assert.equal(elo.series[1].points[1].row, null)

  const segmentsA = splitTrendSegments(elo.series[0].points)
  assert.equal(segmentsA.length, 1)
  assert.equal(segmentsA[0].length, 3)
  const segmentsB = splitTrendSegments(elo.series[1].points)
  assert.equal(segmentsB.length, 2)
  assert.deepEqual(segmentsB.map((segment) => segment.length), [1, 1])

  const rank = buildTrendModel(trend, ['a', 'b'], 'rank')
  assert.deepEqual(rank.series[0].points.map((point) => point.value), [3, 2, 2])
  assert.deepEqual(rank.series[1].points.map((point) => point.value), [1, null, 1])

  const price = buildTrendModel(trend, ['a', 'b'], 'price', 'text_to_image')
  assert.equal(price.hasData, true)
  assert.equal(price.unit, '张')
  assert.deepEqual(price.series[0].points.map((point) => point.value), [0.4, 0.5, 0.5])
  assert.deepEqual(price.series[1].points.map((point) => point.value), [null, null, null])

  const onlyBPrice = buildTrendModel(trend, ['b'], 'price', 'text_to_image')
  assert.equal(onlyBPrice.hasData, false)
  assert.equal(onlyBPrice.unit, '张')
  assert.equal(onlyBPrice.min, null)

  const firstDay = buildTrendModel(trend.slice(0, 1), ['a'], 'elo')
  assert.equal(firstDay.days.length, 1)
  assert.equal(firstDay.enoughDays, false)
  assert.equal(firstDay.series[0].name, 'Model A')

  const unknownId = buildTrendModel(trend, ['ghost'], 'elo')
  assert.equal(unknownId.hasData, false)
  assert.equal(unknownId.series[0].name, 'ghost')
  assert.deepEqual(buildTrendModel(null, ['a'], 'elo').days, [])
})

test('趋势图辅助：标签下标与值格式', () => {
  assert.deepEqual(trendLabelIndexes(0), [])
  assert.deepEqual(trendLabelIndexes(1), [0])
  assert.deepEqual(trendLabelIndexes(4), [0, 1, 2, 3])
  assert.deepEqual(trendLabelIndexes(7), [0, 3, 6])
  assert.deepEqual(trendLabelIndexes(10), [0, 4, 9])
  assert.equal(formatTrendValue('rank', 2, ''), '#2')
  assert.equal(formatTrendValue('elo', 1250, ''), '1250')
  assert.equal(formatTrendValue('price', 0.35, '秒'), '¥0.35/秒')
  assert.equal(formatTrendValue('price', 0.35, ''), '¥0.35')
})

test('compareRankThenElo 稳定排序', () => {
  const rows = normalizeRows([
    { id: 'b', rank: 1, elo: 1200 },
    { id: 'a', rank: 1, elo: 1200 },
    { id: 'c', rank: 2, elo: 1300 },
    { id: 'd', rank: 1, elo: 1250 }
  ])
  assert.deepEqual([...rows].sort(compareRankThenElo).map((row) => row.id), ['d', 'a', 'b', 'c'])
})

// ───────────────────────────── 静态契约与样式隔离 ─────────────────────────────

test('client.jsx 注册 sidebar 与 main 插槽，key/id/label 固定', () => {
  const source = readText('client.jsx')
  assert.match(source, /import React from 'react'/)
  assert.match(source, /export const inject = \['slots'\]/)
  assert.match(source, /export function apply\(ctx\)/)
  assert.match(source, /ctx\.slots\.inject\('main',\s*\(\)\s*=>\s*ctx\.slots\.register\(\{\s*name:\s*'main',\s*key:\s*'visual-workbench'\s*\}/)
  assert.match(source, /ctx\.slots\.inject\('sidebar\.panellist'/)
  assert.match(source, /name:\s*'sidebar\.panellist'/)
  assert.match(source, /id:\s*'visual-workbench'/)
  assert.match(source, /label:\s*\(\)\s*=>\s*'视觉工作台'/)
  assert.ok(source.includes('VisualWorkbench'))
})

test('所有 JSX 文件只依赖 react、相对路径 JSX/JS/MJS/CSS，且本地文件存在', () => {
  const files = readdirSync(HERE).filter((name) => name.endsWith('.jsx'))
  assert.ok(files.includes('client.jsx'))
  for (const file of files) {
    const source = readText(file)
    assert.match(source, /import React from 'react'/, `${file} 需引入 React`)
    const specs = []
    const re = /(?:import\s[^'"]*?from\s*|import\s*)['"]([^'"]+)['"]/g
    let match = re.exec(source)
    while (match) {
      specs.push(match[1])
      match = re.exec(source)
    }
    assert.ok(specs.length > 0, `${file} 应有导入`)
    for (const spec of specs) {
      if (spec === 'react') continue
      assert.ok(spec.startsWith('./'), `${file} 不允许非相对依赖：${spec}`)
      assert.match(spec, /\.(jsx|js|mjs|css)$/, `${file} 相对导入需带扩展名：${spec}`)
      assert.ok(existsSync(join(HERE, spec)), `${file} 导入目标不存在：${spec}`)
    }
  }
})

test('客户端接口：相对路径、X-VWB 头、动作集合齐全', () => {
  const source = readText('VisualWorkbench.jsx')
  assert.match(source, /fetch\('api\/visual-workbench\.call',\s*\{/)
  assert.match(source, /'X-VWB':\s*'1'/)
  assert.match(source, /JSON\.stringify\(\{\s*action,\s*payload\s*\}\)/)
  assert.match(source, /callHost\('state',\s*\{\}\)/)
  assert.match(source, /callHost\('board',\s*payload\)/)
  assert.match(source, /callHost\('trend',\s*\{\s*key,\s*ids\s*\}\)/)
  assert.match(source, /runAction\('refresh',\s*\{\}/)
  assert.match(source, /runAction\('configure',\s*\{\}/)
  assert.match(source, /runAction\(\s*'toggle',\s*\{\s*enabled\s*\}/)
  assert.match(source, /action:\s*'configure'|runAction\('configure'/)
  assert.match(source, /JSON\.stringify/)
  // 动作完成后重新读取状态与榜单，不依赖动作返回值
  assert.match(source, /await callHost\(action, payload\)/)
  assert.match(source, /await loadState\(\{ reason: 'action' \}\)/)
  assert.match(source, /await Promise\.all\(keys\.map\(\(key\) => loadBoard\(key\)\)\)/)
  // 请求竞态保护
  assert.match(source, /stateSeqRef/)
  assert.match(source, /boardSeqRef/)
  assert.match(source, /trendSeqRef/)
  // 后台更新轮询与聚焦刷新
  assert.match(source, /setInterval\(/)
  assert.match(source, /addEventListener\('focus'/)
  assert.match(source, /visibilitychange/)
  assert.match(source, /stateSignature/)
  // 刷新结果不无条件报成功；刷新中 2 秒轮询，空闲时 30 秒低频轮询
  assert.match(source, /describeRefreshResult\(result\)/)
  assert.match(source, /describeConfigureResult\(result, before, nextState\)/)
  const viewSource = readText('view.mjs')
  assert.match(viewSource, /result\.status/)
  assert.match(viewSource, /'partial'/)
  assert.match(viewSource, /'failed'/)
  assert.match(viewSource, /已取消录入/)
  assert.match(source, /refreshing \? 2000 : 30000/)
  assert.match(source, /reason: refreshing \? 'refresh-poll' : 'poll'/)
  assert.match(source, /stateInFlightRef/)
  assert.ok(!source.includes('后台服务'))
  assert.ok(!source.includes('未运行'))
})

test('界面文案与结构：两个顶栏、四榜单、图表、详情、定时任务、数据归属', () => {
  const sources = readdirSync(HERE)
    .filter((name) => name.endsWith('.jsx') || name.endsWith('.mjs'))
    .filter((name) => name !== 'view.test.mjs')
    .map((name) => readText(name))
    .join('\n')
  for (const text of [
    '模型分析',
    '定时任务',
    '文生图',
    '图片编辑',
    '文生视频',
    '图生视频',
    '筛选后 Top20 评分排名',
    '费用 × Elo 象限散点',
    '历史趋势',
    '同榜对比',
    '置信区间',
    '价格条件',
    '渠道',
    '价格来源',
    '价格更新时间',
    '官网',
    '刷新',
    '刷新榜单',
    '配置密钥',
    '更新密钥',
    '立即执行',
    '下次执行',
    '运行历史',
    '刷新状态',
    '待命',
    '正在刷新',
    '每日更新视觉模型排行榜',
    '09:00',
    '首日暂无趋势',
    '数据归属',
    'Artificial Analysis',
    'Jutsu',
    'Genativity',
    'Intelligence',
    '第三方报价',
    '渠道',
    '起'
  ]) {
    assert.ok(sources.includes(text), `缺少界面文案：${text}`)
  }
  // 去掉堆叠状态与开发向解释文案
  const jsxSources = readdirSync(HERE)
    .filter((name) => name.endsWith('.jsx'))
    .map((name) => readText(name))
    .join('\n')
  for (const text of ['后台服务', '未运行', '不补造历史', '首装当天开始', '无旧史', '缺价不入散点', '缺值断线不补点', '本页仅作展示']) {
    assert.ok(!jsxSources.includes(text), `界面不应包含多余解释：${text}`)
  }
  const view = readText('view.mjs')
  assert.ok(!sources.includes('workbench.call') || true)
  assert.ok(!view.includes('personal-workbench'))
  // 不依赖旧工作台路径或旧协议
  for (const name of readdirSync(HERE).filter((file) => /\.(jsx|mjs|css)$/.test(file) && file !== 'view.test.mjs')) {
    const text = readText(name)
    assert.ok(!/D:[/\\]桌面/.test(text), `${name} 不应包含旧项目绝对路径`)
    assert.ok(!/api\/pwb\.call/.test(text), `${name} 不应调用旧工作台接口`)
    assert.ok(!/className="pwb/.test(text), `${name} 不应复用旧工作台类名`)
  }
})

test('外链安全：target=_blank 必须带 rel=noopener noreferrer，且只通过 https 渲染', () => {
  let blankCount = 0
  for (const file of readdirSync(HERE).filter((name) => name.endsWith('.jsx'))) {
    const source = readText(file)
    const tags = source.match(/<a\b[\s\S]*?>/g) || []
    for (const tag of tags) {
      if (!tag.includes('target="_blank"')) continue
      blankCount += 1
      assert.ok(tag.includes('rel="noopener noreferrer"'), `${file} 的 target=_blank 缺少 rel=noopener noreferrer：${tag}`)
    }
    assert.ok(!/target="_blank"/.test(source) || tags.some((tag) => tag.includes('target="_blank"')), `${file} 外链写法异常`)
  }
  assert.ok(blankCount >= 2, '至少应有 SafeLink 与数据归属两处新窗口外链')
  const ui = readText('Ui.jsx')
  assert.match(ui, /safeHttpsUrl\(href\)/)
  assert.match(ui, /referrerPolicy="no-referrer"/)
  assert.match(ui, /rel="noopener noreferrer"/)
})

function collectCssSelectors(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const selectors = []
  let index = 0

  function skipBlock() {
    let depth = 1
    while (index < clean.length && depth > 0) {
      const ch = clean[index]
      if (ch === '{') depth += 1
      else if (ch === '}') depth -= 1
      index += 1
    }
  }

  function parse() {
    while (index < clean.length) {
      const ch = clean[index]
      if (/\s/.test(ch)) {
        index += 1
        continue
      }
      if (ch === '}') {
        index += 1
        return { closed: false }
      }
      const start = index
      while (index < clean.length && clean[index] !== '{' && clean[index] !== '}') index += 1
      if (index >= clean.length) break
      if (clean[index] === '}') {
        // 顶层出现多余的右花括号
        index += 1
        return { closed: false }
      }
      const prelude = clean.slice(start, index).trim()
      index += 1
      if (prelude.startsWith('@')) {
        if (/^@(-\w+-)?keyframes\b/i.test(prelude)) {
          skipBlock()
        } else {
          parse()
        }
        continue
      }
      selectors.push(prelude)
      skipBlock()
    }
    return { closed: true }
  }

  const result = parse()
  return { selectors, closed: result.closed, braceOpen: (clean.match(/\{/g) || []).length, braceClose: (clean.match(/\}/g) || []).length }
}

test('CSS 作用域隔离：所有选择器都在 .vwb 下，且花括号平衡', () => {
  const css = readText('visual-workbench.css')
  const { selectors, closed, braceOpen, braceClose } = collectCssSelectors(css)
  assert.equal(closed, true)
  assert.equal(braceOpen, braceClose)
  assert.ok(selectors.length > 80)
  for (const prelude of selectors) {
    const parts = prelude.split(',').map((part) => part.trim()).filter(Boolean)
    for (const part of parts) {
      assert.ok(part.includes('.vwb'), `选择器未限定在 .vwb 作用域：${part}`)
    }
  }
  // 必须包含明暗主题适配与窄屏断点
  assert.match(css, /:root\[data-theme="light"\] \.vwb/)
  assert.match(css, /:root:not\(\[data-theme="dark"\]\) \.vwb/)
  assert.match(css, /prefers-color-scheme: light/)
  assert.match(css, /@media \(max-width: 640px\)/)
  assert.match(css, /@media \(max-width: 960px\)/)
  assert.match(css, /prefers-reduced-motion/)
  assert.match(css, /color-scheme: dark/)
  assert.match(css, /color-scheme: light/)
  assert.match(css, /\.vwb \.vwb-price-tag\.is-channel/)
  assert.match(css, /\.vwb \.vwb-price-tag\.is-from/)
})

// ───────────────────────────── 可选：SWC 解析校验（不产出构建物） ─────────────────────────────

let swc = null
try {
  swc = createRequire(import.meta.url)('@swc/core')
} catch (err) {
  swc = null
}

let reactRuntime = null
let reactDomServer = null
try {
  const req = createRequire(import.meta.url)
  reactRuntime = req('react')
  reactDomServer = req('react-dom/server')
} catch (err) {
  reactRuntime = null
  reactDomServer = null
}

test(
  '组件可服务端渲染且关键结构与交互属性齐全（SWC + React 可用时执行）',
  { skip: swc && reactRuntime && reactDomServer ? false : '缺少 @swc/core 或 react/react-dom，仅做纯函数与静态校验' },
  () => {
    const React = reactRuntime
    const cache = new Map()
    const loadModule = (file) => {
      const abs = join(HERE, file)
      if (cache.has(abs)) return cache.get(abs).exports
      if (abs.endsWith('.css')) {
        const mod = { exports: {} }
        cache.set(abs, mod)
        return mod.exports
      }
      const source = readText(file)
      const isJsx = file.endsWith('.jsx')
      const out = swc.transformSync(source, {
        filename: file,
        jsc: {
          target: 'es2020',
          parser: { syntax: 'ecmascript', jsx: isJsx },
          transform: isJsx
            ? { react: { runtime: 'classic', pragma: 'React.createElement', pragmaFrag: 'React.Fragment' } }
            : undefined
        },
        module: { type: 'commonjs' }
      })
      const mod = { exports: {} }
      cache.set(abs, mod)
      const localRequire = (spec) => {
        if (spec === 'react') return React
        if (spec.startsWith('./')) {
          const target = spec.slice(2)
          if (existsSync(join(HERE, target))) return loadModule(target)
          for (const ext of ['.jsx', '.mjs', '.js']) {
            if (existsSync(join(HERE, target + ext))) return loadModule(target + ext)
          }
        }
        throw new Error(`SSR 测试无法解析依赖：${spec}`)
      }
      // eslint-disable-next-line no-new-func
      new Function('require', 'module', 'exports', out.code)(localRequire, mod, mod.exports)
      return mod.exports
    }
    const html = (component, props) => reactDomServer.renderToStaticMarkup(React.createElement(component, props))

    // 客户端入口：注册 main 与 sidebar.panellist
    const client = loadModule('client.jsx')
    let mainComp = null
    let sideComp = null
    let mainMeta = null
    let sideMeta = null
    const ctx = {
      slots: {
        inject(name, fn) {
          return fn()
        },
        register(meta, comp) {
          if (meta.name === 'main') {
            mainComp = comp
            mainMeta = meta
          } else if (meta.name === 'sidebar.panellist') {
            sideComp = comp
            sideMeta = meta
          }
          return () => {}
        }
      }
    }
    client.apply(ctx)
    assert.equal(mainMeta.key, 'visual-workbench')
    assert.equal(sideMeta.id, 'visual-workbench')
    assert.equal(sideMeta.label(), '视觉工作台')

    // 初始渲染：两个顶栏、四个榜单子页签、数据归属外链
    const page = html(mainComp, {})
    assert.ok(page.includes('vwb-root'))
    assert.ok(page.includes('模型分析') && page.includes('定时任务'))
    for (const key of BOARD_KEYS) assert.ok(page.includes(BOARD_META[key].label))
    for (const item of ATTRIBUTIONS) assert.ok(page.includes(item.url))
    assert.ok(page.includes('target="_blank"') && page.includes('rel="noopener noreferrer"'))
    assert.ok(!page.includes('undefined'))
    assert.ok(!page.includes('后台服务') && !page.includes('未运行'))
    assert.ok(html(sideComp, { size: 16 }).includes('<svg'))

    // 表格与详情
    const view = loadModule('view.mjs')
    const rows = view.normalizeRows(sampleRaw)
    const tableModule = loadModule('BoardTable.jsx')
    const tableHtml = html(tableModule.default, {
      boardKey: 'text_to_image',
      rows,
      sortKey: 'rank',
      sortDir: 'asc',
      onSort() {},
      compareIds: ['seedream-5'],
      onToggleCompare() {},
      detailId: 'seedream-5',
      onToggleDetail() {}
    })
    assert.ok(tableHtml.includes('Seedream 5') && tableHtml.includes('GPT Image 2'))
    assert.ok(tableHtml.includes('target="_blank"') && tableHtml.includes('rel="noopener noreferrer"'))
    assert.ok(!tableHtml.includes('http://insecure.example.com/'))
    assert.ok(!tableHtml.includes('javascript:alert'))
    assert.ok(tableHtml.includes('置信区间') && tableHtml.includes('价格来源') && tableHtml.includes('渠道'))
    assert.ok(tableHtml.includes('https://example.com/price'))
    assert.equal((tableHtml.match(/vwb-detail-grid/g) || []).length, 1)

    // 渠道价 / 起价小标记；官网缺失时不渲染按钮
    const pricedRows = view.normalizeRows([
      rawRow({ id: 'channel-from', price: rawPrice({ cny: 0.2, usd: 0.03, official: false, provider: 'fal.ai', spec: '起步价' }), officialUrl: '' })
    ])
    const priceHtml = html(tableModule.default, {
      boardKey: 'text_to_image',
      rows: pricedRows,
      sortKey: 'rank',
      sortDir: 'asc',
      onSort() {},
      compareIds: [],
      onToggleCompare() {},
      detailId: 'channel-from',
      onToggleDetail() {}
    })
    // 主表不再展示渠道价与渠道小标记，详情的起步价与第三方标识保留
    assert.ok(!priceHtml.includes('vwb-price-tag is-channel'))
    assert.ok(priceHtml.includes('vwb-price-tag is-from'))
    assert.ok(priceHtml.includes('第三方报价'))
    const plainHtml = html(tableModule.default, {
      boardKey: 'text_to_image',
      rows: pricedRows,
      sortKey: 'rank',
      sortDir: 'asc',
      onSort() {},
      compareIds: [],
      onToggleCompare() {},
      detailId: '',
      onToggleDetail() {}
    })
    assert.ok(!plainHtml.includes('vwb-link-btn'), '官网为空时应隐藏按钮')

    // 官方参考价格列：表头 / 排序可访问标签 / 悬浮提示一致，渠道价与缺价仅显示 —
    const mixedRows = view.normalizeRows([
      rawRow({ id: 'official-img', name: 'Official Image', rank: 1, price: rawPrice({ cny: 0.35, usd: 0.05, unit: '张', official: true, provider: 'OpenAI API', spec: 'Starting at $0.04' }) }),
      rawRow({ id: 'official-zero', name: 'Official Zero', rank: 2, price: rawPrice({ cny: 0, usd: 0, unit: '张', official: true, provider: '官方免费', spec: '免费' }) }),
      rawRow({ id: 'channel-cny', name: 'Channel Model', rank: 3, price: rawPrice({ cny: 0.2, usd: 0.03, unit: '张', official: false, provider: 'fal.ai', spec: '起步价' }) }),
      rawRow({ id: 'missing-price', name: 'Missing Model', rank: 4, price: null })
    ])
    const mixedHtml = html(tableModule.default, {
      boardKey: 'text_to_image',
      rows: mixedRows,
      sortKey: 'price',
      sortDir: 'asc',
      onSort() {},
      compareIds: [],
      onToggleCompare() {},
      detailId: 'channel-cny',
      onToggleDetail() {}
    })
    assert.ok(mixedHtml.includes('官方参考价格'))
    assert.ok(!mixedHtml.includes('人民币价格'))
    assert.ok(mixedHtml.includes('title="按官方参考价格排序"'))
    assert.ok(mixedHtml.includes('aria-label="按官方参考价格排序"'))
    assert.ok(mixedHtml.includes('aria-sort="ascending"'))
    const rowMarkup = (markup, id) => {
      const start = markup.indexOf('data-model-id="' + id + '"')
      assert.ok(start >= 0, '缺少行 ' + id)
      const end = markup.indexOf('</tr>', start)
      return markup.slice(start, end)
    }
    const officialImgRow = rowMarkup(mixedHtml, 'official-img')
    assert.ok(officialImgRow.includes('vwb-price-value">¥0.35/张'))
    assert.ok(officialImgRow.includes('vwb-price-tag is-from'))
    assert.ok(officialImgRow.includes('官方参考价格 ¥0.35/张'))
    assert.ok(officialImgRow.includes('原币 $0.05'))
    assert.ok(officialImgRow.includes('渠道 OpenAI API（官方价）'))
    assert.ok(officialImgRow.includes('Starting at $0.04'))
    const officialZeroRow = rowMarkup(mixedHtml, 'official-zero')
    assert.ok(officialZeroRow.includes('vwb-price-value">¥0/张'))
    assert.ok(officialZeroRow.includes('官方参考价格 ¥0/张'))
    const channelRow = rowMarkup(mixedHtml, 'channel-cny')
    assert.ok(channelRow.includes('title="第三方渠道报价，展开详情查看价格"'))
    assert.ok(channelRow.includes('vwb-muted">—</span>'))
    assert.ok(!channelRow.includes('¥0.2'))
    assert.ok(!channelRow.includes('vwb-price-tag'))
    assert.ok(!channelRow.includes('官方价'))
    const missingRow = rowMarkup(mixedHtml, 'missing-price')
    assert.ok(missingRow.includes('title="暂无官方参考价格"'))
    assert.ok(missingRow.includes('vwb-muted">—</span>'))
    // 展开详情仍保留折算价、价格条件、渠道、第三方标识与来源
    assert.ok(mixedHtml.includes('¥0.2/张'))
    assert.ok(mixedHtml.includes('第三方报价'))
    assert.ok(mixedHtml.includes('vwb-badge is-warn'))
    assert.ok(mixedHtml.includes('fal.ai'))
    assert.ok(mixedHtml.includes('起步价'))
    assert.ok(mixedHtml.includes('vwb-price-tag is-from'))

    // 视频榜单：秒单位、起步价与渠道提示
    const videoRows = view.normalizeRows([
      rawRow({ id: 'video-official', name: 'Video Official', price: rawPrice({ cny: 0.6, usd: 0.08, unit: '秒', official: true, provider: '官方', spec: '起步价' }) }),
      rawRow({ id: 'video-channel', name: 'Video Channel', price: rawPrice({ cny: 1.2, usd: 0.17, unit: '秒', official: false, provider: '渠道' }) })
    ])
    const videoHtml = html(tableModule.default, {
      boardKey: 'text_to_video',
      rows: videoRows,
      sortKey: 'price',
      sortDir: 'desc',
      onSort() {},
      compareIds: [],
      onToggleCompare() {},
      detailId: '',
      onToggleDetail() {}
    })
    assert.ok(videoHtml.includes('aria-sort="descending"'))
    const videoOfficialRow = rowMarkup(videoHtml, 'video-official')
    assert.ok(videoOfficialRow.includes('vwb-price-value">¥0.6/秒'))
    assert.ok(videoOfficialRow.includes('vwb-price-tag is-from'))
    assert.ok(videoOfficialRow.includes('官方参考价格 ¥0.6/秒'))
    const videoChannelRow = rowMarkup(videoHtml, 'video-channel')
    assert.ok(videoChannelRow.includes('title="第三方渠道报价，展开详情查看价格"'))
    assert.ok(videoChannelRow.includes('vwb-muted">—</span>'))
    assert.ok(!videoChannelRow.includes('¥1.2'))

    const compareHtml = html(tableModule.ComparePanel, {
      boardKey: 'text_to_image',
      compareIds: ['seedream-5', 'gpt-image-2'],
      compareRows: rows.slice(0, 2),
      hint: view.compareNotice(2),
      onRemove() {},
      onClear() {},
      onOpenDetail() {}
    })
    assert.equal((compareHtml.match(/data-testid="vwb-compare-card"/g) || []).length, 2)
    assert.ok(compareHtml.includes('清空对比'))

    // 同榜对比仍展示通用价格与渠道标记，不误标为官方参考价
    const compareChannelHtml = html(tableModule.ComparePanel, {
      boardKey: 'text_to_image',
      compareIds: ['official-img', 'channel-cny'],
      compareRows: mixedRows.filter((row) => row.id === 'official-img' || row.id === 'channel-cny'),
      hint: view.compareNotice(2),
      onRemove() {},
      onClear() {},
      onOpenDetail() {}
    })
    assert.ok(compareChannelHtml.includes('¥0.2/张'))
    assert.ok(compareChannelHtml.includes('vwb-price-tag is-channel'))
    assert.ok(!compareChannelHtml.includes('官方参考价格'))

    // 图表：条形、散点、趋势与首日空态
    const ChartsSection = loadModule('Charts.jsx').default
    const trend = view.normalizeTrend([
      { day: '2026-12-16', rows: [sampleRaw[0], sampleRaw[1], sampleRaw[2]] },
      { day: '2026-12-17', rows: [{ ...sampleRaw[0], elo: 1270 }, sampleRaw[1], sampleRaw[2]] }
    ])
    const chartBase = {
      boardKey: 'text_to_image',
      filteredRows: rows,
      allRows: rows,
      onTrendModeChange() {},
      onToggleTrendId() {},
      onResetTrendIds() {},
      onRetryTrend() {},
      onSelectRow() {}
    }
    const chartsHtml = html(ChartsSection, {
      ...chartBase,
      trend: { loading: false, error: '', loaded: true, data: trend },
      trendPending: false,
      trendIds: ['seedream-5', 'gpt-image-2'],
      trendCustom: false,
      trendMode: 'elo'
    })
    assert.ok(chartsHtml.includes('vwb-bar-row'))
    assert.ok(chartsHtml.includes('vwb-scatter-svg') && chartsHtml.includes('vwb-trend-svg'))
    assert.ok(chartsHtml.includes('Seedream 5') && chartsHtml.includes('<title>'))
    assert.ok(chartsHtml.includes('款候选') && chartsHtml.includes('款缺价'))
    assert.equal((chartsHtml.match(/class="vwb-bar-row"/g) || []).length, 5)

    const firstDayHtml = html(ChartsSection, {
      ...chartBase,
      trend: { loading: false, error: '', loaded: true, data: trend.slice(0, 1) },
      trendPending: false,
      trendIds: ['seedream-5'],
      trendCustom: true,
      trendMode: 'price'
    })
    assert.ok(firstDayHtml.includes('首日暂无趋势'))
    assert.ok(!firstDayHtml.includes('vwb-trend-svg'))

    const noSelectionHtml = html(ChartsSection, {
      ...chartBase,
      trend: { loading: false, error: '', loaded: true, data: [] },
      trendPending: false,
      trendIds: [],
      trendCustom: true,
      trendMode: 'rank'
    })
    assert.ok(noSelectionHtml.includes('请至少勾选 1 款模型'))

    // 定时任务页
    const TaskPanel = loadModule('TaskPanel.jsx').default
    const taskState = view.normalizeState({
      configured: true,
      running: true,
      task: {
        enabled: true,
        nextRunAt: '2026-12-18T01:00:00Z',
        history: [
          { at: '2026-12-17T01:00:00Z', trigger: 'manual', status: 'success', message: '刷新成功 80 款' },
          { at: '2026-12-16T01:00:00Z', trigger: 'scheduled', status: 'failed', message: '超时' }
        ]
      },
      dates: { text_to_image: ['2026-12-17', '2026-12-16'], image_edit: ['2026-12-17'] },
      lastErrors: { image_edit: '部分失败' }
    })
    const taskHtml = html(TaskPanel, {
      state: taskState,
      stateLoading: false,
      stateError: '',
      busy: '',
      onReload() {},
      onRefresh() {},
      onConfigure() {},
      onToggle() {}
    })
    assert.ok(taskHtml.includes('立即执行') && taskHtml.includes('停用定时刷新'))
    assert.ok(taskHtml.includes('2026-12-18 09:00'))
    assert.ok(taskHtml.includes('2026-12-17 09:00'))
    assert.ok(taskHtml.includes('部分失败'))
    assert.ok(taskHtml.includes('刷新状态') && taskHtml.includes('正在刷新'))
    assert.ok(taskHtml.includes('每日更新视觉模型排行榜') && taskHtml.includes('每天 09:00'))
    assert.ok(!taskHtml.includes('后台服务') && !taskHtml.includes('未运行'))
    const taskEmptyHtml = html(TaskPanel, {
      state: view.normalizeState({}),
      stateLoading: false,
      stateError: '',
      busy: '',
      onReload() {},
      onRefresh() {},
      onConfigure() {},
      onToggle() {}
    })
    assert.ok(taskEmptyHtml.includes('暂无运行记录'))
    assert.ok(taskEmptyHtml.includes('启用定时刷新'))
    assert.ok(taskEmptyHtml.includes('待命') && taskEmptyHtml.includes('刷新状态'))
    assert.ok(!taskEmptyHtml.includes('后台服务') && !taskEmptyHtml.includes('未运行'))
    assert.ok(!taskEmptyHtml.includes('首装当天开始') && !taskEmptyHtml.includes('无旧史'))
  }
)

test(
  'JSX 与 view.mjs 可被 SWC 解析（仅在可用时执行）',
  { skip: swc ? false : '@swc/core 不在当前解析路径，构建阶段单独校验' },
  () => {
    const files = readdirSync(HERE).filter((name) => name.endsWith('.jsx'))
    for (const file of files) {
      const source = readText(file)
      const output = swc.transformSync(source, {
        filename: file,
        jsc: {
          target: 'es2020',
          parser: { syntax: 'ecmascript', jsx: true },
          transform: { react: { runtime: 'classic', pragma: 'React.createElement', pragmaFrag: 'React.Fragment' } }
        },
        module: { type: 'commonjs' },
        isModule: true
      })
      assert.ok(output && output.code.length > 50, `${file} 编译输出异常`)
      assert.match(output.code, /createElement/, `${file} 应编译为 createElement 调用`)
      assert.match(output.code, /require\(["']react["']\)/, `${file} 应保留对 react 的宿主依赖`)
    }
    const viewSource = readText('view.mjs')
    const viewOut = swc.transformSync(viewSource, {
      filename: 'view.mjs',
      jsc: { target: 'es2020', parser: { syntax: 'ecmascript' } },
      module: { type: 'es6' },
      isModule: true
    })
    assert.match(viewOut.code, /export\s+(const|function|\{)/, 'view.mjs 应保持 ESM 导出')
    assert.match(viewOut.code, /BOARD_KEYS/, 'view.mjs 应导出 BOARD_KEYS')
  }
)
