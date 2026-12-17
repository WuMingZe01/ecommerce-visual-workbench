/**
 * 视觉工作台 · 离线单元测试（不使用真实网络与真实凭据）。
 *
 * 运行：node --test service.test.mjs
 * 所有持久化都写入系统临时目录，测试结束清理；通过注入时钟、计时器与数据模块复测调度和数据逻辑。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createService } from './service.mjs';
import { BOARD_KEYS, createStore } from './store.mjs';
import { MAX_WAKE_DELAY_MS } from './scheduler.mjs';
import { apply as applyHost, name as hostName, inject as hostInject } from './host.mjs';

function makeRow(id, rank, extra = {}) {
  return {
    id,
    slug: id,
    name: id,
    creator: '测试厂商',
    region: '国产',
    rank,
    elo: 1200,
    ci: null,
    change: null,
    isNew: false,
    price: null,
    releaseDate: '',
    releaseUrl: '',
    officialUrl: '',
    ...extra,
  };
}

function baseBoards(textRows = null) {
  return {
    text_to_image: textRows || [makeRow('alpha', 1), makeRow('beta', 2)],
    image_edit: [makeRow('edit-a', 1)],
    text_to_video: [makeRow('video-a', 1)],
    image_to_video: [makeRow('i2v-a', 1)],
  };
}

function createClock(startIso) {
  let now = Date.parse(startIso);
  let nextId = 1;
  const timers = new Map();

  const setTimeoutFn = (fn, delay) => {
    const id = nextId++;
    timers.set(id, { fn, at: now + Math.max(0, Number(delay) || 0) });
    return id;
  };
  const clearTimeoutFn = (id) => {
    timers.delete(id);
  };
  const flush = async () => {
    for (let i = 0; i < 8; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  const advance = async (ms) => {
    const target = now + ms;
    let guard = 0;
    while (guard < 100000) {
      guard += 1;
      let picked = null;
      for (const [id, timer] of timers) {
        if (timer.at <= target && (!picked || timer.at < picked.timer.at)) {
          picked = { id, timer };
        }
      }
      if (!picked) break;
      timers.delete(picked.id);
      now = picked.timer.at;
      picked.timer.fn();
      await flush();
    }
    now = target;
    await flush();
  };

  return {
    now: () => now,
    setNow: (value) => {
      now = typeof value === 'number' ? value : Date.parse(value);
    },
    setTimeoutFn,
    clearTimeoutFn,
    advance,
    flush,
    timers,
    pending: () => timers.size,
  };
}

function setup(t, options = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vwb-service-test-'));
  const dir = path.join(tmp, 'data');
  const clock = createClock(options.startIso || '2026-12-17T10:00:00+08:00');
  const calls = {
    fetchBoards: 0,
    enrich: 0,
    hasKey: 0,
    readKey: 0,
    configureKey: 0,
    fetcher: 0,
  };
  const keyState = {
    has: options.credentialHas !== false,
    key: options.credentialKey !== undefined ? options.credentialKey : 'sk-test-secret-1234',
    newKey: 'sk-new-configured-key',
    configureResult: options.configureResult === undefined ? true : options.configureResult,
  };

  let fetchBehavior = options.fetchImpl
    || (async () => ({ boards: baseBoards(), errors: {} }));
  let enrichBehavior = options.enrichImpl
    || (async (boards, args) => ({
      boards,
      fx: { rate: 7.25, date: args.day },
      warnings: [],
    }));

  const credential = {
    async hasKey() {
      calls.hasKey += 1;
      return keyState.has;
    },
    async readKey() {
      calls.readKey += 1;
      return keyState.key;
    },
    async configureKey() {
      calls.configureKey += 1;
      if (typeof keyState.configureResult === 'function') {
        return await keyState.configureResult(keyState, calls);
      }
      if (!keyState.configureResult) return false;
      keyState.has = true;
      keyState.key = keyState.newKey;
      return true;
    },
  };

  const fetchBoards = async (args) => {
    calls.fetchBoards += 1;
    return await fetchBehavior(args);
  };
  const enrichBoards = async (boards, args) => {
    calls.enrich += 1;
    return await enrichBehavior(boards, args);
  };
  const fetcher = async () => {
    calls.fetcher += 1;
    throw new Error('测试不应访问真实网络');
  };

  const services = [];
  const make = (overrides = {}) => {
    const service = createService({
      dir,
      offline: true,
      now: clock.now,
      setTimeoutFn: clock.setTimeoutFn,
      clearTimeoutFn: clock.clearTimeoutFn,
      fetchBoards,
      enrichBoards,
      credential,
      fetcher,
      ...overrides,
    });
    services.push(service);
    return service;
  };

  t.after(() => {
    for (const service of services) {
      try {
        service.dispose();
      } catch {
        // 忽略清理异常
      }
    }
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // 忽略清理异常
    }
  });

  return {
    tmp,
    dir,
    clock,
    calls,
    keyState,
    credential,
    make,
    setFetch(fn) {
      fetchBehavior = fn;
    },
    setEnrich(fn) {
      enrichBehavior = fn;
    },
  };
}

function snapshotDir(dir, key) {
  return path.join(dir, 'snapshots', key);
}

test('首次安装：立即刷新、压缩快照、首日不造变化、状态不联网、重启去重', async (t) => {
  const h = setup(t, { startIso: '2026-12-17T10:00:00+08:00' });
  const service = h.make();
  const state = await service.start();

  assert.equal(h.calls.fetchBoards, 1);
  assert.equal(h.calls.enrich, 1);
  assert.equal(h.calls.fetcher, 0);
  assert.equal(state.configured, true);
  assert.equal(state.running, false);
  assert.equal(state.task.enabled, true);
  assert.equal(state.task.history.length, 1);
  assert.equal(state.task.history[0].trigger, 'initial');
  assert.equal(state.task.history[0].status, 'success');
  assert.match(state.task.history[0].at, /^2026-12-17T02:00:00\.000Z$/);
  assert.equal(state.task.nextRunAt, '2026-12-18T01:00:00.000Z');
  assert.deepEqual(state.lastErrors, {});

  for (const key of BOARD_KEYS) {
    assert.deepEqual(state.dates[key], ['2026-12-17']);
    const file = path.join(snapshotDir(h.dir, key), '2026-12-17.json.gz');
    assert.equal(fs.existsSync(file), true);
    const buffer = fs.readFileSync(file);
    assert.equal(buffer[0], 0x1f);
    assert.equal(buffer[1], 0x8b);
    assert.deepEqual(fs.readdirSync(snapshotDir(h.dir, key)), ['2026-12-17.json.gz']);
  }

  const board = await service.handle('board', { key: 'text_to_image' });
  assert.equal(board.day, '2026-12-17');
  assert.equal(board.updatedAt, '2026-12-17T02:00:00.000Z');
  assert.equal(board.rows.length, 2);
  assert.equal(board.rows[0].change, null);
  assert.equal(board.rows[0].isNew, false);
  assert.deepEqual(board.fx, { rate: 7.25, date: '2026-12-17' });

  const emptyDay = await service.handle('board', { key: 'text_to_image', day: '2026-12-16' });
  assert.deepEqual(emptyDay, { day: '2026-12-16', updatedAt: '', rows: [], fx: null });

  const callsBefore = { ...h.calls };
  await service.handle('state');
  await service.handle('board', { key: 'image_edit' });
  await service.handle('trend', { key: 'text_to_image', ids: ['alpha'] });
  assert.deepEqual(h.calls, callsBefore);

  service.dispose();
  const restarted = h.make();
  const state2 = await restarted.start();
  assert.equal(h.calls.fetchBoards, 1);
  assert.equal(state2.task.history.length, 1);
  assert.equal(state2.task.nextRunAt, '2026-12-18T01:00:00.000Z');
  for (const key of BOARD_KEYS) {
    assert.deepEqual(fs.readdirSync(snapshotDir(h.dir, key)), ['2026-12-17.json.gz']);
  }
});

test('首次安装在 09:00 前：不补昨天，09:00 定时触发当日刷新', async (t) => {
  const h = setup(t, { startIso: '2026-12-17T08:00:00+08:00' });
  const service = h.make();
  let state = await service.start();
  assert.equal(h.calls.fetchBoards, 1);
  assert.equal(state.task.history.length, 1);
  assert.equal(state.task.history[0].trigger, 'initial');
  assert.equal(state.task.nextRunAt, '2026-12-17T01:00:00.000Z');
  assert.equal(h.clock.pending(), 1);

  await h.clock.advance(60 * 60 * 1000);
  assert.equal(h.calls.fetchBoards, 2);
  state = await service.handle('state');
  assert.equal(state.task.history.length, 2);
  assert.equal(state.task.history[0].trigger, 'schedule');
  assert.equal(state.task.history[0].status, 'success');
  assert.equal(state.task.history[0].at, '2026-12-17T01:00:00.000Z');
  assert.equal(state.task.nextRunAt, '2026-12-18T01:00:00.000Z');
  assert.deepEqual(state.dates.text_to_image, ['2026-12-17']);
  assert.equal(fs.readdirSync(snapshotDir(h.dir, 'text_to_image')).length, 1);
  const board = await service.handle('board', { key: 'text_to_image' });
  assert.equal(board.updatedAt, '2026-12-17T01:00:00.000Z');
});

test('启动补最近一次时段：跨重启去重', async (t) => {
  const h = setup(t, { startIso: '2026-12-17T08:00:00+08:00' });
  const first = h.make();
  await first.start();
  assert.equal(h.calls.fetchBoards, 1);
  first.dispose();

  h.clock.setNow('2026-12-17T10:00:00+08:00');
  const second = h.make();
  let state = await second.start();
  assert.equal(h.calls.fetchBoards, 2);
  assert.equal(state.task.history[0].trigger, 'schedule');
  assert.equal(state.task.history.length, 2);
  second.dispose();

  h.clock.setNow('2026-12-17T11:00:00+08:00');
  const third = h.make();
  state = await third.start();
  assert.equal(h.calls.fetchBoards, 2);
  assert.equal(state.task.history.length, 2);
  assert.equal(state.task.nextRunAt, '2026-12-18T01:00:00.000Z');
});

test('单榜失败保留上次成功与错误脱敏；恢复后对比前一有效日期', async (t) => {
  const h = setup(t, { startIso: '2026-12-17T10:00:00+08:00' });
  h.setFetch(async () => ({
    boards: baseBoards([makeRow('alpha', 5), makeRow('beta', 10)]),
    errors: {},
  }));
  const day1 = h.make();
  await day1.start();
  day1.dispose();

  h.clock.setNow('2026-12-18T10:00:00+08:00');
  const other = baseBoards();
  h.setFetch(async () => ({
    boards: {
      image_edit: other.image_edit,
      text_to_video: other.text_to_video,
      image_to_video: other.image_to_video,
    },
    errors: { text_to_image: 'HTTP 500 sk-verysecret123' },
  }));
  const day2 = h.make();
  const state2 = await day2.start();
  assert.equal(state2.task.history[0].status, 'partial');
  assert.match(state2.task.history[0].message, /text_to_image/);
  assert.ok(!state2.task.history[0].message.includes('sk-verysecret123'));
  assert.ok(!state2.lastErrors.text_to_image.includes('sk-verysecret123'));
  assert.match(state2.lastErrors.text_to_image, /sk-\*\*\*/);
  assert.deepEqual(state2.dates.text_to_image, ['2026-12-17']);
  assert.deepEqual(state2.dates.image_edit, ['2026-12-18', '2026-12-17']);

  const kept = await day2.handle('board', { key: 'text_to_image' });
  assert.equal(kept.day, '2026-12-17');
  assert.equal(kept.rows.length, 2);
  const failedDay = await day2.handle('board', { key: 'text_to_image', day: '2026-12-18' });
  assert.deepEqual(failedDay.rows, []);
  day2.dispose();

  h.clock.setNow('2026-12-19T10:00:00+08:00');
  h.setFetch(async () => ({
    boards: baseBoards([makeRow('alpha', 3), makeRow('gamma', 1)]),
    errors: {},
  }));
  const day3 = h.make();
  await day3.start();
  const board = await day3.handle('board', { key: 'text_to_image', day: '2026-12-19' });
  const alpha = board.rows.find((row) => row.id === 'alpha');
  const gamma = board.rows.find((row) => row.id === 'gamma');
  assert.equal(alpha.change, 2);
  assert.equal(alpha.isNew, false);
  assert.equal(gamma.change, null);
  assert.equal(gamma.isNew, true);
});

