/**
 * price.mjs · 模型榜单价匹配与价格源读取。
 *
 * 数据源：
 * - Jutsu 公开图片价格 JSON（CC BY 4.0）
 * - Jutsu 公开视频价格 JSON（CC BY 4.0）
 * - Genativity 开源视频价格 CSV（仅取“明确有声 + 明确分辨率 + 文生/图生视频”的有效行）
 *
 * 口径：
 * - 厂商、型号、版本、显式画质档位、分辨率严格匹配；不因缺少档位而回退到低档或无规格起价；
 * - 图片榜仅生成/编辑对应 mode，默认取 1K / 1024 / 基础价；
 * - 视频榜为有声榜：仅使用 audio=true 的 generate 按秒报价，默认优先 1080p；
 * - 官方报价优先，同条件取最低已验证有效价；排除下架、促销与异常转售变体；
 * - 三条已核实的外部有声报价仅作备用：数据源出现同条件更新报价时不被覆盖。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fetchTextWithTimeout } from './fx.mjs';

export const PRICE_URLS = Object.freeze({
  jutsuImage: 'https://raw.githubusercontent.com/jutsuhq/ai-media-api-prices/main/image-prices.json',
  jutsuVideo: 'https://raw.githubusercontent.com/jutsuhq/ai-media-api-prices/main/prices.json',
  genativity: 'https://raw.githubusercontent.com/genativity/genativity-opendata/main/data/prices.csv',
});

const CACHE_FILES = Object.freeze({
  jutsuImage: 'price-jutsu-image.json',
  jutsuVideo: 'price-jutsu-video.json',
  genativity: 'price-genativity.json',
});

/** 已核实的有声视频备用报价（仅当数据源没有同条件报价时使用）。 */
export const FALLBACK_QUOTES = Object.freeze([
  Object.freeze({
    key: 'pixverse-v7-audio-1080p',
    model: 'PixVerse V7',
    creator: 'PixVerse',
    keys: ['text_to_video', 'image_to_video'],
    resolution: '1080p',
    usd: 32 / 225,
    provider: 'PixVerse',
    official: true,
    spec: '1080p · 有声',
    sourceUrl: 'https://docs.platform.pixverse.ai/pixverse-api-pricing-2394995m0',
    checkedAt: '2026-12-17',
  }),
  Object.freeze({
    key: 'alibaba-happywan-audio-1080p-global',
    model: 'HappyWan',
    creator: 'Alibaba',
    keys: ['text_to_video', 'image_to_video'],
    resolution: '1080p',
    usd: 0.165025,
    provider: 'Alibaba Cloud',
    official: true,
    spec: '1080p · 有声 · Global',
    sourceUrl: 'https://www.alibabacloud.com/blog/from-brief-to-final-cut-happywan-is-now-available_603885',
    checkedAt: '2026-12-17',
  }),
  Object.freeze({
    key: 'meta-muse-video-2-audio-720p',
    model: 'Muse Video 2',
    creator: 'Meta',
    keys: ['text_to_video', 'image_to_video'],
    resolution: '720p',
    usd: 0.08,
    provider: 'OpenRouter',
    official: false,
    spec: '720p · 有声',
    sourceUrl: 'https://openrouter.ai/meta/muse-video-2',
    checkedAt: '2026-12-17',
  }),
  Object.freeze({
    key: 'microsoft-mai-image-2-7-official-preview',
    model: 'MAI-Image-2.7',
    creator: 'Microsoft AI',
    keys: ['text_to_image', 'image_edit'],
    unit: '张',
    usd: 0.035,
    provider: 'Microsoft Foundry',
    official: true,
    spec: '公开预览约价 · 每千张 35 美元折算每张 · 不含额外输入费',
    sourceUrl: 'https://microsoft.ai/news/introducing-mai-image-2-7/',
    checkedAt: '2026-12-17',
  }),
  Object.freeze({
    key: 'microsoft-mai-image-2-7-flash-official-preview',
    model: 'MAI-Image-2.7-Flash',
    creator: 'Microsoft AI',
    keys: ['text_to_image', 'image_edit'],
    unit: '张',
    usd: 0.01,
    provider: 'Microsoft Foundry',
    official: true,
    spec: '公开预览约价 · 每千张 10 美元折算每张 · 不含额外输入费',
    sourceUrl: 'https://microsoft.ai/news/introducing-mai-image-2-7/',
    checkedAt: '2026-12-17',
  }),
]);

const QUALITY_TOKENS = new Set([
  'low',
  'medium',
  'high',
  'max',
  'quality',
  'fast',
  'turbo',
  'pro',
  'mini',
  'lite',
  'standard',
  'draft',
  'balanced',
  'flash',
]);

