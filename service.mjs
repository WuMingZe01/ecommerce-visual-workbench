/**
 * 视觉工作台 · 业务服务。
 *
 * createService({ dir, offline, ... }) -> { start, dispose, handle }
 *
 * 持久化：
 *   - state.json 保存任务开关、安装日、运行历史、去重时段、最近错误；
 *   - snapshots/<key>/<YYYY-MM-DD>.json.gz 保存每榜每天的压缩快照（原子更新）；
 *   - 同一数据目录通过 .visual-workbench.lock 做跨实例/热重载互斥，刷新结束前重读状态再合并。
 *
 * 数据来源（均可注入，便于离线单元测试）：
 *   - feed.mjs 的 fetchBoards({ apiKey, fetcher })
 *   - enrich.mjs 的 enrichBoards(boards, { fetcher, dir, day })
 *   - credential.mjs 的 hasKey / readKey / configureKey
 *
 * 调度：
 *   - 唯一每日任务（北京时间 09:00）；首次安装默认启用并立即刷新；
 *   - 启动/唤醒补最近一次未执行时段，持久化 doneSlots 去重（跨重启/暂停/热重载）；
 *   - 手动刷新与自动任务共享同一刷新锁，同一数据目录内也只允许一个刷新者；
 *   - dispose 清理计时器；所有状态/榜单读取均不发起网络请求。
 */
import os from 'node:os';
import path from 'node:path';
import { BOARD_KEYS, createStore } from './store.mjs';
import {
  createDailyTimer,
  isValidDayKey,
  latestDueSlot,
  nextSlotAfter,
  shanghaiDayKey,
  toMs,
} from './scheduler.mjs';

