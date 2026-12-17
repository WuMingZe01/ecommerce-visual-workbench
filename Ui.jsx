import React from 'react'
import { deltaTone, formatDelta, priceTags, safeHttpsUrl } from './view.mjs'

/** 仅渲染 https 外链；缺失或不安全时显示 fallback（默认「—」；传 null 时隐藏），新窗口打开并阻断 opener。 */
export function SafeLink({ href, children, className = '', title, fallback = '—', suffix = ' ↗' }) {
  const url = safeHttpsUrl(href)
  if (!url) {
    if (fallback === null) return null
    return <span className="vwb-muted">{fallback}</span>
  }
  return (
    <a
      className={`vwb-ext-link ${className}`.trim()}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      title={title || url}
    >
      {children}
      {suffix}
    </a>
  )
}

/** 价格旁的小标记：明确区分第三方渠道报价与起步价，避免把渠道价当官网价。 */
export function PriceTags({ price }) {
  const tags = priceTags(price)
  if (!tags.length) return null
  return (
    <span className="vwb-price-tags">
      {tags.map((tag) => (
        <span key={tag.key} className={`vwb-price-tag is-${tag.key}`} title={tag.title}>
          {tag.label}
        </span>
      ))}
    </span>
  )
}

export function RegionBadge({ region }) {
  const value = region === '国产' || region === '海外' ? region : '未知'
  const tone = value === '国产' ? 'cn' : value === '海外' ? 'global' : 'unknown'
  return <span className={`vwb-region is-${tone}`}>{value}</span>
}

export function DeltaText({ change }) {
  const tone = deltaTone(change)
  return (
    <span className={`vwb-delta is-${tone}`} title={tone === 'up' ? '较上一榜期名次上升' : tone === 'down' ? '较上一榜期名次下降' : tone === 'flat' ? '名次持平' : '暂无变化数据'}>
      {formatDelta(change)}
    </span>
  )
}
