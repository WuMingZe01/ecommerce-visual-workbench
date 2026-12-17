/**
 * 视觉工作台 · 视图模型与纯函数（无 React / DOM / Node 依赖，浏览器与 Node 22 通用）。
 *
 * 约定：
 * - 缺失字段统一归一为 null 或空字符串，页面展示为「—」；
 * - 仅接受 https 外链，其它协议一律视为无效，避免脚本或明文链接进入页面；
 * - 缺值排序始终排在末尾，与升序 / 降序无关；
 * - 图表只消费传入的真实数据，缺价不入散点、缺值断线、不补造历史点。
 */

// ───────────────────────────── 常量 ─────────────────────────────

/** 榜单 key 固定为四项，后两项为 AA 有声版。 */
export const BOARD_KEYS = ['text_to_image', 'image_edit', 'text_to_video', 'image_to_video']

export const BOARD_META = {
  text_to_image: {
    key: 'text_to_image',
    label: '文生图',
    unit: '张',
    source: 'Artificial Analysis',
    hint: '根据文字描述生成图像，按人类盲测偏好 Elo 排名。'
  },
  image_edit: {
    key: 'image_edit',
    label: '图片编辑',
    unit: '张',
    source: 'Artificial Analysis',
    hint: '按文字指令修改已有图片，按人类盲测偏好 Elo 排名。'
  },
  text_to_video: {
    key: 'text_to_video',
    label: '文生视频',
    unit: '秒',
    source: 'Artificial Analysis',
    hint: '根据文字描述生成视频，按 Elo 排名。'
  },
  image_to_video: {
    key: 'image_to_video',
    label: '图生视频',
    unit: '秒',
    source: 'Artificial Analysis',
    hint: '以图片为参考生成视频，按 Elo 排名。'
  }
}

/** 顶栏只允许两个页签。 */
export const TOP_TABS = [
  { key: 'analysis', label: '模型分析' },
  { key: 'task', label: '定时任务' }
]

export const PAGE_SIZES = [20, 50, 100]
export const DEFAULT_PAGE_SIZE = 20
export const COMPARE_MIN = 2
export const COMPARE_MAX = 4
export const TREND_MAX = 4
export const TOP_BAR_LIMIT = 20
export const SCATTER_LABEL_LIMIT = 20
/** 散点图布局常量：渲染与标签避让共用同一套坐标，避免文字与圆点错位。 */
export const SCATTER_VIEW = { width: 660, height: 380, pad: { left: 58, right: 20, top: 20, bottom: 48 } }
export const DEFAULT_KEYWORD_DEBOUNCE_MS = 0

/** 数据归属来源；URL 全部为 https 根地址，页面仍会再经 safeHttpsUrl 校验。 */
export const ATTRIBUTIONS = [
  {
    key: 'aa',
    label: 'AA（Artificial Analysis）',
    url: 'https://artificialanalysis.ai/',
    note: '图像与视频模型榜单、Elo 与置信区间'
  },
  {
    key: 'jutsu',
    label: 'Jutsu（CC BY 4.0）',
    url: 'https://github.com/jutsuhq/ai-media-api-prices',
    note: '价格与渠道数据，CC BY 4.0'
  },
  {
    key: 'genativity',
    label: 'Genativity',
    url: 'https://github.com/genativity/genativity-opendata',
    note: '视频模型榜单数据'
  },
  {
    key: 'intelligence',
    label: 'Intelligence',
    url: 'https://intelligence.ai/',
    note: '图像模型榜单数据'
  }
]

export const SORT_KEYS = ['rank', 'change', 'name', 'creator', 'region', 'elo', 'price', 'releaseDate']

export const SORT_LABELS = {
  rank: '排名',
  change: '变化',
  name: '模型',
  creator: '厂商',
  region: '地区',
  elo: 'Elo',
  price: '官方参考价格',
  releaseDate: '发布日期'
}

/** 首次点击列头时使用的排序方向：排名升序，变化 / Elo / 日期降序，价格升序（低价在前）。 */
export const SORT_DEFAULT_DIR = {
  rank: 'asc',
  change: 'desc',
  name: 'asc',
  creator: 'asc',
  region: 'asc',
  elo: 'desc',
  price: 'asc',
  releaseDate: 'desc'
}

export const REGION_OPTIONS = [
  { value: 'all', label: '全部地区' },
  { value: '国产', label: '国产' },
  { value: '海外', label: '海外' },
  { value: '未知', label: '未知' }
]

export const TREND_METRICS = [
  { key: 'rank', label: '排名' },
  { key: 'elo', label: 'Elo' },
  { key: 'price', label: '价格' }
]

export const SERIES_COLORS = ['#2f7fc4', '#d97a2b', '#2f9e6b', '#8b5cf6', '#c2417a', '#0e7490']

export const QUADRANT_SHORT = {
  value: '高性价比',
  flagship: '旗舰性能',
  budget: '入门低价',
  overpriced: '高价低分'
}

export const QUADRANT_LABELS = {
  value: '高性价比（高 Elo · 低费用）',
  flagship: '旗舰性能（高 Elo · 高费用）',
  budget: '入门低价（低 Elo · 低费用）',
  overpriced: '高价低分（低 Elo · 高费用）'
}

const SORT_KEY_SET = new Set(SORT_KEYS)
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const MONTH_RE = /^\d{4}-\d{2}$/

// ───────────────────────────── 基础归一 ─────────────────────────────

/** 文本清洗：只接受字符串 / 数字，折叠空白并截断，其它类型返回空串。 */
export function cleanText(value, max = 300) {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  const text = String(value).replace(/\s+/g, ' ').trim()
  if (!text) return ''
  const limit = Number.isFinite(max) && max > 0 ? Math.trunc(max) : 300
  return text.length > limit ? text.slice(0, limit) : text
}

