import fs from 'node:fs/promises'
import path from 'node:path'
import {
  DETAIL_FETCH_INTERVAL_MS,
  INTELLIGENCE_CATALOG_URL,
  MAX_DETAIL_FETCHES,
  REQUEST_TIMEOUT_MS,
  VENDOR_SITES,
  buildModelKeys,
  extractCatalogFromHtml,
  extractReleaseDateFromDetail,
  isHttpsUrl,
  isValidDateText,
  matchCatalogEntry,
  matchOfficial,
  normalizeCatalog,
  vendorKeyOf,
} from './catalog.mjs'

const CACHE_VERSION = 1
const CACHE_FILE = 'metadata-catalog-cache.json'
const memoryCache = new Map()
const CATALOG_SOURCE_URL = INTELLIGENCE_CATALOG_URL

/** 北京时间自然日 YYYY-MM-DD，用于按天刷新公开目录缓存。 */
export function beijingDay(now = new Date()) {
  return new Date(now.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

function describeError(error) {
  const message = error && typeof error.message === 'string' ? error.message : String(error ?? '未知错误')
  return message.replace(/\s+/g, ' ').trim().slice(0, 120) || '未知错误'
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 带超时和取消信号的公开 GET；兼容标准 Response 与测试替身。 */
async function fetchText(fetcher, url, timeoutMs) {
  if (typeof fetcher !== 'function') throw new Error('未提供可用的网络请求函数')
  const controller = new AbortController()
  let timer = null
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      const error = new Error(`请求超时（${timeoutMs}ms）`)
      error.code = 'VWB_TIMEOUT'
      reject(error)
    }, timeoutMs)
  })
  const task = (async () => {
    const response = await fetcher(url, {
      signal: controller.signal,
      headers: {
        accept: 'text/html,application/xhtml+xml,application/json;q=0.9',
        'user-agent': 'dsh-visual-workbench/1.0.0',
      },
    })
    if (!response) throw new Error('空响应')
    if (typeof response === 'string') return response
    const status = typeof response.status === 'number' ? response.status : 200
    if (response.ok === false || status < 200 || status >= 300) {
      throw new Error(`HTTP ${response.status ?? '错误'}`)
    }
    if (typeof response.text === 'function') return response.text()
    if (typeof response.json === 'function') return JSON.stringify(await response.json())
    if (typeof response.body === 'string') return response.body
    throw new Error('响应不包含文本内容')
  })()
  try {
    return await Promise.race([task, timeout])
  } finally {
    clearTimeout(timer)
  }
}

function prepareCachedEntries(rawEntries) {
  if (!Array.isArray(rawEntries)) return []
  const entries = []
  for (const raw of rawEntries) {
    if (!raw || typeof raw !== 'object') continue
    const slug = typeof raw.slug === 'string' ? raw.slug.trim() : ''
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    if (!slug && !name) continue
    const hrefPath = typeof raw.hrefPath === 'string' ? raw.hrefPath : ''
    const keys =
      Array.isArray(raw.keys) && raw.keys.length
        ? [...new Set(raw.keys.filter((key) => typeof key === 'string' && key))]
        : buildModelKeys([slug, name, hrefPath.split('/').pop() || ''])
    if (!keys.length) continue
    const providerName = typeof raw.providerName === 'string' ? raw.providerName : ''
    const providerKey = typeof raw.providerKey === 'string' ? raw.providerKey : ''
    entries.push({
      slug,
      name,
      hrefPath,
      releaseUrl: isHttpsUrl(raw.releaseUrl) ? raw.releaseUrl : INTELLIGENCE_CATALOG_URL,
      releaseDate: isValidDateText(raw.releaseDate) ? raw.releaseDate : '',
      providerName,
      providerKey,
      vendor:
        typeof raw.vendor === 'string' && raw.vendor
          ? raw.vendor
          : vendorKeyOf(providerName) || vendorKeyOf(providerKey),
      keys,
    })
  }
  return entries
}

