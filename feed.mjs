/**
 * 视觉工作台 · Artificial Analysis 媒体榜单抓取（无依赖 Node ESM）。
 *
 * 只请求官方免费媒体端点，固定产出 4 个榜单：
 * - text_to_image：文生图
 * - image_edit：图像编辑
 * - text_to_video：文生视频（AA 有声版 text-to-video-audio）
 * - image_to_video：图生视频（AA 有声版 image-to-video-audio）
 *
 * 单个榜单失败互不影响；遇到 401/429 立即停止后续榜单请求。
 * 错误信息只包含固定中文说明，绝不回传 API Key。
 */

const ORIGIN = 'https://artificialanalysis.ai';
const API_BASE = ORIGIN + '/api/v2/';
const REQUEST_TIMEOUT_MS = 25_000;
const MAX_PAGES = 100;
const MAX_KEY_LENGTH = 1024;

const MESSAGE_NO_KEY = '未配置 Artificial Analysis API Key';
const MESSAGE_BAD_KEY = 'Artificial Analysis API Key 格式无效';
const MESSAGE_NETWORK = '无法连接 Artificial Analysis 官方 API，或请求超时';
const MESSAGE_TIMEOUT = 'Artificial Analysis 官方 API 请求超时';
const MESSAGE_BAD_RESPONSE = 'Artificial Analysis 返回内容格式异常';
const MESSAGE_BAD_JSON = 'Artificial Analysis 返回内容不是有效的 JSON';
const MESSAGE_REDIRECT = 'Artificial Analysis 返回了重定向响应，已拒绝';
const MESSAGE_TIER = 'Artificial Analysis 返回了非免费套餐数据';
const MESSAGE_EMPTY = 'Artificial Analysis 免费端点没有返回该榜单的有效数据';
const MESSAGE_BAD_ROW = 'Artificial Analysis 返回的模型数据存在异常项';
const MESSAGE_DUPLICATE_ID = 'Artificial Analysis 返回的模型 ID 重复';
const MESSAGE_PAGINATION = 'Artificial Analysis 分页信息异常';
const MESSAGE_HTTP_401 =
  'Artificial Analysis API Key 无效或未授权（HTTP 401），已停止后续榜单请求';
const MESSAGE_HTTP_429 =
  'Artificial Analysis 请求受限（HTTP 429），已停止后续榜单请求';

export const BOARD_KEYS = [
  'text_to_image',
  'image_edit',
  'text_to_video',
  'image_to_video'
];

const BOARDS = [
  {
    key: 'text_to_image',
    slug: 'text-to-image',
    unit: '张',
    priceField: 'price_per_1k_images',
    priceDivisor: 1000,
    priceSpec: 'AA 每千张参考价折算每张',
    pageUrl: ORIGIN + '/zh/image/leaderboard/text-to-image'
  },
  {
    key: 'image_edit',
    slug: 'image-editing',
    unit: '张',
    priceField: 'price_per_1k_images',
    priceDivisor: 1000,
    priceSpec: 'AA 每千张参考价折算每张',
    pageUrl: ORIGIN + '/zh/image/leaderboard/editing'
  },
  {
    key: 'text_to_video',
    slug: 'text-to-video-audio',
    unit: '秒',
    priceField: 'price_per_minute',
    priceDivisor: 60,
    priceSpec: 'AA 每分钟参考价折算每秒',
    pageUrl: ORIGIN + '/zh/video/leaderboard/text-to-video'
  },
  {
    key: 'image_to_video',
    slug: 'image-to-video-audio',
    unit: '秒',
    priceField: 'price_per_minute',
    priceDivisor: 60,
    priceSpec: 'AA 每分钟参考价折算每秒',
    pageUrl: ORIGIN + '/zh/video/leaderboard/image-to-video'
  }
];

export const BOARD_ENDPOINTS = Object.freeze(
  Object.fromEntries(
    BOARDS.map((board) => [board.key, API_BASE + 'media/' + board.slug + '/models/free'])
  )
);