/** 有限数字：空串 / null / NaN / Infinity 一律返回 null。 */
export function finiteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : null
}

/** 仅放行 https 外链；拒绝 http、javascript:、data:、带账号密码等不安全地址。 */
export function safeHttpsUrl(value) {
  const raw = cleanText(value, 800)
  if (!raw) return ''
  if (!/^https:\/\//i.test(raw)) return ''
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'https:') return ''
    if (!parsed.hostname) return ''
    if (parsed.username || parsed.password) return ''
    return raw
  } catch (err) {
    return ''
  }
}

export function normalizeRegion(value) {
  const raw = cleanText(value, 20)
  if (raw === '国产' || raw === '海外' || raw === '未知') return raw
  return '未知'
}

function normalizeDateValue(value) {
  const raw = cleanText(value, 20)
  if (!raw) return ''
  const match = raw.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/)
  if (!match) return ''
  const month = Number(match[2])
  if (month < 1 || month > 12) return ''
  if (!match[3]) return `${match[1]}-${match[2]}`
  const day = Number(match[3])
  if (day < 1 || day > 31) return ''
  return `${match[1]}-${match[2]}-${match[3]}`
}

function normalizePrice(raw) {
  if (!raw || typeof raw !== 'object') return null
  const usd = finiteNumber(raw.usd)
  const cny = finiteNumber(raw.cny)
  if (usd === null && cny === null) return null
  const unit = raw.unit === '张' || raw.unit === '秒' ? raw.unit : ''
  return {
    cny,
    usd,
    unit,
    provider: cleanText(raw.provider, 120),
    official: raw.official === true,
    spec: cleanText(raw.spec, 240),
    sourceUrl: cleanText(raw.sourceUrl, 800),
    checkedAt: cleanText(raw.checkedAt, 60)
  }
}

/**
 * 单行归一：保留 Row 全部字段；缺省 change=null、isNew=false、price=null，空链接为 ''。
 * 返回 null 表示该条没有可用标识，直接丢弃。
 */
export function normalizeRow(raw) {
  if (!raw || typeof raw !== 'object') return null
  const slug = cleanText(raw.slug, 240)
  const id = cleanText(raw.id, 240) || slug || cleanText(raw.name, 240)
  if (!id) return null
  const name = cleanText(raw.name, 240) || id
  const rankNum = finiteNumber(raw.rank)
  const ciNum = finiteNumber(raw.ci)
  return {
    id,
    slug,
    name,
    creator: cleanText(raw.creator, 160),
    region: normalizeRegion(raw.region),
    rank: rankNum !== null && rankNum > 0 ? rankNum : null,
    elo: finiteNumber(raw.elo),
    ci: ciNum !== null && ciNum >= 0 ? ciNum : null,
    change: finiteNumber(raw.change),
    isNew: raw.isNew === true,
    price: normalizePrice(raw.price),
    releaseDate: normalizeDateValue(raw.releaseDate),
    releaseUrl: cleanText(raw.releaseUrl, 800),
    officialUrl: cleanText(raw.officialUrl, 800)
  }
}

export function normalizeRows(list) {
  if (!Array.isArray(list)) return []
  const out = []
  const seen = new Set()
  for (const item of list) {
    const row = normalizeRow(item)
    if (!row) continue
    // 同一榜单内 AA 模型 ID 唯一；重复条目只保留第一条，避免对比与趋势重复
    if (seen.has(row.id)) continue
    seen.add(row.id)
    out.push(row)
  }
  return out
}

export function normalizeFx(raw) {
  if (!raw || typeof raw !== 'object') return null
  const rate = finiteNumber(raw.rate)
  if (rate === null || rate <= 0) return null
  return { rate, date: cleanText(raw.date, 20) }
}

/** 榜单接口返回归一：即使后端返回空对象也给出安全结构，空榜即空 rows。 */
export function normalizeBoardPayload(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  return {
    day: cleanText(src.day, 20),
    updatedAt: cleanText(src.updatedAt, 60),
    rows: normalizeRows(src.rows),
    fx: normalizeFx(src.fx)
  }
}

/** 趋势接口返回归一：按 day 升序、rows 逐行归一；无效项丢弃。 */
export function normalizeTrend(raw) {
  if (!Array.isArray(raw)) return []
  const items = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const day = cleanText(item.day, 20)
    if (!day) continue
    items.push({ day, rows: normalizeRows(item.rows) })
  }
  items.sort((left, right) => left.day.localeCompare(right.day))
  return items
}

function timeValue(value) {
  const parsed = Date.parse(cleanText(value, 60))
  return Number.isFinite(parsed) ? parsed : 0
}

/** 状态接口返回归一：历史最新在前，dates 去重降序，四个榜单 key 始终齐全。 */
export function normalizeState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const taskSrc = src.task && typeof src.task === 'object' ? src.task : {}
  const history = []
  if (Array.isArray(taskSrc.history)) {
    for (const item of taskSrc.history) {
      if (!item || typeof item !== 'object') continue
      const status = item.status === 'success' || item.status === 'partial' || item.status === 'failed' ? item.status : 'failed'
      history.push({
        at: cleanText(item.at, 60),
        trigger: cleanText(item.trigger, 40),
        status,
        message: cleanText(item.message, 400)
      })
    }
  }
  history.sort((left, right) => timeValue(right.at) - timeValue(left.at))

  const dates = {}
  const srcDates = src.dates && typeof src.dates === 'object' ? src.dates : {}
  for (const key of BOARD_KEYS) {
    const list = Array.isArray(srcDates[key]) ? srcDates[key] : []
    const clean = []
    for (const day of list) {
      const text = cleanText(day, 20)
      if (DAY_RE.test(text) && !clean.includes(text)) clean.push(text)
    }
    clean.sort((left, right) => right.localeCompare(left))
    dates[key] = clean
  }

  const lastErrors = {}
  const srcErrors = src.lastErrors && typeof src.lastErrors === 'object' ? src.lastErrors : {}
  for (const key of BOARD_KEYS) lastErrors[key] = cleanText(srcErrors[key], 400)

  return {
    configured: src.configured === true,
    running: src.running === true,
    task: {
      enabled: taskSrc.enabled === true,
      nextRunAt: cleanText(taskSrc.nextRunAt, 60),
      history
    },
    dates,
    lastErrors
  }
}

