/**
 * enrich.mjs · 榜单价格与汇率补充入口。
 *
 * enrichBoards(boards, { fetcher, dir, day }) 返回 { boards, fx, warnings }：
 * 1. 如存在 metadata.mjs，则先调用其 enrichMetadata 补充元数据，单独隔离其异常；
 * 2. 并行读取价格源（Jutsu 图片/视频、Genativity）与 ECB 汇率，失败时保留其他来源与最近缓存；
 * 3. 为四个榜单逐行写入 price（无匹配写 null），汇率缺失时 price.cny 为 null；
 * 4. warnings 只记录实际异常与时效说明，不记录正常筛选统计。
 */
import { loadFx } from './fx.mjs';
import { buildPriceMatcher, loadPriceSources } from './price.mjs';

const BOARD_KEYS = new Set(['text_to_image', 'image_edit', 'text_to_video', 'image_to_video']);
const BOARD_UNITS = Object.freeze({
  text_to_image: '张',
  image_edit: '张',
  text_to_video: '秒',
  image_to_video: '秒',
});

/** 价格对象必须单位与榜单一致且美元金额为有效数值。 */
function isValidBoardPrice(price, unit) {
  return Boolean(price) && typeof price === 'object' && !Array.isArray(price) &&
    price.unit === unit &&
    typeof price.usd === 'number' && Number.isFinite(price.usd) && price.usd >= 0;
}

function convertToCny(usd, fx) {
  return fx && Number.isFinite(fx.rate) && fx.rate > 0
    ? Math.round(usd * fx.rate * 10000) / 10000
    : null;
}

/** 北京时间自然日 YYYY-MM-DD。 */
export function beijingDay(now = Date.now()) {
  const shifted = new Date(now + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

function normalizeDay(value) {
  const text = String(value ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  return beijingDay();
}

function errorMessage(error, fallback) {
  if (error instanceof Error && error.message) return error.message;
  const text = String(error ?? '').trim();
  return text || fallback;
}

function isMissingMetadataModule(error) {
  const code = error && typeof error === 'object' ? error.code : '';
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (code === 'ERR_MODULE_NOT_FOUND' || /Cannot find module|Cannot find package/i.test(message)) &&
    /metadata\.mjs/i.test(message);
}

/**
 * 元数据补充：允许 options.metadata 注入桩，或 options.loadMetadata() 注入加载器；
 * 默认动态加载同目录 metadata.mjs。模块不存在时静默跳过，模块执行失败时隔离并记录告警。
 */
async function applyMetadata(boards, options) {
  const warnings = [];
  let mod = null;
  if (options && options.metadata !== undefined) {
    mod = options.metadata;
  } else if (options && typeof options.loadMetadata === 'function') {
    try {
      mod = await options.loadMetadata();
    } catch (error) {
      warnings.push(`元数据补充模块加载失败：${errorMessage(error, '未知错误')}`);
      return { boards, warnings };
    }
  } else {
    try {
      mod = await import('./metadata.mjs');
    } catch (error) {
      if (isMissingMetadataModule(error)) return { boards, warnings };
      warnings.push(`元数据补充模块加载失败：${errorMessage(error, '未知错误')}`);
      return { boards, warnings };
    }
  }
  if (!mod || typeof mod.enrichMetadata !== 'function') {
    return { boards, warnings };
  }
  try {
    const result = await mod.enrichMetadata(boards, {
      fetcher: options.fetcher,
      dir: options.dir,
      day: options.day,
    });
    if (!result || typeof result !== 'object' || !result.boards || typeof result.boards !== 'object' || Array.isArray(result.boards)) {
      warnings.push('元数据补充返回格式异常，已忽略');
      return { boards, warnings };
    }
    if (Array.isArray(result.warnings)) {
      for (const item of result.warnings) {
        if (typeof item === 'string' && item.trim()) warnings.push(item.trim());
      }
    }
    return { boards: result.boards, warnings };
  } catch (error) {
    warnings.push(`元数据补充失败：${errorMessage(error, '未知错误')}`);
    return { boards, warnings };
  }
}

function mergeBoardObjects(baseBoards, metaBoards) {
  const keys = new Set([
    ...Object.keys(baseBoards && typeof baseBoards === 'object' ? baseBoards : {}),
    ...Object.keys(metaBoards && typeof metaBoards === 'object' ? metaBoards : {}),
  ]);
  const merged = {};
  for (const key of keys) {
    if (Array.isArray(metaBoards && metaBoards[key])) {
      merged[key] = metaBoards[key];
    } else if (Array.isArray(baseBoards && baseBoards[key])) {
      merged[key] = baseBoards[key];
    } else {
      merged[key] = [];
    }
  }
  return merged;
}

/**
 * 为四个模型榜补充汇率、价格与可选元数据。
 * @param {{[key:string]: Array}} boards
 * @param {{fetcher?:Function, dir?:string, day?:string, metadata?:object, loadMetadata?:Function, timeoutMs?:number}} options
 * @returns {Promise<{boards:object, fx:{rate:number,date:string}|null, warnings:string[]}>}
 */
export async function enrichBoards(boards, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const fetcher = opts.fetcher ?? globalThis.fetch;
  const dir = opts.dir || '';
  const day = normalizeDay(opts.day);
  const inputBoards = boards && typeof boards === 'object' && !Array.isArray(boards) ? boards : {};

  const metadataResult = await applyMetadata(inputBoards, {
    ...opts,
    fetcher,
    dir,
    day,
  });
  const workingBoards = mergeBoardObjects(inputBoards, metadataResult.boards);

  const [priceResult, fxResult] = await Promise.all([
    loadPriceSources({ fetcher, dir, day, timeoutMs: opts.timeoutMs }),
    loadFx({ fetcher, dir, day, timeoutMs: opts.timeoutMs }),
  ]);

  const warnings = [
    ...metadataResult.warnings,
    ...priceResult.warnings,
    ...fxResult.warnings,
  ];

  const fx = fxResult.fx;
  const matcher = buildPriceMatcher({
    imageRows: priceResult.imageRows,
    videoRows: priceResult.videoRows,
    genativityRows: priceResult.genativityRows,
    day,
  });

  const output = {};
  for (const [key, value] of Object.entries(workingBoards)) {
    const rows = Array.isArray(value) ? value : [];
    if (!BOARD_KEYS.has(key)) {
      output[key] = rows.map((row) => (row && typeof row === 'object' && !Array.isArray(row) ? { ...row } : row));
      continue;
    }
    output[key] = rows.map((row) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
      const unit = BOARD_UNITS[key];
      const matched = matcher(key, row, fx);
      const official = isValidBoardPrice(matched, unit) && matched.official === true
        ? matched
        : null;
      const reference = isValidBoardPrice(row.price, unit) ? row.price : null;
      const channel = isValidBoardPrice(matched, unit) ? matched : null;
      // 口径优先级：同口径厂商官方价 → AA 有效参考价（附人民币换算）→ 渠道价。
      let price = official;
      if (!price && reference) {
        price = { ...reference, cny: convertToCny(reference.usd, fx) };
      }
      if (!price && channel) price = channel;
      return { ...row, price };
    });
  }

  return { boards: output, fx, warnings };
}