// 国产厂商白名单（参考旧项目 market-display 口径，并补充常见图像/视频厂商与产品名）。
const DOMESTIC_CREATORS = [
  '01ai',
  'alibaba',
  'alibabaath',
  'alibabacloud',
  'alibabagroup',
  'aliyun',
  'antgroup',
  'baichuan',
  'baichuanai',
  'baidu',
  'bytedance',
  'bytedancedoubao',
  'bytedanceseed',
  'chinamobile',
  'cogview',
  'cogvideo',
  'deepseek',
  'doubao',
  'fishaudio',
  'hailuo',
  'hidream',
  'hidreamai',
  'hunyuan',
  'inclusionai',
  'internlm',
  'joyfutureacademy',
  'kimi',
  'kling',
  'klingai',
  'kuaishou',
  'kuaishouai',
  'kunlun',
  'kwai',
  'longcat',
  'meitu',
  'meituan',
  'minimax',
  'minimaxai',
  'modelbest',
  'moonshot',
  'moonshotai',
  'nanbeige',
  'openbmb',
  'pixverse',
  'pixverseai',
  'qwen',
  'qwenimage',
  'sandai',
  'seedance',
  'seedream',
  'sensetime',
  'shanghaiailab',
  'shengshu',
  'shengshutech',
  'skyreels',
  'skywork',
  'skyworkai',
  'stepfun',
  'stepfunai',
  'tencent',
  'tencenthunyuan',
  'tongyi',
  'tongyiwanxiang',
  'vidu',
  'wan',
  'wanx',
  'wanxiang',
  'xiaomi',
  'xiaomimimo',
  'zai',
  'zhipu',
  'zhipuai'
];

// 可确认的海外厂商白名单（含常见图像/视频厂商与产品名）；不在两份白名单内一律归“未知”。
const OVERSEAS_CREATORS = [
  'adobe',
  'ai21',
  'ai21labs',
  'amazon',
  'anthropic',
  'anthropicai',
  'apple',
  'aws',
  'bfl',
  'blackforestlabs',
  'bria',
  'canva',
  'cohere',
  'creatify',
  'deepmind',
  'fal',
  'firefly',
  'freepik',
  'genmo',
  'google',
  'googledeepmind',
  'hedra',
  'heygen',
  'higgsfield',
  'higgsfieldai',
  'ibm',
  'ideogram',
  'ideogramai',
  'krea',
  'kreaai',
  'leonardo',
  'leonardoai',
  'lgairesearch',
  'lightricks',
  'liquidai',
  'luma',
  'lumaai',
  'lumalabs',
  'meta',
  'microsoft',
  'microsoftai',
  'midjourney',
  'midjourneyai',
  'mistral',
  'mistralai',
  'nvidia',
  'openai',
  'pika',
  'pikaart',
  'pikalabs',
  'prunaai',
  'recraft',
  'recraftai',
  'replicate',
  'reve',
  'runway',
  'runwayai',
  'runwayml',
  'spacexai',
  'stability',
  'stabilityai',
  'together',
  'togethercomputer',
  'upstage',
  'utopaistudios',
  'xai'
];

// 中文厂商名只做显式别名映射；未收录中文名保持“未知”，不猜测。
const CREATOR_ALIASES = {
  深度求索: 'deepseek',
  阿里云: 'alibaba',
  阿里巴巴: 'alibaba',
  阿里: 'alibaba',
  通义: 'alibaba',
  通义万相: 'alibaba',
  智谱ai: 'zhipu',
  智谱: 'zhipu',
  月之暗面: 'moonshotai',
  字节跳动: 'bytedance',
  字节跳动seed: 'bytedanceseed',
  字节: 'bytedance',
  百度: 'baidu',
  阶跃星辰: 'stepfun',
  腾讯混元: 'tencent',
  腾讯: 'tencent',
  商汤: 'sensetime',
  快手: 'kuaishou',
  可灵: 'klingai',
  生数科技: 'shengshu',
  生数: 'shengshu',
  小米: 'xiaomi',
  谷歌: 'google',
  微软: 'microsoft',
  海螺: 'minimax',
  海螺ai: 'minimax',
  美图: 'meitu',
  昆仑万维: 'kunlun',
  智象未来: 'hidream',
  面壁智能: 'openbmb',
  零一万物: '01ai',
  百川智能: 'baichuan',
  蚂蚁集团: 'antgroup',
  上海人工智能实验室: 'shanghaiailab'
};

const domesticSet = new Set(DOMESTIC_CREATORS);
const overseasSet = new Set(OVERSEAS_CREATORS);

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizeCreatorPart(value) {
  const head = text(value);
  if (!head) return '';
  const compact = head.toLowerCase().replace(/\s+/g, '');
  if (Object.prototype.hasOwnProperty.call(CREATOR_ALIASES, compact)) {
    return CREATOR_ALIASES[compact];
  }
  if (/[\u3400-\u9fff]/.test(compact)) return '';
  return compact.replace(/[^a-z0-9]/g, '');
}