/** 归一化后的状态签名：用于发现后台定时任务或其它窗口带来的更新。 */
export function stateSignature(state) {
  if (!state) return ''
  const dates = BOARD_KEYS.map((key) => {
    const list = state.dates && Array.isArray(state.dates[key]) ? state.dates[key] : []
    return `${key}:${list.join(',')}`
  }).join(';')
  const errors = BOARD_KEYS.map((key) => (state.lastErrors && state.lastErrors[key]) || '').join('|')
  const history = state.task && Array.isArray(state.task.history) ? state.task.history : []
  const head = history[0] ? [history[0].at, history[0].trigger, history[0].status, history[0].message].join('~') : ''
  return [
    state.configured ? '1' : '0',
    state.running ? '1' : '0',
    state.task && state.task.enabled ? '1' : '0',
    (state.task && state.task.nextRunAt) || '',
    dates,
    errors,
    history.length,
    head
  ].join('||')
}

export function boardDates(dates, key) {
  const list = dates && Array.isArray(dates[key]) ? dates[key] : []
  const clean = []
  for (const day of list) {
    const text = cleanText(day, 20)
    if (DAY_RE.test(text) && !clean.includes(text)) clean.push(text)
  }
  return clean.sort((left, right) => right.localeCompare(left))
}

export function latestDay(dates, key) {
  return boardDates(dates, key)[0] || ''
}

// ───────────────────────────── 格式化 ─────────────────────────────

function trimFixed(value, digits) {
  const text = Number(value).toFixed(digits)
  if (!text.includes('.')) return text
  return text.replace(/0+$/, '').replace(/\.$/, '')
}