function applyCachedDetails(entries, details) {
  if (!details || typeof details !== 'object') return
  for (const entry of entries) {
    if (isValidDateText(entry.releaseDate)) continue
    const key = detailKey(entry)
    const value = details[key]
    const date = typeof value === 'string' ? value : value?.releaseDate
    if (isValidDateText(date)) entry.releaseDate = date
  }
}

function detailKey(entry) {
  return entry.slug || entry.releaseUrl
}

async function readCacheFile(dir) {
  const file = path.join(dir, CACHE_FILE)
  let raw
  try {
    raw = await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return { cache: null, error: null }
    return { cache: null, error }
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { cache: null, error: new Error('JSON 格式无效') }
  }
  if (!parsed || parsed.version !== CACHE_VERSION || !Array.isArray(parsed.entries)) {
    return { cache: null, error: new Error('缓存结构无效') }
  }
  const entries = prepareCachedEntries(parsed.entries)
  if (!entries.length) return { cache: null, error: new Error('缓存中没有有效模型') }
  const details = {}
  if (parsed.details && typeof parsed.details === 'object') {
    for (const [key, value] of Object.entries(parsed.details)) {
      const date = typeof value === 'string' ? value : value?.releaseDate
      if (isValidDateText(date)) details[key] = date
    }
  }
  return {
    cache: {
      version: CACHE_VERSION,
      day: typeof parsed.day === 'string' ? parsed.day : '',
      fetchedAt: typeof parsed.fetchedAt === 'string' ? parsed.fetchedAt : '',
      sourceUrl: CATALOG_SOURCE_URL,
      entries,
      details,
    },
    error: null,
  }
}

async function writeCacheFile(dir, cache, pushWarning) {
  if (!dir) return
  const resolvedDir = path.resolve(dir)
  const file = path.join(resolvedDir, CACHE_FILE)
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    await fs.mkdir(resolvedDir, { recursive: true })
    await fs.writeFile(
      temporary,
      JSON.stringify({
        version: CACHE_VERSION,
        day: cache.day,
        fetchedAt: cache.fetchedAt,
        sourceUrl: CATALOG_SOURCE_URL,
        entries: cache.entries,
        details: cache.details,
      }),
      'utf8',
    )
    await fs.rename(temporary, file)
  } catch (error) {
    pushWarning(`目录缓存写入失败：${describeError(error)}`)
    try {
      await fs.unlink(temporary)
    } catch {
      // 忽略清理失败，临时文件不影响主流程。
    }
  }
}

async function loadCatalog({ fetcher, dir, day, timeoutMs, pushWarning, warnings }) {
  const resolvedDir = dir ? path.resolve(dir) : ''
  const memory = resolvedDir ? memoryCache.get(resolvedDir) : null
  if (memory && memory.day === day && memory.cache) {
    applyCachedDetails(memory.cache.entries, memory.cache.details)
    return { entries: memory.cache.entries, cache: memory.cache, fresh: false, fromCache: true }
  }

  let disk = null
  if (resolvedDir) {
    const read = await readCacheFile(resolvedDir)
    if (read.error) pushWarning(`目录缓存读取失败（${describeError(read.error)}），已忽略缓存`)
    if (read.cache) {
      disk = read.cache
      applyCachedDetails(disk.entries, disk.details)
      if (disk.day === day) {
        memoryCache.set(resolvedDir, { day: disk.day, cache: disk })
        return { entries: disk.entries, cache: disk, fresh: false, fromCache: true }
      }
    }
  }

  try {
    const html = await fetchText(fetcher, CATALOG_SOURCE_URL, timeoutMs)
    const payload = extractCatalogFromHtml(html)
    if (!payload || !Array.isArray(payload.rows) || !payload.rows.length) {
      throw new Error('目录内容为空或格式无法识别')
    }
    const entries = normalizeCatalog(payload)
    if (!entries.length) throw new Error('目录未解析到有效模型')
    const cache = {
      version: CACHE_VERSION,
      day,
      fetchedAt: new Date().toISOString(),
      sourceUrl: CATALOG_SOURCE_URL,
      entries,
      details: disk ? { ...disk.details } : {},
    }
    if (resolvedDir) memoryCache.set(resolvedDir, { day, cache })
    return { entries, cache, fresh: true, fromCache: false }
  } catch (error) {
    const fallback = disk || memory?.cache || null
    if (fallback) {
      applyCachedDetails(fallback.entries, fallback.details)
      pushWarning(
        `公开模型目录获取失败（${describeError(error)}），已使用 ${fallback.day || '既有'} 缓存`,
      )
      if (resolvedDir) memoryCache.set(resolvedDir, { day: fallback.day || day, cache: fallback })
      return { entries: fallback.entries, cache: fallback, fresh: false, fromCache: true, stale: true }
    }
    pushWarning(`公开模型目录获取失败（${describeError(error)}），已降级为仅使用已核实资料`)
    return { entries: [], cache: null, fresh: false, fromCache: false }
  }
}