/** 判定厂商地区：'国产' | '海外' | '未知'，未收录厂商不猜测。 */
export function classifyRegion(creator) {
  const raw = text(creator);
  if (!raw) return '未知';
  const parts = raw.split(/\s*\/\s*|\s*,\s*/).filter(Boolean);
  for (const part of parts) {
    const key = normalizeCreatorPart(part);
    if (!key) continue;
    if (domesticSet.has(key)) return '国产';
    if (overseasSet.has(key)) return '海外';
  }
  return '未知';
}

/** 从 AA 模型条目提取厂商名：优先 model_creator.name，其次 model_creators[0].name。 */
function readCreator(item) {
  const primary = plainObject(item.model_creator);
  const primaryName = primary ? text(primary.name) : '';
  if (primaryName) return primaryName;
  if (Array.isArray(item.model_creators)) {
    for (const entry of item.model_creators) {
      const creator = plainObject(entry);
      const name = creator ? text(creator.name) : '';
      if (name) return name;
    }
  }
  return '';
}

/** 将 AA 的发布日期规范为 YYYY-MM-DD、YYYY-MM 或空串。 */
function normalizeReleaseDate(value) {
  if (typeof value !== 'string') return '';
  const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?(?:$|[T\s])/.exec(value.trim());
  if (!match) return '';
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return '';
  if (match[3] === undefined) return match[1] + '-' + match[2];
  const day = Number(match[3]);
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > maxDay) return '';
  return match[1] + '-' + match[2] + '-' + match[3];
}

function buildPrice(item, board, checkedAt) {
  const raw = finiteNumber(item[board.priceField]);
  if (raw === null || raw < 0) return null;
  return {
    cny: null,
    usd: raw / board.priceDivisor,
    unit: board.unit,
    provider: 'Artificial Analysis',
    official: false,
    spec: board.priceSpec,
    sourceUrl: board.pageUrl,
    checkedAt
  };
}

function buildUrl(board, page) {
  const base = API_BASE + 'media/' + board.slug + '/models/free';
  return page > 1 ? base + '?page=' + page : base;
}

// AA 的 /free 端点对 free、pro、commercial 密钥均返回免费榜单形状，仅 tier 字段不同。
const VALID_TIERS = new Set(['free', 'pro', 'commercial']);

function readPage(payload) {
  if (!plainObject(payload)) throw new Error(MESSAGE_BAD_RESPONSE);
  if (payload.tier !== undefined && !VALID_TIERS.has(payload.tier)) {
    throw new Error(MESSAGE_TIER);
  }
  if (!Array.isArray(payload.data)) throw new Error(MESSAGE_BAD_RESPONSE);
  let pagination = null;
  if (payload.pagination !== undefined && payload.pagination !== null) {
    pagination = plainObject(payload.pagination);
    if (!pagination) throw new Error(MESSAGE_PAGINATION);
  }
  return { tier: payload.tier, data: payload.data, pagination };
}

function readTotalPages(pagination) {
  if (!pagination) return 1;
  const { total_pages: totalRaw, has_more: hasMore, page: pageRaw } = pagination;
  if (totalRaw === undefined || totalRaw === null) {
    if (hasMore === true) throw new Error(MESSAGE_PAGINATION);
    if (pageRaw !== undefined && pageRaw !== null) {
      if (typeof pageRaw !== 'number' && typeof pageRaw !== 'string') {
        throw new Error(MESSAGE_PAGINATION);
      }
      if (Number(pageRaw) !== 1) throw new Error(MESSAGE_PAGINATION);
    }
    return 1;
  }
  if (typeof totalRaw !== 'number' && typeof totalRaw !== 'string') {
    throw new Error(MESSAGE_PAGINATION);
  }
  const total = Number(totalRaw);
  if (!Number.isInteger(total) || total < 1 || total > MAX_PAGES) {
    throw new Error(MESSAGE_PAGINATION);
  }
  return total;
}

