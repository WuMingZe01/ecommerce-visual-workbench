import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BRAND_COLORS,
  BRAND_LOGO_MONO,
  BRAND_LOGOS,
  brandColorOf,
  normalizeBrandName,
  resolveBrand
} from './brands/brands.mjs'

// 视觉榜真实厂商覆盖：27 个可匹配旧版本地标识，8 个使用确定性首字母头像。
const REAL_VENDORS = [
  'Alibaba',
  'Black Forest Labs',
  'Google',
  'Microsoft AI',
  'ByteDance Seed',
  'Fal',
  'OpenAI',
  'KlingAI',
  'SpaceXAI',
  'Pruna AI',
  'Lightricks',
  'MiniMax',
  'Ideogram',
  'PixVerse',
  'Krea',
  'HiDream',
  'Vidu',
  'Meta',
  'Luma Labs',
  'Sand.ai',
  'Alibaba-ATH',
  'Video Rebirth',
  'Sapiens AI',
  'Recraft',
  'NVIDIA',
  'Tencent',
  'Bria',
  'Apple',
  'Utopai Studios',
  'Creatify',
  'HeyGen',
  'Skywork AI',
  'Pika Art',
  'InclusionAI',
  'Canva'
]

const FALLBACK_VENDORS = new Set([
  'HiDream',
  'Sand.ai',
  'Video Rebirth',
  'Sapiens AI',
  'Utopai Studios',
  'Creatify',
  'InclusionAI',
  'Canva'
])

const MONO_KEYS = new Set([
  'apple',
  'flux',
  'grok',
  'ideogram',
  'krea',
  'lightricks',
  'openai',
  'pika',
  'recraft'
])

function pngBytes(dataUri) {
  assert.match(dataUri, /^data:image\/png;base64,/)
  const bytes = Buffer.from(dataUri.slice('data:image/png;base64,'.length), 'base64')
  assert.ok(bytes.length > 8, 'PNG 数据不应为空')
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
}