test('补数失败保留排名并记录警告', async (t) => {
  const h = setup(t, { startIso: '2026-12-17T10:00:00+08:00' });
  h.setEnrich(async () => {
    throw new Error('价格源失败 sk-abcdef');
  });
  const service = h.make();
  const state = await service.start();
  assert.equal(state.task.history[0].status, 'partial');
  assert.match(state.task.history[0].message, /补数失败/);
  assert.ok(!state.task.history[0].message.includes('sk-abcdef'));
  const board = await service.handle('board', { key: 'text_to_image' });
  assert.equal(board.rows.length, 2);
  assert.equal(board.rows[0].rank, 1);
  assert.equal(board.fx, null);
  assert.deepEqual(state.lastErrors, {});
});

test('跨日排名变化、同日覆盖刷新、trend 升序过滤', async (t) => {
  const h = setup(t, { startIso: '2026-12-17T10:00:00+08:00' });
  let currentRows = [makeRow('alpha', 5), makeRow('beta', 10)];
  h.setFetch(async () => ({ boards: baseBoards(currentRows), errors: {} }));
  const service = h.make();
  await service.start();

  const first = await service.handle('board', { key: 'text_to_image' });
  assert.deepEqual(first.rows.map((row) => [row.id, row.change, row.isNew]), [
    ['alpha', null, false],
    ['beta', null, false],
  ]);

  h.clock.setNow('2026-12-18T10:00:00+08:00');
  currentRows = [makeRow('alpha', 3), makeRow('beta', 12), makeRow('gamma', 2)];
  await service.handle('refresh', {});
  const second = await service.handle('board', { key: 'text_to_image' });
  assert.equal(second.day, '2026-12-18');
  assert.deepEqual(second.rows.map((row) => [row.id, row.change, row.isNew]), [
    ['alpha', 2, false],
    ['beta', -2, false],
    ['gamma', null, true],
  ]);

  // 同日再次刷新：仍对比前一有效日期（12-17），且只覆盖当天那一份快照。
  h.clock.setNow('2026-12-18T12:00:00+08:00');
  currentRows = [makeRow('alpha', 4), makeRow('beta', 12), makeRow('gamma', 2)];
  await service.handle('refresh', {});
  const third = await service.handle('board', { key: 'text_to_image' });
  assert.equal(third.day, '2026-12-18');
  assert.equal(third.updatedAt, '2026-12-18T04:00:00.000Z');
  assert.deepEqual(third.rows.map((row) => [row.id, row.change, row.isNew]), [
    ['alpha', 1, false],
    ['beta', -2, false],
    ['gamma', null, true],
  ]);
  assert.deepEqual(fs.readdirSync(snapshotDir(h.dir, 'text_to_image')), [
    '2026-12-17.json.gz',
    '2026-12-18.json.gz',
  ]);

  const trend = await service.handle('trend', { key: 'text_to_image', ids: ['alpha', 'gamma'] });
  assert.deepEqual(trend.map((item) => item.day), ['2026-12-17', '2026-12-18']);
  assert.deepEqual(trend[0].rows.map((row) => row.id), ['alpha']);
  assert.deepEqual(trend[1].rows.map((row) => row.id), ['alpha', 'gamma']);

  const emptyTrend = await service.handle('trend', { key: 'text_to_image', ids: [] });
  assert.deepEqual(emptyTrend.map((item) => item.rows), [[], []]);
});