const QUALITY_ALIASES = Object.freeze({
  std: 'standard',
  standard: 'standard',
  maximum: 'max',
  highest: 'max',
  high: 'high',
  medium: 'medium',
  med: 'medium',
  low: 'low',
  verylow: 'very low',
  very_low: 'very low',
  max: 'max',
  quality: 'quality',
  fast: 'fast',
  turbo: 'turbo',
  pro: 'pro',
  mini: 'mini',
  lite: 'lite',
  draft: 'draft',
  balanced: 'balanced',
  flash: 'flash',
});

const MAKER_ALIASES = new Map([
  ['openai', 'openai'],
  ['google', 'google'],
  ['googledeepmind', 'google'],
  ['deepmind', 'google'],
  ['alibaba', 'alibaba'],
  ['alibabacloud', 'alibaba'],
  ['alibabaath', 'alibaba'],
  ['alibabagroup', 'alibaba'],
  ['bytedance', 'bytedance'],
  ['bytedanceseed', 'bytedance'],
  ['bytedance', 'bytedance'],
  ['kuaishou', 'kuaishou'],
  ['kling', 'kuaishou'],
  ['klingai', 'kuaishou'],
  ['blackforestlabs', 'bfl'],
  ['bfl', 'bfl'],
  ['luma', 'luma'],
  ['lumaai', 'luma'],
  ['minimax', 'minimax'],
  ['minimaxi', 'minimax'],
  ['xai', 'xai'],
  ['spacexai', 'xai'],
  ['meta', 'meta'],
  ['metaai', 'meta'],
  ['facebook', 'meta'],
  ['pixverse', 'pixverse'],
  ['pixverseai', 'pixverse'],
  ['pixversechina', 'pixverse'],
  ['tencent', 'tencent'],
  ['hunyuan', 'tencent'],
  ['microsoft', 'microsoft'],
  ['microsoftai', 'microsoft'],
  ['stabilityai', 'stability'],
  ['stability', 'stability'],
  ['runway', 'runway'],
  ['runwayml', 'runway'],
  ['lightricks', 'lightricks'],
  ['ltx', 'lightricks'],
  ['shengshu', 'shengshu'],
  ['vidu', 'shengshu'],
  ['midjourney', 'midjourney'],
  ['ideogram', 'ideogram'],
  ['recraft', 'recraft'],
  ['reve', 'reve'],
  ['bria', 'bria'],
  ['hidream', 'hidream'],
  ['higgsfield', 'higgsfield'],
  ['krea', 'krea'],
  ['sourceful', 'sourceful'],
  ['heygen', 'heygen'],
  ['muse', 'meta'],
]);

const FAMILY_MAKERS = new Map([
  ['flux', 'bfl'],
  ['gemini', 'google'],
  ['grok', 'xai'],
  ['hailuo', 'minimax'],
  ['happyhorse', 'alibaba'],
  ['heygen', 'heygen'],
  ['kling', 'kuaishou'],
  ['ltx', 'lightricks'],
  ['luma ray', 'luma'],
  ['pixverse', 'pixverse'],
  ['runway', 'runway'],
  ['seedance', 'bytedance'],
  ['sora', 'openai'],
  ['veo', 'google'],
  ['vidu', 'shengshu'],
  ['wan', 'alibaba'],
]);

const BRAND_PREFIXES = Object.freeze({
  google: [['google']],
  openai: [['openai']],
  minimax: [['mini', 'max'], ['minimax']],
  meta: [['meta']],
  alibaba: [['alibaba']],
  bytedance: [['bytedance']],
  kuaishou: [['kuaishou']],
  bfl: [['black', 'forest', 'labs']],
});

const MODEL_BASE_ALIASES = new Map([
  ['grok imagine image', 'grok imagine'],
]);

function normalizeQuality(value) {
  const text = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[()（）]/g, '')
    .replace(/\s+/g, ' ');
  if (!text) return '';
  if (QUALITY_ALIASES[text]) return QUALITY_ALIASES[text];
  const compact = text.replace(/[\s_-]+/g, '');
  if (QUALITY_ALIASES[compact]) return QUALITY_ALIASES[compact];
  return '';
}

function canonicalMaker(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const compact = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!compact) return '';
  return MAKER_ALIASES.get(compact) || compact;
}

function inferMakerFromFamily(family) {
  const text = String(family ?? '').trim().toLowerCase();
  if (!text) return '';
  if (FAMILY_MAKERS.has(text)) return FAMILY_MAKERS.get(text);
  for (const [name, maker] of FAMILY_MAKERS) {
    if (text.includes(name)) return maker;
  }
  return canonicalMaker(text);
}