function validatePagination(pagination, page, totalPages) {
  if (!pagination) {
    if (totalPages !== 1) throw new Error(MESSAGE_PAGINATION);
    return;
  }
  if (pagination.total_pages !== undefined && pagination.total_pages !== null) {
    const rawTotal = pagination.total_pages;
    if (typeof rawTotal !== 'number' && typeof rawTotal !== 'string') {
      throw new Error(MESSAGE_PAGINATION);
    }
    const declaredTotal = Number(rawTotal);
    if (!Number.isInteger(declaredTotal) || declaredTotal !== totalPages) {
      throw new Error(MESSAGE_PAGINATION);
    }
  } else if (totalPages !== 1) {
    throw new Error(MESSAGE_PAGINATION);
  }
  if (pagination.page !== undefined && pagination.page !== null) {
    const rawPage = pagination.page;
    if (typeof rawPage !== 'number' && typeof rawPage !== 'string') {
      throw new Error(MESSAGE_PAGINATION);
    }
    const declaredPage = Number(rawPage);
    if (!Number.isInteger(declaredPage) || declaredPage !== page) {
      throw new Error(MESSAGE_PAGINATION);
    }
  }
  if (pagination.has_more !== undefined && pagination.has_more !== null) {
    if (
      typeof pagination.has_more !== 'boolean' ||
      pagination.has_more !== (page < totalPages)
    ) {
      throw new Error(MESSAGE_PAGINATION);
    }
  }
}

function normalizeRows(items, board, checkedAt) {
  const rows = [];
  for (const item of items) {
    if (!plainObject(item)) throw new Error(MESSAGE_BAD_ROW);
    const id = text(item.id);
    const name = text(item.name);
    const elo = finiteNumber(item.elo);
    if (!id || !name || elo === null || elo < 0) {
      throw new Error(MESSAGE_BAD_ROW);
    }
    const slug = text(item.slug);
    const creator = readCreator(item);
    const ciRaw = finiteNumber(item.ci_95);
    const ci = ciRaw !== null && ciRaw >= 0 ? ciRaw : null;
    rows.push({
      id,
      slug,
      name,
      creator,
      region: classifyRegion(creator),
      rank: 0,
      elo,
      ci,
      change: null,
      isNew: false,
      price: buildPrice(item, board, checkedAt),
      releaseDate: normalizeReleaseDate(item.release_date),
      releaseUrl: '',
      officialUrl: ''
    });
  }
  if (!rows.length) throw new Error(MESSAGE_EMPTY);

  rows.sort((left, right) => {
    if (right.elo !== left.elo) return right.elo - left.elo;
    const byName = left.name.localeCompare(right.name);
    if (byName !== 0) return byName;
    return left.id.localeCompare(right.id);
  });
  let currentRank = 0;
  for (let index = 0; index < rows.length; index += 1) {
    if (index === 0 || rows[index].elo !== rows[index - 1].elo) {
      currentRank = index + 1;
    }
    rows[index].rank = currentRank;
  }
  return rows;
}

function makeAllErrors(message) {
  const errors = {};
  for (const board of BOARDS) errors[board.key] = message;
  return { boards: {}, errors };
}

/** 只允许固定的中文错误文案通过，避免任意异常文本（可能含上游敏感内容）外泄。 */
function safeErrorMessage(error) {
  if (!(error instanceof Error)) return 'Artificial Analysis 同步失败';
  const message = error.message;
  if (
    message === MESSAGE_NETWORK ||
    message === MESSAGE_TIMEOUT ||
    message === MESSAGE_BAD_RESPONSE ||
    message === MESSAGE_BAD_JSON ||
    message === MESSAGE_REDIRECT ||
    message === MESSAGE_TIER ||
    message === MESSAGE_EMPTY ||
    message === MESSAGE_BAD_ROW ||
    message === MESSAGE_DUPLICATE_ID ||
    message === MESSAGE_PAGINATION ||
    message === MESSAGE_HTTP_401 ||
    message === MESSAGE_HTTP_429 ||
    /^Artificial Analysis (?:拒绝访问|请求失败)（HTTP \d+）$/.test(message)
  ) {
    return message;
  }
  return 'Artificial Analysis 同步失败';
}

/**
 * 抓取 4 个 AA 免费媒体榜单。
 * @param {{apiKey?: string, fetcher?: Function, timeoutMs?: number, now?: Function}} options
 * @returns {Promise<{boards: Record<string, object[]>, errors: Record<string, string>}>}
 */