test('缺凭据状态与配置成功立即同步', async (t) => {
  const h = setup(t, {
    startIso: '2026-12-17T10:00:00+08:00',
    credentialHas: false,
    credentialKey: '',
    configureResult: false,
  });
  const service = h.make();
  let state = await service.start();
  assert.equal(state.configured, false);
  assert.equal(h.calls.fetchBoards, 0);
  assert.equal(state.task.history.length, 1);
  assert.equal(state.task.history[0].status, 'failed');
  assert.match(state.task.history[0].message, /未配置/);
  const empty = await service.handle('board', { key: 'text_to_image' });
  assert.deepEqual(empty, { day: '', updatedAt: '', rows: [], fx: null });

  const cancelled = await service.handle('configure', {});
  assert.deepEqual(cancelled, { configured: false });
  assert.equal(h.calls.fetchBoards, 0);
  assert.equal(h.calls.configureKey, 1);

  h.keyState.configureResult = true;
  const done = await service.handle('configure', {});
  assert.deepEqual(done, { configured: true });
  assert.equal(h.calls.fetchBoards, 1);
  state = await service.handle('state');
  assert.equal(state.configured, true);
  assert.equal(state.task.history[0].trigger, 'configure');
  assert.equal(state.task.history[0].status, 'success');
  const board = await service.handle('board', { key: 'text_to_image' });
  assert.equal(board.day, '2026-12-17');
  assert.equal(board.rows.length, 2);
});

