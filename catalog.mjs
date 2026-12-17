/**
 * 视觉工作台 · 数据核实与目录解析（纯函数，无网络与文件副作用）。
 *
 * 数据来源分层：
 * 1. OFFICIAL_ENTRIES：已逐条 GET 核实的厂商公告、官方产品页或公开目录详情页；
 * 2. 运行时公开目录：https://intelligence.ai/models 的公开列表，日期只取
 *    values[5]（Model Release date），绝不使用 values[6] 或上榜时间；
 * 3. 厂商主页仅作为 officialUrl 的兜底，代理平台、测评站不映射为官网。
 */

export const INTELLIGENCE_ORIGIN = 'https://intelligence.ai'
export const INTELLIGENCE_CATALOG_URL = `${INTELLIGENCE_ORIGIN}/models`
export const MAX_DETAIL_FETCHES = 3
export const DETAIL_FETCH_INTERVAL_MS = 600
export const REQUEST_TIMEOUT_MS = 5000

/** 已核实可访问的厂商官网（全部为 https，不使用代理或测评站）。 */
export const VENDOR_SITES = Object.freeze({
  openai: { name: 'OpenAI', homepage: 'https://openai.com/' },
  google: { name: 'Google', homepage: 'https://deepmind.google/' },
  microsoft: { name: 'Microsoft AI', homepage: 'https://microsoft.ai/' },
  bfl: { name: 'Black Forest Labs', homepage: 'https://bfl.ai/' },
  kling: { name: 'KlingAI', homepage: 'https://www.klingai.com/' },
  bytedance: { name: 'ByteDance Seed', homepage: 'https://seed.bytedance.com/' },
  alibaba: { name: 'Alibaba', homepage: 'https://www.alibabacloud.com/' },
  minimax: { name: 'MiniMax', homepage: 'https://www.minimax.io/' },
  pixverse: { name: 'PixVerse', homepage: 'https://pixverse.ai/en' },
  vidu: { name: 'Vidu', homepage: 'https://www.vidu.com/' },
  meta: { name: 'Meta', homepage: 'https://about.meta.com/' },
  xai: { name: 'xAI', homepage: 'https://x.ai/' },
  runway: { name: 'Runway', homepage: 'https://runway.com/' },
  luma: { name: 'Luma Labs', homepage: 'https://lumalabs.ai/' },
  lightricks: { name: 'Lightricks', homepage: 'https://www.lightricks.com/' },
  ideogram: { name: 'Ideogram', homepage: 'https://ideogram.ai/' },
  recraft: { name: 'Recraft', homepage: 'https://www.recraft.ai/' },
  krea: { name: 'Krea', homepage: 'https://www.krea.ai/' },
  bria: { name: 'Bria', homepage: 'https://bria.ai/' },
  nvidia: { name: 'NVIDIA', homepage: 'https://www.nvidia.com/' },
  pruna: { name: 'Pruna AI', homepage: 'https://www.pruna.ai/' },
  heygen: { name: 'HeyGen', homepage: 'https://www.heygen.com/' },
  pika: { name: 'Pika', homepage: 'https://pika.art/' },
  skywork: { name: 'Skywork', homepage: 'https://skywork.ai/' },
  creatify: { name: 'Creatify', homepage: 'https://creatify.ai/' },
  thinkingmachines: { name: 'Thinking Machines', homepage: 'https://thinkingmachines.ai/' },
  canva: { name: 'Canva', homepage: 'https://www.canva.com/' },
  deepgram: { name: 'Deepgram', homepage: 'https://deepgram.com/' },
  tencent: { name: 'Tencent Hunyuan', homepage: 'https://hunyuan.tencent.com/' },
  hidream: { name: 'HiDream', homepage: 'https://www.hidreamai.com/' },
  inclusionai: { name: 'InclusionAI', homepage: 'https://www.inclusionai.org/' },
  apple: { name: 'Apple', homepage: 'https://www.apple.com/' },
})