export async function fetchBoards(options = {}) {
  const opts = plainObject(options) || {};
  const rawKey = typeof opts.apiKey === 'string' ? opts.apiKey : '';
  const apiKey = rawKey.trim();
  if (!apiKey) return makeAllErrors(MESSAGE_NO_KEY);
  if (/\s/.test(apiKey) || apiKey.length > MAX_KEY_LENGTH) {
    return makeAllErrors(MESSAGE_BAD_KEY);
  }

  const defaultFetcher = typeof globalThis.fetch === 'function' ? globalThis.fetch : null;
  const fetcher = opts.fetcher === undefined ? defaultFetcher : opts.fetcher;
  if (typeof fetcher !== 'function') return makeAllErrors(MESSAGE_NETWORK);

  const parsedTimeout = Number(opts.timeoutMs);
  const requestTimeout =
    Number.isFinite(parsedTimeout) && parsedTimeout > 0
      ? parsedTimeout
      : REQUEST_TIMEOUT_MS;
  const nowValue = typeof opts.now === 'function' ? Number(opts.now()) : Date.now();
  const checkedAt = new Date(Number.isFinite(nowValue) ? nowValue : Date.now()).toISOString();

  const boards = {};
  const errors = {};
  let pausedReason = '';

  async function requestPage(board, page) {
    if (pausedReason) throw new Error(pausedReason);
    const url = buildUrl(board, page);
    const controller = new AbortController();
    let timer = null;
    let timedOut = false;
    const timeoutError = new Error(MESSAGE_TIMEOUT);
    let rejectTimeout;

    const timeoutPromise = new Promise((_, reject) => {
      rejectTimeout = reject;
    });
    timer = setTimeout(() => {
      timedOut = true;
      try {
        controller.abort();
      } catch {
        // 忽略中止信号异常
      }
      rejectTimeout(timeoutError);
    }, requestTimeout);

    try {
      let response;
      try {
        response = await Promise.race([
          Promise.resolve().then(() =>
            fetcher(url, {
              method: 'GET',
              headers: { 'x-api-key': apiKey, Accept: 'application/json' },
              redirect: 'error',
              signal: controller.signal
            })
          ),
          timeoutPromise
        ]);
      } catch {
        if (timedOut) throw timeoutError;
        throw new Error(MESSAGE_NETWORK);
      }

      if (
        !response ||
        typeof response !== 'object' ||
        typeof response.status !== 'number' ||
        !Number.isFinite(response.status)
      ) {
        throw new Error(MESSAGE_BAD_RESPONSE);
      }
      if (response.redirected === true) throw new Error(MESSAGE_REDIRECT);

      const status = response.status;
      if (status === 401) {
        pausedReason = MESSAGE_HTTP_401;
        throw new Error(pausedReason);
      }
      if (status === 429) {
        pausedReason = MESSAGE_HTTP_429;
        throw new Error(pausedReason);
      }
      if (status === 403) {
        throw new Error('Artificial Analysis 拒绝访问（HTTP 403）');
      }
      const httpOk = status >= 200 && status < 300;
      if (!httpOk || response.ok === false) {
        throw new Error('Artificial Analysis 请求失败（HTTP ' + status + '）');
      }

      let payload;
      try {
        payload = await Promise.race([
          Promise.resolve().then(() => response.json()),
          timeoutPromise
        ]);
      } catch {
        if (timedOut) throw timeoutError;
        throw new Error(MESSAGE_BAD_JSON);
      }
      if (!plainObject(payload)) throw new Error(MESSAGE_BAD_RESPONSE);
      return payload;
    } finally {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    }
  }

  async function readFeed(board) {
    const first = readPage(await requestPage(board, 1));
    if (!first.data.length) throw new Error(MESSAGE_EMPTY);
    const totalPages = readTotalPages(first.pagination);
    validatePagination(first.pagination, 1, totalPages);

    const collected = [];
    const seenIds = new Set();
    const collect = (view) => {
      if (!view.data.length) throw new Error(MESSAGE_EMPTY);
      for (const item of view.data) {
        if (!plainObject(item)) throw new Error(MESSAGE_BAD_ROW);
        const id = text(item.id);
        if (!id) throw new Error(MESSAGE_BAD_ROW);
        if (seenIds.has(id)) throw new Error(MESSAGE_DUPLICATE_ID);
        seenIds.add(id);
        collected.push(item);
      }
    };
    collect(first);

    for (let page = 2; page <= totalPages; page += 1) {
      const view = readPage(await requestPage(board, page));
      if (view.tier !== first.tier) throw new Error(MESSAGE_TIER);
      validatePagination(view.pagination, page, totalPages);
      collect(view);
    }
    return collected;
  }

  for (const board of BOARDS) {
    if (pausedReason) {
      errors[board.key] = pausedReason;
      continue;
    }
    try {
      const items = await readFeed(board);
      const rows = normalizeRows(items, board, checkedAt);
      boards[board.key] = rows;
    } catch (error) {
      errors[board.key] = safeErrorMessage(error);
    }
  }

  return { boards, errors };
}