function inferMakerFromModel(value) {
  const text = String(value ?? '').trim().toLowerCase();
  if (!text) return '';
  if (/veo|gemini|imagen|nano banana/.test(text)) return 'google';
  if (/sora|gpt image|gpt-image/.test(text)) return 'openai';
  if (/kling/.test(text)) return 'kuaishou';
  if (/seedance|seedream/.test(text)) return 'bytedance';
  if (/flux/.test(text)) return 'bfl';
  if (/(^|[^a-z])wan($|[^a-z])|wan\s*\d|qwen|happyhorse|happyhorse|happywan/.test(text)) return 'alibaba';
  if (/hailuo|minimax/.test(text)) return 'minimax';
  if (/grok/.test(text)) return 'xai';
  if (/luma|photon|ray\s*\d/.test(text)) return 'luma';
  if (/pixverse|pix\s*verse/.test(text)) return 'pixverse';
  if (/vidu/.test(text)) return 'shengshu';
  if (/runway|gen-?\s*4|aleph/.test(text)) return 'runway';
  if (/ideogram/.test(text)) return 'ideogram';
  if (/recraft/.test(text)) return 'recraft';
  if (/midjourney/.test(text)) return 'midjourney';
  if (/hidream/.test(text)) return 'hidream';
  if (/bria/.test(text)) return 'bria';
  if (/higgsfield/.test(text)) return 'higgsfield';
  if (/krea/.test(text)) return 'krea';
  if (/microsoft|mai-image/.test(text)) return 'microsoft';
  if (/tencent|hunyuan/.test(text)) return 'tencent';
  if (/stability|stable diffusion/.test(text)) return 'stability';
  if (/reve/.test(text)) return 'reve';
  if (/muse video|muse-video/.test(text)) return 'meta';
  if (/ltx/.test(text)) return 'lightricks';
  if (/heygen/.test(text)) return 'heygen';
  if (/sourceful/.test(text)) return 'sourceful';
  return '';
}