test('配置失败异常脱敏', async (t) => {
  const h = setup(t, {
    startIso: '2026-12-17T10:00:00+08:00',
    credentialHas: false,
    credentialKey: '',
  });
  h.keyState.configureResult = async () => {
    throw new Error('录入窗口失败 sk-supersecret999');
  };
  const service = h.make();
  await service.start();
  let caught = null;
  try {
    await service.handle('configure', {});
  } catch (error) {
    caught = error;
  }
  assert.ok(caught);
  assert.match(caught.message, /密钥录入失败/);
  assert.ok(!caught.message.includes('sk-supersecret999'));
  assert.match(caught.message, /sk-\*\*\*/);
});

test('启用开关：暂停清计时器、重新启用立即刷新并恢复调度', async (t) => {
  const h = setup(t, { startIso: '2026-12-17T10:00:00+08:00' });
  const service = h.make();
  await service.start();
  assert.equal(h.calls.fetchBoards, 1);
  assert.equal(h.clock.pending(), 1);

  const off = await service.handle('toggle', { enabled: false });
  assert.deepEqual(off, { enabled: false });
  assert.equal(h.clock.pending(), 0);
  let state = await service.handle('state');
  assert.equal(state.task.enabled, false);
  assert.equal(state.task.nextRunAt, '');

  await h.clock.advance(24 * 60 * 60 * 1000);
  assert.equal(h.calls.fetchBoards, 1);

  await assert.rejects(() => service.handle('toggle', { enabled: 'yes' }), /enabled/);

  const on = await service.handle('toggle', { enabled: true });
  assert.deepEqual(on, { enabled: true });
  assert.equal(h.calls.fetchBoards, 2);
  state = await service.handle('state');
  assert.equal(state.task.enabled, true);
  assert.equal(state.task.history[0].trigger, 'enable');
  assert.equal(state.task.nextRunAt, '2026-12-19T01:00:00.000Z');
  assert.equal(h.clock.pending(), 1);

  // 已启用时重复开启不会重复同步
  await service.handle('toggle', { enabled: true });
  assert.equal(h.calls.fetchBoards, 2);
  assert.equal(h.clock.pending(), 1);

  await h.clock.advance(23 * 60 * 60 * 1000);
  assert.equal(h.calls.fetchBoards, 3);
  state = await service.handle('state');
  assert.equal(state.task.history[0].trigger, 'schedule');
  assert.equal(state.task.nextRunAt, '2026-12-20T01:00:00.000Z');
});