/** Elo 与普通分值：整数直接显示，非整数保留一位小数。 */
export function formatElo(value) {
  const numeric = finiteNumber(value)
  if (numeric === null) return '—'
  const rounded = Math.round(numeric * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

export function formatCi(value) {
  const numeric = finiteNumber(value)
  if (numeric === null) return '暂无'
  return `± ${formatElo(numeric)}`
}

/** 置信区间文本：Elo ± ci 与上下界；无 ci 时返回空串由界面决定展示。 */
export function formatCiRange(elo, ci) {
  const center = finiteNumber(elo)
  const margin = finiteNumber(ci)
  if (center === null || margin === null) return ''
  return `${formatElo(center)} ± ${formatElo(margin)}（${formatElo(center - margin)} – ${formatElo(center + margin)}）`
}

/** 名次变化：上升（正数）带 ↑，下降（负数）带 ↓，0 为持平，缺省为 —。 */
export function formatDelta(change) {
  const numeric = finiteNumber(change)
  if (numeric === null) return '—'
  if (numeric > 0) return `↑ ${formatElo(numeric)}`
  if (numeric < 0) return `↓ ${formatElo(Math.abs(numeric))}`
  return '持平'
}

export function deltaTone(change) {
  const numeric = finiteNumber(change)
  if (numeric === null) return 'none'
  if (numeric > 0) return 'up'
  if (numeric < 0) return 'down'
  return 'flat'
}

/** 人民币金额：大额少小数、非零小额不抹成 0；缺值返回 —。入参须为已折算数值。 */
export function formatCny(value) {
  const numeric = finiteNumber(value)
  if (numeric === null) return '—'
  if (numeric === 0) return '¥0'
  const abs = Math.abs(numeric)
  let digits = 2
  let body = ''
  if (abs >= 100) digits = 0
  else if (abs >= 10) digits = 1
  if (abs >= 0.01) {
    body = trimFixed(abs, digits)
  } else {
    // 非零小额保留两位有效数字，避免把 0.0035 四舍五入成 0.004 或 0
    const significantDigits = Math.min(12, Math.max(2, Math.ceil(-Math.log10(abs)) + 1))
    body = trimFixed(abs, significantDigits)
  }
  return `${numeric < 0 ? '-¥' : '¥'}${body}`
}

/** 美元金额：与人民币相同的精度策略，前缀为 $。 */
export function formatUsd(value) {
  const text = formatCny(value)
  if (text === '—') return '—'
  return text.replace('¥', '$')
}

export function priceUnitOf(price, boardKey = '') {
  if (price && (price.unit === '张' || price.unit === '秒')) return price.unit
  return (BOARD_META[boardKey] && BOARD_META[boardKey].unit) || '张'
}

/** 人民币单价文本，例如 ¥0.35/张、¥1.2/秒；缺价返回 —。 */
export function formatPrice(price, boardKey = '') {
  if (!price || typeof price !== 'object') return '—'
  const cny = finiteNumber(price.cny)
  if (cny === null) return '—'
  return `${formatCny(cny)}/${priceUnitOf(price, boardKey)}`
}

/** 原币单价文本，例如 $0.05/张；缺值返回 —。 */
export function formatUsdPrice(price, boardKey = '') {
  if (!price || typeof price !== 'object') return '—'
  const usd = finiteNumber(price.usd)
  if (usd === null) return '—'
  return `${formatUsd(usd)}/${priceUnitOf(price, boardKey)}`
}

export function rowPriceText(row, boardKey = '') {
  if (!row || !row.price) return '—'
  return formatPrice(row.price, boardKey)
}

export function rowUsdText(row, boardKey = '') {
  if (!row || !row.price) return '—'
  return formatUsdPrice(row.price, boardKey)
}

/** 官方参考价格数值口径：仅 official === true 且人民币金额有效（含 0）时返回数值，否则 null。 */
export function officialPriceValue(row) {
  const price = row && row.price
  if (!price || price.official !== true) return null
  return finiteNumber(price.cny)
}

/** 官方参考价格文本：仅官方价且人民币金额有效（含 0）时展示，其它返回 —。 */
export function officialPriceText(row, boardKey = '') {
  if (officialPriceValue(row) === null) return '—'
  return formatPrice(row.price, boardKey)
}

/** 官方参考价格列悬浮提示：官方价保留原币/渠道/条件，渠道价提示到详情查看，缺失标注暂无。 */
export function officialPriceTitle(row, boardKey = '') {
  const price = row && row.price
  if (!price) return '暂无官方参考价格'
  if (officialPriceValue(row) !== null) {
    const usd = finiteNumber(price.usd)
    const provider = cleanText(price.provider, 120)
    const spec = cleanText(price.spec, 240)
    return [
      `官方参考价格 ${formatPrice(price, boardKey)}`,
      usd !== null ? `原币 ${formatUsd(usd)}` : '',
      provider ? `渠道 ${provider}（官方价）` : '',
      spec
    ]
      .filter(Boolean)
      .join(' · ')
  }
  const hasChannel =
    price.official !== true &&
    (finiteNumber(price.cny) !== null || finiteNumber(price.usd) !== null)
  if (hasChannel) return '第三方渠道报价，展开详情查看价格'
  return '暂无官方参考价格'
}

export function formatReleaseDate(value) {
  return normalizeDateValue(value) || '—'
}

function stateHistoryHead(state) {
  const head = state && state.task && Array.isArray(state.task.history) ? state.task.history[0] : null
  if (!head) return ''
  return [head.at, head.trigger, head.status, head.message].join('|')
}

/** 刷新动作反馈：只有 success 显示成功，partial / failed 按实际状态提示。 */
export function describeRefreshResult(result) {
  const status = result && typeof result.status === 'string' ? result.status : 'failed'
  const message = result && typeof result.message === 'string' ? result.message.trim() : ''
  if (status === 'success') return { kind: 'good', text: message || '刷新完成' }
  if (status === 'partial') return { kind: 'warn', text: `部分成功：${message || '部分榜单未更新'}` }
  return { kind: 'bad', text: `刷新失败：${message || '请稍后重试'}` }
}

/**
 * 密钥录入反馈：结合动作返回值、前后 configured 与运行历史判断。
 * 取消录入（配置未变且未产生 configure 运行记录）不显示成功。
 */
export function describeConfigureResult(result, before, after) {
  const wasConfigured = Boolean(before && before.configured)
  const nowConfigured = Boolean(after && after.configured)
  const accepted = Boolean(result && result.configured)
  const prevHead = stateHistoryHead(before)
  const nextHead = after && after.task && Array.isArray(after.task.history)
    ? after.task.history[0] || null
    : null
  const newConfigureRun = Boolean(nextHead && nextHead.trigger === 'configure' && stateHistoryHead(after) !== prevHead)
  if (newConfigureRun && nextHead && nextHead.status !== 'success') {
    const partial = nextHead.status === 'partial'
    return {
      kind: partial ? 'warn' : 'bad',
      text: `密钥已保存，${partial ? '部分刷新' : '刷新失败'}：${nextHead.message || '请查看运行历史'}`
    }
  }
  if (!accepted || !nowConfigured) {
    return { kind: 'warn', text: wasConfigured ? '未更改密钥' : '已取消录入，未配置密钥' }
  }
  if (!wasConfigured) return { kind: 'good', text: '密钥配置成功' }
  if (newConfigureRun) return { kind: 'good', text: '密钥已更新' }
  return { kind: 'warn', text: '已取消录入，密钥未变更' }
}

/** 北京时间 YYYY-MM-DD HH:mm；无法解析时原样返回文本。 */
export function formatTime(value) {
  const raw = cleanText(value, 60)
  if (!raw) return '—'
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return raw
  try {
    const parts = new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(date)
    const pick = (type) => {
      const found = parts.find((part) => part.type === type)
      return found ? found.value : ''
    }
    return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}`
  } catch (err) {
    const pad = (part) => String(part).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
  }
}

/** 只有日期时原样显示日期，带时间的按北京时间显示。 */
export function formatStamp(value) {
  const raw = cleanText(value, 60)
  if (!raw) return '—'
  if (DAY_RE.test(raw)) return raw
  return formatTime(raw)
}

export function formatRate(fx) {
  if (!fx) return '—'
  const rate = finiteNumber(fx.rate)
  if (rate === null || rate <= 0) return '—'
  const date = cleanText(fx.date, 20)
  return `1 USD = ¥${rate.toFixed(4)}${date ? `（${date}）` : ''}`
}

/** 价格附加标记：非官方报价标「渠道」，条件文本表示起步价时标「起」。 */
export function priceTags(price) {
  if (!price || typeof price !== 'object') return []
  const tags = []
  if (price.official !== true) {
    tags.push({
      key: 'channel',
      label: '渠道',
      title: price.provider ? `第三方渠道报价（${price.provider}），非官网直营价` : '第三方渠道报价，非官网直营价'
    })
  }
  const spec = cleanText(price.spec, 240)
  if (spec && /起价|起步|低至|starting|from|^起/i.test(spec)) {
    tags.push({ key: 'from', label: '起', title: `起步价条件：${spec}` })
  }
  return tags
}

export function formatDayLabel(day) {
  const raw = cleanText(day, 20)
  return raw || '最新'
}

export function formatDayShort(day) {
  const raw = cleanText(day, 20)
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (match) return `${match[2]}-${match[3]}`
  return raw
}

export function historyStatusLabel(status) {
  if (status === 'success') return '成功'
  if (status === 'partial') return '部分成功'
  if (status === 'failed') return '失败'
  return cleanText(status, 20) || '未知'
}

export function triggerLabel(trigger) {
  const raw = cleanText(trigger, 40)
  if (!raw) return '—'
  const lower = raw.toLowerCase()
  if (lower === 'manual') return '手动'
  if (lower === 'scheduled' || lower === 'schedule' || lower === 'timer' || lower === 'cron') return '定时'
  if (lower === 'startup') return '启动'
  if (lower === 'install' || lower === 'first') return '首次安装'
  if (lower === 'retry') return '重试'
  return raw
}

/** 趋势图数值文本：排名带 #，Elo 格式化，价格带单位。 */
export function formatTrendValue(metric, value, unit = '') {
  const numeric = finiteNumber(value)
  if (numeric === null) return '—'
  if (metric === 'rank') return `#${formatElo(numeric)}`
  if (metric === 'elo') return formatElo(numeric)
  if (metric === 'price') return unit ? `${formatCny(numeric)}/${unit}` : formatCny(numeric)
  return formatElo(numeric)
}

export function trendMetricLabel(metric) {
  const found = TREND_METRICS.find((item) => item.key === metric)
  return found ? found.label : '数值'
}

// ───────────────────────────── 筛选 / 排序 / 分页 ─────────────────────────────

function rankOrder(row) {
  const rank = finiteNumber(row && row.rank)
  return rank !== null && rank > 0 ? rank : Number.POSITIVE_INFINITY
}

/** 榜单默认次序：原始名次升序，其次 Elo 降序，最后按 ID 稳定排序。 */
export function compareRankThenElo(left, right) {
  const rankDiff = rankOrder(left) - rankOrder(right)
  if (rankDiff !== 0) return rankDiff
  const leftElo = finiteNumber(left && left.elo)
  const rightElo = finiteNumber(right && right.elo)
  const a = leftElo === null ? Number.NEGATIVE_INFINITY : leftElo
  const b = rightElo === null ? Number.NEGATIVE_INFINITY : rightElo
  if (a !== b) return b - a
  return cleanText(left && left.id, 240).localeCompare(cleanText(right && right.id, 240))
}

export function filterRows(rows, options = {}) {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : []
  const keyword = cleanText(options.keyword, 80).toLowerCase()
  const region = cleanText(options.region, 20) || 'all'
  const creator = options.creator === undefined || options.creator === null || options.creator === '' ? 'all' : String(options.creator)
  const tokens = keyword ? keyword.split(/\s+/).filter(Boolean) : []
  return list.filter((row) => {
    if (region !== 'all' && row.region !== region) return false
    if (creator !== 'all' && row.creator !== creator) return false
    if (!tokens.length) return true
    const haystack = `${row.name} ${row.creator} ${row.slug} ${row.id} ${row.region}`.toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
}

/** 厂商下拉选项：去重并按中文排序，空厂商不进入选项。 */
export function creatorOptions(rows) {
  const list = Array.isArray(rows) ? rows : []
  const set = new Set()
  for (const row of list) {
    if (row && row.creator) set.add(row.creator)
  }
  return [...set].sort((left, right) => left.localeCompare(right, 'zh-Hans-CN'))
}

const REGION_ORDER = { 国产: 0, 海外: 1, 未知: 2 }

function sortValue(row, key) {
  if (!row) return null
  if (key === 'rank') {
    const rank = finiteNumber(row.rank)
    return rank !== null && rank > 0 ? rank : null
  }
  if (key === 'change') return finiteNumber(row.change)
  if (key === 'elo') return finiteNumber(row.elo)
  if (key === 'price') return officialPriceValue(row)
  if (key === 'releaseDate') return row.releaseDate || null
  if (key === 'name') return cleanText(row.name, 240).toLowerCase() || null
  if (key === 'creator') return cleanText(row.creator, 160).toLowerCase() || null
  if (key === 'region') return REGION_ORDER[row.region] ?? 2
  return null
}

/** 排序：缺值始终排在末尾；同值保持原顺序（稳定排序）。 */
export function sortRows(rows, sortKey = 'rank', sortDir = 'asc') {
  const key = SORT_KEY_SET.has(sortKey) ? sortKey : 'rank'
  const dir = sortDir === 'desc' ? -1 : 1
  const list = Array.isArray(rows) ? rows : []
  return list
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      const a = sortValue(left.row, key)
      const b = sortValue(right.row, key)
      const aMissing = a === null || a === undefined || a === ''
      const bMissing = b === null || b === undefined || b === ''
      if (aMissing && bMissing) return left.index - right.index
      if (aMissing) return 1
      if (bMissing) return -1
      let diff
      if (typeof a === 'number' && typeof b === 'number') diff = a - b
      else diff = String(a).localeCompare(String(b), 'zh-Hans-CN', { numeric: true })
      if (diff !== 0) return diff * dir
      return left.index - right.index
    })
    .map((item) => item.row)
}

/** 点击列头：同列切换升降序，换列用默认方向。 */
export function toggleSort(currentKey, currentDir, clickedKey) {
  const key = SORT_KEY_SET.has(clickedKey) ? clickedKey : 'rank'
  if (key === currentKey) return { sortKey: key, sortDir: currentDir === 'asc' ? 'desc' : 'asc' }
  return { sortKey: key, sortDir: SORT_DEFAULT_DIR[key] || 'asc' }
}

export function normalizePageSize(value, fallback = DEFAULT_PAGE_SIZE) {
  const numeric = Number(value)
  if (PAGE_SIZES.includes(numeric)) return numeric
  return PAGE_SIZES.includes(fallback) ? fallback : DEFAULT_PAGE_SIZE
}

/** 分页：页码越界自动收敛到有效范围，空列表返回空 rows 与 0 计数。 */
export function paginateRows(rows, page = 1, size = DEFAULT_PAGE_SIZE) {
  const list = Array.isArray(rows) ? rows : []
  const pageSize = normalizePageSize(size)
  const total = list.length
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const wanted = Math.floor(Number(page))
  const current = Number.isFinite(wanted) ? Math.min(totalPages, Math.max(1, wanted)) : 1
  const start = (current - 1) * pageSize
  const items = list.slice(start, start + pageSize)
  return {
    page: current,
    pageSize,
    total,
    totalPages,
    startIndex: total ? start + 1 : 0,
    endIndex: start + items.length,
    rows: items
  }
}

/** 页码按钮窗口：当前页前后各扩展 radius 页，最多约 5 个页码。 */
export function pageWindow(page, totalPages, radius = 2) {
  const total = Math.max(1, Math.floor(Number(totalPages) || 1))
  const current = Math.min(total, Math.max(1, Math.floor(Number(page) || 1)))
  const pad = Math.max(0, Math.floor(Number(radius) || 0))
  const start = Math.max(1, current - pad)
  const end = Math.min(total, current + pad)
  const pages = []
  for (let index = start; index <= end; index += 1) pages.push(index)
  return pages
}

// ───────────────────────────── 同榜对比 / 趋势选择 ─────────────────────────────

/** 勾选 / 取消同榜对比；已满 COMPARE_MAX 时拒绝新增且不改动已选列表。 */
export function toggleCompareIds(ids, id, max = COMPARE_MAX) {
  const list = Array.isArray(ids) ? ids.filter((item) => typeof item === 'string' && item) : []
  const key = cleanText(id, 240)
  if (!key) return { ids: list, rejected: false, removed: false }
  if (list.includes(key)) return { ids: list.filter((item) => item !== key), rejected: false, removed: true }
  const limit = Number.isFinite(Number(max)) && Number(max) > 0 ? Math.floor(Number(max)) : COMPARE_MAX
  if (list.length >= limit) return { ids: list, rejected: true, removed: false }
  return { ids: [...list, key], rejected: false, removed: false }
}

/** 按勾选顺序取当前榜单行；榜单里不存在的 ID 自动跳过。 */
export function buildCompareRows(ids, rows) {
  const map = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row && row.id && !map.has(row.id)) map.set(row.id, row)
  }
  return (Array.isArray(ids) ? ids : []).map((id) => map.get(id)).filter(Boolean)
}

