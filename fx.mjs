/**
 * fx.mjs · 美元兑人民币汇率（欧洲央行每日参考汇率，带本地缓存）。
 *
 * 口径：从 ECB 每日 XML 同一交易日中读取 USD 与 CNY，换算 1 USD = CNY / USD。
 * 约定：拉取失败时保留最近一次有效缓存并在 warnings 中说明来源日期与时效；
 * 无可用缓存时返回 fx=null，由上游把人民币价格写为 null。
 */
import fs from 'node:fs/promises';
import path from 'node:path';

export const FX_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
export const FX_CACHE_FILE = 'fx-cache.json';
export const FX_SOURCE = 'ECB';
export const DEFAULT_TIMEOUT_MS = 8000;
const MAX_XML_BYTES = 2 * 1024 * 1024;

function errorMessage(error, fallback) {
  if (error instanceof Error && error.message) return error.message;
  const text = String(error ?? '').trim();
  return text || fallback;
}

function validDateKey(value) {
  const text = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return '';
  const [year, month, day] = text.split('-').map(Number);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return '';
  const date = new Date(Date.UTC(2000, 0, 1));
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return '';
  }
  return text;
}

function parsePositiveRate(raw, currency) {
  if (raw === undefined || raw === null) throw new Error(`ECB ${currency} 缺少汇率`);
  const text = String(raw).trim();
  if (!text) throw new Error(`ECB ${currency} 汇率为空`);
  const numeric = Number(text);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    throw new Error(`ECB ${currency} 汇率不是正数`);
  }
  return numeric;
}

/**
 * 解析 ECB 每日 XML，只接受同一交易日同时包含 USD 与 CNY 的报价。
 * @param {string} xml
 * @returns {{rate:number,date:string,source:string,cny:number,usd:number}}
 */
export function parseEcbXml(xml) {
  if (typeof xml !== 'string' || !xml.trim()) throw new Error('ECB 汇率 XML 为空');
  const text = xml.trim();
  if (!/<Cube\b/i.test(text)) throw new Error('ECB 汇率 XML 格式异常');

  const grouped = new Map();
  const timeCubeRe = /<Cube\b([^>]*\btime\s*=\s*["']([^"']+)["'][^>]*)>([\s\S]*?)<\/Cube>/gi;
  let timeMatch;
  while ((timeMatch = timeCubeRe.exec(text)) !== null) {
    const date = validDateKey(timeMatch[2]);
    if (!date) throw new Error(`ECB 汇率日期无效：${String(timeMatch[2]).slice(0, 40)}`);
    const bucket = grouped.get(date) || {};
    const inner = timeMatch[3];
    const nodeRe = /<Cube\b([^>]*)>/gi;
    let nodeMatch;
    while ((nodeMatch = nodeRe.exec(inner)) !== null) {
      const attrs = nodeMatch[1];
      const currencyMatch = /\bcurrency\s*=\s*["']([^"']+)["']/i.exec(attrs);
      if (!currencyMatch) continue;
      const currency = currencyMatch[1].trim().toUpperCase();
      if (currency !== 'CNY' && currency !== 'USD') continue;
      const rateMatch = /\brate\s*=\s*["']([^"']*)["']/i.exec(attrs);
      bucket[currency] = parsePositiveRate(rateMatch ? rateMatch[1] : undefined, currency);
    }
    grouped.set(date, bucket);
  }
  if (!grouped.size) throw new Error('ECB 汇率 XML 未找到交易日报价');

  const dates = [...grouped.keys()].sort();
  const date = dates[dates.length - 1];
  const latest = grouped.get(date) || {};
  if (!Number.isFinite(latest.CNY) || latest.CNY <= 0) throw new Error('ECB 最新日期缺少有效 CNY 报价');
  if (!Number.isFinite(latest.USD) || latest.USD <= 0) throw new Error('ECB 最新日期缺少有效 USD 报价');
  const rate = latest.CNY / latest.USD;
  if (!Number.isFinite(rate) || rate <= 0) throw new Error('ECB CNY/USD 汇率无效');
  return { rate, date, source: FX_SOURCE, cny: latest.CNY, usd: latest.USD };
}

/**
 * 带超时与大小限制的文本请求。
 * @param {Function} fetcher
 * @param {string} url
 * @param {{timeoutMs?:number, maxBytes?:number}} options
 */