test('手动与自动共享同一刷新锁', async (t) => {
  const h = setup(t, { startIso: '2026-12-17T08:00:00+08:00' });
  const service = h.make();
  await service.start();
  assert.equal(h.calls.fetchBoards, 1);

  let releaseFetch = null;
  h.setFetch(async () => {
    return await new Promise((resolve) => {
      releaseFetch = resolve;
    });
  });

  const manualPromise = service.handle('refresh', {});
  await h.clock.flush();
  let state = await service.handle('state');
  assert.equal(state.running, true);
  assert.equal(h.calls.fetchBoards, 2);

  // 09:00 定时器触发时手动刷新仍在跑，应复用同一锁而不新增请求。
  await h.clock.advance(60 * 60 * 1000);
  assert.equal(h.calls.fetchBoards, 2);
  state = await service.handle('state');
  assert.equal(state.running, true);

  releaseFetch({ boards: baseBoards(), errors: {} });
  await manualPromise;
  await h.clock.flush();

  state = await service.handle('state');
  assert.equal(state.running, false);
  assert.equal(h.calls.fetchBoards, 2);
  assert.equal(state.task.history.length, 2);
  assert.equal(state.task.history[0].trigger, 'manual');
  assert.equal(h.clock.pending(), 1);
});

test('入参校验与只读动作不联网', async (t) => {
  const h = setup(t, { startIso: '2026-12-17T10:00:00+08:00' });
  const service = h.make();
  await service.start();

  await assert.rejects(() => service.handle('board', { key: 'unknown_key' }), /未知榜单/);
  await assert.rejects(() => service.handle('board', { key: 'text_to_image', day: '2026-02-30' }), /day/);
  await assert.rejects(() => service.handle('board', { key: 'text_to_image', day: '../2026-12-17' }), /day/);
  await assert.rejects(() => service.handle('board', { key: 'text_to_image', day: 20261217 }), /day/);
  await assert.rejects(() => service.handle('trend', { key: 'text_to_image', ids: 'alpha' }), /ids/);
  await assert.rejects(() => service.handle('trend', { key: 'text_to_image', ids: [1] }), /ids/);
  await assert.rejects(() => service.handle('trend', { key: 'text_to_image' }), /ids/);
  await assert.rejects(() => service.handle('toggle', { enabled: 'true' }), /enabled/);
  await assert.rejects(() => service.handle('unknown', {}), /未知动作/);

  const before = { ...h.calls };
  const state = await service.handle('state');
  assert.deepEqual(Object.keys(state).sort(), ['configured', 'dates', 'lastErrors', 'running', 'task']);
  assert.deepEqual(Object.keys(state.task).sort(), ['enabled', 'history', 'nextRunAt']);
  await service.handle('board', { key: 'image_edit', day: '2026-12-17' });
  await service.handle('trend', { key: 'image_edit', ids: ['edit-a'] });
  assert.deepEqual(h.calls, before);
});