export function compareNotice(count, rejected = false) {
  if (rejected) return `同榜对比最多 ${COMPARE_MAX} 款，请先取消一款再勾选。`
  const value = Number.isFinite(Number(count)) ? Math.max(0, Math.floor(Number(count))) : 0
  if (value === 0) return ''
  if (value === 1) return `已选 1 款，再勾选 ${COMPARE_MIN - value} 款（${COMPARE_MIN}–${COMPARE_MAX} 款）即可开始同榜对比。`
  return `已选 ${value} 款，跨页翻动不会丢失已选模型；可继续勾选至 ${COMPARE_MAX} 款或直接对比。`
}

/** 趋势默认勾选：优先跟随同榜对比，否则按名次取前若干款。 */
export function defaultTrendIds(rows, compareIds, max = TREND_MAX) {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : []
  const limit = Number.isFinite(Number(max)) && Number(max) > 0 ? Math.floor(Number(max)) : TREND_MAX
  const available = new Set(list.map((row) => row.id).filter(Boolean))
  const compare = (Array.isArray(compareIds) ? compareIds : []).filter((id) => available.has(id))
  if (compare.length) return [...new Set(compare)].slice(0, limit)
  return [...list]
    .sort(compareRankThenElo)
    .map((row) => row.id)
    .filter(Boolean)
    .slice(0, limit)
}