/** 厂商名归一化映射；代理平台（Fal、OpenRouter、Replicate 等）刻意不映射。 */
const VENDOR_ALIASES = Object.freeze({
  openai: 'openai',
  openaiinc: 'openai',
  google: 'google',
  googledeepmind: 'google',
  deepmind: 'google',
  googleai: 'google',
  microsoft: 'microsoft',
  microsoftai: 'microsoft',
  bfl: 'bfl',
  blackforestlabs: 'bfl',
  blackforestlab: 'bfl',
  kling: 'kling',
  klingai: 'kling',
  bytedance: 'bytedance',
  bytedanceseed: 'bytedance',
  bytedanceai: 'bytedance',
  seed: 'bytedance',
  alibaba: 'alibaba',
  alibabacloud: 'alibaba',
  minimax: 'minimax',
  minimaxai: 'minimax',
  pixverse: 'pixverse',
  pixverseai: 'pixverse',
  meta: 'meta',
  metaai: 'meta',
  xai: 'xai',
  spacexai: 'xai',
  spacex: 'xai',
  vidu: 'vidu',
  viduai: 'vidu',
  runway: 'runway',
  runwayml: 'runway',
  runwayai: 'runway',
  luma: 'luma',
  lumalabs: 'luma',
  lightricks: 'lightricks',
  ideogram: 'ideogram',
  ideogramai: 'ideogram',
  recraft: 'recraft',
  recraftai: 'recraft',
  krea: 'krea',
  kreaai: 'krea',
  bria: 'bria',
  briaai: 'bria',
  nvidia: 'nvidia',
  pruna: 'pruna',
  prunaai: 'pruna',
  heygen: 'heygen',
  pika: 'pika',
  pikaart: 'pika',
  pikalabs: 'pika',
  skywork: 'skywork',
  skyworkai: 'skywork',
  creatify: 'creatify',
  creatifyai: 'creatify',
  thinkingmachines: 'thinkingmachines',
  thinkingmachineslab: 'thinkingmachines',
  canva: 'canva',
  deepgram: 'deepgram',
  tencent: 'tencent',
  tencenthunyuan: 'tencent',
  hunyuan: 'tencent',
  hidream: 'hidream',
  hidreamai: 'hidream',
  inclusionai: 'inclusionai',
  apple: 'apple',
})

/** 明确属于代理、托管或测评平台的名称，不参与厂商官网映射。 */
export const NON_VENDOR_NAMES = Object.freeze(new Set([
  'fal',
  'falai',
  'openrouter',
  'replicate',
  'huggingface',
  'together',
  'together ai',
  'fireworks',
  'fireworksai',
  'deepinfra',
  'groq',
  'novita',
  'novitaai',
  'aimlapi',
  'artificialanalysis',
  'intelligence',
  'intelligenceai',
  'lmarena',
  'lmarenaai',
]))

/**
 * 已核实的模型级元数据。
 * - keys / prefixes 使用 modelKey() 归一化后的精确键或前缀；
 * - releaseDate 与 releaseUrl 必须同源可追溯；
 * - 只给已确认的版本和变体写入日期，缺失留空。
 */
