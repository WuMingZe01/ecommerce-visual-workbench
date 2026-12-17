/**
 * enrich.test.mjs · 离线单测：全部网络通过桩注入，不发起真实请求。
 * 覆盖价格严格匹配、Genativity 正常筛选不污染 warnings、三条备用报价、缓存回退与元数据隔离。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { enrichBoards } from './enrich.mjs';
import { loadFx, parseEcbXml, FX_URL, FX_CACHE_FILE } from './fx.mjs';
import {
  PRICE_URLS,
  FALLBACK_QUOTES,
  parseGenativityCsv,
  loadPriceSources,
  buildPriceMatcher,
} from './price.mjs';

const ECB_XML = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
  <Cube>
    <Cube time="2026-12-15">
      <Cube currency="USD" rate="1.0733"/>
      <Cube currency="CNY" rate="7.1896"/>
      <Cube currency="EUR" rate="1"/>
    </Cube>
  </Cube>
</gesmes:Envelope>`;
const FX_RATE = 7.1896 / 1.0733;
const FX_OBJ = { rate: FX_RATE, date: '2026-12-15' };
const GENATIVITY_HEADER = 'model,model_slug,platform,mode,task,resolution,audio,duration_s,plan,plan_usd_month,usd_per_clip,usd_per_second,is_entry_plan,is_best_plan,exact,promo,billing';

function textResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  };
}

function makeFetcher({ imageRows = [], videoRows = [], csv = `${GENATIVITY_HEADER}\n`, ecb = ECB_XML, failUrls = [] } = {}) {
  const failed = new Set(failUrls);
  const bodies = new Map([
    [PRICE_URLS.jutsuImage, JSON.stringify({ updated: '2026-12-14', rows: imageRows })],
    [PRICE_URLS.jutsuVideo, JSON.stringify({ updated: '2026-12-14', rows: videoRows })],
    [PRICE_URLS.genativity, csv],
    [FX_URL, ecb],
  ]);
  const fetcher = async (url) => {
    if (failed.has(url) || failed.has('*')) throw new Error('模拟网络故障');
    if (!bodies.has(url)) throw new Error(`未预期的请求：${url}`);
    return textResponse(bodies.get(url));
  };
  return fetcher;
}

const quietMeta = {
  async enrichMetadata(boards) {
    return { boards, warnings: [] };
  },
};

function imageRow(overrides = {}) {
  return {
    model: 'GPT Image 2.5 Sunburst',
    family: 'GPT Image',
    maker: 'OpenAI',
    variant: null,
    mode: 'generate',
    res: '1024x1024',
    quality: 'low',
    base: true,
    usdPerImage: 0.0059,
    provider: 'EachLabs',
    official: false,
    verified: true,
    notes: null,
    source: 'https://example.test/image',
    checked: '2026-12-14',
    ...overrides,
  };
}

function videoRow(overrides = {}) {
  return {
    model: 'Kling 3.0',
    family: 'Kling',
    variant: null,
    mode: 'generate',
    res: '1080p',
    audio: true,
    usdPerSec: 0.2,
    provider: 'Kling',
    official: true,
    verified: true,
    gone: false,
    promo: false,
    source: 'https://example.test/video',
    checked: '2026-12-14',
    ...overrides,
  };
}

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vwb-enrich-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

test('质量档位严格匹配：GPT Image 2.5 (max) 不回退 low，2.6 max 不匹配无规格起价，SKU 质量后缀可用', async () => {
  const imageRows = [
    imageRow({ model: 'GPT Image 2.5 Sunburst', quality: 'low', usdPerImage: 0.0059 }),
    imageRow({ model: 'GPT Image 2.5 Sunburst', quality: 'high', usdPerImage: 0.0527 }),
    imageRow({
      model: 'GPT Image 2.5 Sunburst',
      quality: null,
      usdPerImage: 0.2108,
      notes: 'tier: 1024x1024 · max; headline: $0.0048–$0.7116 per image',
      source: 'https://example.test/sunburst-max',
    }),
    imageRow({ model: 'GPT Image 2.5 Sunburst', quality: 'low', mode: 'edit', usdPerImage: 0.00588 }),
    imageRow({ model: 'GPT Image 2.5 Flare', quality: 'low', usdPerImage: 0.0059 }),
    imageRow({ model: 'GPT Image 2.5 Flare', quality: 'high', usdPerImage: 0.0527 }),
    imageRow({
      model: 'GPT Image 2.5 Flare',
      quality: null,
      usdPerImage: 0.2108,
      notes: 'tier: 1024x1024 · max; headline: $0.0048–$0.7116 per image',
      source: 'https://example.test/flare-max',
    }),
    imageRow({
      model: 'GPT Image 2.6 Sunburst',
      quality: null,
      res: null,
      usdPerImage: 0.007,
      provider: 'Atlas Cloud',
      notes: 'Atlas lists one base price per model; larger sizes or higher quality can cost more.',
      source: 'https://example.test/26-sunburst',
    }),
    imageRow({
      model: 'GPT Image 2.6 Flare',
      quality: null,
      res: null,
      usdPerImage: 0.007,
      provider: 'Atlas Cloud',
      notes: 'Atlas lists one base price per model; larger sizes or higher quality can cost more.',
      source: 'https://example.test/26-flare',
    }),
    imageRow({
      model: 'FLUX.3.1 Image',
      maker: 'Black Forest Labs',
      family: 'FLUX',
      res: '1K',
      quality: 'fast',
      usdPerImage: 0.015,
      provider: 'Runware',
      official: false,
      source: 'https://example.test/flux31-runware',
    }),
    imageRow({
      model: 'FLUX.3.1 Image Fast',
      maker: 'Black Forest Labs',
      family: 'FLUX',
      res: '1K',
      quality: null,
      usdPerImage: 0.02,
      provider: 'Black Forest Labs',
      official: true,
      source: 'https://bfl.ai/pricing',
    }),
    imageRow({
      model: 'FLUX.3.1 Image Quality',
      maker: 'Black Forest Labs',
      family: 'FLUX',
      res: '1K',
      quality: null,
      usdPerImage: 0.03,
      provider: 'Black Forest Labs',
      official: true,
      source: 'https://bfl.ai/pricing',
    }),
  ];
  const boards = {
    text_to_image: [
      { id: 'a', name: 'GPT Image 2.5 Sunburst (max)', creator: 'OpenAI' },
      { id: 'b', name: 'GPT Image 2.5 Flare (max)', creator: 'OpenAI' },
      { id: 'c', name: 'GPT Image 2.6 Sunburst (max)', creator: 'OpenAI' },
      { id: 'd', name: 'GPT Image 2.6 Flare (max)', creator: 'OpenAI' },
      { id: 'e', name: 'GPT Image 2.5 Sunburst (low)', creator: 'OpenAI' },
      { id: 'f', name: 'GPT Image 2.5 Sunburst (high)', creator: 'OpenAI' },
      { id: 'g', name: 'FLUX 3.1 Image Fast', creator: 'Black Forest Labs' },
      { id: 'h', name: 'FLUX 3.1 Image Quality', creator: 'Black Forest Labs' },
    ],
    image_edit: [
      { id: 'i', name: 'GPT Image 2.5 Sunburst (low)', creator: 'OpenAI' },
      { id: 'j', name: 'GPT Image 2.5 Sunburst (max)', creator: 'OpenAI' },
    ],
    text_to_video: [],
    image_to_video: [],
  };
  const fetcher = makeFetcher({ imageRows });
  const result = await enrichBoards(boards, { fetcher, day: '2026-12-17', metadata: quietMeta });
  const rows = Object.fromEntries(result.boards.text_to_image.map((row) => [row.id, row]));
  assert.equal(rows.a.price.usd, 0.2108);
  assert.match(rows.a.price.spec, /max/i);
  assert.doesNotMatch(rows.a.price.spec, /low/i);
  assert.equal(rows.b.price.usd, 0.2108);
  assert.equal(rows.c.price, null);
  assert.equal(rows.d.price, null);
  assert.equal(rows.e.price.usd, 0.0059);
  assert.match(rows.e.price.spec, /low/i);
  assert.equal(rows.f.price.usd, 0.0527);
  assert.equal(rows.g.price.usd, 0.02);
  assert.equal(rows.g.price.provider, 'Black Forest Labs');
  assert.equal(rows.g.price.official, true);
  assert.match(rows.g.price.spec, /fast/i);
  assert.equal(rows.h.price.usd, 0.03);
  assert.equal(rows.h.price.official, true);

  const edits = Object.fromEntries(result.boards.image_edit.map((row) => [row.id, row]));
  assert.equal(edits.i.price.usd, 0.00588);
  assert.equal(edits.j.price, null);
  assert.deepEqual(result.warnings, []);
});

test('图片榜：严格 mode、官方优先、同条件最低价、默认只取 1K/1024/基础价', async () => {
  const imageRows = [
    imageRow({ model: 'GPT Image 2', mode: 'generate', res: '1K', quality: 'low', usdPerImage: 0.01, provider: 'fal', official: false }),
    imageRow({ model: 'GPT Image 2', mode: 'generate', res: '1K', quality: 'low', usdPerImage: 0.02, provider: 'OpenAI', official: true }),
    imageRow({ model: 'GPT Image 2', mode: 'generate', res: '2K', quality: 'low', usdPerImage: 0.001, provider: 'fal', official: false }),
    imageRow({ model: 'GPT Image 2', mode: 'generate', res: null, quality: 'low', base: false, usdPerImage: 0.002, provider: 'fal', official: false }),
    imageRow({ model: 'GPT Image 2', mode: 'edit', res: '1024x1024', quality: 'low', usdPerImage: 0.03, provider: 'OpenAI', official: true }),
    imageRow({ model: 'GPT Image 2', mode: 'edit', res: '1024x1024', quality: 'low', usdPerImage: 0.025, provider: 'fal', official: false }),
  ];
  const boards = {
    text_to_image: [{ id: 'gen', name: 'GPT Image 2', creator: 'OpenAI' }],
    image_edit: [{ id: 'edit', name: 'GPT Image 2', creator: 'OpenAI' }],
    text_to_video: [],
    image_to_video: [],
  };
  const result = await enrichBoards(boards, {
    fetcher: makeFetcher({ imageRows }),
    day: '2026-12-17',
    metadata: quietMeta,
  });
  const gen = result.boards.text_to_image[0].price;
  assert.equal(gen.usd, 0.02);
  assert.equal(gen.provider, 'OpenAI');
  assert.equal(gen.official, true);
  assert.equal(gen.unit, '张');
  assert.equal(gen.cny, round4(0.02 * FX_RATE));
  const edit = result.boards.image_edit[0].price;
  assert.equal(edit.usd, 0.03);
  assert.equal(edit.provider, 'OpenAI');
  assert.match(edit.spec, /1024x1024/);
});

test('视频榜：有声 generate 按秒、优先 1080p、官方优先，排除下架/促销/异常变体', async () => {
  const videoRows = [
    videoRow({ model: 'Kling 3.0', variant: 'relay channel', usdPerSec: 0.01, provider: 'ProRiseHub', official: false }),
    videoRow({ model: 'Kling 3.0', variant: 'draft completion', usdPerSec: 0.02, official: true }),
    videoRow({ model: 'Kling 3.0', audio: false, usdPerSec: 0.005, official: true }),
    videoRow({ model: 'Kling 3.0', promo: true, usdPerSec: 0.01, official: true }),
    videoRow({ model: 'Kling 3.0', gone: true, usdPerSec: 0.01, official: true }),
    videoRow({ model: 'Kling 3.0', verified: false, usdPerSec: 0.01, official: true }),
    videoRow({ model: 'Kling 3.0', mode: 'video input', usdPerSec: 0.01, official: true }),
    videoRow({ model: 'Kling 3.0', res: '720p', usdPerSec: 0.1, official: false, provider: 'fal' }),
    videoRow({ model: 'Kling 3.0', res: '1080p', usdPerSec: 0.15, official: false, provider: 'fal' }),
    videoRow({ model: 'Kling 3.0', res: '1080p', usdPerSec: 0.25, official: true, provider: 'Kling' }),
    videoRow({ model: 'Kling 3.0', res: '1080p', usdPerSec: 0.2, official: true, provider: 'Kling' }),
  ];
  const boards = {
    text_to_image: [],
    image_edit: [],
    text_to_video: [
      { id: 'k', name: 'Kling 3.0', creator: 'Kuaishou' },
      { id: 'k720', name: 'Kling 3.0 (720p)', creator: 'Kuaishou' },
    ],
    image_to_video: [{ id: 'ki', name: 'Kling 3.0', creator: 'Kuaishou' }],
  };
  const result = await enrichBoards(boards, {
    fetcher: makeFetcher({ videoRows }),
    day: '2026-12-17',
    metadata: quietMeta,
  });
  const k = result.boards.text_to_video[0].price;
  assert.equal(k.usd, 0.2);
  assert.equal(k.unit, '秒');
  assert.equal(k.official, true);
  assert.equal(k.provider, 'Kling');
  assert.match(k.spec, /1080p/);
  assert.match(k.spec, /有声/);
  assert.equal(k.cny, round4(0.2 * FX_RATE));
  const k720 = result.boards.text_to_video[1].price;
  assert.equal(k720.usd, 0.1);
  assert.match(k720.spec, /720p/);
  assert.equal(result.boards.image_to_video[0].price.usd, 0.2);
  assert.deepEqual(result.warnings, []);
});

test('备用有声报价：三条精确映射同时支持文生/图生视频，且不覆盖数据源新报价', async () => {
  const names = [
    ['pixverse', 'PixVerse V7', 'PixVerse'],
    ['happywan', 'HappyWan', 'Alibaba'],
    ['muse', 'Muse Video 2', 'Meta'],
    ['muse720', 'Muse Video 2 (720p)', 'Meta'],
    ['muse1080', 'Muse Video 2 (1080p)', 'Meta'],
  ];
  const boards = {
    text_to_image: [],
    image_edit: [],
    text_to_video: names.map(([id, name, creator]) => ({ id, name, creator })),
    image_to_video: names.map(([id, name, creator]) => ({ id, name, creator })),
  };
  const result = await enrichBoards(boards, {
    fetcher: makeFetcher({}),
    day: '2026-12-17',
    metadata: quietMeta,
  });
  for (const key of ['text_to_video', 'image_to_video']) {
    const byId = Object.fromEntries(result.boards[key].map((row) => [row.id, row.price]));
    assert.ok(Math.abs(byId.pixverse.usd - 32 / 225) < 1e-12);
    assert.equal(byId.pixverse.official, true);
    assert.equal(byId.pixverse.provider, 'PixVerse');
    assert.equal(byId.pixverse.sourceUrl, 'https://docs.platform.pixverse.ai/pixverse-api-pricing-2394995m0');
    assert.equal(byId.pixverse.checkedAt, '2026-12-17');
    assert.match(byId.pixverse.spec, /1080p/);
    assert.equal(byId.happywan.usd, 0.165025);
    assert.equal(byId.happywan.official, true);
    assert.equal(byId.happywan.sourceUrl, 'https://www.alibabacloud.com/blog/from-brief-to-final-cut-happywan-is-now-available_603885');
    assert.equal(byId.happywan.checkedAt, '2026-12-17');
    assert.match(byId.happywan.spec, /1080p/);
    assert.match(byId.happywan.spec, /Global/);
    assert.equal(byId.muse.usd, 0.08);
    assert.equal(byId.muse.official, false);
    assert.equal(byId.muse.provider, 'OpenRouter');
    assert.equal(byId.muse.sourceUrl, 'https://openrouter.ai/meta/muse-video-2');
    assert.equal(byId.muse.checkedAt, '2026-12-17');
    assert.match(byId.muse.spec, /720p/);
    assert.equal(byId.muse720.usd, 0.08);
    assert.equal(byId.muse1080, null);
    assert.equal(byId.muse.cny, round4(0.08 * FX_RATE));
  }
  assert.equal(FALLBACK_QUOTES.length, 5);
  assert.deepEqual(result.warnings, []);

  const newerVideoRows = [
    videoRow({
      model: 'PixVerse V7',
      family: 'PixVerse',
      res: '1080p',
      audio: true,
      mode: 'generate',
      usdPerSec: 0.1,
      provider: 'fal',
      official: false,
      verified: true,
      source: 'https://example.test/pixverse-v7-new',
      checked: '2026-12-20',
    }),
  ];
  const fresh = await enrichBoards(
    {
      text_to_image: [],
      image_edit: [],
      text_to_video: [{ id: 'p', name: 'PixVerse V7', creator: 'PixVerse' }],
      image_to_video: [],
    },
    { fetcher: makeFetcher({ videoRows: newerVideoRows }), day: '2026-12-20', metadata: quietMeta }
  );
  const p = fresh.boards.text_to_video[0].price;
  assert.equal(p.usd, 0.1);
  assert.equal(p.provider, 'fal');
  assert.equal(p.sourceUrl, 'https://example.test/pixverse-v7-new');
  assert.equal(p.checkedAt, '2026-12-20');
});

test('Microsoft MAI-Image-2.7 官方参考价后备：仅精确命中两款且不覆盖实时报价', async () => {
  const boards = {
    text_to_image: [
      { id: 'mai', name: 'MAI-Image-2.7', creator: 'Microsoft AI' },
      { id: 'mai-flash', name: 'MAI-Image-2.7-Flash', creator: 'Microsoft AI' },
      { id: 'mai-max', name: 'MAI-Image-2.7 (max)', creator: 'Microsoft AI' },
      { id: 'mai-res', name: 'MAI-Image-2.7 (1024x1024)', creator: 'Microsoft AI' },
      { id: 'mai-pro', name: 'MAI-Image-2.7-Pro', creator: 'Microsoft AI' },
      { id: 'mai-wrong-vendor', name: 'MAI-Image-2.7', creator: 'Fal' },
    ],
    image_edit: [
      { id: 'mai', name: 'MAI-Image-2.7', creator: 'Microsoft AI' },
      { id: 'mai-flash', name: 'MAI-Image-2.7-Flash', creator: 'Microsoft AI' },
      { id: 'mai-max', name: 'MAI-Image-2.7 (max)', creator: 'Microsoft AI' },
    ],
    text_to_video: [
      { id: 'mai-video', name: 'MAI-Image-2.7', creator: 'Microsoft AI' },
    ],
    image_to_video: [],
  };
  const result = await enrichBoards(boards, {
    fetcher: makeFetcher({}),
    day: '2026-12-17',
    metadata: quietMeta,
  });
  assert.deepEqual(result.warnings, []);
  for (const key of ['text_to_image', 'image_edit']) {
    const byId = Object.fromEntries(result.boards[key].map((row) => [row.id, row.price]));
    for (const [id, expected] of [['mai', 0.035], ['mai-flash', 0.01]]) {
      assert.equal(byId[id].usd, expected);
      assert.equal(byId[id].unit, '张');
      assert.equal(byId[id].provider, 'Microsoft Foundry');
      assert.equal(byId[id].official, true);
      assert.equal(byId[id].cny, round4(expected * FX_RATE));
      assert.equal(byId[id].checkedAt, '2026-12-17');
      assert.equal(
        byId[id].sourceUrl,
        'https://microsoft.ai/news/introducing-mai-image-2-7/'
      );
      assert.match(byId[id].spec, /公开预览约价/);
      assert.match(byId[id].spec, /每千张/);
      assert.match(byId[id].spec, /不含额外输入费/);
    }
    assert.match(byId.mai.spec, /每千张 35 美元/);
    assert.match(byId['mai-flash'].spec, /每千张 10 美元/);
    assert.equal(byId['mai-max'], null);
    if (key === 'text_to_image') {
      assert.equal(byId['mai-res'], null);
      assert.equal(byId['mai-pro'], null);
      assert.equal(byId['mai-wrong-vendor'], null);
    }
  }
  assert.equal(result.boards.text_to_video[0].price, null);

  const liveRows = [
    imageRow({
      model: 'MAI-Image-2.7',
      family: 'MAI-Image',
      maker: 'Microsoft AI',
      quality: '',
      mode: 'generate',
      res: '1024x1024',
      base: true,
      usdPerImage: 0.02,
      provider: 'fal',
      official: false,
    }),
  ];
  const fresh = await enrichBoards(
    {
      text_to_image: [{ id: 'mai', name: 'MAI-Image-2.7', creator: 'Microsoft AI' }],
      image_edit: [],
      text_to_video: [],
      image_to_video: [],
    },
    {
      fetcher: makeFetcher({ imageRows: liveRows }),
      day: '2026-12-17',
      metadata: quietMeta,
    }
  );
  assert.equal(fresh.boards.text_to_image[0].price.usd, 0.02);
  assert.equal(fresh.boards.text_to_image[0].price.provider, 'fal');
});

test('AA 有效参考价保留并换算人民币：官方价 → AA → 渠道价，校验单位与金额', async () => {
  const imageRows = [
    imageRow({
      model: 'GPT Image 2',
      family: 'GPT Image',
      maker: 'OpenAI',
      quality: 'low',
      mode: 'generate',
      res: '1024x1024',
      base: true,
      usdPerImage: 0.02,
      provider: 'OpenAI',
      official: true,
    }),
    imageRow({
      model: 'FLUX 2',
      family: 'FLUX',
      maker: 'Black Forest Labs',
      quality: 'low',
      mode: 'generate',
      res: '1024x1024',
      base: true,
      usdPerImage: 0.05,
      provider: 'fal',
      official: false,
    }),
  ];
  const videoRows = [
    videoRow({
      model: 'Kling 3.0',
      family: 'Kling',
      maker: 'Kuaishou',
      res: '1080p',
      audio: true,
      mode: 'generate',
      usdPerSec: 0.2,
      provider: 'fal',
      official: false,
      verified: true,
    }),
    videoRow({
      model: 'PixVerse V6',
      family: 'PixVerse',
      maker: 'PixVerse',
      res: '1080p',
      audio: true,
      mode: 'generate',
      usdPerSec: 0.25,
      provider: 'PixVerse',
      official: true,
      verified: true,
    }),
  ];
  const aaPrice = (usd, unit) => ({
    cny: null,
    usd,
    unit,
    provider: 'Artificial Analysis',
    official: false,
    spec: 'AA 参考价折算',
    sourceUrl: 'https://artificialanalysis.ai/zh/image/leaderboard/text-to-image',
    checkedAt: '2026-12-17',
  });
  const boards = {
    text_to_image: [
      { id: 'official', name: 'GPT Image 2', creator: 'OpenAI', price: aaPrice(0.5, '张') },
      { id: 'aa-beats-channel', name: 'FLUX 2', creator: 'Black Forest Labs', price: aaPrice(0.03, '张') },
      { id: 'aa-only', name: 'Custom Image 9', creator: 'OpenAI', price: aaPrice(0.04, '张') },
      { id: 'unit-mismatch', name: 'Custom Image 9', creator: 'OpenAI', price: aaPrice(0.04, '秒') },
      { id: 'bad-string', name: 'Custom Image 9', creator: 'OpenAI', price: aaPrice('0.04', '张') },
      { id: 'bad-nan', name: 'Custom Image 9', creator: 'OpenAI', price: aaPrice(NaN, '张') },
      { id: 'bad-negative', name: 'Custom Image 9', creator: 'OpenAI', price: aaPrice(-0.1, '张') },
    ],
    image_edit: [],
    text_to_video: [
      { id: 'video-aa', name: 'Kling 3.0', creator: 'Kuaishou', price: aaPrice(0.15, '秒') },
      { id: 'video-official', name: 'PixVerse V6', creator: 'PixVerse', price: aaPrice(0.1, '秒') },
      { id: 'video-unit-mismatch', name: 'Kling 3.0', creator: 'Kuaishou', price: aaPrice(0.15, '张') },
    ],
    image_to_video: [],
  };
  const result = await enrichBoards(boards, {
    fetcher: makeFetcher({ imageRows, videoRows }),
    day: '2026-12-17',
    metadata: quietMeta,
  });
  assert.deepEqual(result.warnings, []);
  const byId = Object.fromEntries(result.boards.text_to_image.map((row) => [row.id, row.price]));
  assert.equal(byId.official.usd, 0.02);
  assert.equal(byId.official.provider, 'OpenAI');
  assert.equal(byId.official.official, true);
  assert.equal(byId['aa-beats-channel'].usd, 0.03);
  assert.equal(byId['aa-beats-channel'].provider, 'Artificial Analysis');
  assert.equal(byId['aa-beats-channel'].official, false);
  assert.equal(byId['aa-beats-channel'].cny, round4(0.03 * FX_RATE));
  assert.equal(byId['aa-beats-channel'].spec, 'AA 参考价折算');
  assert.equal(
    byId['aa-beats-channel'].sourceUrl,
    'https://artificialanalysis.ai/zh/image/leaderboard/text-to-image'
  );
  assert.equal(byId['aa-beats-channel'].checkedAt, '2026-12-17');
  assert.equal(byId['aa-only'].usd, 0.04);
  assert.equal(byId['aa-only'].cny, round4(0.04 * FX_RATE));
  assert.equal(byId['unit-mismatch'], null);
  assert.equal(byId['bad-string'], null);
  assert.equal(byId['bad-nan'], null);
  assert.equal(byId['bad-negative'], null);

  const videoById = Object.fromEntries(result.boards.text_to_video.map((row) => [row.id, row.price]));
  assert.equal(videoById['video-aa'].usd, 0.15);
  assert.equal(videoById['video-aa'].provider, 'Artificial Analysis');
  assert.equal(videoById['video-aa'].cny, round4(0.15 * FX_RATE));
  assert.equal(videoById['video-official'].usd, 0.25);
  assert.equal(videoById['video-official'].provider, 'PixVerse');
  assert.equal(videoById['video-official'].official, true);
  assert.equal(videoById['video-unit-mismatch'].usd, 0.2);
  assert.equal(videoById['video-unit-mismatch'].provider, 'fal');
});

test('Genativity：正常筛选只记统计不产生 warnings，真实规模 102/14527 不污染告警', () => {
  const lines = [GENATIVITY_HEADER];
  const modes = ['fast', 'std', 'lite'];
  for (let i = 0; i < 102; i += 1) {
    const mode = modes[i % modes.length];
    const task = i % 2 === 0 ? 't2v' : 'i2v';
    const resolution = i % 3 === 0 ? '1080p' : i % 3 === 1 ? '720p' : '4k';
    const platform = i % 2 === 0 ? 'fal.ai' : 'Kie.ai';
    lines.push(`Google Veo 3.1,veo-3-1,${platform},${mode},${task},${resolution},1,4.0,,,0.1200,0.03000,1,1,1,0,`);
  }
  for (let i = 0; i < 14527; i += 1) {
    if (i % 4 === 0) lines.push(`Google Veo 3.1,veo-3-1,fal.ai,std,t2v,1080p,0,4.0,,,0.1000,0.02500,1,1,1,0,`);
    else if (i % 4 === 1) lines.push(`Google Veo 3.1,veo-3-1,fal.ai,std,t2v,,1,4.0,,,0.1000,0.02500,1,1,1,0,`);
    else if (i % 4 === 2) lines.push(`Google Veo 3.1,veo-3-1,fal.ai,std,ref2v,1080p,1,4.0,,,0.1000,0.02500,1,1,1,0,`);
    else lines.push(`Google Veo 3.1,veo-3-1,fal.ai,std,,1080p,1,4.0,,,0.1000,0.02500,1,1,1,0,`);
  }
  const parsed = parseGenativityCsv(lines.join('\n'));
  assert.equal(parsed.stats.total, 14629);
  assert.equal(parsed.stats.selected, 102);
  assert.equal(parsed.stats.skipped, 14527);
  assert.equal(parsed.rows.length, 102);
});

test('Genativity 价格接入：只选明确有声+规格+任务，promo/draft 排除，正常排除行不写 warnings', async () => {
  const csv = [
    GENATIVITY_HEADER,
    'Google Veo 3.1,veo-3-1,fal.ai,fast,t2v,1080p,1,8.0,,,2.4000,0.30000,1,1,1,0,',
    'Google Veo 3.1,veo-3-1,fal.ai,fast,i2v,1080p,1,8.0,,,2.0000,0.25000,1,1,1,0,',
    'Google Veo 3.1,veo-3-1,Higgsfield,fast,t2v,1080p,1,8.0,,,1.0000,0.10000,1,1,1,1,',
    'Google Veo 3.1,veo-3-1,Higgsfield,draft,t2v,1080p,1,8.0,,,0.8000,0.10000,1,1,1,0,',
    'Google Veo 3.1,veo-3-1,Higgsfield,std,t2v,1080p,0,8.0,,,0.8000,0.10000,1,1,1,0,',
    'Google Veo 3.1,veo-3-1,Higgsfield,std,t2v,,1,8.0,,,0.8000,0.10000,1,1,1,0,',
    'Google Veo 3.1,veo-3-1,Higgsfield,std,ref2v,1080p,1,8.0,,,0.8000,0.10000,1,1,1,0,',
  ].join('\n');
  const boards = {
    text_to_image: [],
    image_edit: [],
    text_to_video: [{ id: 'v', name: 'Veo 3.1 Fast', creator: 'Google' }],
    image_to_video: [{ id: 'vi', name: 'Veo 3.1 Fast', creator: 'Google' }],
  };
  const result = await enrichBoards(boards, {
    fetcher: makeFetcher({ csv }),
    day: '2026-12-17',
    metadata: quietMeta,
  });
  const tv = result.boards.text_to_video[0].price;
  assert.equal(tv.usd, 0.3);
  assert.equal(tv.provider, 'fal.ai');
  assert.equal(tv.official, false);
  assert.equal(tv.unit, '秒');
  assert.match(tv.spec, /1080p/);
  assert.match(tv.spec, /有声/);
  assert.equal(tv.sourceUrl, PRICE_URLS.genativity);
  assert.equal(tv.checkedAt, '2026-12-17');
  assert.equal(result.boards.image_to_video[0].price.usd, 0.25);
  assert.deepEqual(result.warnings, []);
});

test('fx：ECB XML 解析、成功缓存、失败回退最近缓存并说明时效、无缓存返回 null、超时处理', async () => {
  const parsed = parseEcbXml(ECB_XML);
  assert.equal(parsed.date, '2026-12-15');
  assert.ok(Math.abs(parsed.rate - FX_RATE) < 1e-12);
  assert.throws(() => parseEcbXml('<xml>bad</xml>'), /格式异常/);

  await withTempDir(async (dir) => {
    const okFetcher = async (url) => {
      assert.equal(url, FX_URL);
      return textResponse(ECB_XML);
    };
    const first = await loadFx({ fetcher: okFetcher, dir, day: '2026-12-15' });
    assert.equal(first.warnings.length, 0);
    assert.equal(first.fx.date, '2026-12-15');
    assert.ok(Math.abs(first.fx.rate - FX_RATE) < 1e-12);
    const files = await fs.readdir(dir);
    assert.ok(files.includes(FX_CACHE_FILE));

    const failFetcher = async () => {
      throw new Error('网络中断');
    };
    const second = await loadFx({ fetcher: failFetcher, dir, day: '2026-12-18' });
    assert.equal(second.fx.date, '2026-12-15');
    assert.ok(Math.abs(second.fx.rate - FX_RATE) < 1e-12);
    assert.equal(second.warnings.length, 1);
    assert.match(second.warnings[0], /缓存/);
    assert.match(second.warnings[0], /2026-12-15/);
    assert.match(second.warnings[0], /过期/);
  });

  await withTempDir(async (dir) => {
    const failFetcher = async () => {
      throw new Error('无网络');
    };
    const result = await loadFx({ fetcher: failFetcher, dir, day: '2026-12-17' });
    assert.equal(result.fx, null);
    assert.match(result.warnings[0], /无可用缓存/);
  });

  await withTempDir(async (dir) => {
    const hangingFetcher = () => new Promise(() => {});
    const started = Date.now();
    const result = await loadFx({ fetcher: hangingFetcher, dir, day: '2026-12-17', timeoutMs: 30 });
    assert.equal(result.fx, null);
    assert.match(result.warnings[0], /超时/);
    assert.ok(Date.now() - started < 2000);
  });
});

test('enrichBoards：汇率缺失 cny=null、元数据成功合并与失败隔离', async () => {
  const imageRows = [
    imageRow({ model: 'GPT Image 2', quality: 'low', usdPerImage: 0.02, provider: 'OpenAI', official: true }),
  ];
  const boards = {
    text_to_image: [{ id: 'x', name: 'GPT Image 2', creator: 'OpenAI', extra: 'keep' }],
    image_edit: [],
    text_to_video: [],
    image_to_video: [],
  };

  let metaCalled = 0;
  const metaStub = {
    async enrichMetadata(inputBoards, options) {
      metaCalled += 1;
      assert.equal(options.day, '2026-12-17');
      assert.equal(typeof options.fetcher, 'function');
      const next = {};
      for (const [key, rows] of Object.entries(inputBoards)) {
        next[key] = rows.map((row) => ({ ...row, metaFlag: true }));
      }
      return { boards: next, warnings: ['元数据测试告警'] };
    },
  };
  const withFx = await enrichBoards(boards, {
    fetcher: makeFetcher({ imageRows }),
    day: '2026-12-17',
    metadata: metaStub,
  });
  assert.equal(metaCalled, 1);
  const row = withFx.boards.text_to_image[0];
  assert.equal(row.metaFlag, true);
  assert.equal(row.extra, 'keep');
  assert.equal(row.price.usd, 0.02);
  assert.equal(row.price.cny, round4(0.02 * FX_RATE));
  assert.deepEqual(withFx.fx, FX_OBJ);
  assert.deepEqual(withFx.warnings, ['元数据测试告警']);

  const throwMeta = {
    async enrichMetadata() {
      throw new Error('元数据爆炸');
    },
  };
  const failedFx = await enrichBoards(boards, {
    fetcher: makeFetcher({ imageRows, failUrls: [FX_URL] }),
    day: '2026-12-17',
    metadata: throwMeta,
  });
  assert.equal(failedFx.fx, null);
  assert.equal(failedFx.boards.text_to_image[0].price.usd, 0.02);
  assert.equal(failedFx.boards.text_to_image[0].price.cny, null);
  assert.match(failedFx.warnings.join('\n'), /元数据补充失败/);
  assert.match(failedFx.warnings.join('\n'), /汇率/);
});

test('enrichBoards：来源失败时保留其他来源与最近缓存，并说明缓存时效', async () => {
  const imageRows = [
    imageRow({ model: 'GPT Image 2', quality: 'low', usdPerImage: 0.02, provider: 'OpenAI', official: true }),
  ];
  const videoRows = [
    videoRow({ model: 'Kling 3.0', usdPerSec: 0.2, official: true, provider: 'Kling' }),
  ];
  const csv = [
    GENATIVITY_HEADER,
    'Google Veo 3.1,veo-3-1,fal.ai,fast,t2v,1080p,1,8.0,,,2.4000,0.30000,1,1,1,0,',
  ].join('\n');
  const boards = {
    text_to_image: [{ id: 'g', name: 'GPT Image 2', creator: 'OpenAI' }],
    image_edit: [],
    text_to_video: [{ id: 'k', name: 'Kling 3.0', creator: 'Kuaishou' }],
    image_to_video: [],
  };
  await withTempDir(async (dir) => {
    const first = await enrichBoards(boards, {
      fetcher: makeFetcher({ imageRows, videoRows, csv }),
      dir,
      day: '2026-12-17',
      metadata: quietMeta,
    });
    assert.equal(first.boards.text_to_image[0].price.usd, 0.02);
    assert.equal(first.boards.text_to_video[0].price.usd, 0.2);
    assert.deepEqual(first.warnings, []);

    const second = await enrichBoards(boards, {
      fetcher: makeFetcher({ failUrls: ['*'] }),
      dir,
      day: '2026-12-18',
      metadata: quietMeta,
    });
    assert.equal(second.boards.text_to_image[0].price.usd, 0.02);
    assert.equal(second.boards.text_to_video[0].price.usd, 0.2);
    assert.deepEqual(second.fx, FX_OBJ);
    assert.ok(second.warnings.length >= 4);
    assert.match(second.warnings.join('\n'), /缓存/);
    assert.match(second.warnings.join('\n'), /2026-12-14/);
  });

  // 无缓存且来源全部失败：仍返回榜单结构，价格全部为 null 并保留告警
  await withTempDir(async (dir) => {
    const result = await enrichBoards(boards, {
      fetcher: makeFetcher({ failUrls: ['*'] }),
      dir,
      day: '2026-12-17',
      metadata: quietMeta,
    });
    assert.equal(result.fx, null);
    assert.equal(result.boards.text_to_image[0].price, null);
    assert.equal(result.boards.text_to_video[0].price, null);
    assert.ok(result.warnings.length >= 4);
    assert.match(result.warnings.join('\n'), /无可用缓存/);
  });
});

test('loadPriceSources：单个来源失败不影响其他来源', async () => {
  const imageRows = [
    imageRow({ model: 'GPT Image 2', quality: 'low', usdPerImage: 0.02, provider: 'OpenAI', official: true }),
  ];
  const loaded = await loadPriceSources({
    fetcher: makeFetcher({ imageRows, failUrls: [PRICE_URLS.genativity] }),
    day: '2026-12-17',
  });
  assert.equal(loaded.imageRows.length, 1);
  assert.equal(loaded.genativityRows.length, 0);
  assert.equal(loaded.warnings.length, 1);
  assert.match(loaded.warnings[0], /Genativity/);
  const matcher = buildPriceMatcher({
    imageRows: loaded.imageRows,
    videoRows: loaded.videoRows,
    genativityRows: loaded.genativityRows,
    day: '2026-12-17',
  });
  const price = matcher('text_to_image', { name: 'GPT Image 2', creator: 'OpenAI' }, FX_OBJ);
  assert.equal(price.usd, 0.02);
});