/** 调整趋势图展示的模型（最多 TREND_MAX 款）；超出上限时返回原列表副本。 */
export function toggleTrendId(ids, id, max = TREND_MAX) {
  const list = Array.isArray(ids) ? ids.filter((item) => typeof item === 'string' && item) : []
  const key = cleanText(id, 240)
  if (!key) return list
  if (list.includes(key)) return list.filter((item) => item !== key)
  const limit = Number.isFinite(Number(max)) && Number(max) > 0 ? Math.floor(Number(max)) : TREND_MAX
  if (list.length >= limit) return [...list]
  return [...list, key]
}

export function summarizeRows(rows) {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : []
  let domestic = 0
  let overseas = 0
  let unknown = 0
  let priced = 0
  let top = null
  for (const row of list) {
    if (row.region === '国产') domestic += 1
    else if (row.region === '海外') overseas += 1
    else unknown += 1
    if (row.price && finiteNumber(row.price.cny) !== null) priced += 1
    if (!top || compareRankThenElo(row, top) < 0) top = row
  }
  return {
    total: list.length,
    domestic,
    overseas,
    unknown,
    priced,
    topId: top ? top.id : '',
    topName: top ? top.name : '',
    topElo: top ? finiteNumber(top.elo) : null,
    topRank: top ? finiteNumber(top.rank) : null
  }
}

// ───────────────────────────── 图表模型 ─────────────────────────────