export const OFFICIAL_ENTRIES = Object.freeze([
  {
    vendor: 'pixverse',
    keys: ['pixversev7'],
    releaseDate: '2026-12-15',
    releaseUrl: 'https://pixverse.ai/en/blog/pixverse-unveils-v7',
    officialUrl: 'https://pixverse.ai/en/model/pixverse-v7',
    source: 'official-announcement',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'alibaba',
    keys: ['happywan'],
    boards: ['text_to_video', 'image_to_video'],
    // 公告正文明确 2026-12-08 上线，文章刊发日 2026-12-15 不作为发布日期。
    releaseDate: '2026-12-08',
    releaseUrl:
      'https://www.alibabacloud.com/blog/from-brief-to-final-cut-happywan-is-now-available_603885',
    officialUrl: 'https://www.alibabacloud.com/help/en/model-studio/happywan',
    source: 'official-announcement',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'openai',
    keys: ['gptimage26sunburst'],
    releaseDate: '2026-11-04',
    releaseUrl: 'https://openai.com/index/introducing-images-2-6/',
    officialUrl: 'https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst',
    source: 'official-announcement',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'openai',
    keys: ['gptimage26flare'],
    releaseDate: '2026-11-04',
    releaseUrl: 'https://openai.com/index/introducing-images-2-6/',
    officialUrl: 'https://developers.openai.com/api/docs/models/gpt-image-2.6-flare',
    source: 'official-announcement',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'openai',
    keys: ['gptimage26'],
    releaseDate: '2026-11-04',
    releaseUrl: 'https://openai.com/index/introducing-images-2-6/',
    officialUrl: 'https://openai.com/',
    source: 'official-announcement',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'openai',
    keys: ['gptimage2'],
    releaseDate: '2026-04-21',
    releaseUrl: 'https://intelligence.ai/models/gpt-image-2',
    officialUrl: 'https://developers.openai.com/api/docs/models/gpt-image-2',
    source: 'public-catalog-detail',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'microsoft',
    keys: ['maiimage27'],
    releaseDate: '2026-11-17',
    releaseUrl: 'https://microsoft.ai/news/introducing-mai-image-2-7/',
    officialUrl: 'https://microsoft.ai/models/mai-image-2-7/',
    source: 'official-announcement',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'bfl',
    keys: ['flux31image', 'flux31imagefast', 'flux31imagequality'],
    releaseDate: '2026-12-03',
    releaseUrl: 'https://bfl.ai/blog/flux-3-1',
    officialUrl: 'https://docs.bfl.ai/flux_3_1/flux31_image_overview',
    source: 'official-announcement',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'google',
    keys: ['nanobanana3'],
    releaseDate: '2026-12-08',
    releaseUrl: 'https://intelligence.ai/models/nano-banana-3',
    officialUrl: 'https://deepmind.google/models/nano-banana/nano-banana-3/',
    source: 'public-catalog-detail',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'bytedance',
    keys: ['seedream55'],
    releaseDate: '2026-11-09',
    releaseUrl: 'https://intelligence.ai/models/seedream-5.5',
    officialUrl: 'https://seed.bytedance.com/en/seedream5_5',
    source: 'public-catalog-detail',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'bytedance',
    keys: ['seedance25', 'dreaminaseedance25', 'seedance251080p', 'dreaminaseedance251080p'],
    releaseDate: '2026-07-31',
    releaseUrl: 'https://intelligence.ai/models/seedance-2.5',
    officialUrl: 'https://seed.bytedance.com/seedance2_5',
    source: 'public-catalog-detail',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'kling',
    keys: ['klingimage40'],
    releaseDate: '2026-11-17',
    releaseUrl: 'https://intelligence.ai/models/kling-image-4.0',
    officialUrl: 'https://kling.ai/feature/kling-image-4-ai-image-generation',
    source: 'public-catalog-detail',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'kling',
    keys: ['kling40'],
    releaseDate: '2026-10-15',
    releaseUrl: 'https://intelligence.ai/models/kling-v4',
    officialUrl: 'https://kling.ai/feature/kling-4-ai-video-generation',
    source: 'public-catalog-detail',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'minimax',
    keys: ['minimaxh3', 'minimaxh3768p'],
    releaseDate: '2026-07-31',
    releaseUrl: 'https://www.minimax.io/blog/minimax-h3',
    officialUrl: 'https://www.minimax.io/',
    source: 'official-announcement',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'meta',
    keys: ['musevideo2', 'musevideo2720p'],
    releaseDate: '2026-12-15',
    releaseUrl: 'https://dev.meta.ai/resources/blog/build-with-muse-image-2-and-muse-video-2',
    officialUrl: 'https://dev.meta.ai/models/muse-video',
    source: 'official-announcement',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'google',
    keys: ['geminiomniflash12', 'geminiomniflash11'],
    officialUrl: 'https://deepmind.google/models/gemini-omni/',
    source: 'official-product-page',
    verifiedAt: '2026-12-17',
  },
  {
    vendor: 'vidu',
    keys: ['viduq4', 'viduq4preview'],
    officialUrl: 'https://www.vidu.com/vidu-q4',
    source: 'official-product-page',
    verifiedAt: '2026-12-17',
  },
])