test('宿主桥：路径与头校验、响应结构、释放清理', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vwb-host-test-'));
  const dataDir = path.join(tmp, 'data');
  const oldDataDir = process.env.VWB_DATA_DIR;
  const oldOffline = process.env.VWB_OFFLINE;
  process.env.VWB_DATA_DIR = dataDir;
  process.env.VWB_OFFLINE = '1';

  let registered = null;
  let cleanup = null;
  const ctx = {
    logger: { warn() {} },
    effect(fn) {
      cleanup = fn();
    },
    connection: {
      fetch: {
        register(config) {
          registered = config;
        },
      },
    },
  };

  t.after(() => {
    try {
      if (cleanup) cleanup();
    } catch {
      // 忽略清理异常
    }
    if (oldDataDir === undefined) delete process.env.VWB_DATA_DIR;
    else process.env.VWB_DATA_DIR = oldDataDir;
    if (oldOffline === undefined) delete process.env.VWB_OFFLINE;
    else process.env.VWB_OFFLINE = oldOffline;
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // 忽略清理异常
    }
  });

  assert.equal(hostName, 'visual-workbench');
  assert.deepEqual(hostInject, ['connection']);
  applyHost(ctx);
  assert.ok(registered);
  assert.equal(registered.path, '/api/visual-workbench.call');
  assert.deepEqual(registered.methods, ['POST']);

  const send = (body, options = {}) => {
    const method = options.method || 'POST';
    const headers = { 'content-type': 'application/json', ...(options.headers || {}) };
    return registered.fetch(new Request('http://localhost/api/visual-workbench.call', {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(body) : undefined,
    }));
  };

  let response = await send({ action: 'state' }, { headers: {} });
  assert.equal(response.status, 403);
  let payload = await response.json();
  assert.equal(payload.ok, false);
  assert.match(payload.error, /X-VWB/);

  response = await send({ action: 'state' }, { method: 'GET', headers: { 'X-VWB': '1' } });
  assert.equal(response.status, 405);

  response = await send({ action: 'toggle', payload: { enabled: 'bad' } }, { headers: { 'X-VWB': '1' } });
  assert.equal(response.status, 400);
  payload = await response.json();
  assert.equal(payload.ok, false);
  assert.match(payload.error, /enabled/);

  response = await send({ action: 'state' }, { headers: { 'X-VWB': '1' } });
  assert.equal(response.status, 200);
  payload = await response.json();
  assert.equal(payload.ok, true);
  assert.equal(typeof payload.value.configured, 'boolean');
  assert.equal(payload.value.task.enabled, true);
  assert.ok(Array.isArray(payload.value.task.history));
  for (const key of BOARD_KEYS) {
    assert.ok(Array.isArray(payload.value.dates[key]));
  }

  // 有限时长轮询等待异步 start 完成首次失败记录，再确认状态可读且不联网。
  const deadline = Date.now() + 2000;
  do {
    response = await send({ action: 'state' }, { headers: { 'X-VWB': '1' } });
    payload = await response.json();
    assert.equal(payload.ok, true);
    if (!payload.value.running) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  } while (Date.now() < deadline);
  assert.equal(payload.value.running, false);
  assert.equal(payload.value.configured, false);
  assert.equal(payload.value.task.history.length, 1);
  assert.match(payload.value.task.history[0].message, /未配置/);
});