export async function fetchTextWithTimeout(fetcher, url, options = {}) {
  if (typeof fetcher !== 'function') throw new Error('未配置网络请求');
  const timeoutMs = Number.isFinite(Number(options.timeoutMs)) && Number(options.timeoutMs) > 0
    ? Math.min(Math.round(Number(options.timeoutMs)), 120000)
    : DEFAULT_TIMEOUT_MS;
  const maxBytes = Number.isFinite(Number(options.maxBytes)) && Number(options.maxBytes) > 0
    ? Math.round(Number(options.maxBytes))
    : 10 * 1024 * 1024;

  const controller = new AbortController();
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try {
        controller.abort();
      } catch {
        /* 已释放的控制器忽略 */
      }
      reject(new Error(`请求超时（${timeoutMs} 毫秒）`));
    }, timeoutMs);
  });

  try {
    const requestPromise = Promise.resolve().then(() =>
      fetcher(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          accept: 'application/json,text/csv,application/xml,text/xml,*/*',
          'user-agent': 'dsh-visual-workbench/1.0.0 (offline-plugin)',
        },
      })
    );
    const response = await Promise.race([requestPromise, timeoutPromise]);
    if (!response) throw new Error('请求无响应');
    const status = typeof response.status === 'number' ? response.status : 200;
    if (response.ok === false || status < 200 || status >= 300) {
      throw new Error(`HTTP ${status}`);
    }

    let text = '';
    if (typeof response.text === 'function') {
      text = await Promise.race([response.text(), timeoutPromise]);
    } else if (typeof response.arrayBuffer === 'function') {
      const buffer = Buffer.from(await Promise.race([response.arrayBuffer(), timeoutPromise]));
      if (buffer.byteLength > maxBytes) throw new Error('响应内容过大');
      text = buffer.toString('utf8');
    } else if (typeof response.json === 'function') {
      text = JSON.stringify(await Promise.race([response.json(), timeoutPromise]));
    } else {
      throw new Error('响应内容无法读取');
    }
    if (typeof text !== 'string') throw new Error('响应不是文本');
    if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error('响应内容过大');
    return text;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

function cachePath(dir) {
  return dir ? path.join(path.resolve(dir), FX_CACHE_FILE) : '';
}

function normalizeCache(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rate = Number(raw.rate);
  const date = validDateKey(raw.date);
  if (!Number.isFinite(rate) || rate <= 0 || !date) return null;
  return { rate, date, savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : '' };
}

async function readCache(dir) {
  if (!dir) return null;
  try {
    const text = await fs.readFile(cachePath(dir), 'utf8');
    return normalizeCache(JSON.parse(text));
  } catch {
    return null;
  }
}

async function writeCache(dir, payload) {
  if (!dir) return;
  const resolved = path.resolve(dir);
  await fs.mkdir(resolved, { recursive: true });
  const target = path.join(resolved, FX_CACHE_FILE);
  const temp = path.join(resolved, `.${FX_CACHE_FILE}.${process.pid}.${Date.now()}.tmp`);
  try {
    await fs.writeFile(temp, JSON.stringify(payload, null, 2), 'utf8');
    await fs.rename(temp, target);
  } catch (error) {
    try {
      await fs.unlink(temp);
    } catch {
      /* 临时文件可能未生成 */
    }
    throw error;
  }
}

/**
 * 获取最新 ECB 汇率，失败时回退到最近缓存。
 * @param {{fetcher?:Function, dir?:string, day?:string, timeoutMs?:number}} options
 * @returns {Promise<{fx:{rate:number,date:string}|null, warnings:string[]}>}
 */
export async function loadFx(options = {}) {
  const fetcher = options.fetcher ?? globalThis.fetch;
  const dir = options.dir || '';
  const day = validDateKey(options.day) || '';
  const warnings = [];
  const cached = await readCache(dir);

  try {
    const xml = await fetchTextWithTimeout(fetcher, FX_URL, {
      timeoutMs: options.timeoutMs,
      maxBytes: MAX_XML_BYTES,
    });
    const parsed = parseEcbXml(xml);
    const savedAt = new Date().toISOString();
    try {
      await writeCache(dir, {
        schemaVersion: 1,
        rate: parsed.rate,
        date: parsed.date,
        savedAt,
      });
    } catch (error) {
      warnings.push(`ECB 汇率缓存写入失败：${errorMessage(error, '未知错误')}`);
    }
    return { fx: { rate: parsed.rate, date: parsed.date }, warnings };
  } catch (error) {
    const message = errorMessage(error, '未知错误');
    if (cached) {
      const stale = day && cached.date < day ? `，早于 ${day}，数据可能已过期` : '';
      warnings.push(`ECB 汇率更新失败，已使用最近缓存（${cached.date}${stale}）：${message}`);
      return { fx: { rate: cached.rate, date: cached.date }, warnings };
    }
    warnings.push(`ECB 汇率更新失败，且无可用缓存，人民币价格记为 null：${message}`);
    return { fx: null, warnings };
  }
}
