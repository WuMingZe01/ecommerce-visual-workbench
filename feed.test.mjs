/**
 * 视觉工作台 feed.mjs / credential.mjs / credential.py 离线单元测试。
 *
 * 所有 HTTP 与子进程均使用假响应，不访问网络、不读写真实 Windows 凭据。
 * 运行：node --test feed.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import fs from 'node:fs';
import path from 'node:path';

import { fetchBoards, BOARD_KEYS, BOARD_ENDPOINTS } from './feed.mjs';
import * as credentialModule from './credential.mjs';
import {
  createCredential,
  CREDENTIAL_TARGET,
  LEGACY_CREDENTIAL_TARGET
} from './credential.mjs';

const ORIGIN = 'https://artificialanalysis.ai';
const API_BASE = ORIGIN + '/api/v2/media/';
const EXPECTED_ENDPOINTS = {
  text_to_image: API_BASE + 'text-to-image/models/free',
  image_edit: API_BASE + 'image-editing/models/free',
  text_to_video: API_BASE + 'text-to-video-audio/models/free',
  image_to_video: API_BASE + 'image-to-video-audio/models/free'
};
const HAPPY_KEY = 'mock-visual-workbench-key';
const EXPECTED_ROW_KEYS = [
  'id',
  'slug',
  'name',
  'creator',
  'region',
  'rank',
  'elo',
  'ci',
  'change',
  'isNew',
  'price',
  'releaseDate',
  'releaseUrl',
  'officialUrl'
].sort();
const EXPECTED_PRICE_KEYS = [
  'cny',
  'usd',
  'unit',
  'provider',
  'official',
  'spec',
  'sourceUrl',
  'checkedAt'
].sort();

const HELPER_PATH = path.join(import.meta.dirname, 'credential.py');

function jsonResponse(body, status = 200, extra = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    redirected: false,
    json: async () => body,
    ...extra
  };
}

function mediaModel(id, name, elo, extra = {}) {
  return {
    id,
    name,
    slug: id + '-slug',
    model_creator: { name: 'OpenAI' },
    elo,
    ci_95: 10,
    price_per_1k_images: 0.04,
    price_per_minute: 0.6,
    release_date: '2025-06-15',
    ...extra
  };
}

function boardBody(rows, extra = {}) {
  return { tier: 'free', data: rows, ...extra };
}

function makeFetcher(handlers, calls = []) {
  return async (url, init) => {
    calls.push({ url, init });
    if (!Object.prototype.hasOwnProperty.call(handlers, url)) {
      throw new Error('unexpected request url: ' + url);
    }
    const handler = handlers[url];
    const value = typeof handler === 'function' ? handler(url, init, calls) : handler;
    if (value instanceof Error) throw value;
    return value;
  };
}

function happyRows() {
  return {
    text_to_image: [
      mediaModel('img-a', 'Model A', 1300, {
        model_creator: { name: 'Alibaba' },
        ci_95: 12,
        price_per_1k_images: 0.05,
        release_date: '2025-06-15'
      }),
      mediaModel('img-b', 'Model B', 1250, {
        model_creator: { name: 'OpenAI' },
        ci_95: null,
        price_per_1k_images: null,
        release_date: '2025-06'
      }),
      mediaModel('img-c', 'Model C', 1250, {
        model_creator: { name: '未知厂商' },
        ci_95: 8,
        price_per_1k_images: 0,
        release_date: 'not-a-date'
      }),
      mediaModel('img-d', 'Model D', 1200, {
        model_creator: undefined,
        model_creators: [{ name: 'ByteDance Seed' }],
        release_date: '2025-02-30'
      })
    ],
    image_edit: [
      mediaModel('edit-a', 'Edit A', 1200, {
        model_creator: { name: 'Kling AI' },
        release_date: '2026-01-02T10:00:00Z'
      })
    ],
    text_to_video: [
      mediaModel('tv-a', 'Video A', 1400, {
        model_creator: { name: 'Runway' },
        price_per_minute: 1.2
      })
    ],
    image_to_video: [
      mediaModel('iv-a', 'Video B', 1350, {
        model_creator: { name: '深度求索' },
        price_per_minute: null
      })
    ]
  };
}

function happyHandlers() {
  const rows = happyRows();
  const handlers = {};
  for (const key of BOARD_KEYS) {
    handlers[EXPECTED_ENDPOINTS[key]] = jsonResponse(boardBody(rows[key]));
  }
  return handlers;
}

test('固定 4 个榜单 key 与 AA 免费媒体端点', () => {
  assert.deepEqual(BOARD_KEYS, [
    'text_to_image',
    'image_edit',
    'text_to_video',
    'image_to_video'
  ]);
  assert.deepEqual(BOARD_ENDPOINTS, EXPECTED_ENDPOINTS);
});

test('抓取 4 榜：字段契约、排序并列、地区、价格与请求参数', async () => {
  const calls = [];
  const handlers = happyHandlers();
  const fetcher = makeFetcher(handlers, calls);
  const result = await fetchBoards({ apiKey: HAPPY_KEY, fetcher });

  assert.deepEqual(result.errors, {});
  assert.deepEqual(Object.keys(result.boards).sort(), [...BOARD_KEYS].sort());
  assert.deepEqual(
    calls.map((call) => call.url),
    BOARD_KEYS.map((key) => EXPECTED_ENDPOINTS[key])
  );
  for (const call of calls) {
    assert.equal(call.init.method, 'GET');
    assert.equal(call.init.redirect, 'error');
    assert.equal(call.init.headers['x-api-key'], HAPPY_KEY);
    assert.equal(call.init.headers.Accept, 'application/json');
    assert.ok(call.init.signal instanceof AbortSignal);
  }

  const imageRows = result.boards.text_to_image;
  assert.deepEqual(
    imageRows.map((row) => row.id),
    ['img-a', 'img-b', 'img-c', 'img-d']
  );
  assert.deepEqual(
    imageRows.map((row) => row.rank),
    [1, 2, 2, 4]
  );
  assert.deepEqual(
    imageRows.map((row) => row.elo),
    [1300, 1250, 1250, 1200]
  );
  assert.deepEqual(
    imageRows.map((row) => row.region),
    ['国产', '海外', '未知', '国产']
  );
  assert.deepEqual(
    imageRows.map((row) => row.releaseDate),
    ['2025-06-15', '2025-06', '', '']
  );
  for (const row of imageRows) {
    assert.deepEqual(Object.keys(row).sort(), EXPECTED_ROW_KEYS);
    assert.equal(row.change, null);
    assert.equal(row.isNew, false);
    assert.equal(row.releaseUrl, '');
    assert.equal(row.officialUrl, '');
    assert.equal(row.slug, row.id + '-slug');
  }
  assert.equal(imageRows[0].creator, 'Alibaba');
  assert.equal(imageRows[0].ci, 12);
  assert.equal(imageRows[1].creator, 'OpenAI');
  assert.equal(imageRows[1].ci, null);
  assert.equal(imageRows[2].ci, 8);
  assert.equal(imageRows[3].creator, 'ByteDance Seed');

  const firstPrice = imageRows[0].price;
  assert.deepEqual(Object.keys(firstPrice).sort(), EXPECTED_PRICE_KEYS);
  assert.equal(firstPrice.cny, null);
  assert.equal(firstPrice.usd, 0.05 / 1000);
  assert.equal(firstPrice.unit, '张');
  assert.equal(firstPrice.provider, 'Artificial Analysis');
  assert.equal(firstPrice.official, false);
  assert.ok(firstPrice.sourceUrl.startsWith(ORIGIN + '/'));
  assert.ok(!Number.isNaN(Date.parse(firstPrice.checkedAt)));
  assert.equal(imageRows[1].price, null);
  assert.equal(imageRows[2].price.usd, 0);
  assert.equal(imageRows[3].releaseDate, '');

  const editRow = result.boards.image_edit[0];
  assert.equal(editRow.creator, 'Kling AI');
  assert.equal(editRow.region, '国产');
  assert.equal(editRow.releaseDate, '2026-01-02');
  assert.equal(editRow.price.unit, '张');
  assert.equal(editRow.price.usd, 0.04 / 1000);

  const textVideo = result.boards.text_to_video[0];
  assert.equal(textVideo.creator, 'Runway');
  assert.equal(textVideo.region, '海外');
  assert.equal(textVideo.price.unit, '秒');
  assert.equal(textVideo.price.usd, 1.2 / 60);

  const imageVideo = result.boards.image_to_video[0];
  assert.equal(imageVideo.creator, '深度求索');
  assert.equal(imageVideo.region, '国产');
  assert.equal(imageVideo.price, null);
  assert.equal(JSON.stringify(result).includes(HAPPY_KEY), false);
});

test('Pro 与 Commercial 密钥访问 /free 端点时接受对应 tier 且仍请求固定 4 个免费端点', async () => {
  const rows = happyRows();
  const handlers = happyHandlers();
  handlers[EXPECTED_ENDPOINTS.text_to_image] = jsonResponse(
    boardBody(rows.text_to_image, { tier: 'pro' })
  );
  handlers[EXPECTED_ENDPOINTS.image_edit] = jsonResponse(
    boardBody(rows.image_edit, { tier: 'commercial' })
  );
  const calls = [];
  const result = await fetchBoards({
    apiKey: HAPPY_KEY,
    fetcher: makeFetcher(handlers, calls)
  });

  assert.deepEqual(result.errors, {});
  assert.deepEqual(
    calls.map((call) => call.url),
    BOARD_KEYS.map((key) => EXPECTED_ENDPOINTS[key])
  );
  assert.equal(result.boards.text_to_image.length, rows.text_to_image.length);
  assert.equal(result.boards.image_edit.length, rows.image_edit.length);
  assert.equal(result.boards.text_to_video.length, rows.text_to_video.length);
  assert.equal(result.boards.image_to_video.length, rows.image_to_video.length);
});

test('单榜独立失败：500 与网络异常不影响其他榜且不泄密', async () => {
  const secret = 'mock-upstream-secret-should-not-leak-123';
  const rows = happyRows();
  const handlers = happyHandlers();
  handlers[EXPECTED_ENDPOINTS.image_edit] = jsonResponse({ error: secret }, 500);
  handlers[EXPECTED_ENDPOINTS.text_to_video] = new Error('network fail ' + secret);
  const calls = [];
  const result = await fetchBoards({
    apiKey: HAPPY_KEY,
    fetcher: makeFetcher(handlers, calls)
  });

  assert.equal(calls.length, 4);
  assert.deepEqual(Object.keys(result.boards).sort(), ['image_to_video', 'text_to_image']);
  assert.deepEqual(Object.keys(result.errors).sort(), ['image_edit', 'text_to_video']);
  assert.match(result.errors.image_edit, /500/);
  assert.ok(result.errors.text_to_video.length > 0);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes(secret), false);
  assert.equal(serialized.includes(HAPPY_KEY), false);
  assert.equal(result.boards.text_to_image.length, rows.text_to_image.length);
});

test('403 独立失败后仍继续请求后续榜单', async () => {
  const handlers = happyHandlers();
  handlers[EXPECTED_ENDPOINTS.image_edit] = jsonResponse({ detail: 'forbidden' }, 403);
  const calls = [];
  const result = await fetchBoards({
    apiKey: HAPPY_KEY,
    fetcher: makeFetcher(handlers, calls)
  });

  assert.equal(calls.length, 4);
  assert.deepEqual(Object.keys(result.boards).sort(), [
    'image_to_video',
    'text_to_image',
    'text_to_video'
  ]);
  assert.match(result.errors.image_edit, /403/);
  assert.deepEqual(Object.keys(result.errors), ['image_edit']);
});

test('401 立即停止后续榜单请求，所有错误不含 API Key', async () => {
  const key = 'mock-key-401-should-not-leak';
  const handlers = happyHandlers();
  handlers[EXPECTED_ENDPOINTS.text_to_image] = jsonResponse({ detail: 'unauthorized' }, 401);
  const calls = [];
  const result = await fetchBoards({
    apiKey: key,
    fetcher: makeFetcher(handlers, calls)
  });

  assert.equal(calls.length, 1);
  assert.deepEqual(result.boards, {});
  assert.deepEqual(Object.keys(result.errors).sort(), [...BOARD_KEYS].sort());
  for (const keyName of BOARD_KEYS) {
    assert.match(result.errors[keyName], /401/);
  }
  assert.equal(JSON.stringify(result).includes(key), false);
});

test('429 停止后续请求但保留此前成功榜单', async () => {
  const handlers = happyHandlers();
  handlers[EXPECTED_ENDPOINTS.image_edit] = jsonResponse({ detail: 'rate limited' }, 429);
  const calls = [];
  const result = await fetchBoards({
    apiKey: HAPPY_KEY,
    fetcher: makeFetcher(handlers, calls)
  });

  assert.equal(calls.length, 2);
  assert.deepEqual(Object.keys(result.boards), ['text_to_image']);
  assert.deepEqual(Object.keys(result.errors).sort(), [
    'image_edit',
    'image_to_video',
    'text_to_video'
  ]);
  for (const key of Object.keys(result.errors)) {
    assert.match(result.errors[key], /429/);
  }
});

test('空榜单与非数组 data 被拒绝，不进入 boards', async () => {
  const handlers = happyHandlers();
  handlers[EXPECTED_ENDPOINTS.text_to_image] = jsonResponse(boardBody([]));
  handlers[EXPECTED_ENDPOINTS.image_edit] = jsonResponse({ tier: 'free', data: 'bad' });
  const result = await fetchBoards({
    apiKey: HAPPY_KEY,
    fetcher: makeFetcher(handlers)
  });

  assert.deepEqual(Object.keys(result.boards).sort(), ['image_to_video', 'text_to_video']);
  assert.deepEqual(Object.keys(result.errors).sort(), ['image_edit', 'text_to_image']);
  assert.ok(result.errors.text_to_image.length > 0);
  assert.ok(result.errors.image_edit.length > 0);
});

test('分页：按 page 合并多页并统一按 Elo 排名', async () => {
  const endpoint = EXPECTED_ENDPOINTS.text_to_image;
  const page2Url = endpoint + '?page=2';
  const handlers = happyHandlers();
  handlers[endpoint] = jsonResponse(
    boardBody([mediaModel('p1', 'Page One', 1200)], {
      pagination: { page: 1, total_pages: 2, has_more: true }
    })
  );
  handlers[page2Url] = jsonResponse(
    boardBody([mediaModel('p2', 'Page Two', 1300)], {
      pagination: { page: 2, total_pages: 2, has_more: false }
    })
  );
  const calls = [];
  const result = await fetchBoards({
    apiKey: HAPPY_KEY,
    fetcher: makeFetcher(handlers, calls)
  });

  assert.deepEqual(result.errors, {});
  const textImageCalls = calls
    .map((call) => call.url)
    .filter((url) => url.startsWith(endpoint));
  assert.deepEqual(textImageCalls, [endpoint, page2Url]);
  const rows = result.boards.text_to_image;
  assert.deepEqual(rows.map((row) => row.id), ['p2', 'p1']);
  assert.deepEqual(rows.map((row) => row.rank), [1, 2]);
});

test('分页异常、重复模型 ID 与超限页数均拒绝整榜', async () => {
  const endpoint = EXPECTED_ENDPOINTS.text_to_image;
  const page2Url = endpoint + '?page=2';

  const inconsistent = happyHandlers();
  inconsistent[endpoint] = jsonResponse(
    boardBody([mediaModel('p1', 'Page One', 1200)], {
      pagination: { page: 1, total_pages: 2, has_more: true }
    })
  );
  inconsistent[page2Url] = jsonResponse(
    boardBody([mediaModel('p2', 'Page Two', 1300)], {
      pagination: { page: 2, total_pages: 2, has_more: true }
    })
  );
  const first = await fetchBoards({
    apiKey: HAPPY_KEY,
    fetcher: makeFetcher(inconsistent)
  });
  assert.equal(first.boards.text_to_image, undefined);
  assert.match(first.errors.text_to_image, /分页/);

  const duplicate = happyHandlers();
  duplicate[endpoint] = jsonResponse(
    boardBody([mediaModel('dup', 'Duplicate One', 1200)], {
      pagination: { page: 1, total_pages: 2, has_more: true }
    })
  );
  duplicate[page2Url] = jsonResponse(
    boardBody([mediaModel('dup', 'Duplicate Two', 1300)], {
      pagination: { page: 2, total_pages: 2, has_more: false }
    })
  );
  const second = await fetchBoards({
    apiKey: HAPPY_KEY,
    fetcher: makeFetcher(duplicate)
  });
  assert.equal(second.boards.text_to_image, undefined);
  assert.match(second.errors.text_to_image, /重复/);

  const tooMany = happyHandlers();
  tooMany[endpoint] = jsonResponse(
    boardBody([mediaModel('p1', 'Page One', 1200)], {
      pagination: { page: 1, total_pages: 101, has_more: true }
    })
  );
  const calls = [];
  const third = await fetchBoards({
    apiKey: HAPPY_KEY,
    fetcher: makeFetcher(tooMany, calls)
  });
  assert.equal(third.boards.text_to_image, undefined);
  assert.match(third.errors.text_to_image, /分页/);
  assert.equal(calls.some((call) => call.url.includes('page=2')), false);
});

test('异常模型行与异常响应被拒绝', async () => {
  const invalidRows = [
    [mediaModel('', 'No Id', 1200)],
    [mediaModel('no-name', '', 1200)],
    [mediaModel('bad-elo', 'Bad Elo', '1300')],
    [mediaModel('null-elo', 'Null Elo', null)],
    [mediaModel('negative-elo', 'Negative Elo', -1)],
    [mediaModel('dup', 'Dup One', 1300), mediaModel('dup', 'Dup Two', 1200)],
    [null]
  ];
  for (const rows of invalidRows) {
    const handlers = happyHandlers();
    handlers[EXPECTED_ENDPOINTS.text_to_image] = jsonResponse(boardBody(rows));
    const result = await fetchBoards({
      apiKey: HAPPY_KEY,
      fetcher: makeFetcher(handlers)
    });
    assert.equal(result.boards.text_to_image, undefined);
    assert.ok(result.errors.text_to_image.length > 0);
    assert.deepEqual(Object.keys(result.boards).sort(), [
      'image_edit',
      'image_to_video',
      'text_to_video'
    ]);
  }

  const badResponses = [
    () => null,
    () => ({ status: '200', json: async () => ({}) }),
    () => ({
      ok: true,
      status: 200,
      redirected: false,
      json: async () => {
        throw new Error('bad json');
      }
    }),
    () => jsonResponse(boardBody([mediaModel('x', 'X', 1200)]), 200, { redirected: true }),
    () => ({ ok: false, status: 200, redirected: false, json: async () => ({}) }),
    () => jsonResponse([], 200),
    () => jsonResponse({ tier: 'enterprise', data: [mediaModel('x', 'X', 1200)] })
  ];
  for (const makeResponse of badResponses) {
    const handlers = happyHandlers();
    handlers[EXPECTED_ENDPOINTS.text_to_image] = makeResponse;
    const result = await fetchBoards({
      apiKey: HAPPY_KEY,
      fetcher: makeFetcher(handlers)
    });
    assert.equal(result.boards.text_to_image, undefined);
    assert.ok(result.errors.text_to_image.length > 0);
  }
});

test('缺少或非法 API Key 不发起请求；缺失 fetcher 安全报错', async () => {
  for (const apiKey of ['', '   ', null, undefined, 123]) {
    const calls = [];
    const result = await fetchBoards({
      apiKey,
      fetcher: makeFetcher(happyHandlers(), calls)
    });
    assert.equal(calls.length, 0);
    assert.deepEqual(result.boards, {});
    assert.deepEqual(Object.keys(result.errors).sort(), [...BOARD_KEYS].sort());
    for (const key of BOARD_KEYS) assert.match(result.errors[key], /API Key/);
  }

  for (const apiKey of ['bad key', 'x'.repeat(1025)]) {
    const calls = [];
    const result = await fetchBoards({
      apiKey,
      fetcher: makeFetcher(happyHandlers(), calls)
    });
    assert.equal(calls.length, 0);
    assert.deepEqual(result.boards, {});
    for (const key of BOARD_KEYS) assert.match(result.errors[key], /格式无效/);
  }

  const noFetcher = await fetchBoards({ apiKey: HAPPY_KEY, fetcher: null });
  assert.deepEqual(noFetcher.boards, {});
  assert.deepEqual(Object.keys(noFetcher.errors).sort(), [...BOARD_KEYS].sort());
  for (const key of BOARD_KEYS) assert.match(noFetcher.errors[key], /无法连接/);
});

test('API Key 首尾空白会裁剪后再发送', async () => {
  const calls = [];
  const result = await fetchBoards({
    apiKey: '  trimmed-test-key  ',
    fetcher: makeFetcher(happyHandlers(), calls)
  });
  assert.deepEqual(result.errors, {});
  assert.equal(calls.length, 4);
  for (const call of calls) {
    assert.equal(call.init.headers['x-api-key'], 'trimmed-test-key');
  }
  assert.equal(JSON.stringify(result).includes('trimmed-test-key'), false);
});

test('请求超时会中止信号、返回中文错误并继续后续榜单', async () => {
  const signals = [];
  const fetcher = (url, init) => {
    signals.push(init.signal);
    return new Promise(() => {});
  };
  const started = Date.now();
  const result = await fetchBoards({ apiKey: HAPPY_KEY, fetcher, timeoutMs: 30 });
  assert.ok(Date.now() - started < 2000);
  assert.deepEqual(result.boards, {});
  assert.equal(signals.length, 4);
  assert.ok(signals.every((signal) => signal.aborted));
  for (const key of BOARD_KEYS) assert.match(result.errors[key], /超时/);
});

test('地区分类覆盖常见国产、海外与未知厂商且不误判混写中文', async () => {
  const cases = [
    ['Alibaba', '国产'],
    ['Alibaba Cloud', '国产'],
    ['ByteDance', '国产'],
    ['ByteDance Seed', '国产'],
    ['Kuaishou', '国产'],
    ['Kling AI', '国产'],
    ['MiniMax', '国产'],
    ['HiDream', '国产'],
    ['Shengshu', '国产'],
    ['Vidu', '国产'],
    ['PixVerse', '国产'],
    ['腾讯混元', '国产'],
    ['阿里云', '国产'],
    ['月之暗面', '国产'],
    ['Seedream', '国产'],
    ['OpenAI', '海外'],
    ['Google DeepMind', '海外'],
    ['Black Forest Labs', '海外'],
    ['Stability AI', '海外'],
    ['Midjourney', '海外'],
    ['Runway ML', '海外'],
    ['Luma AI', '海外'],
    ['Luma Labs', '海外'],
    ['Canva', '海外'],
    ['Fal', '海外'],
    ['HeyGen', '海外'],
    ['Pika Art', '海外'],
    ['Creatify', '海外'],
    ['Utopai Studios', '海外'],
    ['Anthropic', '海外'],
    ['未知厂商', '未知'],
    ['某国产模型', '未知'],
    ['深度求索科技', '未知'],
    ['DeepSeek 代理', '未知'],
    ['Falcon', '未知'],
    ['Utopai', '未知'],
    ['', '未知']
  ];
  for (const [creator, expected] of cases) {
    const handlers = {};
    for (const key of BOARD_KEYS) {
      handlers[EXPECTED_ENDPOINTS[key]] = jsonResponse(
        boardBody([mediaModel('m-' + key, 'M', 1200, { model_creator: { name: creator } })])
      );
    }
    const result = await fetchBoards({
      apiKey: HAPPY_KEY,
      fetcher: makeFetcher(handlers)
    });
    assert.equal(result.errors.text_to_image, undefined, creator);
    assert.equal(result.boards.text_to_image[0].region, expected, creator);
  }
});

// ---------------- credential.mjs 模拟测试 ----------------

function fakeSpawn(plan) {
  const calls = [];
  function spawnImpl(command, args, options) {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.killed = false;
    child.kill = () => {
      child.killed = true;
      queueMicrotask(() => child.emit('close', null, 'SIGTERM'));
      return true;
    };
    let input = '';
    child.stdin.on('data', (chunk) => {
      input += chunk.toString('utf8');
    });
    child.stdin.on('end', () => {
      const request = JSON.parse(input);
      calls.push({ command, args, options, request });
      const reply = typeof plan === 'function' ? plan(request, calls.length) : plan;
      queueMicrotask(() => {
        if (reply.hang) return;
        if (reply.emitError) {
          child.emit('error', new Error('mock error'));
          return;
        }
        if (reply.stdout !== undefined) child.stdout.write(reply.stdout);
        if (reply.stderr !== undefined) child.stderr.write(reply.stderr);
        child.stdout.end();
        child.stderr.end();
        child.emit('close', reply.code ?? 0, reply.signal ?? null);
      });
    });
    return child;
  }
  return { spawn: spawnImpl, calls };
}

function jsonReply(result) {
  return { stdout: JSON.stringify({ ok: true, result }) };
}

test('credential 导出异步 API、固定新旧凭据目标与辅助脚本路径', async () => {
  assert.equal(CREDENTIAL_TARGET, 'DSHVisualWorkbench/ArtificialAnalysis');
  assert.equal(LEGACY_CREDENTIAL_TARGET, 'DSHWorkbench/ArtificialAnalysis');
  for (const name of ['hasKey', 'readKey', 'configureKey']) {
    assert.equal(typeof credentialModule[name], 'function');
    assert.equal(credentialModule[name].constructor.name, 'AsyncFunction');
  }

  const fake = fakeSpawn(jsonReply({ present: true }));
  const cred = createCredential({ spawn: fake.spawn, python: 'mock-python', platform: 'win32' });
  assert.equal(await cred.hasKey(), true);
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].command, 'mock-python');
  assert.deepEqual(fake.calls[0].args, [HELPER_PATH]);
});

test('hasKey / readKey / configureKey 严格映射辅助程序返回', async () => {
  const present = fakeSpawn(jsonReply({ present: true }));
  const credPresent = createCredential({
    spawn: present.spawn,
    platform: 'win32',
    python: 'mock-python',
    helperPath: HELPER_PATH
  });
  assert.equal(await credPresent.hasKey(), true);
  assert.deepEqual(present.calls[0].request, { action: 'has' });

  const absent = fakeSpawn(jsonReply({ present: false }));
  const credAbsent = createCredential({
    spawn: absent.spawn,
    platform: 'win32',
    python: 'mock-python',
    helperPath: HELPER_PATH
  });
  assert.equal(await credAbsent.hasKey(), false);

  const wrongPresent = fakeSpawn(jsonReply({ present: 'true' }));
  const credWrongPresent = createCredential({
    spawn: wrongPresent.spawn,
    platform: 'win32',
    python: 'mock-python',
    helperPath: HELPER_PATH
  });
  assert.equal(await credWrongPresent.hasKey(), false);

  const secret = 'mock-credential-key-纯模拟-123';
  const configured = fakeSpawn(jsonReply({ key: secret }));
  const credConfigured = createCredential({
    spawn: configured.spawn,
    platform: 'win32',
    python: 'mock-python',
    helperPath: HELPER_PATH
  });
  assert.equal(await credConfigured.readKey(), secret);
  assert.deepEqual(configured.calls[0].request, { action: 'read' });

  for (const result of [{ key: '' }, {}, { key: 123 }, { key: null }]) {
    const fake = fakeSpawn(jsonReply(result));
    const cred = createCredential({
      spawn: fake.spawn,
      platform: 'win32',
      python: 'mock-python',
      helperPath: HELPER_PATH
    });
    assert.equal(await cred.readKey(), '');
  }

  const accepted = fakeSpawn(jsonReply({ configured: true }));
  const credAccepted = createCredential({
    spawn: accepted.spawn,
    platform: 'win32',
    python: 'mock-python',
    helperPath: HELPER_PATH
  });
  assert.equal(await credAccepted.configureKey(), true);
  assert.deepEqual(accepted.calls[0].request, { action: 'configure' });

  const cancelled = fakeSpawn(jsonReply({ configured: false }));
  const credCancelled = createCredential({
    spawn: cancelled.spawn,
    platform: 'win32',
    python: 'mock-python',
    helperPath: HELPER_PATH
  });
  assert.equal(await credCancelled.configureKey(), false);
  assert.deepEqual(cancelled.calls[0].request, { action: 'configure' });
});

test('密钥不进入参数、环境、日志或请求体', async () => {
  const secret = 'mock-secret-should-not-leak-987654';
  const fake = fakeSpawn((request) =>
    request.action === 'configure'
      ? jsonReply({ configured: true })
      : jsonReply({ key: secret })
  );
  const cred = createCredential({
    spawn: fake.spawn,
    platform: 'win32',
    python: 'mock-python',
    helperPath: HELPER_PATH
  });
  const marker = 'CODEBUDDY_TEST_SECRET_TOKEN';
  const previousMarker = process.env[marker];
  process.env[marker] = secret;
  const logs = [];
  const originals = {
    log: console.log,
    error: console.error,
    warn: console.warn,
    info: console.info
  };
  console.log = (...args) => logs.push(args.join(' '));
  console.error = (...args) => logs.push(args.join(' '));
  console.warn = (...args) => logs.push(args.join(' '));
  console.info = (...args) => logs.push(args.join(' '));
  try {
    assert.equal(await cred.readKey(), secret);
    assert.equal(await cred.configureKey(), true);
  } finally {
    Object.assign(console, originals);
    if (previousMarker === undefined) delete process.env[marker];
    else process.env[marker] = previousMarker;
  }

  assert.equal(logs.length, 0);
  for (const call of fake.calls) {
    assert.deepEqual(call.args, [HELPER_PATH]);
    assert.equal(call.options.shell, false);
    assert.equal(call.options.windowsHide, true);
    assert.deepEqual(call.options.stdio, ['pipe', 'pipe', 'pipe']);
    assert.equal(Object.prototype.hasOwnProperty.call(call.options.env, marker), false);
    assert.deepEqual(Object.keys(call.request), ['action']);
    assert.equal(JSON.stringify(call).includes(secret), false);
  }
});

test('异常响应、非零退出、超大输出与超时均安全降级', async () => {
  const secret = 'mock-leak-probe-567890';
  const cases = [
    { stdout: JSON.stringify({ ok: false, error: { code: 'CRED_READ_FAILED', message: secret } }) },
    { stdout: 'not-json-' + secret },
    { stdout: JSON.stringify({ ok: true, result: { key: secret } }), code: 1 },
    { stdout: JSON.stringify({ ok: true, result: { key: secret } }), signal: 'SIGTERM' },
    { emitError: true }
  ];
  for (const reply of cases) {
    const fake = fakeSpawn(reply);
    const cred = createCredential({
      spawn: fake.spawn,
      platform: 'win32',
      python: 'mock-python',
      helperPath: HELPER_PATH
    });
    const value = await cred.readKey();
    assert.equal(value, '');
    assert.equal(String(value).includes(secret), false);
  }

  const oversized = fakeSpawn({ stdout: 'x'.repeat(70 * 1024) });
  const credOversized = createCredential({
    spawn: oversized.spawn,
    platform: 'win32',
    python: 'mock-python',
    helperPath: HELPER_PATH
  });
  assert.equal(await credOversized.readKey(), '');

  let hangingChild = null;
  const hanging = fakeSpawn({ hang: true });
  const credHanging = createCredential({
    spawn: (command, args, options) => {
      hangingChild = hanging.spawn(command, args, options);
      return hangingChild;
    },
    platform: 'win32',
    python: 'mock-python',
    helperPath: HELPER_PATH,
    timeoutMs: 20,
    configureTimeoutMs: 20
  });
  assert.equal(await credHanging.readKey(), '');
  assert.equal(hangingChild.killed, true);
  await assert.rejects(credHanging.configureKey(), (error) => {
    assert.match(error.message, /Python 3\.11/);
    assert.match(error.message, /Tk/);
    assert.equal(error.message.includes('mock error'), false);
    return true;
  });
  assert.equal(await credHanging.hasKey(), false);

  const throwing = createCredential({
    spawn: () => {
      throw new Error('spawn failed ' + secret);
    },
    platform: 'win32',
    python: 'mock-python',
    helperPath: HELPER_PATH
  });
  assert.equal(await throwing.readKey(), '');
  assert.equal(await throwing.hasKey(), false);
  await assert.rejects(throwing.configureKey(), (error) => {
    assert.match(error.message, /Python 3\.11/);
    assert.match(error.message, /Tk/);
    assert.equal(error.message.includes(secret), false);
    assert.equal(error.message.includes('spawn failed'), false);
    return true;
  });
});

test('按平台路由：darwin 使用 Mac 后端，其他平台安全降级且不启动 Python', async () => {
  const calls = [];
  const macSpawn = (command, args) => {
    calls.push({ command, args });
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => true;
    let reply = { code: 0 };
    if (command === '/usr/bin/security' && args.includes('-w')) {
      reply = { stdout: 'mock-mac-key\n' };
    } else if (command === '/usr/bin/osascript') {
      reply = { stdout: 'CANCEL\n' };
    }
    queueMicrotask(() => {
      if (reply.stdout !== undefined) child.stdout.write(reply.stdout);
      child.stdout.end();
      child.stderr.end();
      child.emit('close', reply.code ?? 0, null);
    });
    return child;
  };
  const macCred = createCredential({
    platform: 'darwin',
    python: 'mock-python',
    spawn: macSpawn
  });
  assert.equal(await macCred.hasKey(), true);
  assert.equal(await macCred.readKey(), 'mock-mac-key');
  assert.equal(await macCred.configureKey(), false);
  assert.deepEqual(
    calls.map((call) => call.command),
    ['/usr/bin/security', '/usr/bin/security', '/usr/bin/osascript']
  );

  let spawned = 0;
  const other = createCredential({
    platform: 'linux',
    python: 'mock-python',
    spawn: () => {
      spawned += 1;
      throw new Error('should not spawn');
    }
  });
  assert.equal(await other.hasKey(), false);
  assert.equal(await other.readKey(), '');
  await assert.rejects(other.configureKey(), /当前系统不支持配置密钥/);
  assert.equal(spawned, 0);
});

test('Windows 配置仅在明确取消时返回 false，异常均抛出无泄漏中文错误', async () => {
  const secret = 'mock-configure-secret-never-leak-2468';
  for (const configured of ['false', {}, 0, null]) {
    const fake = fakeSpawn(jsonReply({ configured }));
    const cred = createCredential({
      spawn: fake.spawn,
      platform: 'win32',
      python: 'mock-python',
      helperPath: HELPER_PATH
    });
    await assert.rejects(cred.configureKey(), (error) => {
      assert.match(error.message, /返回异常/);
      assert.match(error.message, /Python 3\.11/);
      assert.match(error.message, /Tk/);
      return true;
    });
  }

  const helperCases = [
    [{ code: 'CRED_WRITE_FAILED', message: secret }, /凭据管理器/, 'CRED_WRITE_FAILED'],
    [{ code: 'INVALID_KEY', message: secret }, /格式无效/, 'INVALID_KEY'],
    [{ code: 'UNKNOWN_DYNAMIC_CODE', message: secret }, /Python 3\.11/, 'UNKNOWN_DYNAMIC_CODE']
  ];
  for (const [helperError, pattern, code] of helperCases) {
    const fake = fakeSpawn({
      stdout: JSON.stringify({ ok: false, error: helperError }),
      stderr: secret
    });
    const cred = createCredential({
      spawn: fake.spawn,
      platform: 'win32',
      python: 'mock-python',
      helperPath: HELPER_PATH
    });
    await assert.rejects(cred.configureKey(), (error) => {
      assert.match(error.message, pattern);
      assert.equal(error.message.includes(secret), false);
      assert.equal(error.message.includes(code), false);
      return true;
    });
  }

  const badReplies = [
    { stdout: 'not-json-' + secret },
    { stdout: JSON.stringify({ ok: true, result: { configured: true } }), code: 1 },
    { stdout: JSON.stringify({ ok: true, result: { configured: true } }), signal: 'SIGTERM' },
    { emitError: true },
    { stdout: 'x'.repeat(70 * 1024) }
  ];
  for (const reply of badReplies) {
    const fake = fakeSpawn(reply);
    const cred = createCredential({
      spawn: fake.spawn,
      platform: 'win32',
      python: 'mock-python',
      helperPath: HELPER_PATH
    });
    await assert.rejects(cred.configureKey(), (error) => {
      assert.match(error.message, /Python 3\.11/);
      assert.match(error.message, /Tk/);
      assert.equal(error.message.includes(secret), false);
      assert.equal(error.message.includes('mock error'), false);
      return true;
    });
  }

  const accepted = fakeSpawn(jsonReply({ configured: true }));
  const acceptedCred = createCredential({
    spawn: accepted.spawn,
    platform: 'win32',
    python: 'mock-python',
    helperPath: HELPER_PATH
  });
  assert.equal(await acceptedCred.configureKey(), true);

  const cancelled = fakeSpawn(jsonReply({ configured: false }));
  const cancelledCred = createCredential({
    spawn: cancelled.spawn,
    platform: 'win32',
    python: 'mock-python',
    helperPath: HELPER_PATH
  });
  assert.equal(await cancelledCred.configureKey(), false);
});

test('credential.py 固定新旧目标、只读回退、只写新目标且掩码输入', () => {
  const source = fs.readFileSync(HELPER_PATH, 'utf8');
  assert.match(source, /NEW_TARGET\s*=\s*"DSHVisualWorkbench\/ArtificialAnalysis"/);
  assert.match(source, /LEGACY_TARGET\s*=\s*"DSHWorkbench\/ArtificialAnalysis"/);
  assert.ok(source.includes('CredReadW'));
  assert.ok(source.includes('CredWriteW'));
  assert.ok(source.includes('show="*"'));
  assert.equal(source.includes('sys.argv'), false);

  const readBlock = source.slice(
    source.indexOf('def cred_read('),
    source.indexOf('def cred_write')
  );
  assert.ok(readBlock.includes('NEW_TARGET'));
  assert.ok(readBlock.includes('LEGACY_TARGET'));

  const writeBlock = source.slice(
    source.indexOf('def cred_write'),
    source.indexOf('def prompt_secret')
  );
  assert.ok(writeBlock.includes('credential.TargetName = NEW_TARGET'));
  assert.equal(writeBlock.includes('LEGACY_TARGET'), false);
});
