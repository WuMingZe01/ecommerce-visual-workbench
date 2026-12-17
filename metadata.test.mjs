import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { enrichMetadata } from './metadata.mjs'
import {
  INTELLIGENCE_CATALOG_URL,
  extractCatalogFromHtml,
  extractReleaseDateFromDetail,
  normalizeCatalog,
} from './catalog.mjs'

function makeRow(overrides = {}) {
  return {
    id: 'aa:test:1',
    slug: 'test-model',
    name: 'Test Model',
    creator: 'Test Creator',
    region: '未知',
    rank: 1,
    elo: 1000,
    ci: 20,
    change: null,
    isNew: false,
    price: null,
    releaseDate: '',
    releaseUrl: '',
    officialUrl: '',
    ...overrides,
  }
}

function makeResponse(text, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
  }
}

function flightHtml(chunks) {
  const scripts = chunks
    .map((chunk) => `<script>self.__next_f.push([1,${JSON.stringify(chunk)}])</script>`)
    .join('')
  return `<!doctype html><html><body>${scripts}</body></html>`
}

function catalogText(providers, rows) {
  return JSON.stringify({ catalog: { providers, rows } })
}

function catalogRow({
  slug,
  name,
  href,
  date5 = '$undefined',
  date6 = '$undefined',
  provider = 0,
}) {
  return {
    values: [
      slug,
      name,
      href,
      false,
      false,
      date5,
      date6,
      '$undefined',
      100,
      50,
      'Image',
      '$undefined',
      '$undefined',
      '$undefined',
      '$undefined',
      '$undefined',
      0.01,
      '$undefined',
    ],
    provider,
  }
}

test('离线静态核实资料补齐图像与视频头部模型，且不修改入参', async () => {
  const input = {
    text_to_image: [
      makeRow({
        id: 'gpt-image-2-6-sunburst',
        slug: 'gpt-image-2-6-sunburst',
        name: 'GPT Image 2.6 Sunburst (max)',
        creator: 'OpenAI',
        rank: 1,
        elo: 1264,
      }),
      makeRow({
        id: 'mai-image-2-7',
        slug: 'mai-image-2-7',
        name: 'MAI-Image-2.7',
        creator: 'Microsoft AI',
      }),
      makeRow({
        id: 'flux-3-1-image-fast',
        slug: 'flux-3-1-image-fast',
        name: 'FLUX 3.1 Image (Fast)',
        creator: 'Black Forest Labs',
      }),
    ],
    text_to_video: [
      makeRow({
        id: 'pixverse-v7',
        slug: 'pixverse-v7',
        name: 'PixVerse V7',
        creator: 'PixVerse',
      }),
      makeRow({
        id: 'kling-4-0',
        slug: 'kling-4-0',
        name: 'Kling 4.0',
        creator: 'KlingAI',
      }),
      makeRow({
        id: 'gemini-omni-flash-1-2',
        slug: 'gemini-omni-flash-1-2',
        name: 'Gemini Omni Flash 1.2',
        creator: 'Google',
      }),
    ],
  }
  const snapshot = structuredClone(input)
  const calls = []
  const fetcher = async (url) => {
    calls.push(url)
    throw new Error('offline')
  }

  const result = await enrichMetadata(input, { fetcher, day: '2026-12-17', timeoutMs: 100 })

  assert.deepEqual(input, snapshot)
  assert.deepEqual(calls, [INTELLIGENCE_CATALOG_URL])
  assert.ok(result.warnings.some((item) => item.includes('公开模型目录获取失败')))
  assert.equal(result.boards.text_to_image.length, 3)

  const gpt = result.boards.text_to_image[0]
  assert.equal(gpt.releaseDate, '2026-11-04')
  assert.equal(gpt.releaseUrl, 'https://openai.com/index/introducing-images-2-6/')
  assert.equal(
    gpt.officialUrl,
    'https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst',
  )
  assert.equal(gpt.rank, 1)
  assert.equal(gpt.elo, 1264)

  const mai = result.boards.text_to_image[1]
  assert.equal(mai.releaseDate, '2026-11-17')
  assert.equal(mai.releaseUrl, 'https://microsoft.ai/news/introducing-mai-image-2-7/')
  assert.equal(mai.officialUrl, 'https://microsoft.ai/models/mai-image-2-7/')

  const flux = result.boards.text_to_image[2]
  assert.equal(flux.releaseDate, '2026-12-03')
  assert.equal(flux.releaseUrl, 'https://bfl.ai/blog/flux-3-1')
  assert.equal(flux.officialUrl, 'https://docs.bfl.ai/flux_3_1/flux31_image_overview')

  const pixverse = result.boards.text_to_video[0]
  assert.equal(pixverse.releaseDate, '2026-12-15')
  assert.equal(pixverse.releaseUrl, 'https://pixverse.ai/en/blog/pixverse-unveils-v7')
  assert.equal(pixverse.officialUrl, 'https://pixverse.ai/en/model/pixverse-v7')

  const kling = result.boards.text_to_video[1]
  assert.equal(kling.releaseDate, '2026-10-15')
  assert.equal(kling.releaseUrl, 'https://intelligence.ai/models/kling-v4')
  assert.equal(kling.officialUrl, 'https://kling.ai/feature/kling-4-ai-video-generation')

  const gemini = result.boards.text_to_video[2]
  assert.equal(gemini.officialUrl, 'https://deepmind.google/models/gemini-omni/')
  assert.equal(gemini.releaseDate, '')
})