/** 归一化厂商名：去重音、小写并去掉所有非字母数字字符。 */
export function normalizeVendorName(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

/** 厂商名 -> 已核实的规范厂商键；无法确认或属于代理平台时返回空串。 */
export function vendorKeyOf(value) {
  const raw = String(value ?? '').normalize('NFKC').toLowerCase().trim()
  if (!raw) return ''
  if (NON_VENDOR_NAMES.has(raw) || NON_VENDOR_NAMES.has(normalizeVendorName(raw))) return ''
  const compact = normalizeVendorName(raw)
  const matched = VENDOR_ALIASES[compact]
  return matched && VENDOR_SITES[matched] ? matched : ''
}

/** 模型名归一化键：保留字母数字（含版本号），去掉标点与空格。 */
export function modelKey(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

function addKeyWithAliases(result, key) {
  if (!key) return
  result.add(key)
  if (key.startsWith('dreamina')) {
    const rest = key.slice('dreamina'.length)
    if (rest.startsWith('seedance') || rest.startsWith('seedream')) result.add(rest)
  }
  // 同一模型的分辨率档位不构成新版本；只对已确认的目录命名差异做有限归一。
  const resolutionAlias = /^(musevideo2|seedance20|seedance25)(?:480p|720p|768p|1080p|1440p|2160p)$/.exec(key)
  if (resolutionAlias) result.add(resolutionAlias[1])
}

/** 由若干模型名/slug 生成完整匹配键集合（含少量已核实的别名）。 */
export function buildModelKeys(values) {
  const result = new Set()
  for (const value of values) addKeyWithAliases(result, modelKey(value))
  return [...result]
}

/** 单条 Row 的匹配键（slug 与 name 均参与，版本和变体保持在键中）。 */
export function modelKeysForRow(row) {
  return buildModelKeys([row?.slug, row?.name])
}

function entryMatchesKeys(entry, rowKeySet) {
  if (Array.isArray(entry.keys) && entry.keys.some((key) => rowKeySet.has(key))) return true
  if (Array.isArray(entry.prefixes)) {
    for (const prefix of entry.prefixes) {
      if (!prefix) continue
      for (const key of rowKeySet) {
        if (key.startsWith(prefix)) return true
      }
    }
  }
  return false
}

/** 匹配已核实的模型级官方资料；厂商、版本或变体不一致时不命中。 */
export function matchOfficial(row, boardKey = '') {
  const vendor = vendorKeyOf(row?.creator)
  const result = { vendor, officialUrl: '', releaseDate: '', releaseUrl: '' }
  if (!vendor) return result
  const rowKeySet = new Set(modelKeysForRow(row))
  if (!rowKeySet.size) return result
  for (const entry of OFFICIAL_ENTRIES) {
    if (entry.vendor !== vendor) continue
    if (Array.isArray(entry.boards) && !entry.boards.includes(boardKey)) continue
    if (!entryMatchesKeys(entry, rowKeySet)) continue
    if (!result.officialUrl && isHttpsUrl(entry.officialUrl)) result.officialUrl = entry.officialUrl
    if (!result.releaseDate && isValidDateText(entry.releaseDate)) {
      result.releaseDate = entry.releaseDate
      result.releaseUrl = isHttpsUrl(entry.releaseUrl) ? entry.releaseUrl : ''
    }
    if (result.officialUrl && result.releaseDate) break
  }
  return result
}

/** 判断文本是否是合法的 YYYY-MM-DD 或 YYYY-MM 日期。 */
export function isValidDateText(value) {
  const text = String(value ?? '').trim()
  const matched = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(text)
  if (!matched) return false
  const year = Number(matched[1])
  const month = Number(matched[2])
  if (month < 1 || month > 12) return false
  if (!matched[3]) return true
  const day = Number(matched[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

/** 从 ISO 时间或日期文本中提取日期部分；不合法时返回空串。 */
export function toDateOnly(value) {
  const text = String(value ?? '').trim()
  const matched = /^(\d{4}-\d{2}(?:-\d{2})?)(?:$|T)/.exec(text)
  return matched && isValidDateText(matched[1]) ? matched[1] : ''
}

/** 仅接受 https 链接，避免把 http、javascript 等写入产物。 */
export function isHttpsUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

/** 从 Next.js RSC Flight 内联脚本中还原拼接后的文本。 */
export function extractFlightText(html) {
  if (typeof html !== 'string' || !html) return ''
  const marker = 'self.__next_f.push('
  let cursor = 0
  let result = ''
  while (cursor < html.length) {
    const markerAt = html.indexOf(marker, cursor)
    if (markerAt < 0) break
    let valueAt = markerAt + marker.length
    while (valueAt < html.length && /\s/.test(html[valueAt])) valueAt += 1
    if (html[valueAt] !== '[') {
      cursor = markerAt + marker.length
      continue
    }
    const parsed = readJsonValue(html, valueAt)
    if (!parsed) {
      cursor = valueAt + 1
      continue
    }
    if (Array.isArray(parsed.value) && typeof parsed.value[1] === 'string') {
      result += parsed.value[1]
    }
    cursor = parsed.end
  }
  return result
}

/** 从 start 处的 { 或 [ 开始读取平衡的 JSON 值，返回 value 与结束下标。 */
function readJsonValue(text, start) {
  const first = text[start]
  if (first !== '{' && first !== '[') return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < text.length; index += 1) {
    const char = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      continue
    }
    if (char === '{' || char === '[') depth += 1
    else if (char === '}' || char === ']') {
      depth -= 1
      if (depth === 0) {
        const end = index + 1
        try {
          return { value: JSON.parse(text.slice(start, end)), end }
        } catch {
          return null
        }
      }
    }
  }
  return null
}

/** 在文本中查找 "key": 后的第一个合法 JSON 对象/数组。 */
function readJsonAfterKey(text, quotedKey) {
  let cursor = 0
  while (cursor < text.length) {
    const keyAt = text.indexOf(quotedKey, cursor)
    if (keyAt < 0) return null
    let index = keyAt + quotedKey.length
    while (index < text.length && /\s/.test(text[index])) index += 1
    if (text[index] !== ':') {
      cursor = keyAt + quotedKey.length
      continue
    }
    index += 1
    while (index < text.length && /\s/.test(text[index])) index += 1
    const parsed = readJsonValue(text, index)
    if (parsed) return parsed.value
    cursor = keyAt + quotedKey.length
  }
  return null
}

function collectCatalogPayload(text) {
  if (typeof text !== 'string' || !text.trim()) return null
  const trimmed = text.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const direct = JSON.parse(trimmed)
      if (Array.isArray(direct)) return { providers: [], rows: direct }
      if (direct && typeof direct === 'object') {
        if (direct.catalog && Array.isArray(direct.catalog.rows)) {
          return { providers: direct.catalog.providers || [], rows: direct.catalog.rows }
        }
        if (Array.isArray(direct.rows)) {
          return { providers: direct.providers || [], rows: direct.rows }
        }
      }
    } catch {
      // 不是纯 JSON，继续按内嵌对象解析。
    }
  }
  const catalog = readJsonAfterKey(text, '"catalog"')
  if (catalog && Array.isArray(catalog.rows)) {
    return {
      providers: Array.isArray(catalog.providers) ? catalog.providers : [],
      rows: catalog.rows,
    }
  }
  const rows = readJsonAfterKey(text, '"rows"')
  if (Array.isArray(rows)) {
    const providers = readJsonAfterKey(text, '"providers"')
    return { providers: Array.isArray(providers) ? providers : [], rows }
  }
  return null
}

/** 从公开目录 HTML/JSON 中提取原始 { providers, rows }；失败返回 null。 */
export function extractCatalogFromHtml(html) {
  if (typeof html !== 'string' || !html.trim()) return null
  const flight = extractFlightText(html)
  const candidates = []
  if (flight) candidates.push(flight)
  candidates.push(html)
  for (const candidate of candidates) {
    const payload = collectCatalogPayload(candidate)
    if (payload && Array.isArray(payload.rows)) return payload
  }
  return null
}

function resolveHrefPath(rawHref, slug) {
  const raw = typeof rawHref === 'string' ? rawHref.trim() : ''
  if (raw) {
    try {
      if (raw.startsWith('/')) {
        const url = new URL(raw, INTELLIGENCE_ORIGIN)
        if (url.protocol === 'https:' && url.hostname === 'intelligence.ai') return url.pathname
      } else {
        const url = new URL(raw)
        if (
          url.protocol === 'https:' &&
          url.hostname === 'intelligence.ai' &&
          url.pathname.startsWith('/models/')
        ) {
          return url.pathname
        }
      }
    } catch {
      // 非法链接走 slug 兜底。
    }
  }
  if (slug && /^[A-Za-z0-9._-]+$/.test(slug)) return `/models/${encodeURIComponent(slug)}`
  return ''
}

function resolveProviderInfo(row, providers) {
  const raw = row?.provider
  if (typeof raw === 'number' && Number.isInteger(raw)) {
    const item = providers[raw]
    return item && typeof item === 'object' ? item : null
  }
  if (raw && typeof raw === 'object') return raw
  if (typeof raw === 'string' && raw.trim()) {
    const text = raw.trim()
    const found = providers.find(
      (item) =>
        item &&
        typeof item === 'object' &&
        (item.providerKey === text || item.providerDisplayName === text || item.name === text),
    )
    return found || { providerKey: text, providerDisplayName: text }
  }
  return null
}

/**
 * 归一化公开目录行。
 * values 列位置按实测页面固定：0=slug、1=name、2=详情 href、5=releaseDate。
 * values[6] 属于其他日期字段，这里完全不读取。
 */
export function normalizeCatalog(payload) {
  const source = Array.isArray(payload)
    ? { providers: [], rows: payload }
    : payload && typeof payload === 'object' && Array.isArray(payload.rows)
      ? payload
      : null
  if (!source) return []
  const providers = Array.isArray(source.providers) ? source.providers : []
  const entries = []
  for (const row of source.rows) {
    const values = Array.isArray(row?.values) ? row.values : null
    if (!values) continue
    const slug = typeof values[0] === 'string' ? values[0].trim() : ''
    const name = typeof values[1] === 'string' ? values[1].trim() : ''
    if (!slug && !name) continue
    const hrefPath = resolveHrefPath(values[2], slug)
    const hrefBasename = hrefPath ? hrefPath.split('/').pop() : ''
    const provider = resolveProviderInfo(row, providers)
    const providerName =
      typeof provider?.providerDisplayName === 'string'
        ? provider.providerDisplayName
        : typeof provider?.name === 'string'
          ? provider.name
          : ''
    const providerKey = typeof provider?.providerKey === 'string' ? provider.providerKey : ''
    const vendor = vendorKeyOf(providerName) || vendorKeyOf(providerKey)
    entries.push({
      slug,
      name,
      hrefPath,
      releaseUrl: hrefPath ? `${INTELLIGENCE_ORIGIN}${hrefPath}` : INTELLIGENCE_CATALOG_URL,
      releaseDate: typeof values[5] === 'string' ? toDateOnly(values[5]) : '',
      providerName,
      providerKey,
      vendor,
      keys: buildModelKeys([slug, name, hrefBasename]),
    })
  }
  return entries
}

/** 目录条目所属榜单模态：image / video；无法确认返回空串。 */
function catalogEntryModality(entry) {
  for (const raw of catalogEntryNames(entry)) {
    const suffix = catalogEntrySuffixValue(raw)
    if (!suffix) continue
    if ((suffix === 'ref' || suffix === 'edit') && !isWanCatalogSlug(raw)) continue
    if (suffix === 't2i' || suffix === 'edit') return 'image'
    return 'video'
  }
  return ''
}

function catalogEntryNames(entry) {
  const names = []
  if (typeof entry?.slug === 'string' && entry.slug.trim()) names.push(entry.slug.trim())
  if (typeof entry?.hrefPath === 'string' && entry.hrefPath.trim()) {
    const base = entry.hrefPath.trim().split('/').pop() || ''
    if (base) names.push(base)
  }
  return names
}

function catalogEntrySuffixValue(value) {
  const matched = /(?:^|[-_.])(t2i|edit|t2v|i2v|v2v|ref)$/i.exec(String(value ?? '').trim())
  return matched ? matched[1].toLowerCase() : ''
}

function catalogEntrySuffix(entry) {
  for (const raw of catalogEntryNames(entry)) {
    const suffix = catalogEntrySuffixValue(raw)
    if (suffix) return suffix
  }
  return ''
}

/** -ref 与 -edit 仅在 Wan 系列目录条目中作为模态后缀识别。 */
function isWanCatalogSlug(value) {
  return /^wan(?:$|[-_.]|v?\d)/i.test(String(value ?? '').trim())
}

function boardModality(boardKey) {
  if (boardKey === 'text_to_image' || boardKey === 'image_edit') return 'image'
  if (boardKey === 'text_to_video' || boardKey === 'image_to_video') return 'video'
  return ''
}

const BOARD_PREFERRED_SUFFIXES = Object.freeze({
  text_to_image: ['t2i'],
  image_edit: ['edit'],
  text_to_video: ['t2v'],
  image_to_video: ['i2v'],
})

/**
 * 在公开目录中严格匹配：厂商必须一致，模型键（含版本与变体）必须命中。
 * 传入 boardKey 时按图片/视频模态排除异类，并优先精确同类目录条目；
 * 返回命中的目录条目与冲突日期；同类日期冲突时不擅自择一。
 */
export function matchCatalogEntry(row, entries, boardKey = '') {
  const vendor = vendorKeyOf(row?.creator)
  if (!vendor || !Array.isArray(entries) || !entries.length) {
    return { entry: null, conflictDates: [] }
  }
  const rowKeySet = new Set(modelKeysForRow(row))
  if (!rowKeySet.size) return { entry: null, conflictDates: [] }
  let candidates = entries.filter((entry) => {
    if (!entry || typeof entry !== 'object') return false
    if (entry.vendor) {
      if (entry.vendor !== vendor) return false
    } else if (entry.providerName || entry.providerKey) {
      // 目录写明了厂商但无法识别为已核实厂商时，不猜测匹配。
      return false
    }
    const keys = Array.isArray(entry.keys) ? entry.keys : buildModelKeys([entry.slug, entry.name])
    return keys.some((key) => rowKeySet.has(key))
  })
  if (!candidates.length) return { entry: null, conflictDates: [] }
  const modality = boardModality(boardKey)
  if (modality) {
    const exact = candidates.filter((entry) => catalogEntryModality(entry) === modality)
    if (exact.length) {
      candidates = exact
    } else {
      // 无精确同类时仅保留无法判类的旧目录条目，排除已确认的异类模态。
      candidates = candidates.filter((entry) => !catalogEntryModality(entry))
    }
  }
  if (!candidates.length) return { entry: null, conflictDates: [] }
  const dates = [...new Set(candidates.map((entry) => entry.releaseDate).filter(isValidDateText))]
  if (dates.length > 1) return { entry: null, conflictDates: dates }
  const dated = candidates.filter((entry) => isValidDateText(entry.releaseDate))
  const preferred = BOARD_PREFERRED_SUFFIXES[boardKey] || []
  let chosen = dated[0] || candidates[0]
  if (preferred.length) {
    const pool = dated.length ? dated : candidates
    const preferredEntry = pool.find((entry) => preferred.includes(catalogEntrySuffix(entry)))
    if (preferredEntry) chosen = preferredEntry
  }
  return { entry: chosen, conflictDates: [] }
}

const MONTHS = Object.freeze({
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
})

function englishDateToIso(text) {
  const matched = /^([A-Za-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(String(text ?? '').trim())
  if (!matched) return ''
  const month = MONTHS[matched[1].toLowerCase()]
  if (!month) return ''
  const day = String(Number(matched[2])).padStart(2, '0')
  const candidate = `${matched[3]}-${String(month).padStart(2, '0')}-${day}`
  return isValidDateText(candidate) ? candidate : ''
}

/**
 * 从公开模型详情页提取明确发布日期。
 * 依次检查 JSON-LD datePublished、详情数据 releaseDate、
 * 以及页面可见的 "Model Release date: ..."；绝不把页面更新时间当发布日期。
 */
export function extractReleaseDateFromDetail(html) {
  if (typeof html !== 'string' || !html.trim()) return ''
  const flight = extractFlightText(html)
  const texts = flight ? [flight, html] : [html]
  const patterns = [
    /"datePublished"\s*:\s*"(\d{4}-\d{2}-\d{2})(?:[T"]|$)/,
    /\\"datePublished\\"\s*:\s*\\"(\d{4}-\d{2}-\d{2})/,
    /"releaseDate"\s*:\s*"(\d{4}-\d{2}-\d{2})(?:[T"]|$)/,
    /\\"releaseDate\\"\s*:\s*\\"(\d{4}-\d{2}-\d{2})/,
  ]
  for (const text of texts) {
    for (const pattern of patterns) {
      const matched = pattern.exec(text)
      if (matched && isValidDateText(matched[1])) return matched[1]
    }
  }
  const plain = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
  const labelledIso = /Model Release date\s*[:：]\s*(\d{4}-\d{2}-\d{2})/i.exec(plain)
  if (labelledIso && isValidDateText(labelledIso[1])) return labelledIso[1]
  const labelledEnglish = /Model Release date\s*[:：]\s*([A-Za-z]+\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})/i.exec(plain)
  if (labelledEnglish) {
    const iso = englishDateToIso(labelledEnglish[1])
    if (iso) return iso
  }
  return ''
}