test('热重载：同一数据目录跨实例互斥，旧实例未完成时新实例复用结果不重复请求', async (t) => {
  const h = setup(t, { startIso: '2026-12-17T02:00:00Z' });
  let releaseFetch = null;
  h.setFetch(() => new Promise((resolve) => {
    releaseFetch = resolve;
  }));

  const a = h.make();
  const startA = a.start();
  for (let i = 0; i < 20 && !releaseFetch; i += 1) await h.clock.flush();
  assert.ok(releaseFetch);
  assert.equal(h.calls.fetchBoards, 1);

  a.dispose();
  const b = h.make();
  const startB = b.start();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(h.calls.fetchBoards, 1);

  releaseFetch({ boards: baseBoards(), errors: {} });
  await Promise.all([startA, startB]);

  assert.equal(h.calls.fetchBoards, 1);
  assert.equal(h.calls.enrich, 1);
  const state = await b.handle('state');
  assert.equal(state.task.enabled, true);
  assert.equal(state.task.history.length, 1);
  assert.equal(state.task.history[0].trigger, 'initial');
  assert.equal(state.task.history[0].status, 'success');
  assert.equal(state.task.history[0].at, '2026-12-17T02:00:00.000Z');
  assert.deepEqual(state.dates.text_to_image, ['2026-12-17']);
  assert.equal(fs.existsSync(path.join(h.dir, '.visual-workbench.lock')), false);
  const board = await b.handle('board', { key: 'text_to_image' });
  assert.equal(board.day, '2026-12-17');
  assert.equal(board.rows.length, 2);
});