test('严格区分厂商、版本与变体，代理平台不作为官网', async () => {
  const input = {
    text_to_image: [
      makeRow({
        slug: 'gpt-image-2-5-sunburst',
        name: 'GPT Image 2.5 Sunburst (max)',
        creator: 'OpenAI',
      }),
      makeRow({
        slug: 'gpt-image-2-6-sunburst',
        name: 'GPT Image 2.6 Sunburst (max)',
        creator: 'Google',
      }),
      makeRow({
        slug: 'gpt-image-2-6-flare',
        name: 'GPT Image 2.6 Flare (max)',
        creator: 'OpenAI',
      }),
      makeRow({
        slug: 'flux-3-max',
        name: 'FLUX 3 Max',
        creator: 'Fal',
      }),
      makeRow({
        slug: 'mystery-model',
        name: 'Mystery Model 1.0',
        creator: '未知平台',
      }),
    ],
    text_to_video: [
      makeRow({ slug: 'pixverse-v6', name: 'PixVerse V6', creator: 'PixVerse' }),
      makeRow({ slug: 'pixverse-v7-max', name: 'PixVerse V7 Max', creator: 'PixVerse' }),
    ],
  }
  const result = await enrichMetadata(input, {
    fetcher: async () => {
      throw new Error('offline')
    },
    day: '2026-12-17',
  })

  const oldGpt = result.boards.text_to_image[0]
  assert.equal(oldGpt.releaseDate, '')
  assert.equal(oldGpt.releaseUrl, '')
  assert.equal(oldGpt.officialUrl, 'https://openai.com/')

  const wrongVendor = result.boards.text_to_image[1]
  assert.equal(wrongVendor.releaseDate, '')
  assert.equal(wrongVendor.releaseUrl, '')
  assert.equal(wrongVendor.officialUrl, 'https://deepmind.google/')

  const flare = result.boards.text_to_image[2]
  assert.equal(flare.releaseDate, '2026-11-04')
  assert.equal(
    flare.officialUrl,
    'https://developers.openai.com/api/docs/models/gpt-image-2.6-flare',
  )

  const proxy = result.boards.text_to_image[3]
  assert.equal(proxy.releaseDate, '')
  assert.equal(proxy.releaseUrl, '')
  assert.equal(proxy.officialUrl, '')

  const unknown = result.boards.text_to_image[4]
  assert.equal(unknown.releaseDate, '')
  assert.equal(unknown.releaseUrl, '')
  assert.equal(unknown.officialUrl, '')

  const oldPixVerse = result.boards.text_to_video[0]
  assert.equal(oldPixVerse.releaseDate, '')
  assert.equal(oldPixVerse.releaseUrl, '')
  assert.equal(oldPixVerse.officialUrl, 'https://pixverse.ai/en')

  const variant = result.boards.text_to_video[1]
  assert.equal(variant.releaseDate, '')
  assert.equal(variant.releaseUrl, '')
  assert.equal(variant.officialUrl, 'https://pixverse.ai/en')
})