const SCHEMA_VERSION = 1;
const MAX_MESSAGE_CHARS = 500;
const MAX_ERROR_CHARS = 300;
const MAX_HISTORY = 100;
const MAX_DONE_SLOTS = 180;
const MAX_IDS = 500;
const MAX_ID_CHARS = 128;
const MAX_DAY_LENGTH = 10;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function sanitizeText(value, max = MAX_MESSAGE_CHARS) {
  let text;
  if (value instanceof Error) text = value.message || '';
  else if (typeof value === 'string') text = value;
  else if (value === null || value === undefined) text = '';
  else text = String(value);
  text = text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .replace(/https?:\/\/([^/\s:@]+):([^@\s/]+)@/gi, 'https://***@')
    .replace(/\bsk-[A-Za-z0-9_-]{4,}\b/g, 'sk-***')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1***')
    .replace(
      /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|pwd|authorization|cookie)\s*[:=]\s*)([^\s,;&"']+)/gi,
      '$1***'
    )
    .replace(/([?&](?:key|api_key|apikey|access_token)=)[^&\s#]+/gi, '$1***')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > max) text = `${text.slice(0, max)}…`;
  return text;
}

/** 默认数据目录：%LOCALAPPDATA%/DSHVisualWorkbench，可用 VWB_DATA_DIR 覆盖。 */
export function resolveDataDir(env = process.env) {
  const custom = env && typeof env.VWB_DATA_DIR === 'string' ? env.VWB_DATA_DIR.trim() : '';
  if (custom) return path.resolve(custom);
  const localAppData = env && typeof env.LOCALAPPDATA === 'string' && env.LOCALAPPDATA.trim()
    ? env.LOCALAPPDATA.trim()
    : path.join(os.homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'DSHVisualWorkbench');
}

function normalizeFx(raw) {
  if (!isPlainObject(raw)) return null;
  const rate = Number(raw.rate);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const date = typeof raw.date === 'string' ? raw.date.trim().slice(0, 32) : '';
  if (!date) return null;
  return { rate, date };
}

function rankNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** 结合前一有效日期快照计算 change（上升为正）与 isNew；首日统一 change=null、isNew=false。 */
function applyComparison(rows, previousSnapshot) {
  const previousMap = new Map();
  if (previousSnapshot && Array.isArray(previousSnapshot.rows)) {
    for (const row of previousSnapshot.rows) {
      if (!isPlainObject(row)) continue;
      if (typeof row.id === 'string' && !previousMap.has(row.id)) previousMap.set(row.id, row);
    }
  }
  const hasPreviousDay = Boolean(previousSnapshot);
  const result = [];
  for (const row of rows) {
    if (!isPlainObject(row)) continue;
    const next = { ...row };
    if (next.change === undefined) next.change = null;
    if (next.isNew !== true) next.isNew = false;
    if (!hasPreviousDay) {
      next.change = null;
      next.isNew = false;
    } else {
      const previousRow = typeof next.id === 'string' ? previousMap.get(next.id) : undefined;
      if (previousRow) {
        const currentRank = rankNumber(next.rank);
        const previousRank = rankNumber(previousRow.rank);
        next.change = currentRank !== null && previousRank !== null ? previousRank - currentRank : null;
        next.isNew = false;
      } else {
        next.change = null;
        next.isNew = true;
      }
    }
    result.push(next);
  }
  return result;
}

function normalizeHistoryEntry(raw) {
  if (!isPlainObject(raw)) return null;
  const at = typeof raw.at === 'string' ? raw.at : '';
  if (!at) return null;
  const status = raw.status === 'success' || raw.status === 'partial' || raw.status === 'failed'
    ? raw.status
    : 'failed';
  const trigger = typeof raw.trigger === 'string' && raw.trigger.trim()
    ? raw.trigger.trim().slice(0, 32)
    : 'manual';
  return {
    at,
    trigger,
    status,
    message: sanitizeText(raw.message ?? '', MAX_MESSAGE_CHARS),
  };
}

function normalizedState(raw, todayKey) {
  if (!isPlainObject(raw)) {
    return {
      fresh: true,
      state: {
        schemaVersion: SCHEMA_VERSION,
        enabled: true,
        installedDay: todayKey,
        history: [],
        doneSlots: [],
        lastErrors: {},
      },
    };
  }
  const history = Array.isArray(raw.history)
    ? raw.history.map(normalizeHistoryEntry).filter(Boolean).slice(0, MAX_HISTORY)
    : [];
  const doneSlots = Array.isArray(raw.doneSlots)
    ? raw.doneSlots
      .filter((item) => typeof item === 'string' && item.trim() && item.length <= 40)
      .slice(-MAX_DONE_SLOTS)
    : [];
  const lastErrors = {};
  if (isPlainObject(raw.lastErrors)) {
    for (const key of BOARD_KEYS) {
      const value = raw.lastErrors[key];
      if (typeof value === 'string' && value.trim()) {
        lastErrors[key] = sanitizeText(value, MAX_ERROR_CHARS);
      }
    }
  }
  return {
    fresh: false,
    state: {
      schemaVersion: SCHEMA_VERSION,
      enabled: raw.enabled !== false,
      installedDay: isValidDayKey(raw.installedDay) ? raw.installedDay : todayKey,
      history,
      doneSlots,
      lastErrors,
    },
  };
}

function requireBoardKey(payload) {
  const key = payload ? payload.key : undefined;
  if (typeof key !== 'string' || !BOARD_KEYS.includes(key)) {
    throw new Error(`未知榜单：${String(key ?? '')}`);
  }
  return key;
}

function errorText(error, max = MAX_ERROR_CHARS) {
  return sanitizeText(error && error.message ? error.message : error, max);
}

export function createService(options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const dir = typeof opts.dir === 'string' && opts.dir.trim()
    ? path.resolve(opts.dir.trim())
    : resolveDataDir();
  const offline = opts.offline !== undefined ? Boolean(opts.offline) : process.env.VWB_OFFLINE === '1';

  const nowOption = typeof opts.now === 'function'
    ? opts.now
    : (isPlainObject(opts.clock) && typeof opts.clock.now === 'function'
      ? () => opts.clock.now()
      : () => Date.now());
  const nowMs = () => toMs(nowOption());

  const setTimeoutFn = typeof opts.setTimeout === 'function'
    ? opts.setTimeout
    : (typeof opts.setTimeoutFn === 'function'
      ? opts.setTimeoutFn
      : (isPlainObject(opts.timers) && typeof opts.timers.setTimeout === 'function'
        ? opts.timers.setTimeout
        : undefined));
  const clearTimeoutFn = typeof opts.clearTimeout === 'function'
    ? opts.clearTimeout
    : (typeof opts.clearTimeoutFn === 'function'
      ? opts.clearTimeoutFn
      : (isPlainObject(opts.timers) && typeof opts.timers.clearTimeout === 'function'
        ? opts.timers.clearTimeout
        : undefined));

  const injectedFetcher = typeof opts.fetcher === 'function' ? opts.fetcher : null;
  const store = isPlainObject(opts.store) && typeof opts.store.saveState === 'function'
    ? opts.store
    : createStore({ dir });

  let state = null;
  let configured = false;
  let started = false;
  let disposed = false;
  let inFlight = null;
  let scheduler = null;

  function currentFetcher() {
    if (injectedFetcher) return injectedFetcher;
    if (offline) {
      return async () => {
        throw new Error('离线模式已禁用联网');
      };
    }
    if (typeof globalThis.fetch === 'function') {
      return (...args) => globalThis.fetch(...args);
    }
    return async () => {
      throw new Error('当前环境不支持 fetch');
    };
  }

  async function resolveFetchBoards() {
    if (typeof opts.fetchBoards === 'function') return opts.fetchBoards;
    if (isPlainObject(opts.feed) && typeof opts.feed.fetchBoards === 'function') {
      return opts.feed.fetchBoards;
    }
    let mod;
    try {
      mod = await import('./feed.mjs');
    } catch {
      throw new Error('榜单抓取模块 feed.mjs 不可用');
    }
    if (typeof mod.fetchBoards !== 'function') {
      throw new Error('feed.mjs 缺少 fetchBoards 导出');
    }
    return mod.fetchBoards;
  }

  async function resolveEnrichBoards() {
    if (typeof opts.enrichBoards === 'function') return opts.enrichBoards;
    if (isPlainObject(opts.enrich) && typeof opts.enrich.enrichBoards === 'function') {
      return opts.enrich.enrichBoards;
    }
    let mod;
    try {
      mod = await import('./enrich.mjs');
    } catch {
      throw new Error('榜单补数模块 enrich.mjs 不可用');
    }
    if (typeof mod.enrichBoards !== 'function') {
      throw new Error('enrich.mjs 缺少 enrichBoards 导出');
    }
    return mod.enrichBoards;
  }

  async function resolveCredentialFn(fnName) {
    if (typeof opts[fnName] === 'function') return opts[fnName];
    const credential = isPlainObject(opts.credential) ? opts.credential : null;
    if (credential && typeof credential[fnName] === 'function') return credential[fnName];
    // 离线模式直接视为无凭据，禁止加载或调用真实凭据模块。
    if (offline) return null;
    try {
      const mod = await import('./credential.mjs');
      return mod && typeof mod[fnName] === 'function' ? mod[fnName] : null;
    } catch {
      return null;
    }
  }

  async function safeHasKey() {
    try {
      const fn = await resolveCredentialFn('hasKey');
      if (!fn) return false;
      return Boolean(await fn());
    } catch {
      return false;
    }
  }

  async function safeReadKey() {
    try {
      const fn = await resolveCredentialFn('readKey');
      if (!fn) return '';
      const value = await fn();
      return typeof value === 'string' ? value.trim() : '';
    } catch {
      return '';
    }
  }

  async function safeConfigureKey() {
    const fn = await resolveCredentialFn('configureKey');
    if (!fn) throw new Error('凭据录入功能不可用');
    return Boolean(await fn());
  }

  function persistState() {
    store.saveState(state);
  }

  /** 从磁盘重新加载状态，并保留是否为首次安装的信息。 */
  function reloadStateFromDisk() {
    const normalized = normalizedState(store.loadState(), shanghaiDayKey(nowMs()));
    state = normalized.state;
    return normalized.fresh;
  }

  function ensureState() {
    if (!state) reloadStateFromDisk();
    return state;
  }

  function recordDueSlotDone(atMs) {
    const due = latestDueSlot(atMs);
    if (!due) return false;
    // 首装当天开始：不补、不记录安装日之前的时段。
    if (due.dayKey < state.installedDay) return false;
    if (state.doneSlots.includes(due.key)) return false;
    const merged = [...state.doneSlots, due.key];
    merged.sort((left, right) => left.localeCompare(right));
    state.doneSlots = merged.slice(-MAX_DONE_SLOTS);
    return true;
  }

  function summarizeFailures(errorsMap, warnings) {
    const parts = [];
    for (const key of BOARD_KEYS) {
      if (errorsMap[key]) parts.push(`${key}：${errorsMap[key]}`);
    }
    if (Array.isArray(warnings) && warnings.length > 0) {
      parts.push(`补数警告：${warnings.join('；')}`);
    }
    return parts.join('；');
  }

  /** 整理抓取结果：只保留有效非空榜单，其余记录脱敏错误。 */
  function collectFeedBoards(feedResult, feedError) {
    const boardsMap = isPlainObject(feedResult) && isPlainObject(feedResult.boards)
      ? feedResult.boards
      : {};
    const feedErrors = isPlainObject(feedResult) && isPlainObject(feedResult.errors)
      ? feedResult.errors
      : {};
    const rawBoards = {};
    const boardErrors = {};
    for (const key of BOARD_KEYS) {
      const rawRows = boardsMap[key];
      const rows = Array.isArray(rawRows)
        ? rawRows.filter((row) => isPlainObject(row))
        : null;
      const rawError = feedErrors[key];
      const boardError = rawError
        ? errorText(typeof rawError === 'string' ? rawError : (rawError.message ?? rawError))
        : '';
      if (rows && rows.length > 0) {
        rawBoards[key] = rows;
      } else {
        boardErrors[key] = feedError || boardError || (rows ? '榜单为空' : '未获取到榜单数据');
      }
    }
    return { rawBoards, boardErrors };
  }

  /** 执行补数阶段；失败只记警告，不阻断原始排名写入。 */
  async function runEnrich(rawBoards, fetcher, day) {
    const warnings = [];
    let enrichedBoards = null;
    let fx = null;
    try {
      const enrichBoards = await resolveEnrichBoards();
      const input = {};
      for (const key of Object.keys(rawBoards)) {
        input[key] = rawBoards[key].map((row) => ({ ...row }));
      }
      const enriched = await enrichBoards(input, { fetcher, dir: store.root, day });
      if (!isPlainObject(enriched)) {
        warnings.push('补数模块返回格式异常');
        return { enrichedBoards, fx, warnings };
      }
      if (isPlainObject(enriched.boards)) enrichedBoards = enriched.boards;
      fx = normalizeFx(enriched.fx);
      if (Array.isArray(enriched.warnings)) {
        for (const item of enriched.warnings) {
          const text = sanitizeText(
            typeof item === 'string' ? item : (item && item.message ? item.message : item),
            200
          );
          if (text) warnings.push(text);
        }
      }
    } catch (error) {
      warnings.push(`补数失败：${errorText(error, 200) || '未知错误'}`);
    }
    return { enrichedBoards, fx, warnings };
  }

  /**
   * 在已持有跨实例锁的前提下执行一次刷新。
   * 网络阶段结束后重新读取磁盘状态再合并，避免旧实例迟到的结果覆盖新状态。
   */
  async function performRefreshLocked(trigger, runOptions = {}) {
    const startedAt = nowMs();
    const day = shanghaiDayKey(startedAt);
    let status = 'failed';
    let message = '';
    let lastErrors = {};

    try {
      const assumeConfigured = runOptions.assumeConfigured === true;
      const hasKey = assumeConfigured ? true : await safeHasKey();
      configured = hasKey;
      if (!hasKey) {
        message = '未配置 AA API Key，请在配置中录入密钥';
      } else {
        const apiKey = await safeReadKey();
        if (!apiKey) {
          configured = false;
          message = 'AA API Key 不可用，请重新录入密钥';
        } else {
          const fetcher = currentFetcher();
          let feedResult = null;
          let feedError = '';
          try {
            const fetchBoards = await resolveFetchBoards();
            feedResult = await fetchBoards({ apiKey, fetcher });
            if (!isPlainObject(feedResult)) {
              feedError = '榜单抓取模块返回格式非法';
              feedResult = null;
            }
          } catch (error) {
            feedError = errorText(error) || '获取榜单失败';
          }

          const { rawBoards, boardErrors } = collectFeedBoards(feedResult, feedError);
          const fetchedKeys = Object.keys(rawBoards);
          if (fetchedKeys.length === 0) {
            lastErrors = { ...boardErrors };
            const detail = summarizeFailures(lastErrors, []);
            message = detail ? `刷新失败：${detail}` : `刷新失败：${feedError || '未获取到有效榜单'}`;
          } else {
            const { enrichedBoards, fx, warnings } = await runEnrich(rawBoards, fetcher, day);
            const savedKeys = [];
            const nextErrors = {};
            for (const key of BOARD_KEYS) {
              if (!rawBoards[key]) {
                if (boardErrors[key]) nextErrors[key] = boardErrors[key];
                continue;
              }
              const enrichedRows = enrichedBoards && Array.isArray(enrichedBoards[key])
                ? enrichedBoards[key]
                : null;
              const rowsInput = enrichedRows && enrichedRows.length > 0 ? enrichedRows : rawBoards[key];
              const previous = store.previousSnapshot(key, day);
              const rows = applyComparison(rowsInput, previous);
              if (rows.length === 0) {
                nextErrors[key] = nextErrors[key] || '榜单无有效行';
                continue;
              }
              try {
                store.saveSnapshot(key, day, {
                  updatedAt: new Date(nowMs()).toISOString(),
                  rows,
                  fx,
                });
                savedKeys.push(key);
              } catch (error) {
                nextErrors[key] = errorText(`保存快照失败：${errorText(error)}`);
              }
            }

            lastErrors = nextErrors;
            if (savedKeys.length === 0) {
              const detail = summarizeFailures(lastErrors, warnings);
              message = detail ? `刷新失败：${detail}` : '刷新失败：未能保存任何榜单';
            } else {
              status = 'success';
              const detail = summarizeFailures(lastErrors, warnings);
              if (detail) {
                status = 'partial';
                message = `部分更新 ${savedKeys.length}/${BOARD_KEYS.length}：${detail}`;
              } else {
                message = `已更新 ${savedKeys.length} 个榜单`;
              }
            }
          }
        }
      }
    } catch (error) {
      status = 'failed';
      message = `刷新失败：${errorText(error) || '未知错误'}`;
      lastErrors = {};
    }

    const finishedAt = nowMs();
    const finalMessage = sanitizeText(message || '刷新结束', MAX_MESSAGE_CHARS);
    // 刷新后重读磁盘状态，只合并本次刷新结果，不覆盖其他实例的开关等字段。
    reloadStateFromDisk();
    state.lastErrors = lastErrors;
    state.history.unshift({
      at: new Date(finishedAt).toISOString(),
      trigger: sanitizeText(trigger || 'manual', 32) || 'manual',
      status,
      message: finalMessage,
    });
    if (state.history.length > MAX_HISTORY) state.history = state.history.slice(0, MAX_HISTORY);
    recordDueSlotDone(finishedAt);
    try {
      persistState();
    } catch {
      // 状态落盘失败不影响已保存的快照与返回值
    }
    return { status, message: finalMessage };
  }

  /** 在跨实例文件锁内刷新；按需在拿锁后重读状态并跳过已完成时段。 */
  async function coordinatedRefresh(trigger, runOptions = {}) {
    return await store.withLock(async () => {
      if (disposed) throw new Error('服务已释放');
      reloadStateFromDisk();
      if (runOptions.skipIfDueDone === true) {
        if (state.enabled === false) return { status: 'skipped', message: '' };
        const due = latestDueSlot(nowMs());
        if (!due || due.dayKey < state.installedDay || state.doneSlots.includes(due.key)) {
          return { status: 'skipped', message: '' };
        }
      }
      return await performRefreshLocked(trigger, runOptions);
    });
  }

  /** 手动/自动共享的唯一刷新锁：已有刷新在跑时直接复用同一 Promise。 */
  function triggerRefresh(trigger, runOptions = {}) {
    if (inFlight) return inFlight;
    const promise = coordinatedRefresh(trigger, runOptions).finally(() => {
      if (inFlight === promise) inFlight = null;
    });
    inFlight = promise;
    return promise;
  }

  async function catchUpDue(trigger) {
    const due = latestDueSlot(nowMs());
    if (!due) return null;
    if (due.dayKey < state.installedDay) return null;
    if (state.doneSlots.includes(due.key)) return null;
    return await triggerRefresh(trigger, { skipIfDueDone: true });
  }

  function getState() {
    ensureState();
    const nextRunAt = state.enabled !== false && !disposed
      ? nextSlotAfter(nowMs()).iso
      : '';
    const dates = {};
    for (const key of BOARD_KEYS) dates[key] = store.listDates(key);
    const lastErrors = {};
    for (const key of BOARD_KEYS) {
      if (state.lastErrors[key]) lastErrors[key] = state.lastErrors[key];
    }
    return {
      configured: Boolean(configured),
      running: Boolean(inFlight),
      task: {
        enabled: state.enabled !== false,
        nextRunAt,
        history: state.history.map((entry) => ({ ...entry })),
      },
      dates,
      lastErrors,
    };
  }

  function getBoard(payload) {
    if (payload !== undefined && !isPlainObject(payload)) {
      throw new Error('board 参数必须为对象');
    }
    const params = isPlainObject(payload) ? payload : {};
    const key = requireBoardKey(params);
    if (params.day === undefined || params.day === null) {
      const latest = store.latestSnapshot(key);
      if (!latest) {
        return { day: '', updatedAt: '', rows: [], fx: null };
      }
      return {
        day: latest.day,
        updatedAt: latest.updatedAt,
        rows: latest.rows,
        fx: latest.fx || null,
      };
    }
    if (typeof params.day !== 'string' || params.day.length > MAX_DAY_LENGTH || !isValidDayKey(params.day)) {
      throw new Error('day 必须为 YYYY-MM-DD 格式的有效日期');
    }
    const snapshot = store.readSnapshot(key, params.day);
    if (!snapshot) {
      return { day: params.day, updatedAt: '', rows: [], fx: null };
    }
    return {
      day: snapshot.day,
      updatedAt: snapshot.updatedAt,
      rows: snapshot.rows,
      fx: snapshot.fx || null,
    };
  }

  function getTrend(payload) {
    if (!isPlainObject(payload)) throw new Error('trend 参数必须为对象');
    const key = requireBoardKey(payload);
    const ids = payload.ids;
    if (!Array.isArray(ids)) throw new Error('ids 必须为字符串数组');
    if (ids.length > MAX_IDS) throw new Error('ids 数量过多');
    const idSet = new Set();
    for (const id of ids) {
      if (typeof id !== 'string' || !id.trim() || id.length > MAX_ID_CHARS) {
        throw new Error('ids 中存在非法模型 ID');
      }
      idSet.add(id);
    }
    const dates = store.listDates(key).slice().sort((left, right) => left.localeCompare(right));
    const result = [];
    for (const day of dates) {
      const snapshot = store.readSnapshot(key, day);
      if (!snapshot) continue;
      const rows = snapshot.rows.filter((row) => row && idSet.has(row.id));
      result.push({ day, rows });
    }
    return result;
  }

  async function handleRefresh() {
    if (disposed) throw new Error('服务已释放');
    const result = await triggerRefresh('manual');
    return {
      status: result && typeof result.status === 'string' ? result.status : 'failed',
      message: result && typeof result.message === 'string' ? result.message : '',
    };
  }

  async function handleConfigure() {
    if (disposed) throw new Error('服务已释放');
    let ok = false;
    try {
      ok = await safeConfigureKey();
    } catch (error) {
      throw new Error(`密钥录入失败：${errorText(error) || '未知错误'}`);
    }
    if (!ok) {
      configured = await safeHasKey();
      return { configured: Boolean(configured) };
    }
    configured = true;
    await triggerRefresh('configure', { assumeConfigured: true });
    return { configured: true };
  }

  async function handleToggle(payload) {
    if (disposed) throw new Error('服务已释放');
    if (!isPlainObject(payload) || typeof payload.enabled !== 'boolean') {
      throw new Error('enabled 必须为布尔值');
    }
    let transition = null;
    const result = await store.withLock(async () => {
      if (disposed) throw new Error('服务已释放');
      reloadStateFromDisk();
      const previous = state.enabled !== false;
      const next = payload.enabled;
      if (previous === next) return { enabled: next, changed: false };
      state.enabled = next;
      try {
        persistState();
      } catch (error) {
        // 持久化失败：回退内存状态并上报，不改变计时器。
        state.enabled = previous;
        throw new Error(`保存任务状态失败：${errorText(error) || '未知错误'}`);
      }
      if (!next) {
        if (scheduler) scheduler.clear();
      } else if (scheduler && started) {
        scheduler.scheduleNext();
      }
      transition = { from: previous, to: next };
      return { enabled: next, changed: true };
    });
    // 首次从禁用切到启用：立即刷新一次。
    if (transition && transition.from === false && transition.to === true) {
      await triggerRefresh('enable');
    }
    return { enabled: result.enabled };
  }

  async function start() {
    if (disposed) throw new Error('visual-workbench: 服务已释放');
    if (started) return getState();
    started = true;
    const run = async () => {
      configured = await safeHasKey();
      if (disposed) {
        ensureState();
        return null;
      }
      scheduler = createDailyTimer({
        now: nowMs,
        setTimeoutFn,
        clearTimeoutFn,
        hour: 9,
        minute: 0,
        isEnabled: () => Boolean(started && !disposed && state && state.enabled !== false),
        onDue: async () => {
          if (disposed || !started || !state || state.enabled === false) return;
          await catchUpDue('schedule');
        },
      });

      return await store.withLock(async () => {
        if (disposed) {
          ensureState();
          return null;
        }
        const normalized = normalizedState(store.loadState(), shanghaiDayKey(nowMs()));
        state = normalized.state;
        if (normalized.fresh) {
          // 首次安装：立即刷新；不读取旧历史/旧快照。
          persistState();
          return await performRefreshLocked('initial', {});
        }
        if (state.enabled === false) return null;
        // 启动/唤醒补最近一次未执行时段；拿锁后已重读状态，避免热重载重复刷新。
        const due = latestDueSlot(nowMs());
        if (!due || due.dayKey < state.installedDay || state.doneSlots.includes(due.key)) {
          return null;
        }
        return await performRefreshLocked('schedule', {});
      });
    };

    const promise = run().finally(() => {
      if (inFlight === promise) inFlight = null;
    });
    inFlight = promise;
    try {
      await promise;
    } finally {
      if (inFlight === promise) inFlight = null;
    }
    if (!disposed && state && state.enabled !== false && scheduler) {
      scheduler.scheduleNext();
    }
    return getState();
  }

  function dispose() {
    if (disposed) return { disposed: true };
    disposed = true;
    started = false;
    if (scheduler) {
      try {
        scheduler.stop();
      } catch {
        // 忽略计时器清理异常
      }
      scheduler = null;
    }
    return { disposed: true };
  }

  async function handle(action, payload) {
    const name = typeof action === 'string' ? action.trim() : '';
    if (disposed && (name === 'refresh' || name === 'configure' || name === 'toggle')) {
      throw new Error('服务已释放');
    }
    ensureState();
    switch (name) {
      case 'state':
        if (!inFlight) reloadStateFromDisk();
        return getState();
      case 'board':
        return getBoard(payload === undefined ? {} : payload);
      case 'trend':
        return getTrend(payload);
      case 'refresh':
        return await handleRefresh();
      case 'configure':
        return await handleConfigure();
      case 'toggle':
        return await handleToggle(payload);
      default:
        throw new Error(`visual-workbench: 未知动作「${name}」`);
    }
  }

  return {
    start,
    dispose,
    handle,
    get dir() {
      return store.root || dir;
    },
  };
}

export default createService;