/** 筛选后 Top20 评分排名条形图：按原榜名次取前 20，条长按 Elo 线性映射。 */
export function buildTopBars(rows, limit = TOP_BAR_LIMIT) {
  const list = (Array.isArray(rows) ? rows : []).filter((row) => row && finiteNumber(row.elo) !== null)
  const max = Number.isFinite(Number(limit)) ? Math.max(0, Math.floor(Number(limit))) : TOP_BAR_LIMIT
  const top = [...list].sort(compareRankThenElo).slice(0, max)
  if (!top.length) return { items: [], min: null, max: null, total: list.length }
  const values = top.map((row) => Number(row.elo))
  const min = Math.min(...values)
  const maxValue = Math.max(...values)
  const span = maxValue - min
  const items = top.map((row, index) => {
    const elo = Number(row.elo)
    const widthPct = span > 0 ? Math.max(6, Math.min(100, Math.round(((elo - min) / span) * 100))) : 100
    return {
      id: row.id,
      name: row.name,
      creator: row.creator,
      region: row.region,
      rank: finiteNumber(row.rank),
      elo,
      order: index + 1,
      widthPct
    }
  })
  return { items, min, max: maxValue, total: list.length }
}

export function median(values) {
  const nums = (Array.isArray(values) ? values : []).map((value) => Number(value)).filter((value) => Number.isFinite(value)).sort((a, b) => a - b)
  if (!nums.length) return null
  const middle = Math.floor(nums.length / 2)
  if (nums.length % 2 === 1) return nums[middle]
  return (nums[middle - 1] + nums[middle]) / 2
}

function createScale(values, logAllowed) {
  const nums = values.filter((value) => typeof value === 'number' && Number.isFinite(value))
  if (!nums.length) return null
  const min = Math.min(...nums)
  const max = Math.max(...nums)
  const useLog = Boolean(logAllowed) && min > 0 && max > 0 && max / min >= 10
  const raw = (value) => (useLog ? Math.log10(value) : value)
  const lo = raw(min)
  const hi = raw(max)
  const span = hi - lo
  const norm = (value) => (span > 0 ? (raw(value) - lo) / span : 0.5)
  return { scale: useLog ? 'log' : 'linear', min, max, span, norm }
}

/** 坐标轴刻度：等分 raw 域（对数轴按 10 的幂还原），返回位置 0..1。 */
export function scaleTicks(scale, count = 4) {
  if (!scale) return []
  if (!(scale.span > 0) || scale.min === scale.max) return [{ value: scale.max, pos: 0.5 }]
  const steps = Math.max(2, Math.min(6, Math.floor(Number(count)) || 4))
  const out = []
  for (let index = 0; index < steps; index += 1) {
    const pos = index / (steps - 1)
    let value
    if (scale.scale === 'log') {
      value = Math.pow(10, Math.log10(scale.min) + pos * (Math.log10(scale.max) - Math.log10(scale.min)))
    } else {
      value = scale.min + pos * (scale.max - scale.min)
    }
    out.push({ value, pos })
  }
  return out
}

/** 估算标签像素宽度（中文按 10px、其余按 5.8px 近似），用于默认标签避让。 */
function estimateLabelWidth(name) {
  let width = 0
  for (const ch of String(name || '')) {
    width += ch.charCodeAt(0) > 255 ? 10 : 5.8
  }
  return width
}

/**
 * 默认标签：按名次顺序贪心放置，跳过超出画布或与已选标签重叠的模型，
 * 使散点图无需勾选即可显示「能排下」的模型名称。
 */
function selectScatterLabels(points) {
  const { width, height, pad } = SCATTER_VIEW
  const plotW = width - pad.left - pad.right
  const plotH = height - pad.top - pad.bottom
  const ordered = [...points].sort((left, right) => compareRankThenElo(
    { id: left.id, rank: left.rank, elo: left.elo },
    { id: right.id, rank: right.rank, elo: right.elo }
  ))
  const placed = []
  const labels = []
  for (const point of ordered) {
    if (labels.length >= SCATTER_LABEL_LIMIT) break
    const cx = pad.left + point.nx * plotW
    const cy = pad.top + (1 - point.ny) * plotH
    const flip = point.nx > 0.84
    const y = point.ny > 0.93 ? cy + 13 : cy - 7
    const x = flip ? cx - 7 : cx + 7
    const textWidth = estimateLabelWidth(point.name)
    const left = flip ? x - textWidth : x
    const right = flip ? x : x + textWidth
    const box = { left: left - 2, right: right + 2, top: y - 9, bottom: y + 2 }
    if (box.left < pad.left || box.right > width - pad.right) continue
    if (box.top < 0 || box.bottom > height) continue
    const overlaps = placed.some((other) => !(
      box.right < other.left || box.left > other.right || box.bottom < other.top || box.top > other.bottom
    ))
    if (overlaps) continue
    placed.push(box)
    labels.push({ id: point.id, name: point.name, nx: point.nx, ny: point.ny })
  }
  return labels
}

/**
 * 费用 × Elo 象限散点模型。
 * - 与条形图共享候选池：筛选后按原榜名次取前 20 名，缺价 / 缺 Elo 直接跳过并计入排除数量；
 * - 费用跨度过大（max/min ≥ 10 且全为正）时横轴自动改用对数刻度；
 * - 象限分界取实绘点的中位数，默认标签按名次贪心避让、只显示能排下的模型名称，点击 / 悬浮可看完整详情。
 */