test('保留已有字段，只在缺失时补全，并保持空链接为空串', async () => {
  const input = {
    text_to_image: [
      makeRow({
        slug: 'gpt-image-2-6-sunburst',
        name: 'GPT Image 2.6 Sunburst (max)',
        creator: 'OpenAI',
        officialUrl: 'https://example.org/custom-official',
        releaseDate: '2026-11-04',
        releaseUrl: 'https://example.org/custom-release',
        price: { cny: null, usd: 0.05, unit: '张', provider: 'OpenAI', official: true, spec: '', sourceUrl: '', checkedAt: '' },
      }),
      makeRow({
        slug: 'pixverse-v7',
        name: 'PixVerse V7',
        creator: 'PixVerse',
        releaseDate: '2026-11-04',
      }),
    ],
    image_edit: [],
  }
  const result = await enrichMetadata(input, {
    fetcher: async () => {
      throw new Error('offline')
    },
    day: '2026-12-17',
  })

  const preserved = result.boards.text_to_image[0]
  assert.equal(preserved.officialUrl, 'https://example.org/custom-official')
  assert.equal(preserved.releaseDate, '2026-11-04')
  assert.equal(preserved.releaseUrl, 'https://example.org/custom-release')
  assert.equal(preserved.price.usd, 0.05)

  const mismatched = result.boards.text_to_image[1]
  assert.equal(mismatched.releaseDate, '2026-11-04')
  assert.equal(mismatched.releaseUrl, '')
  assert.equal(mismatched.officialUrl, 'https://pixverse.ai/en/model/pixverse-v7')
  assert.deepEqual(result.boards.image_edit, [])
})

test('解析公开目录 Flight 分片，使用 values[5] 而不是 values[6]，并匹配厂商', async () => {
  const payloadText = catalogText(
    [
      { providerKey: 'recraft', providerDisplayName: 'Recraft' },
      { providerKey: 'fal', providerDisplayName: 'Fal' },
      { providerKey: 'microsoft', providerDisplayName: 'Microsoft' },
    ],
    [
      catalogRow({
        slug: 'acme-image-1.0',
        name: 'Acme Image 1.0',
        href: '/models/acme-image-1.0',
        date5: '2026-10-01',
        date6: '2026-10-09',
        provider: 0,
      }),
      catalogRow({
        slug: 'proxy-model',
        name: 'Proxy Model',
        href: '/models/proxy-model',
        date5: '2026-10-02',
        date6: '2026-10-20',
        provider: 1,
      }),
      catalogRow({
        slug: 'mai-image-2.7',
        name: 'MAI-Image-2.7',
        href: '/models/mai-image-2.7',
        date5: '2026-11-17',
        date6: '2026-11-17',
        provider: 2,
      }),
    ],
  )
  const middle = Math.floor(payloadText.length / 2)
  const html = flightHtml([payloadText.slice(0, middle), payloadText.slice(middle)])
  const calls = []
  const fetcher = async (url) => {
    calls.push(url)
    return makeResponse(html)
  }

  const parsed = extractCatalogFromHtml(html)
  assert.equal(parsed.rows.length, 3)
  const normalized = normalizeCatalog(parsed)
  assert.equal(normalized[0].releaseDate, '2026-10-01')
  assert.equal(normalized[0].releaseUrl, 'https://intelligence.ai/models/acme-image-1.0')

  const input = {
    text_to_image: [
      makeRow({ slug: 'acme-image-1-0', name: 'Acme Image 1.0', creator: 'Recraft' }),
      makeRow({ slug: 'proxy-model', name: 'Proxy Model', creator: 'Fal' }),
      makeRow({ slug: 'mai-image-2-7', name: 'MAI-Image-2.7', creator: 'Microsoft AI' }),
    ],
  }
  const result = await enrichMetadata(input, { fetcher, day: '2026-12-17' })

  assert.deepEqual(calls, [INTELLIGENCE_CATALOG_URL])
  assert.deepEqual(result.warnings, [])

  const acme = result.boards.text_to_image[0]
  assert.equal(acme.releaseDate, '2026-10-01')
  assert.equal(acme.releaseUrl, 'https://intelligence.ai/models/acme-image-1.0')
  assert.equal(acme.officialUrl, 'https://www.recraft.ai/')

  const proxy = result.boards.text_to_image[1]
  assert.equal(proxy.releaseDate, '')
  assert.equal(proxy.releaseUrl, '')
  assert.equal(proxy.officialUrl, '')

  const mai = result.boards.text_to_image[2]
  assert.equal(mai.releaseDate, '2026-11-17')
  assert.equal(mai.releaseUrl, 'https://microsoft.ai/news/introducing-mai-image-2-7/')
  assert.equal(mai.officialUrl, 'https://microsoft.ai/models/mai-image-2-7/')
})