test('跨实例：旧实例迟到刷新不覆盖新实例开关，锁内写状态保持历史', async (t) => {
  const h = setup(t, { startIso: '2026-12-17T08:00:00+08:00' });
  let releaseFetch = null;
  h.setFetch(() => new Promise((resolve) => {
    releaseFetch = resolve;
  }));

  const a = h.make();
  const startA = a.start();
  for (let i = 0; i < 20 && !releaseFetch; i += 1) await h.clock.flush();
  assert.equal(h.calls.fetchBoards, 1);
  a.dispose();

  const b = h.make();
  const togglePromise = b.handle('toggle', { enabled: false });
  await new Promise((resolve) => setTimeout(resolve, 30));
  releaseFetch({ boards: baseBoards(), errors: {} });
  await startA;
  const toggled = await togglePromise;
  assert.deepEqual(toggled, { enabled: false });
  assert.equal(h.calls.fetchBoards, 1);

  const state = await b.handle('state');
  assert.equal(state.task.enabled, false);
  assert.equal(state.task.history.length, 1);
  assert.equal(state.task.history[0].trigger, 'initial');
  assert.deepEqual(state.dates.image_edit, ['2026-12-17']);
});

test('切换开关持久化失败：回退状态并上报脱敏错误', async (t) => {
  const h = setup(t, { startIso: '2026-12-17T10:00:00+08:00' });
  const realStore = createStore({ dir: h.dir });
  let failSave = false;
  const store = {
    ...realStore,
    saveState(nextState) {
      if (failSave) throw new Error('模拟写入失败 sk-writesecret123');
      realStore.saveState(nextState);
    },
  };
  const service = h.make({ store });
  let state = await service.start();
  assert.equal(state.task.enabled, true);
  assert.equal(h.calls.fetchBoards, 1);
  assert.equal(h.clock.pending(), 1);

  failSave = true;
  await assert.rejects(
    () => service.handle('toggle', { enabled: false }),
    (error) => {
      assert.match(error.message, /保存任务状态失败/);
      assert.ok(!error.message.includes('sk-writesecret123'));
      assert.match(error.message, /sk-\*\*\*/);
      return true;
    }
  );
  failSave = false;

  state = await service.handle('state');
  assert.equal(state.task.enabled, true);
  assert.equal(state.task.history.length, 1);
  assert.equal(h.clock.pending(), 1);
  assert.equal(h.calls.fetchBoards, 1);
  assert.equal(fs.existsSync(path.join(h.dir, '.visual-workbench.lock')), false);

  const disabled = await service.handle('toggle', { enabled: false });
  assert.deepEqual(disabled, { enabled: false });
  state = await service.handle('state');
  assert.equal(state.task.enabled, false);
  assert.equal(h.clock.pending(), 0);
});

test('休眠延迟：最多 60 秒唤醒对时并补最近一次，不按每分钟刷新', async (t) => {
  const h = setup(t, { startIso: '2026-12-17T08:00:00+08:00' });
  const service = h.make();
  await service.start();
  assert.equal(h.calls.fetchBoards, 1);
  assert.equal(h.clock.pending(), 1);

  const nowBefore = h.clock.now();
  const firstTimer = [...h.clock.timers.values()][0];
  assert.ok(firstTimer);
  assert.ok(firstTimer.at - nowBefore > 0);
  assert.ok(firstTimer.at - nowBefore <= MAX_WAKE_DELAY_MS);

  // 模拟休眠到次日 10:00 后计时器才被唤醒：仅补跑最近 09:00 时段一次。
  h.clock.setNow('2026-12-18T10:00:00+08:00');
  for (const [id, timer] of [...h.clock.timers]) {
    h.clock.timers.delete(id);
    timer.fn();
    break;
  }
  for (let i = 0; i < 20 && h.calls.fetchBoards < 2; i += 1) await h.clock.flush();
  assert.equal(h.calls.fetchBoards, 2);
  let state = await service.handle('state');
  assert.equal(state.task.history.length, 2);
  assert.equal(state.task.history[0].trigger, 'schedule');
  assert.equal(state.task.history[0].status, 'success');
  assert.deepEqual(state.dates.text_to_image, ['2026-12-18', '2026-12-17']);

  // 后续正常每分钟唤醒只对时，不重复联网刷新。
  await h.clock.advance(10 * 60 * 1000);
  assert.equal(h.calls.fetchBoards, 2);
  assert.equal(h.clock.pending(), 1);
  state = await service.handle('state');
  assert.equal(state.task.history.length, 2);
});