function splitCamel(text) {
  return String(text ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
}

/** 英文/数字切分为稳定 token：驼峰、字母数字边界、标点均拆开。 */
export function tokenize(text) {
  const spaced = splitCamel(text)
    .replace(/([A-Za-z])([0-9])/g, '$1 $2')
    .replace(/([0-9])([A-Za-z])/g, '$1 $2');
  return spaced
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function canonicalModelTokens(text, isVideo) {
  let tokens = tokenize(text);
  if (isVideo) tokens = tokens.filter((token) => token !== 'video');
  const joined = tokens.join(' ');
  if (MODEL_BASE_ALIASES.has(joined)) {
    tokens = MODEL_BASE_ALIASES.get(joined).split(' ');
  }
  return tokens;
}

function normalizeResolution(value) {
  const text = String(value ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (!text || text === 'none') return '';
  if (/^\d{3,4}x\d{3,4}$/.test(text)) return text;
  if (/^\d+(?:\.\d+)?k$/.test(text)) return text;
  if (/^\d{3,4}p$/.test(text)) return text;
  if (/^\d{3,4}px$/.test(text)) return text;
  if (/^\d{3,4}$/.test(text)) return text;
  return text;
}

const RES_TOKEN_RE = /(?:^|[^a-z0-9])(\d{3,4}\s*x\s*\d{3,4}|\d{3,4}p|\d+(?:\.\d+)?k)(?=$|[^a-z0-9])/gi;

function extractResolution(text) {
  RES_TOKEN_RE.lastIndex = 0;
  const match = RES_TOKEN_RE.exec(String(text ?? ''));
  if (!match) return '';
  return normalizeResolution(match[1]);
}

function normalizeParenQuality(inner) {
  return normalizeQuality(inner);
}

const AUDIO_PAREN_RE = /^(audio|with\s*audio|sound|有声|含音频|no\s*audio|silent|无声)$/i;

/**
 * 解析榜单单行名称：
 * - 括号中的 (max)/(high)/(low)/(medium)/(Quality) 等作为显式画质档位；
 * - 名称中指定的分辨率优先（如 720p、1080p、4K）；
 * - 其余文本进入型号 tokens，保持版本号严格。
 */
export function parseBoardName(name, { isVideo = false } = {}) {
  const raw = String(name ?? '').trim();
  const resolution = extractResolution(raw);
  let cleaned = raw.replace(RES_TOKEN_RE, (match, token) => {
    const start = match.indexOf(token);
    return start > 0 ? match.slice(0, start) : ' ';
  });
  let quality = '';
  cleaned = cleaned.replace(/[（(]([^）)]*)[）)]/g, (all, inner) => {
    const innerText = String(inner ?? '').trim();
    if (!innerText) return ' ';
    const parsedQuality = normalizeParenQuality(innerText);
    if (parsedQuality) {
      if (!quality) quality = parsedQuality;
      return ' ';
    }
    if (AUDIO_PAREN_RE.test(innerText)) return ' ';
    return ` ${innerText} `;
  });
  const tokens = canonicalModelTokens(cleaned, isVideo);
  return { tokens, quality, resolution };
}

function isAnomalyVariant(variant) {
  const text = String(variant ?? '').trim().toLowerCase();
  if (!text) return false;
  return /relay\s*channel|draft\s*completion|unofficial\s*route|less\s*restriction/.test(text);
}

function tierMaxQuality(notes) {
  const text = String(notes ?? '');
  if (/\btier\s*:[^;·]*·\s*max\b/i.test(text)) return 'max';
  return '';
}

function suffixQuality(tokens) {
  if (!tokens.length) return '';
  const last = tokens[tokens.length - 1];
  if (!QUALITY_TOKENS.has(last)) return '';
  return normalizeQuality(last);
}

function modelVariants(tokens, maker) {
  const variants = [tokens];
  const prefixes = BRAND_PREFIXES[maker] || [];
  for (const prefix of prefixes) {
    if (prefix.length >= tokens.length) continue;
    if (prefix.every((token, index) => tokens[index] === token)) {
      const rest = tokens.slice(prefix.length);
      if (rest.length && !variants.some((item) => equalTokens(item, rest))) variants.push(rest);
    }
  }
  return variants;
}

function equalTokens(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isPrefix(prefix, tokens) {
  if (prefix.length > tokens.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (prefix[i] !== tokens[i]) return false;
  }
  return true;
}

function modelTokensMatch(queryTokens, queryQuality, candidate) {
  for (const qv of queryTokens) {
    for (const cv of candidate.modelVariants) {
      if (equalTokens(qv, cv)) {
        if (!queryQuality || candidate.quality === queryQuality) return true;
        continue;
      }
      // 查询名带 SKU 质量后缀（如 FLUX 3.1 Image Fast），数据型号只到基础名 + quality 字段
      if (cv.length < qv.length && isPrefix(cv, qv)) {
        const extra = qv.slice(cv.length);
        if (extra.length === 1 && QUALITY_TOKENS.has(extra[0])) {
          const tokenQuality = normalizeQuality(extra[0]);
          if (candidate.quality === tokenQuality && (!queryQuality || queryQuality === tokenQuality)) {
            return true;
          }
        }
      }
      // 括号显式指定画质时，允许数据型号本身以该质量后缀命名（如 FLUX 3.1 Image Fast）
      if (qv.length < cv.length && isPrefix(qv, cv)) {
        const extra = cv.slice(qv.length);
        if (extra.length === 1 && QUALITY_TOKENS.has(extra[0])) {
          const tokenQuality = normalizeQuality(extra[0]);
          if (queryQuality && queryQuality === tokenQuality &&
            (!candidate.quality || candidate.quality === tokenQuality)) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

function makerMatches(boardMaker, candidateMaker) {
  if (!boardMaker) return Boolean(candidateMaker);
  if (!candidateMaker) return false;
  return boardMaker === candidateMaker;
}

function buildModelVariants(modelText, maker, isVideo) {
  const tokens = canonicalModelTokens(modelText, isVideo);
  return modelVariants(tokens, maker);
}

function makeCandidate(fields) {
  const base = {
    kind: fields.kind,
    keys: fields.keys || null,
    maker: fields.maker || '',
    modelVariants: fields.modelVariants,
    quality: fields.quality || '',
    resolution: fields.resolution || '',
    basePrice: fields.basePrice !== false,
    modes: fields.modes || null,
    usd: fields.usd,
    unit: fields.unit,
    provider: fields.provider,
    official: fields.official === true,
    spec: fields.spec,
    sourceUrl: fields.sourceUrl,
    checkedAt: fields.checkedAt,
  };
  return base;
}

function buildJutsuImageCandidates(rows) {
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    if (row.verified === false) continue;
    if (row.gone === true) continue;
    if (isAnomalyVariant(row.variant)) continue;
    const usd = Number(row.usdPerImage);
    if (!Number.isFinite(usd) || usd <= 0) continue;
    if (typeof row.model !== 'string' || !row.model.trim()) continue;
    const modelText = row.variant ? `${row.model} ${row.variant}` : row.model;
    const maker = canonicalMaker(row.maker || inferMakerFromFamily(row.family));
    if (!maker) continue;
    const modelVariantsList = buildModelVariants(modelText, maker, false);
    if (!modelVariantsList[0].length) continue;
    const quality = normalizeQuality(row.quality) || suffixQuality(modelVariantsList[0]) || tierMaxQuality(row.notes);
    const modeText = String(row.mode ?? '');
    const modes = {
      generate: /generate/i.test(modeText),
      edit: /edit/i.test(modeText),
    };
    if (!modes.generate && !modes.edit) continue;
    const displayRes = String(row.res ?? '').trim();
    const resolution = normalizeResolution(displayRes);
    const specParts = [displayRes || '基础价'];
    if (quality) specParts.push(quality);
    out.push(makeCandidate({
      kind: 'image',
      maker,
      modelVariants: modelVariantsList,
      quality,
      resolution,
      basePrice: row.base !== false,
      modes,
      usd,
      unit: '张',
      provider: String(row.provider ?? '').trim() || '未知渠道',
      official: row.official === true,
      spec: specParts.join(' · '),
      sourceUrl: String(row.source ?? '').trim(),
      checkedAt: String(row.checked ?? '').trim(),
    }));
  }
  return out;
}

function buildJutsuVideoCandidates(rows) {
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    if (row.verified !== true) continue;
    if (row.gone === true) continue;
    if (row.promo === true) continue;
    if (String(row.mode ?? '').trim() !== 'generate') continue;
    if (row.audio !== true) continue;
    if (isAnomalyVariant(row.variant)) continue;
    const usd = Number(row.usdPerSec);
    if (!Number.isFinite(usd) || usd <= 0) continue;
    if (typeof row.model !== 'string' || !row.model.trim()) continue;
    const maker = inferMakerFromFamily(row.family) || canonicalMaker(row.maker);
    if (!maker) continue;
    const variantText = row.variant ? ` ${row.variant}` : '';
    const modelText = `${row.model}${variantText}`;
    const variants = buildModelVariants(modelText, maker, true);
    if (!variants[0].length) continue;
    const quality = normalizeQuality(row.quality) || suffixQuality(variants[0]);
    const resolution = normalizeResolution(row.res);
    const specParts = [resolution || '未标分辨率', '有声'];
    if (quality) specParts.push(quality);
    out.push(makeCandidate({
      kind: 'video',
      keys: ['text_to_video', 'image_to_video'],
      maker,
      modelVariants: variants,
      quality,
      resolution,
      basePrice: false,
      usd,
      unit: '秒',
      provider: String(row.provider ?? '').trim() || '未知渠道',
      official: row.official === true,
      spec: specParts.join(' · '),
      sourceUrl: String(row.source ?? '').trim(),
      checkedAt: String(row.checked ?? '').trim(),
    }));
  }
  return out;
}

export function parseCsv(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((item) => item.some((cell) => String(cell).trim() !== ''));
}

/**
 * 解析 Genativity CSV：
 * 正常筛选条件为 audio=1、task 为 t2v/i2v、resolution 明确非空；
 * 其余规格属于正常排除，只计入 stats，不产生 warnings。
 */
export function parseGenativityCsv(csvText) {
  const table = parseCsv(csvText);
  if (!table.length) throw new Error('CSV 为空');
  const header = table[0].map((cell) => String(cell).trim().toLowerCase());
  const required = ['model', 'platform', 'mode', 'task', 'resolution', 'audio', 'usd_per_second', 'promo'];
  const missing = required.filter((name) => !header.includes(name));
  if (missing.length) throw new Error(`CSV 缺少字段：${missing.join(', ')}`);
  const index = new Map(header.map((name, i) => [name, i]));
  const get = (row, name) => {
    const i = index.get(name);
    return i === undefined ? '' : String(row[i] ?? '').trim();
  };

  const stats = { total: 0, selected: 0, skipped: 0, usable: 0 };
  const rows = [];
  for (let i = 1; i < table.length; i += 1) {
    const row = table[i];
    stats.total += 1;
    const audio = get(row, 'audio');
    const task = get(row, 'task').toLowerCase();
    const resolutionRaw = get(row, 'resolution');
    const resolution = normalizeResolution(resolutionRaw);
    const passesSpec = audio === '1' && (task === 't2v' || task === 'i2v') && Boolean(resolution);
    if (!passesSpec) {
      stats.skipped += 1;
      continue;
    }
    stats.selected += 1;
    const promo = get(row, 'promo');
    const mode = get(row, 'mode').toLowerCase();
    const usd = Number(get(row, 'usd_per_second'));
    if (promo === '1' || mode === 'draft') continue;
    if (!Number.isFinite(usd) || usd <= 0) continue;
    const model = get(row, 'model');
    const platform = get(row, 'platform');
    if (!model || !platform) continue;
    rows.push({
      model,
      modelSlug: get(row, 'model_slug'),
      platform,
      mode,
      task,
      resolution,
      usd,
    });
  }
  stats.usable = rows.length;
  return { rows, stats };
}

function buildGenativityCandidates(genativityRows, day) {
  const out = [];
  for (const row of genativityRows) {
    if (!row || typeof row !== 'object') continue;
    const usd = Number(row.usd);
    if (!Number.isFinite(usd) || usd <= 0) continue;
    const maker = inferMakerFromModel(row.model);
    if (!maker) continue;
    const variants = buildModelVariants(row.model, maker, true);
    if (!variants[0].length) continue;
    const quality = normalizeQuality(row.mode);
    const resolution = normalizeResolution(row.resolution);
    const keys = row.task === 't2v'
      ? ['text_to_video']
      : row.task === 'i2v'
        ? ['image_to_video']
        : [];
    if (!keys.length) continue;
    const specParts = [resolution || '未标分辨率', '有声'];
    if (quality) specParts.push(quality);
    out.push(makeCandidate({
      kind: 'video',
      keys,
      maker,
      modelVariants: variants,
      quality,
      resolution,
      usd,
      unit: '秒',
      provider: String(row.platform ?? '').trim() || '未知渠道',
      official: false,
      spec: specParts.join(' · '),
      sourceUrl: PRICE_URLS.genativity,
      checkedAt: day || '',
    }));
  }
  return out;
}

function buildFallbackCandidates() {
  const out = [];
  for (const quote of FALLBACK_QUOTES) {
    const maker = canonicalMaker(quote.creator);
    const unit = quote.unit || '秒';
    const isVideoQuote = unit === '秒';
    const variants = buildModelVariants(quote.model, maker, isVideoQuote);
    out.push(makeCandidate({
      kind: 'fallback',
      keys: quote.keys.slice(),
      maker,
      modelVariants: variants,
      quality: '',
      resolution: isVideoQuote ? normalizeResolution(quote.resolution) : '',
      basePrice: !isVideoQuote,
      modes: isVideoQuote
        ? null
        : {
          generate: quote.keys.includes('text_to_image'),
          edit: quote.keys.includes('image_edit'),
        },
      usd: quote.usd,
      unit,
      provider: quote.provider,
      official: quote.official === true,
      spec: quote.spec,
      sourceUrl: quote.sourceUrl,
      checkedAt: quote.checkedAt,
    }));
  }
  return out;
}

/**
 * 构建行级价格匹配器。
 * @param {{imageRows?:Array, videoRows?:Array, genativityRows?:Array, day?:string}} data
 */
export function buildPriceMatcher(data = {}) {
  const imageCandidates = buildJutsuImageCandidates(Array.isArray(data.imageRows) ? data.imageRows : []);
  const sourceVideoCandidates = [
    ...buildJutsuVideoCandidates(Array.isArray(data.videoRows) ? data.videoRows : []),
    ...buildGenativityCandidates(Array.isArray(data.genativityRows) ? data.genativityRows : [], data.day || ''),
  ];
  const fallbackCandidates = buildFallbackCandidates();
  const imageResAllowed = new Set(['', '1k', '1024x1024', '1024']);

  function candidateMatches(key, query, candidate, isVideo) {
    if (!makerMatches(query.maker, candidate.maker)) return false;
    if (!modelTokensMatch(query.modelVariants, query.quality, candidate)) return false;
    if (isVideo) {
      if (!candidate.keys || !candidate.keys.includes(key)) return false;
      if (query.resolution && candidate.resolution !== query.resolution) return false;
      return true;
    }
    if (key === 'text_to_image' && !candidate.modes.generate) return false;
    if (key === 'image_edit' && !candidate.modes.edit) return false;
    if (query.resolution) {
      return candidate.resolution === query.resolution;
    }
    if (!imageResAllowed.has(candidate.resolution)) return false;
    if (candidate.resolution === '' && candidate.basePrice !== true) return false;
    return true;
  }

  function chooseBest(pool, isVideo, query) {
    let list = pool.slice();
    if (isVideo && !query.resolution) {
      const rank = (candidate) => {
        if (candidate.resolution === '1080p') return 4;
        if (candidate.resolution === '720p') return 3;
        if (!candidate.resolution) return 2;
        return 1;
      };
      const maxRank = Math.max(...list.map(rank));
      if (maxRank >= 2) list = list.filter((candidate) => rank(candidate) === maxRank);
    }
    const official = list.filter((candidate) => candidate.official === true);
    if (official.length) list = official;
    list.sort((a, b) => {
      const diff = a.usd - b.usd;
      if (diff !== 0) return diff;
      return String(a.provider).localeCompare(String(b.provider)) || String(a.key || '').localeCompare(String(b.key || ''));
    });
    return list[0] || null;
  }

  return function matchPrice(key, row, fx) {
    if (!row || typeof row !== 'object') return null;
    const isVideo = key === 'text_to_video' || key === 'image_to_video';
    const isImage = key === 'text_to_image' || key === 'image_edit';
    if (!isVideo && !isImage) return null;
    const displayName = String(row.name ?? row.slug ?? '').trim();
    if (!displayName) return null;
    const parsed = parseBoardName(displayName, { isVideo });
    if (!parsed.tokens.length) return null;
    const maker = canonicalMaker(row.creator);
    const query = {
      maker,
      quality: isImage ? parsed.quality : parsed.quality,
      resolution: parsed.resolution,
      modelVariants: modelVariants(parsed.tokens, maker),
    };

    const sourcePool = isVideo ? sourceVideoCandidates : imageCandidates;
    const matchedSource = sourcePool.filter((candidate) => candidateMatches(key, query, candidate, isVideo));
    let best = matchedSource.length ? chooseBest(matchedSource, isVideo, query) : null;
    if (!best) {
      // 备用报价只在数据源没有任何同条件报价时启用，避免覆盖后续新增报价
      const matchedFallback = fallbackCandidates.filter((candidate) => {
        if (!makerMatches(query.maker, candidate.maker)) return false;
        if (!modelTokensMatch(query.modelVariants, query.quality, candidate)) return false;
        if (!candidate.keys || !candidate.keys.includes(key)) return false;
        if (isVideo) {
          if (query.resolution && candidate.resolution !== query.resolution) return false;
          return true;
        }
        if (key === 'text_to_image' && !candidate.modes.generate) return false;
        if (key === 'image_edit' && !candidate.modes.edit) return false;
        if (query.resolution) return candidate.resolution === query.resolution;
        if (!imageResAllowed.has(candidate.resolution)) return false;
        if (candidate.resolution === '' && candidate.basePrice !== true) return false;
        return true;
      });
      if (matchedFallback.length) best = chooseBest(matchedFallback, isVideo, query);
    }
    if (!best) return null;

    const cny = fx && Number.isFinite(fx.rate) && fx.rate > 0
      ? Math.round(best.usd * fx.rate * 10000) / 10000
      : null;
    return {
      cny,
      usd: best.usd,
      unit: best.unit,
      provider: best.provider,
      official: best.official === true,
      spec: best.spec,
      sourceUrl: best.sourceUrl || '',
      checkedAt: best.checkedAt || '',
    };
  };
}

function parseJutsuJson(text, label) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`${label} JSON 格式无效`);
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.rows)) {
    throw new Error(`${label} 缺少 rows 数组`);
  }
  for (const row of data.rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error(`${label} 行结构无效`);
    }
  }
  if (data.rows.length && !data.rows.some((row) => typeof row.model === 'string' && row.model.trim())) {
    throw new Error(`${label} 缺少 model 字段`);
  }
  return { rows: data.rows, updated: typeof data.updated === 'string' ? data.updated : '' };
}

function errorMessage(error, fallback) {
  if (error instanceof Error && error.message) return error.message;
  const text = String(error ?? '').trim();
  return text || fallback;
}

async function readSourceCache(dir, cacheFile) {
  if (!dir) return null;
  try {
    const text = await fs.readFile(path.join(path.resolve(dir), cacheFile), 'utf8');
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.text !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

async function writeSourceCache(dir, cacheFile, payload) {
  if (!dir) return;
  const resolved = path.resolve(dir);
  await fs.mkdir(resolved, { recursive: true });
  const target = path.join(resolved, cacheFile);
  const temp = path.join(resolved, `.${cacheFile}.${process.pid}.${Date.now()}.tmp`);
  try {
    await fs.writeFile(temp, JSON.stringify(payload), 'utf8');
    await fs.rename(temp, target);
  } catch (error) {
    try {
      await fs.unlink(temp);
    } catch {
      /* 临时文件可能未创建 */
    }
    throw error;
  }
}

function sourceDate(parsed, config) {
  if (config.kind === 'jutsu') return parsed.updated || '';
  return '';
}

async function loadOneSource(config, options) {
  const { fetcher, dir, day, timeoutMs } = options;
  const warnings = [];
  const cached = await readSourceCache(dir, config.cacheFile);
  try {
    const text = await fetchTextWithTimeout(fetcher, config.url, {
      timeoutMs,
      maxBytes: config.maxBytes,
    });
    const parsed = config.parse(text, { day });
    try {
      await writeSourceCache(dir, config.cacheFile, {
        schemaVersion: 1,
        url: config.url,
        savedAt: new Date().toISOString(),
        day: day || '',
        updated: sourceDate(parsed, config),
        text,
      });
    } catch (error) {
      warnings.push(`${config.label}缓存写入失败：${errorMessage(error, '未知错误')}`);
    }
    return { parsed, warnings };
  } catch (error) {
    const message = errorMessage(error, '未知错误');
    if (cached) {
      try {
        const parsed = config.parse(cached.text, { day });
        const dateText = sourceDate(parsed, config) || cached.updated || '';
        const savedText = cached.savedAt ? `，缓存保存于 ${cached.savedAt}` : '';
        const datePart = dateText ? `，数据日期 ${dateText}` : '';
        const stale = day && dateText && dateText < day ? `，早于 ${day}，数据可能已过期` : '';
        warnings.push(`${config.label}更新失败，已使用最近缓存${datePart}${savedText}${stale}：${message}`);
        return { parsed, warnings };
      } catch (cacheError) {
        warnings.push(`${config.label}更新失败，且缓存不可用：${message}；缓存解析失败：${errorMessage(cacheError, '未知错误')}`);
        return { parsed: config.empty(), warnings };
      }
    }
    warnings.push(`${config.label}更新失败且无可用缓存：${message}`);
    return { parsed: config.empty(), warnings };
  }
}

/**
 * 拉取三类价格数据；单个来源失败不影响其他来源，并尽量回退到本地缓存。
 * @param {{fetcher?:Function, dir?:string, day?:string, timeoutMs?:number}} options
 * @returns {Promise<{imageRows:Array, videoRows:Array, genativityRows:Array, stats:object, warnings:string[]}>}
 */
export async function loadPriceSources(options = {}) {
  const fetcher = options.fetcher ?? globalThis.fetch;
  const dir = options.dir || '';
  const day = String(options.day ?? '').trim();
  const timeoutMs = options.timeoutMs;
  const base = { fetcher, dir, day, timeoutMs };

  const configs = [
    {
      key: 'jutsuImage',
      label: 'Jutsu 图片价格源',
      url: PRICE_URLS.jutsuImage,
      cacheFile: CACHE_FILES.jutsuImage,
      maxBytes: 12 * 1024 * 1024,
      kind: 'jutsu',
      parse: (text) => parseJutsuJson(text, 'Jutsu 图片价格源'),
      empty: () => ({ rows: [], updated: '' }),
    },
    {
      key: 'jutsuVideo',
      label: 'Jutsu 视频价格源',
      url: PRICE_URLS.jutsuVideo,
      cacheFile: CACHE_FILES.jutsuVideo,
      maxBytes: 12 * 1024 * 1024,
      kind: 'jutsu',
      parse: (text) => parseJutsuJson(text, 'Jutsu 视频价格源'),
      empty: () => ({ rows: [], updated: '' }),
    },
    {
      key: 'genativity',
      label: 'Genativity 视频价格源',
      url: PRICE_URLS.genativity,
      cacheFile: CACHE_FILES.genativity,
      maxBytes: 12 * 1024 * 1024,
      kind: 'genativity',
      parse: (text) => parseGenativityCsv(text),
      empty: () => ({ rows: [], stats: { total: 0, selected: 0, skipped: 0, usable: 0 } }),
    },
  ];

  const results = await Promise.all(configs.map((config) => loadOneSource(config, base)));
  const warnings = results.flatMap((item) => item.warnings);
  const imageParsed = results[0].parsed;
  const videoParsed = results[1].parsed;
  const genativityParsed = results[2].parsed;
  return {
    imageRows: Array.isArray(imageParsed.rows) ? imageParsed.rows : [],
    videoRows: Array.isArray(videoParsed.rows) ? videoParsed.rows : [],
    genativityRows: Array.isArray(genativityParsed.rows) ? genativityParsed.rows : [],
    genativityStats: genativityParsed.stats || { total: 0, selected: 0, skipped: 0, usable: 0 },
    warnings,
  };
}
