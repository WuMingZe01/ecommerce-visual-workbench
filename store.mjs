/**
 * 视觉工作台 · 本地持久化存储。
 *
 * 目录结构（dir 为插件数据目录）：
 *   state.json                         插件任务状态（启用开关、安装日、历史、去重时段、最近错误）
 *   snapshots/<key>/<YYYY-MM-DD>.json.gz  每个榜单每天一份 gzip 压缩快照
 *
 * 所有写入先写同目录临时文件再 rename，保证单文件原子更新；不读取任何旧项目快照。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { isValidDayKey } from './scheduler.mjs';

export const BOARD_KEYS = Object.freeze([
  'text_to_image',
  'image_edit',
  'text_to_video',
  'image_to_video',
]);

const STATE_FILENAME = 'state.json';
const SNAPSHOT_DIRNAME = 'snapshots';
const LOCK_FILENAME = '.visual-workbench.lock';
const DAY_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.json\.gz$/;
const LOCK_STALE_MS = 120000;
const LOCK_TIMEOUT_MS = 60000;
const LOCK_POLL_MS = 15;

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(error && error.code === 'ESRCH');
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function createStore(options = {}) {
  const rawDir = options && typeof options.dir === 'string' ? options.dir.trim() : '';
  if (!rawDir) throw new Error('store: 缺少数据目录');
  const root = path.resolve(rawDir);
  const snapshotRoot = path.join(root, SNAPSHOT_DIRNAME);
  const statePath = path.join(root, STATE_FILENAME);
  const lockPath = path.join(root, LOCK_FILENAME);
  fs.mkdirSync(snapshotRoot, { recursive: true });

  function assertKey(key) {
    if (typeof key !== 'string' || !BOARD_KEYS.includes(key)) {
      throw new Error(`未知榜单：${String(key ?? '')}`);
    }
    return key;
  }

  function boardDir(key) {
    return path.join(snapshotRoot, assertKey(key));
  }

  function snapshotPath(key, day) {
    if (!isValidDayKey(day)) throw new Error(`日期格式非法：${String(day ?? '')}`);
    return path.join(boardDir(key), `${day}.json.gz`);
  }

  /** 同目录临时文件 + rename 原子替换目标文件。 */
  function atomicWrite(targetPath, buffer) {
    const dirPath = path.dirname(targetPath);
    fs.mkdirSync(dirPath, { recursive: true });
    const unique = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const tmpPath = path.join(dirPath, `.tmp-${unique}`);
    try {
      fs.writeFileSync(tmpPath, buffer);
      fs.renameSync(tmpPath, targetPath);
    } catch (error) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // 清理临时文件失败不覆盖原始错误
      }
      throw error;
    }
  }

  function loadState() {
    try {
      const text = fs.readFileSync(statePath, 'utf8');
      const parsed = JSON.parse(text);
      return isPlainObject(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  function saveState(state) {
    const text = JSON.stringify(state, null, 2);
    atomicWrite(statePath, Buffer.from(text, 'utf8'));
  }

  /** 写入某榜单某天的压缩快照（同一天重复刷新原子覆盖同一文件）。 */
  function saveSnapshot(key, day, snapshot) {
    const payload = {
      key: assertKey(key),
      day,
      updatedAt: isPlainObject(snapshot) && typeof snapshot.updatedAt === 'string'
        ? snapshot.updatedAt
        : '',
      rows: isPlainObject(snapshot) && Array.isArray(snapshot.rows) ? snapshot.rows : [],
      fx: isPlainObject(snapshot) && isPlainObject(snapshot.fx) ? snapshot.fx : null,
    };
    const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
    atomicWrite(snapshotPath(key, day), compressed);
    return payload;
  }

  /** 读取快照；文件不存在、损坏或结构非法时返回 null。 */
  function readSnapshot(key, day) {
    try {
      const filePath = snapshotPath(key, day);
      const buffer = fs.readFileSync(filePath);
      const parsed = JSON.parse(zlib.gunzipSync(buffer).toString('utf8'));
      if (!isPlainObject(parsed) || !Array.isArray(parsed.rows)) return null;
      return {
        day: typeof parsed.day === 'string' && parsed.day ? parsed.day : day,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
        rows: parsed.rows,
        fx: isPlainObject(parsed.fx) ? parsed.fx : null,
      };
    } catch {
      return null;
    }
  }

  /** 列出某榜单已有快照日期，按降序排列。 */
  function listDates(key) {
    let names = [];
    try {
      names = fs.readdirSync(boardDir(key));
    } catch {
      return [];
    }
    const dates = [];
    for (const name of names) {
      const match = DAY_FILE_RE.exec(name);
      if (match && isValidDayKey(match[1])) dates.push(match[1]);
    }
    dates.sort((left, right) => right.localeCompare(left));
    return dates;
  }

  /** 最新一份有效快照；损坏文件自动跳过。 */
  function latestSnapshot(key) {
    for (const day of listDates(key)) {
      const snapshot = readSnapshot(key, day);
      if (snapshot) return snapshot;
    }
    return null;
  }

  /** 严格早于 beforeDay 的最近一份有效快照；用于计算排名变化。 */
  function previousSnapshot(key, beforeDay) {
    if (!isValidDayKey(beforeDay)) return null;
    const dates = listDates(key).filter((day) => day < beforeDay);
    for (const day of dates) {
      const snapshot = readSnapshot(key, day);
      if (snapshot) return snapshot;
    }
    return null;
  }

  function readLockOwner() {
    try {
      const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      return isPlainObject(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  /** 清理残留的过期锁文件：持有进程不存在或超过租期。 */
  function clearStaleLock() {
    const payload = readLockOwner();
    if (!payload) {
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) fs.unlinkSync(lockPath);
      } catch {
        // 锁文件可能已被其他实例清理
      }
      return false;
    }
    const at = Number(payload.at);
    const expired = !Number.isFinite(at) || Date.now() - at > LOCK_STALE_MS;
    if (expired || !processAlive(Number(payload.pid))) {
      try {
        const current = readLockOwner();
        if (current && current.owner === payload.owner) fs.unlinkSync(lockPath);
      } catch {
        // 忽略清理竞态
      }
      return true;
    }
    return false;
  }

  /**
   * 获取跨实例文件锁（同一数据目录只允许一个刷新/状态写入者）。
   * 使用 O_EXCL 原子创建；已存在时检查持有者是否存活并轮询等待。
   */
  async function acquireLock(options = {}) {
    const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : LOCK_TIMEOUT_MS;
    const pollMs = Number.isFinite(options.pollMs) ? options.pollMs : LOCK_POLL_MS;
    const startedAt = Date.now();
    const owner = `${process.pid}-${startedAt}-${Math.random().toString(16).slice(2)}`;
    for (;;) {
      try {
        const fd = fs.openSync(lockPath, 'wx');
        try {
          fs.writeFileSync(fd, JSON.stringify({ owner, pid: process.pid, at: Date.now() }));
        } finally {
          fs.closeSync(fd);
        }
        return owner;
      } catch (error) {
        if (!error || error.code !== 'EEXIST') throw error;
        if (clearStaleLock()) continue;
        if (Date.now() - startedAt > timeoutMs) {
          throw new Error('等待数据目录写入锁超时');
        }
        await delay(pollMs);
      }
    }
  }

  function releaseLock(owner) {
    if (!owner) return;
    try {
      const payload = readLockOwner();
      if (payload && payload.owner !== owner) return;
      fs.unlinkSync(lockPath);
    } catch {
      // 锁已不存在或已被清理
    }
  }

  /** 在跨实例文件锁内执行异步操作，结束时始终释放自己的锁。 */
  async function withLock(fn, options = {}) {
    const owner = await acquireLock(options);
    try {
      return await fn();
    } finally {
      releaseLock(owner);
    }
  }

  return {
    root,
    statePath,
    snapshotRoot,
    lockPath,
    loadState,
    saveState,
    saveSnapshot,
    readSnapshot,
    listDates,
    latestSnapshot,
    previousSnapshot,
    snapshotPath,
    acquireLock,
    releaseLock,
    withLock,
  };
}