function hasExistingReleaseDate(row) {
  return typeof row?.releaseDate === 'string' && row.releaseDate.trim() !== ''
}

function isDetailUrl(url) {
  if (!isHttpsUrl(url)) return false
  try {
    const parsed = new URL(url)
    return (
      parsed.hostname === 'intelligence.ai' &&
      parsed.pathname.startsWith('/models/') &&
      url !== INTELLIGENCE_CATALOG_URL
    )
  } catch {
    return false
  }
}

/**
 * 为榜单 Row 补全 officialUrl、releaseDate、releaseUrl。
 * 不修改入参；公开目录失败时仅使用已核实的官方资料与已有缓存。
 *
 * @param {Record<string, Array<object>>} boards 各榜单行数组
 * @param {{fetcher?: Function, dir?: string, day?: string, timeoutMs?: number,
 *          detailDelayMs?: number, detailLimit?: number}} [options]
 * @returns {Promise<{boards: Record<string, Array<object>>, warnings: string[]}>}
 */
export async function enrichMetadata(boards, options = {}) {
  const opts = options && typeof options === 'object' ? options : {}
  const sourceBoards = boards && typeof boards === 'object' ? boards : {}
  const warnings = []
  const warningSet = new Set()
  const pushWarning = (message) => {
    const text = String(message ?? '').trim()
    if (text && !warningSet.has(text)) {
      warningSet.add(text)
      warnings.push(text)
    }
  }

  const fetcher = opts.fetcher ?? globalThis.fetch
  const dir = typeof opts.dir === 'string' && opts.dir.trim() ? opts.dir.trim() : ''
  const rawDay = typeof opts.day === 'string' ? opts.day.trim() : ''
  const day = isValidDateText(rawDay) ? rawDay : beijingDay()
  const timeoutMs =
    Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? Number(opts.timeoutMs) : REQUEST_TIMEOUT_MS
  const detailDelayMs =
    Number.isFinite(opts.detailDelayMs) && opts.detailDelayMs >= 0
      ? Number(opts.detailDelayMs)
      : DETAIL_FETCH_INTERVAL_MS
  const detailLimit =
    Number.isFinite(opts.detailLimit) && opts.detailLimit >= 0
      ? Math.floor(opts.detailLimit)
      : MAX_DETAIL_FETCHES

  const resultBoards = {}
  let rowCount = 0
  for (const [key, rows] of Object.entries(sourceBoards)) {
    if (Array.isArray(rows)) {
      resultBoards[key] = rows.slice()
      rowCount += rows.length
    } else {
      resultBoards[key] = rows
    }
  }
  if (!rowCount) return { boards: resultBoards, warnings }

  const catalog = await loadCatalog({ fetcher, dir, day, timeoutMs, pushWarning, warnings })

  const preparedByBoard = new Map()
  const detailQueue = []
  const queuedKeys = new Set()
  for (const [boardKey, rows] of Object.entries(sourceBoards)) {
    if (!Array.isArray(rows)) continue
    const items = []
    for (let index = 0; index < rows.length; index += 1) {
      const original = rows[index]
      if (!original || typeof original !== 'object') {
        items.push({ index, original, official: null, dynamicMatch: null })
        continue
      }
      const official = matchOfficial(original, boardKey)
      const dynamicMatch = matchCatalogEntry(original, catalog.entries, boardKey)
      items.push({ index, original, official, dynamicMatch })
      if (dynamicMatch.conflictDates?.length) {
        pushWarning(
          `公开目录中模型 ${original.name || original.slug || '未命名'} 日期冲突，已留空`,
        )
      }
      if (
        !official.releaseDate &&
        !hasExistingReleaseDate(original) &&
        dynamicMatch.entry &&
        !isValidDateText(dynamicMatch.entry.releaseDate) &&
        isDetailUrl(dynamicMatch.entry.releaseUrl)
      ) {
        const key = detailKey(dynamicMatch.entry)
        if (!queuedKeys.has(key) && detailQueue.length < detailLimit) {
          queuedKeys.add(key)
          detailQueue.push(dynamicMatch.entry)
        }
      }
    }
    preparedByBoard.set(boardKey, items)
  }

  let cacheDirty = Boolean(catalog.fresh && catalog.cache)
  let networkDetailCount = 0
  for (const entry of detailQueue) {
    if (networkDetailCount > 0 && detailDelayMs > 0) await sleep(detailDelayMs)
    networkDetailCount += 1
    try {
      const html = await fetchText(fetcher, entry.releaseUrl, timeoutMs)
      const date = extractReleaseDateFromDetail(html)
      if (!isValidDateText(date)) throw new Error('页面未提供明确的 Model Release date')
      entry.releaseDate = date
      if (catalog.cache) {
        catalog.cache.details[detailKey(entry)] = date
        cacheDirty = true
      }
    } catch (error) {
      pushWarning(`详情页补查失败（${entry.slug || entry.name || '未知模型'}）：${describeError(error)}`)
    }
  }

  for (const [boardKey, rows] of Object.entries(sourceBoards)) {
    if (!Array.isArray(rows)) continue
    const items = preparedByBoard.get(boardKey) || []
    const outputRows = new Array(rows.length)
    for (const item of items) {
      const row = item.original
      if (!row || typeof row !== 'object') {
        outputRows[item.index] = row
        continue
      }
      const official = item.official || {
        vendor: vendorKeyOf(row.creator),
        officialUrl: '',
        releaseDate: '',
        releaseUrl: '',
      }
      const dynamicEntry = item.dynamicMatch?.entry || null
      const officialCandidate =
        official.officialUrl || (official.vendor ? VENDOR_SITES[official.vendor]?.homepage ?? '' : '')
      let candidateDate = official.releaseDate || ''
      let candidateUrl = official.releaseDate && isHttpsUrl(official.releaseUrl) ? official.releaseUrl : ''
      if (!candidateDate && dynamicEntry && isValidDateText(dynamicEntry.releaseDate)) {
        candidateDate = dynamicEntry.releaseDate
        candidateUrl = isHttpsUrl(dynamicEntry.releaseUrl) ? dynamicEntry.releaseUrl : ''
      }

      const existingOfficial = typeof row.officialUrl === 'string' ? row.officialUrl.trim() : ''
      const existingDate = typeof row.releaseDate === 'string' ? row.releaseDate.trim() : ''
      const existingReleaseUrl = typeof row.releaseUrl === 'string' ? row.releaseUrl.trim() : ''

      const finalOfficial = existingOfficial || (isHttpsUrl(officialCandidate) ? officialCandidate : '')
      const finalDate = existingDate || candidateDate || ''
      let finalReleaseUrl = existingReleaseUrl
      if (
        !finalReleaseUrl &&
        candidateDate &&
        candidateUrl &&
        isHttpsUrl(candidateUrl) &&
        (!existingDate || existingDate === candidateDate)
      ) {
        finalReleaseUrl = candidateUrl
      }

      outputRows[item.index] = {
        ...row,
        officialUrl: finalOfficial,
        releaseDate: finalDate,
        releaseUrl: finalReleaseUrl || '',
      }
    }
    resultBoards[boardKey] = outputRows
  }

  if (cacheDirty && catalog.cache && dir) {
    catalog.cache.entries = catalog.entries
    await writeCacheFile(dir, catalog.cache, pushWarning)
  }

  return { boards: resultBoards, warnings }
}

export default enrichMetadata