test('目录缺日期时少量限流补查详情，不把 values[6] 当发布日期', async () => {
  const html = flightHtml([
    catalogText(
      [{ providerKey: 'recraft', providerDisplayName: 'Recraft' }],
      [
        catalogRow({
          slug: 'detail-one',
          name: 'Detail One 1.0',
          href: '/models/detail-one-1.0',
          date5: '$undefined',
          date6: '2026-12-01',
          provider: 0,
        }),
        catalogRow({
          slug: 'detail-two',
          name: 'Detail Two 1.0',
          href: '/models/detail-two-1.0',
          date5: '$undefined',
          date6: '2026-12-02',
          provider: 0,
        }),
        catalogRow({
          slug: 'detail-fail',
          name: 'Detail Fail 1.0',
          href: '/models/detail-fail-1.0',
          date5: '$undefined',
          date6: '2026-12-03',
          provider: 0,
        }),
        catalogRow({
          slug: 'list-dated',
          name: 'List Dated 1.0',
          href: '/models/list-dated-1.0',
          date5: '2026-09-01',
          date6: '2026-09-02',
          provider: 0,
        }),
      ],
    ),
  ])
  const calls = []
  const fetcher = async (url) => {
    calls.push(url)
    if (url === INTELLIGENCE_CATALOG_URL) return makeResponse(html)
    if (url === 'https://intelligence.ai/models/detail-one-1.0') {
      return makeResponse(
        '<html><script type="application/ld+json">{"datePublished":"2026-08-15"}</script></html>',
      )
    }
    if (url === 'https://intelligence.ai/models/detail-two-1.0') {
      return makeResponse('<html><body><span>Model Release date: July 4th, 2026</span></body></html>')
    }
    if (url === 'https://intelligence.ai/models/detail-fail-1.0') {
      return makeResponse('server error', 500)
    }
    throw new Error(`未预期请求：${url}`)
  }

  const input = {
    text_to_image: [
      makeRow({ slug: 'detail-one-1-0', name: 'Detail One 1.0', creator: 'Recraft' }),
      makeRow({ slug: 'detail-two-1-0', name: 'Detail Two 1.0', creator: 'Recraft' }),
      makeRow({ slug: 'detail-fail-1-0', name: 'Detail Fail 1.0', creator: 'Recraft' }),
      makeRow({ slug: 'list-dated-1-0', name: 'List Dated 1.0', creator: 'Recraft' }),
    ],
  }
  const result = await enrichMetadata(input, {
    fetcher,
    day: '2026-12-17',
    detailDelayMs: 0,
  })

  assert.deepEqual(calls, [
    INTELLIGENCE_CATALOG_URL,
    'https://intelligence.ai/models/detail-one-1.0',
    'https://intelligence.ai/models/detail-two-1.0',
    'https://intelligence.ai/models/detail-fail-1.0',
  ])

  const one = result.boards.text_to_image[0]
  assert.equal(one.releaseDate, '2026-08-15')
  assert.equal(one.releaseUrl, 'https://intelligence.ai/models/detail-one-1.0')

  const two = result.boards.text_to_image[1]
  assert.equal(two.releaseDate, '2026-07-04')
  assert.equal(two.releaseUrl, 'https://intelligence.ai/models/detail-two-1.0')

  const failed = result.boards.text_to_image[2]
  assert.equal(failed.releaseDate, '')
  assert.equal(failed.releaseUrl, '')
  assert.equal(failed.officialUrl, 'https://www.recraft.ai/')

  const listed = result.boards.text_to_image[3]
  assert.equal(listed.releaseDate, '2026-09-01')
  assert.equal(listed.releaseUrl, 'https://intelligence.ai/models/list-dated-1.0')

  assert.ok(result.warnings.some((item) => item.includes('详情页补查失败')))
})

test('详情补查最多三次，避免大量请求目录详情页', async () => {
  const rows = []
  for (let index = 1; index <= 5; index += 1) {
    rows.push(
      catalogRow({
        slug: `missing-${index}`,
        name: `Missing ${index}.0`,
        href: `/models/missing-${index}`,
        date5: '$undefined',
        provider: 0,
      }),
    )
  }
  const html = flightHtml([catalogText([{ providerKey: 'recraft', providerDisplayName: 'Recraft' }], rows)])
  const calls = []
  const fetcher = async (url) => {
    calls.push(url)
    if (url === INTELLIGENCE_CATALOG_URL) return makeResponse(html)
    return makeResponse('<html><body>Model Release date: 2026-07-01</body></html>')
  }
  const input = {
    text_to_image: rows.map((row, index) =>
      makeRow({
        slug: `missing-${index + 1}`,
        name: row.values[1],
        creator: 'Recraft',
      }),
    ),
  }
  const result = await enrichMetadata(input, { fetcher, day: '2026-12-17', detailDelayMs: 0 })

  assert.equal(calls.length, 4)
  assert.equal(calls.filter((url) => url !== INTELLIGENCE_CATALOG_URL).length, 3)
  assert.equal(result.boards.text_to_image[0].releaseDate, '2026-07-01')
  assert.equal(result.boards.text_to_image[2].releaseDate, '2026-07-01')
  assert.equal(result.boards.text_to_image[3].releaseDate, '')
  assert.equal(result.boards.text_to_image[4].releaseDate, '')
})

