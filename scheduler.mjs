/**
 * 视觉工作台 · 北京时间每日调度工具。
 *
 * 规则：
 * - 每日北京时间 09:00 触发一次；中国无夏令时，固定 +08:00 偏移即可安全换算。
 * - latestDueSlot 返回当前时刻之前（含当前）最近一个 09:00 时段，用于启动/唤醒补跑。
 * - nextSlotAfter 严格返回晚于当前时刻的下一个 09:00 时段。
 * - createDailyTimer 只负责计时器生命周期；是否允许运行、是否补跑由调用方通过
 *   isEnabled / onDue 决定，dispose 时调用 stop 清理全部计时器。
 */

export const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const SCHEDULE_HOUR = 9;
export const SCHEDULE_MINUTE = 0;
const MAX_TIMER_DELAY_MS = 2147483647;
/** Windows 休眠时系统计时器可能延后，最多 60 秒唤醒一次对时，避免长延时悬空。 */
export const MAX_WAKE_DELAY_MS = 60000;

function pad2(value) {
  return String(value).padStart(2, '0');
}

/** 把 Date / 毫秒时间戳 / 可解析字符串统一转成毫秒；非法输入回退到当前时间。 */
export function toMs(value) {
  if (value instanceof Date) {
    const ms = value.getTime();
    if (Number.isFinite(ms)) return ms;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

function isoOf(ms) {
  return new Date(ms).toISOString();
}

/** 校验 YYYY-MM-DD 格式且为真实存在的公历日期。 */
export function isValidDayKey(day) {
  if (typeof day !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const dayOfMonth = Number(match[3]);
  if (month < 1 || month > 12 || dayOfMonth < 1 || dayOfMonth > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, dayOfMonth));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === dayOfMonth
  );
}

/** 毫秒时间戳 → 北京时间各字段（通过 UTC getter 读取偏移后的时间）。 */
export function shanghaiParts(ms) {
  const date = new Date(toMs(ms) + BEIJING_OFFSET_MS);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
  };
}

/** 毫秒时间戳 → 北京时间日期键 YYYY-MM-DD。 */
export function shanghaiDayKey(ms) {
  const parts = shanghaiParts(ms);
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

/** 某个北京时间日期 + 时刻 → UTC 毫秒时间戳。 */
export function daySlotAt(dayKey, hour = SCHEDULE_HOUR, minute = SCHEDULE_MINUTE) {
  if (!isValidDayKey(dayKey)) {
    throw new Error(`scheduler: 日期格式非法「${dayKey}」`);
  }
  const [year, month, day] = dayKey.split('-').map(Number);
  return Date.UTC(year, month - 1, day, hour, minute, 0, 0) - BEIJING_OFFSET_MS;
}

/** 构造时段描述对象；key 形如 2026-12-17 09:00。 */
function makeSlot(atMs, hour, minute) {
  const dayKey = shanghaiDayKey(atMs);
  return {
    atMs,
    iso: isoOf(atMs),
    dayKey,
    key: `${dayKey} ${pad2(hour)}:${pad2(minute)}`,
  };
}

/** 当前时刻之前（含当前）最近一个有效时段；用于启动/唤醒补最近一次。 */
export function latestDueSlot(nowMs, hour = SCHEDULE_HOUR, minute = SCHEDULE_MINUTE) {
  const now = toMs(nowMs);
  const parts = shanghaiParts(now);
  const todayKey = `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
  let atMs = daySlotAt(todayKey, hour, minute);
  if (atMs > now) atMs -= DAY_MS;
  return makeSlot(atMs, hour, minute);
}

/** 严格晚于当前时刻的下一个有效时段。 */
export function nextSlotAfter(nowMs, hour = SCHEDULE_HOUR, minute = SCHEDULE_MINUTE) {
  const now = toMs(nowMs);
  const parts = shanghaiParts(now);
  const todayKey = `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
  let atMs = daySlotAt(todayKey, hour, minute);
  if (atMs <= now) atMs += DAY_MS;
  return makeSlot(atMs, hour, minute);
}

/**
 * 创建单一定时器：每次只保留一个指向下一时段的计时器。
 * - scheduleNext()：计算下一个时段并 arm；禁用或已停止时清理计时器并返回 null。
 * - clear()：仅清理当前计时器并使旧回调失效（暂停用）。
 * - stop()：永久停止（dispose 用），之后 scheduleNext 不再 arm。
 */
export function createDailyTimer(options = {}) {
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const setTimer = typeof options.setTimeoutFn === 'function'
    ? options.setTimeoutFn
    : (typeof options.setTimeout === 'function' ? options.setTimeout : globalThis.setTimeout);
  const clearTimer = typeof options.clearTimeoutFn === 'function'
    ? options.clearTimeoutFn
    : (typeof options.clearTimeout === 'function' ? options.clearTimeout : globalThis.clearTimeout);
  const hour = Number.isInteger(options.hour) ? options.hour : SCHEDULE_HOUR;
  const minute = Number.isInteger(options.minute) ? options.minute : SCHEDULE_MINUTE;
  const isEnabled = typeof options.isEnabled === 'function' ? options.isEnabled : () => true;
  const onDue = typeof options.onDue === 'function' ? options.onDue : () => {};

  let timer = null;
  let stopped = false;
  let generation = 0;
  let lastNotifiedKey = null;

  function clear() {
    generation += 1;
    if (timer !== null) {
      try {
        clearTimer(timer);
      } catch {
        // 清理失败不影响后续状态
      }
      timer = null;
    }
  }

  function next() {
    return nextSlotAfter(toMs(nowFn()), hour, minute);
  }

  function scheduleNext() {
    if (stopped) {
      clear();
      return null;
    }
    if (!isEnabled()) {
      clear();
      return null;
    }
    clear();
    const nowMs = toMs(nowFn());
    const slot = nextSlotAfter(nowMs, hour, minute);
    // 只在进入新时段时通知回调；60 秒唤醒仅用于对时与休眠后补跑，不会每分钟触发刷新。
    lastNotifiedKey = latestDueSlot(nowMs, hour, minute).key;
    const delay = Math.max(0, Math.min(slot.atMs - nowMs, MAX_TIMER_DELAY_MS, MAX_WAKE_DELAY_MS));
    const currentGeneration = generation;
    timer = setTimer(() => {
      timer = null;
      if (stopped || currentGeneration !== generation) return;
      if (!isEnabled()) return;
      const tickNow = toMs(nowFn());
      const dueSlot = latestDueSlot(tickNow, hour, minute);
      if (dueSlot.key !== lastNotifiedKey) {
        lastNotifiedKey = dueSlot.key;
        Promise.resolve()
          .then(() => onDue(dueSlot))
          .catch(() => {})
          .finally(() => {
            if (!stopped && currentGeneration === generation && isEnabled()) {
              scheduleNext();
            }
          });
      } else {
        scheduleNext();
      }
    }, delay);
    if (timer && typeof timer.unref === 'function') {
      try {
        timer.unref();
      } catch {
        // 某些计时器实现不支持 unref，忽略即可
      }
    }
    return slot;
  }

  function stop() {
    stopped = true;
    clear();
  }

  return {
    scheduleNext,
    clear,
    stop,
    next,
    isStopped: () => stopped,
  };
}