export function buildScatterModel(rows, boardKey = '') {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : []
  // 与条形图一致：仅取筛选后按原榜名次排序的前 20 款作为候选，缺价 / 缺 Elo 直接跳过。
  const candidates = [...list].sort(compareRankThenElo).slice(0, TOP_BAR_LIMIT)
  const raw = []
  let missingPrice = 0
  let missingElo = 0
  for (const row of candidates) {
    const elo = finiteNumber(row.elo)
    const cny = row.price ? finiteNumber(row.price.cny) : null
    const hasPrice = cny !== null && cny >= 0
    if (!hasPrice) missingPrice += 1
    if (elo === null) missingElo += 1
    if (!hasPrice || elo === null) continue
    raw.push({ row, elo, cny })
  }
  if (!raw.length) {
    return {
      points: [],
      labels: [],
      plotted: 0,
      total: list.length,
      candidateCount: candidates.length,
      missingPrice,
      missingElo,
      axes: null,
      median: null
    }
  }
  const xScale = createScale(raw.map((item) => item.cny), true)
  const yScale = createScale(raw.map((item) => item.elo), false)
  const medianCny = median(raw.map((item) => item.cny))
  const medianElo = median(raw.map((item) => item.elo))
  // 名次靠后的先画，靠前的后画，保证头部模型位于最上层、便于悬浮 / 点击
  const ordered = [...raw].sort((left, right) => compareRankThenElo(right.row, left.row))
  const points = ordered.map(({ row, elo, cny }) => {
    const nx = xScale.norm(cny)
    const ny = yScale.norm(elo)
    const highElo = elo >= medianElo
    const lowCost = cny <= medianCny
    const quadrant = highElo ? (lowCost ? 'value' : 'flagship') : (lowCost ? 'budget' : 'overpriced')
    return {
      id: row.id,
      name: row.name,
      creator: row.creator,
      region: row.region,
      rank: finiteNumber(row.rank),
      elo,
      cny,
      usd: row.price ? finiteNumber(row.price.usd) : null,
      unit: row.price ? priceUnitOf(row.price, boardKey) : priceUnitOf(null, boardKey),
      provider: row.price ? row.price.provider : '',
      official: row.price ? row.price.official === true : false,
      nx,
      ny,
      quadrant
    }
  })
  const labels = selectScatterLabels(points)
  return {
    points,
    labels,
    plotted: points.length,
    total: list.length,
    candidateCount: candidates.length,
    missingPrice,
    missingElo,
    axes: {
      x: { scale: xScale.scale, min: xScale.min, max: xScale.max, ticks: scaleTicks(xScale, 4) },
      y: { scale: yScale.scale, min: yScale.min, max: yScale.max, ticks: scaleTicks(yScale, 3) }
    },
    median: { cny: medianCny, elo: medianElo, nx: xScale.norm(medianCny), ny: yScale.norm(medianElo) }
  }
}

function trendValueOf(row, metric) {
  if (!row) return null
  if (metric === 'rank') {
    const rank = finiteNumber(row.rank)
    return rank !== null && rank > 0 ? rank : null
  }
  if (metric === 'elo') return finiteNumber(row.elo)
  if (metric === 'price') return row.price ? finiteNumber(row.price.cny) : null
  return null
}

/**
 * 历史趋势折线模型：trend 为 [{day, rows}]（任意顺序，内部按 day 升序）。
 * 缺失日期或缺失指标值产生 null 点（由 splitTrendSegments 断线），不跨缺口连线。
 */
export function buildTrendModel(trend, ids, metric = 'rank', boardKey = '') {
  const list = Array.isArray(trend) ? trend.filter((item) => item && typeof item === 'object') : []
  const dayMap = new Map()
  for (const item of list) {
    const day = cleanText(item.day, 20)
    if (!day) continue
    if (!dayMap.has(day)) dayMap.set(day, new Map())
    const map = dayMap.get(day)
    for (const row of normalizeRows(item.rows)) {
      if (!map.has(row.id)) map.set(row.id, row)
    }
  }
  const days = [...dayMap.keys()].sort((left, right) => left.localeCompare(right))
  const wanted = []
  for (const id of Array.isArray(ids) ? ids : []) {
    const text = cleanText(id, 240)
    if (text && !wanted.includes(text)) wanted.push(text)
  }
  const series = wanted.map((id, index) => {
    let name = ''
    let creator = ''
    let region = '未知'
    let unit = ''
    const points = days.map((day, dayIndex) => {
      const row = dayMap.get(day).get(id) || null
      if (row) {
        if (row.name) name = row.name
        if (row.creator) creator = row.creator
        if (row.region) region = row.region
        if (row.price && (row.price.unit === '张' || row.price.unit === '秒')) unit = row.price.unit
      }
      return { day, dayIndex, value: trendValueOf(row, metric), row }
    })
    return {
      id,
      name: name || id,
      creator,
      region,
      unit,
      color: SERIES_COLORS[index % SERIES_COLORS.length],
      points
    }
  })
  const values = []
  for (const item of series) {
    for (const point of item.points) {
      if (point.value !== null) values.push(point.value)
    }
  }
  const hasData = values.length > 0
  const fallbackUnit = (BOARD_META[boardKey] && BOARD_META[boardKey].unit) || ''
  const unit = series.find((item) => item.unit)?.unit || fallbackUnit
  return {
    days,
    series,
    metric,
    unit,
    hasData,
    valueCount: values.length,
    min: hasData ? Math.min(...values) : null,
    max: hasData ? Math.max(...values) : null,
    enoughDays: days.length >= 2
  }
}

/** 把带 null 的点序列切成连续非空段，用于折线在缺口处断开。 */
export function splitTrendSegments(points) {
  const segments = []
  let current = []
  for (const point of Array.isArray(points) ? points : []) {
    if (point && point.value !== null && Number.isFinite(point.value)) {
      current.push(point)
    } else if (current.length) {
      segments.push(current)
      current = []
    }
  }
  if (current.length) segments.push(current)
  return segments
}

/** 横轴日期标签显示哪些下标：≤ 6 个全显示，否则首、中、尾。 */
export function trendLabelIndexes(count) {
  const total = Math.max(0, Math.floor(Number(count) || 0))
  if (total <= 0) return []
  if (total <= 6) return Array.from({ length: total }, (_, index) => index)
  return [...new Set([0, Math.floor((total - 1) / 2), total - 1])]
}