test('支持直接 JSON 目录响应与简单列表响应', async () => {
  const payload = catalogText(
    [{ providerKey: 'recraft', providerDisplayName: 'Recraft' }],
    [
      catalogRow({
        slug: 'json-model',
        name: 'JSON Model 1.0',
        href: '/models/json-model',
        date5: '2026-06-30',
        provider: 0,
      }),
    ],
  )
  const input = {
    text_to_image: [makeRow({ slug: 'json-model', name: 'JSON Model 1.0', creator: 'Recraft' })],
  }
  const result = await enrichMetadata(input, {
    fetcher: async () => makeResponse(payload),
    day: '2026-12-17',
  })
  assert.equal(result.boards.text_to_image[0].releaseDate, '2026-06-30')
  assert.equal(result.boards.text_to_image[0].releaseUrl, 'https://intelligence.ai/models/json-model')
})

test('同日缓存命中后不重复请求，次日失败时降级到旧缓存', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vwb-meta-cache-'))
  try {
    const html = flightHtml([
      catalogText(
        [{ providerKey: 'recraft', providerDisplayName: 'Recraft' }],
        [
          catalogRow({
            slug: 'cache-model',
            name: 'Cache Model 1.0',
            href: '/models/cache-model',
            date5: '2026-05-06',
            provider: 0,
          }),
        ],
      ),
    ])
    const input = {
      text_to_image: [makeRow({ slug: 'cache-model', name: 'Cache Model 1.0', creator: 'Recraft' })],
    }

    let firstCalls = 0
    const first = await enrichMetadata(input, {
      dir,
      day: '2026-12-17',
      fetcher: async (url) => {
        firstCalls += 1
        assert.equal(url, INTELLIGENCE_CATALOG_URL)
        return makeResponse(html)
      },
    })
    assert.equal(firstCalls, 1)
    assert.deepEqual(first.warnings, [])
    assert.equal(first.boards.text_to_image[0].releaseDate, '2026-05-06')

    let secondCalls = 0
    const second = await enrichMetadata(input, {
      dir,
      day: '2026-12-17',
      fetcher: async () => {
        secondCalls += 1
        throw new Error('不应再请求网络')
      },
    })
    assert.equal(secondCalls, 0)
    assert.deepEqual(second.warnings, [])
    assert.equal(second.boards.text_to_image[0].releaseDate, '2026-05-06')

    let nextDayCalls = 0
    const fallback = await enrichMetadata(input, {
      dir,
      day: '2026-12-18',
      fetcher: async () => {
        nextDayCalls += 1
        throw new Error('offline')
      },
    })
    assert.equal(nextDayCalls, 1)
    assert.ok(fallback.warnings.some((item) => item.includes('已使用 2026-12-17 缓存')))
    assert.equal(fallback.boards.text_to_image[0].releaseDate, '2026-05-06')
    assert.equal(fallback.boards.text_to_image[0].officialUrl, 'https://www.recraft.ai/')

    const cacheFile = path.join(dir, 'metadata-catalog-cache.json')
    const cacheStat = await fs.stat(cacheFile)
    assert.ok(cacheStat.size > 0)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('损坏缓存被忽略并给出告警，随后正常刷新', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vwb-meta-corrupt-'))
  try {
    await fs.writeFile(path.join(dir, 'metadata-catalog-cache.json'), '{broken json', 'utf8')
    const html = flightHtml([
      catalogText(
        [{ providerKey: 'recraft', providerDisplayName: 'Recraft' }],
        [
          catalogRow({
            slug: 'refresh-model',
            name: 'Refresh Model 1.0',
            href: '/models/refresh-model',
            date5: '2026-04-03',
            provider: 0,
          }),
        ],
      ),
    ])
    const input = {
      text_to_image: [makeRow({ slug: 'refresh-model', name: 'Refresh Model 1.0', creator: 'Recraft' })],
    }
    const result = await enrichMetadata(input, {
      dir,
      day: '2026-12-17',
      fetcher: async () => makeResponse(html),
    })
    assert.ok(result.warnings.some((item) => item.includes('目录缓存读取失败')))
    assert.equal(result.boards.text_to_image[0].releaseDate, '2026-04-03')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('视频头部模型使用官方公告日期与产品页：HappyWan 与 Muse Video 2', async () => {
  const input = {
    text_to_video: [
      makeRow({
        id: 'happywan',
        slug: 'happywan',
        name: 'HappyWan',
        creator: 'Alibaba',
      }),
      makeRow({
        id: 'muse-video-2-720p',
        slug: 'muse-video-2-720p',
        name: 'Muse Video 2 (720p)',
        creator: 'Meta',
      }),
      makeRow({
        id: 'muse-video-2',
        slug: 'muse-video-2',
        name: 'Muse Video 2',
        creator: 'Meta',
      }),
      makeRow({
        id: 'pixverse-v7',
        slug: 'pixverse-v7',
        name: 'PixVerse V7',
        creator: 'PixVerse',
      }),
    ],
    image_to_video: [
      makeRow({
        id: 'happywan',
        slug: 'happywan',
        name: 'HappyWan',
        creator: 'Alibaba',
      }),
    ],
  }
  const calls = []
  const result = await enrichMetadata(input, {
    fetcher: async (url) => {
      calls.push(url)
      throw new Error('offline')
    },
    day: '2026-12-17',
  })

  assert.deepEqual(calls, [INTELLIGENCE_CATALOG_URL])

  const happy = result.boards.text_to_video[0]
  assert.equal(happy.releaseDate, '2026-12-08')
  assert.equal(
    happy.releaseUrl,
    'https://www.alibabacloud.com/blog/from-brief-to-final-cut-happywan-is-now-available_603885',
  )
  assert.equal(happy.officialUrl, 'https://www.alibabacloud.com/help/en/model-studio/happywan')

  const happyImg = result.boards.image_to_video[0]
  assert.equal(happyImg.releaseDate, '2026-12-08')
  assert.equal(happyImg.officialUrl, 'https://www.alibabacloud.com/help/en/model-studio/happywan')

  for (const muse of [result.boards.text_to_video[1], result.boards.text_to_video[2]]) {
    assert.equal(muse.releaseDate, '2026-12-15')
    assert.equal(
      muse.releaseUrl,
      'https://dev.meta.ai/resources/blog/build-with-muse-image-2-and-muse-video-2',
    )
    assert.equal(muse.officialUrl, 'https://dev.meta.ai/models/muse-video')
  }

  const pix = result.boards.text_to_video[3]
  assert.equal(pix.releaseDate, '2026-12-15')
  assert.equal(pix.releaseUrl, 'https://pixverse.ai/en/blog/pixverse-unveils-v7')
  assert.equal(pix.officialUrl, 'https://pixverse.ai/en/model/pixverse-v7')
})

test('未知 Pro/Max 变体不因前缀继承官方资料', async () => {
  const input = {
    text_to_image: [
      makeRow({
        slug: 'gpt-image-2-6-sunburst-pro',
        name: 'GPT Image 2.6 Sunburst Pro',
        creator: 'OpenAI',
      }),
      makeRow({
        slug: 'gpt-image-2-6-flare-max',
        name: 'GPT Image 2.6 Flare Max',
        creator: 'OpenAI',
      }),
    ],
    text_to_video: [
      makeRow({
        slug: 'happywan-pro',
        name: 'HappyWan Pro',
        creator: 'Alibaba',
      }),
      makeRow({
        slug: 'muse-video-2-pro',
        name: 'Muse Video 2 Pro',
        creator: 'Meta',
      }),
      makeRow({
        slug: 'pixverse-v7-pro',
        name: 'PixVerse V7 Pro',
        creator: 'PixVerse',
      }),
    ],
  }
  const result = await enrichMetadata(input, {
    fetcher: async () => {
      throw new Error('offline')
    },
    day: '2026-12-17',
  })

  const sunburstPro = result.boards.text_to_image[0]
  assert.equal(sunburstPro.releaseDate, '')
  assert.equal(sunburstPro.releaseUrl, '')
  assert.equal(sunburstPro.officialUrl, 'https://openai.com/')

  const flareMax = result.boards.text_to_image[1]
  assert.equal(flareMax.releaseDate, '')
  assert.equal(flareMax.releaseUrl, '')
  assert.equal(flareMax.officialUrl, 'https://openai.com/')

  const happyPro = result.boards.text_to_video[0]
  assert.equal(happyPro.releaseDate, '')
  assert.equal(happyPro.releaseUrl, '')
  assert.equal(happyPro.officialUrl, 'https://www.alibabacloud.com/')

  const musePro = result.boards.text_to_video[1]
  assert.equal(musePro.releaseDate, '')
  assert.equal(musePro.releaseUrl, '')
  assert.equal(musePro.officialUrl, 'https://about.meta.com/')

  const pixPro = result.boards.text_to_video[2]
  assert.equal(pixPro.releaseDate, '')
  assert.equal(pixPro.releaseUrl, '')
  assert.equal(pixPro.officialUrl, 'https://pixverse.ai/en')
})

test('目录请求超时后快速降级，仍保留静态核实结果', async () => {
  const input = {
    text_to_video: [makeRow({ slug: 'pixverse-v7', name: 'PixVerse V7', creator: 'PixVerse' })],
  }
  const started = Date.now()
  const result = await enrichMetadata(input, {
    day: '2026-12-17',
    timeoutMs: 25,
    fetcher: () => new Promise(() => {}),
  })
  const elapsed = Date.now() - started

  assert.ok(elapsed < 1000, `超时降级耗时过长：${elapsed}ms`)
  assert.ok(result.warnings.some((item) => item.includes('超时')))
  assert.equal(result.boards.text_to_video[0].releaseDate, '2026-12-15')
  assert.equal(result.boards.text_to_video[0].releaseUrl, 'https://pixverse.ai/en/blog/pixverse-unveils-v7')
  assert.equal(result.boards.text_to_video[0].officialUrl, 'https://pixverse.ai/en/model/pixverse-v7')
})

test('目录内容无法识别或为空数组时安全降级', async () => {
  const input = {
    text_to_image: [makeRow({ slug: 'mai-image-2-7', name: 'MAI-Image-2.7', creator: 'Microsoft AI' })],
  }
  const malformed = await enrichMetadata(input, {
    day: '2026-12-17',
    fetcher: async () => makeResponse('<html><body>no catalog here</body></html>'),
  })
  assert.ok(malformed.warnings.some((item) => item.includes('格式无法识别')))
  assert.equal(malformed.boards.text_to_image[0].releaseDate, '2026-11-17')

  const empty = await enrichMetadata(input, {
    day: '2026-12-17',
    fetcher: async () => makeResponse(JSON.stringify({ catalog: { providers: [], rows: [] } })),
  })
  assert.ok(empty.warnings.some((item) => item.includes('为空')))
  assert.equal(empty.boards.text_to_image[0].officialUrl, 'https://microsoft.ai/models/mai-image-2-7/')
})

test('空榜单不发请求；目录日期冲突时不擅自择一', async () => {
  let emptyCalls = 0
  const empty = await enrichMetadata(
    { text_to_image: [], image_edit: [] },
    {
      day: '2026-12-17',
      fetcher: async () => {
        emptyCalls += 1
        throw new Error('不应请求')
      },
    },
  )
  assert.equal(emptyCalls, 0)
  assert.deepEqual(empty.warnings, [])
  assert.deepEqual(empty.boards, { text_to_image: [], image_edit: [] })

  const html = flightHtml([
    catalogText(
      [{ providerKey: 'recraft', providerDisplayName: 'Recraft' }],
      [
        catalogRow({
          slug: 'conflict-a',
          name: 'Conflict Model 1.0',
          href: '/models/conflict-a',
          date5: '2026-01-02',
          provider: 0,
        }),
        catalogRow({
          slug: 'conflict-b',
          name: 'Conflict Model 1.0',
          href: '/models/conflict-b',
          date5: '2026-03-04',
          provider: 0,
        }),
      ],
    ),
  ])
  const conflict = await enrichMetadata(
    {
      text_to_image: [
        makeRow({ slug: 'conflict-model-1-0', name: 'Conflict Model 1.0', creator: 'Recraft' }),
      ],
    },
    { day: '2026-12-17', fetcher: async () => makeResponse(html) },
  )
  assert.equal(conflict.boards.text_to_image[0].releaseDate, '')
  assert.equal(conflict.boards.text_to_image[0].releaseUrl, '')
  assert.ok(conflict.warnings.some((item) => item.includes('日期冲突')))
})

test('Wan 2.7 同名图文目录按榜单模态区分：两图榜取图片日期且无误警', async () => {
  const html = flightHtml([
    catalogText(
      [{ providerKey: 'alibaba', providerDisplayName: 'Alibaba' }],
      [
        catalogRow({
          slug: 'wan-v2.7-t2i',
          name: 'Wan 2.7',
          href: '/models/wan-v2.7-t2i',
          date5: '2026-04-01',
          provider: 0,
        }),
        catalogRow({
          slug: 'wan-v2.7-edit',
          name: 'Wan 2.7',
          href: '/models/wan-v2.7-edit',
          date5: '2026-04-01',
          provider: 0,
        }),
        catalogRow({
          slug: 'wan-v2.7-t2v',
          name: 'Wan 2.7',
          href: '/models/wan-v2.7-t2v',
          date5: '2026-04-03',
          provider: 0,
        }),
        catalogRow({
          slug: 'wan-v2.7-v2v',
          name: 'Wan 2.7',
          href: '/models/wan-v2.7-v2v',
          date5: '2026-04-03',
          provider: 0,
        }),
        catalogRow({
          slug: 'wan-v2.7-ref',
          name: 'Wan 2.7',
          href: '/models/wan-v2.7-ref',
          date5: '2026-04-03',
          provider: 0,
        }),
      ],
    ),
  ])
  const result = await enrichMetadata(
    {
      text_to_image: [
        makeRow({ slug: 'wan-2-7', name: 'Wan 2.7', creator: 'Alibaba' }),
      ],
      image_edit: [
        makeRow({ slug: 'wan-2-7', name: 'Wan 2.7', creator: 'Alibaba' }),
      ],
      text_to_video: [
        makeRow({ slug: 'wan-2-7', name: 'Wan 2.7', creator: 'Alibaba' }),
      ],
    },
    { day: '2026-12-17', fetcher: async () => makeResponse(html) },
  )
  assert.deepEqual(result.warnings, [])
  assert.equal(result.boards.text_to_image[0].releaseDate, '2026-04-01')
  assert.equal(
    result.boards.text_to_image[0].releaseUrl,
    'https://intelligence.ai/models/wan-v2.7-t2i',
  )
  assert.equal(result.boards.image_edit[0].releaseDate, '2026-04-01')
  assert.equal(
    result.boards.image_edit[0].releaseUrl,
    'https://intelligence.ai/models/wan-v2.7-edit',
  )
  assert.equal(result.boards.text_to_video[0].releaseDate, '2026-04-03')
  assert.equal(
    result.boards.text_to_video[0].releaseUrl,
    'https://intelligence.ai/models/wan-v2.7-t2v',
  )
})

test('同类模态目录日期冲突时仍告警留空', async () => {
  const html = flightHtml([
    catalogText(
      [{ providerKey: 'alibaba', providerDisplayName: 'Alibaba' }],
      [
        catalogRow({
          slug: 'wan-v2.7-t2i',
          name: 'Wan 2.7',
          href: '/models/wan-v2.7-t2i',
          date5: '2026-04-01',
          provider: 0,
        }),
        catalogRow({
          slug: 'wan-v2.7-edit',
          name: 'Wan 2.7',
          href: '/models/wan-v2.7-edit',
          date5: '2026-05-02',
          provider: 0,
        }),
      ],
    ),
  ])
  const result = await enrichMetadata(
    {
      text_to_image: [
        makeRow({ slug: 'wan-2-7', name: 'Wan 2.7', creator: 'Alibaba' }),
      ],
    },
    { day: '2026-12-17', fetcher: async () => makeResponse(html) },
  )
  assert.equal(result.boards.text_to_image[0].releaseDate, '')
  assert.equal(result.boards.text_to_image[0].releaseUrl, '')
  assert.ok(result.warnings.some((item) => item.includes('日期冲突')))
})

test('详情日期解析只接受明确日期字段，忽略占位文本', () => {
  assert.equal(
    extractReleaseDateFromDetail(
      '<script type="application/ld+json">{"releaseDate":"Released","datePublished":"2026-02-03"}</script>',
    ),
    '2026-02-03',
  )
  assert.equal(
    extractReleaseDateFromDetail(
      '<script>self.__next_f.push([1,"{\\"releaseDate\\":\\"2026-03-04\\"}"])</script>',
    ),
    '2026-03-04',
  )
  assert.equal(
    extractReleaseDateFromDetail('<div>Model Release date: December 31st, 2026</div>'),
    '2026-12-31',
  )
  assert.equal(extractReleaseDateFromDetail('<div>Model Release date: February 30th, 2026</div>'), '')
  assert.equal(extractReleaseDateFromDetail('<div>Updated 2026-02-03</div>'), '')
})