function luminance(hex) {
  const channels = hex
    .slice(1)
    .match(/../g)
    .map((part) => Number.parseInt(part, 16) / 255)
    .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

function contrastOnDark(hex) {
  const dark = luminance('#131417')
  const color = luminance(hex)
  return (Math.max(dark, color) + 0.05) / (Math.min(dark, color) + 0.05)
}

test('视觉榜真实厂商：27 个可渲染本地标识，8 个回退首字母头像', () => {
  let logoCount = 0
  let fallbackCount = 0
  for (const vendor of REAL_VENDORS) {
    const brand = resolveBrand(vendor)
    if (FALLBACK_VENDORS.has(vendor)) {
      fallbackCount += 1
      assert.equal(brand.fallback, true, `${vendor} 应为回退头像`)
      assert.equal(brand.logo, '')
      assert.equal(brand.mono, false)
      assert.match(brand.initials, /^[A-Z]{1,2}$/)
      assert.ok(brand.key && brand.key !== 'unknown')
    } else {
      logoCount += 1
      assert.equal(brand.fallback, false, `${vendor} 应匹配本地标识`)
      assert.ok(brand.logo, `${vendor} 必须有本地 PNG data URI`)
      pngBytes(brand.logo)
      assert.ok(Object.prototype.hasOwnProperty.call(BRAND_LOGOS, brand.key))
      assert.equal(brand.mono, MONO_KEYS.has(brand.key), `${vendor} 单色标记应与标识一致`)
    }
    assert.match(brand.color, /^#[0-9a-f]{6}$/i)
    assert.ok(contrastOnDark(brand.color) >= 4, `${vendor} 品牌色在深色背景应可见`)
  }
  assert.equal(logoCount, 27)
  assert.equal(fallbackCount, 8)
  assert.deepEqual([...BRAND_LOGO_MONO].sort(), [...MONO_KEYS].sort())
})

test('关键厂商别名与 creator 优先，避免 Fal 的 FLUX 误配到 Black Forest Labs', () => {
  const fal = resolveBrand('Fal', 'FLUX.1 [dev]')
  assert.equal(fal.key, 'fal-color')
  assert.equal(fal.fallback, false)
  assert.equal(fal.mono, false)
  assert.notEqual(fal.key, 'flux')
  assert.equal(fal.color, '#c084fc')

  assert.equal(resolveBrand('OpenAI', 'FLUX.1').key, 'openai')
  assert.equal(resolveBrand('Black Forest Labs', 'Some Model').key, 'flux')
  assert.equal(resolveBrand('Black Forest Labs', 'Some Model').mono, true)
  assert.equal(resolveBrand('Alibaba-ATH').key, 'alibaba-color')
  assert.equal(resolveBrand('SpaceXAI').key, 'grok')
  assert.equal(resolveBrand('SpaceXAI').mono, true)
  assert.equal(resolveBrand('Luma Labs').key, 'luma-color')
  assert.equal(resolveBrand('Pika Art').key, 'pika')
  assert.equal(resolveBrand('Pika Art').mono, true)
  assert.equal(resolveBrand('ByteDance Seed').key, 'bytedance-color')
  assert.equal(resolveBrand('Microsoft AI').key, 'microsoft-color')
  assert.equal(resolveBrand('KlingAI').key, 'kling-color')
  assert.equal(resolveBrand('Pruna AI').key, 'prunaai-color')
  assert.equal(resolveBrand('Skywork AI').key, 'skywork-color')
  assert.equal(resolveBrand('Alibaba-ATH').logo, resolveBrand('Alibaba').logo)
})

test('空值与未知厂商：稳定回退，不因模型名误配其它厂商', () => {
  for (const empty of [undefined, null, '', '   ', {}, { creator: '', model: '' }]) {
    const brand = resolveBrand(empty)
    assert.equal(brand.fallback, true)
    assert.equal(brand.key, 'unknown')
    assert.equal(brand.logo, '')
    assert.equal(brand.initials, '?')
    assert.equal(brand.color, '#8b93a1')
  }

  // 仅在 creator 缺失时才尝试模型名规则
  assert.equal(resolveBrand('', 'FLUX.1 [dev]').key, 'flux')
  assert.equal(resolveBrand({ model: 'FLUX.1 [dev]' }).key, 'flux')
  const unknownWithFluxName = resolveBrand('Canva', 'FLUX.1 [dev]')
  assert.equal(unknownWithFluxName.fallback, true)
  assert.equal(unknownWithFluxName.key, 'canva')
  assert.notEqual(unknownWithFluxName.key, 'flux')
  const arbitrary = resolveBrand('Acme Studio', 'FLUX.1')
  assert.equal(arbitrary.fallback, true)
  assert.equal(arbitrary.key, 'unknown')
  assert.equal(arbitrary.initials, 'AS')
})

test('品牌色与标识按厂商名稳定，未知厂商哈希色可复现', () => {
  for (const vendor of ['OpenAI', 'Fal', 'Black Forest Labs', 'Canva', 'HiDream']) {
    const a = resolveBrand(vendor)
    const b = resolveBrand(`  ${vendor.toLowerCase()}  `)
    assert.equal(a.color, b.color)
    assert.equal(a.key, b.key)
    assert.equal(a.logo, b.logo)
    assert.equal(a.initials, b.initials)
    assert.equal(brandColorOf(vendor), a.color)
  }
  assert.equal(normalizeBrandName('  Alibaba-ATH  '), 'alibabaath')
  const first = brandColorOf('Acme Studio')
  assert.equal(first, brandColorOf('acme   studio'))
  assert.equal(first, brandColorOf('ACME STUDIO'))
  assert.match(first, /^#[0-9a-f]{6}$/i)
  assert.ok(contrastOnDark(first) >= 4)
  assert.equal(resolveBrand({ creator: 'Fal', model: 'FLUX.1' }).key, 'fal-color')
  for (const color of Object.values(BRAND_COLORS)) {
    assert.match(color, /^#[0-9a-f]{6}$/i)
    assert.ok(contrastOnDark(color) >= 4, `${color} 在深色背景应清晰可见`)
  }
})
