import React from 'react'
import { resolveBrand } from './brands/brands.mjs'

/**
 * 品牌标识：优先按厂商 creator 匹配本地 PNG data URI；
 * 单色黑色标识附加 is-mono 由外部样式放到白底小圆角方块；
 * 无匹配标识时渲染与确定性品牌色搭配的首字母头像（is-fallback）。
 */
export default function BrandLogo({ entry, creator, model, name, className = '' }) {
  const source =
    entry && typeof entry === 'object'
      ? {
          creator: creator ?? entry.creator,
          model: model ?? name ?? entry.model ?? entry.name
        }
      : { creator: creator ?? (typeof entry === 'string' ? entry : ''), model: model ?? name }
  const brand = resolveBrand(source.creator, source.model)
  const extra = typeof className === 'string' && className.trim() ? ` ${className.trim()}` : ''

  if (brand.fallback) {
    return (
      <span
        className={`vwb-brand-logo is-fallback${extra}`}
        data-brand={brand.key || 'unknown'}
        aria-hidden="true"
      >
        {brand.initials}
      </span>
    )
  }

  return (
    <span
      className={`vwb-brand-logo${brand.mono ? ' is-mono' : ''}${extra}`}
      data-brand={brand.key}
      aria-hidden="true"
    >
      <img src={brand.logo} alt="" draggable={false} />
    </span>
  )
}
