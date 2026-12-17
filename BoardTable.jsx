import React from 'react'
import {
  BOARD_META,
  COMPARE_MAX,
  SORT_LABELS,
  formatCi,
  formatCiRange,
  formatElo,
  formatPrice,
  formatReleaseDate,
  formatStamp,
  formatUsd,
  formatUsdPrice,
  priceTags,
  rowPriceText,
  rowUsdText
} from './view.mjs'
import { DeltaText, PriceTags, RegionBadge, SafeLink } from './Ui.jsx'
import BrandLogo from './BrandLogo.jsx'
import { brandColorOf } from './brands/brands.mjs'

const COLUMN_COUNT = 11

function domSafeId(value) {
  return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '_')
}

/** Elo 细条宽度：相对整榜最高 Elo 的真实百分比（0–100）。 */
export function eloMeterPercent(elo, maxElo) {
  const value = Number(elo)
  const max = Number(maxElo)
  if (!Number.isFinite(value) || !Number.isFinite(max) || value <= 0 || max <= 0) return 0
  return Math.max(0, Math.min(100, (value / max) * 100))
}

function eloMeterWidth(row, eloMax) {
  return `${eloMeterPercent(row && row.elo, eloMax).toFixed(2)}%`
}

function rowBrandColor(row) {
  return brandColorOf(row && row.creator, row && row.name)
}

function SortHeader({ column, label, sortKey, sortDir, onSort, extraClass = '' }) {
  const active = sortKey === column
  const ariaSort = active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
  return (
    <th scope="col" aria-sort={ariaSort} className={`vwb-th ${extraClass}`.trim()}>
      <button
        type="button"
        className={`vwb-sort-btn${active ? ' is-active' : ''}`}
        onClick={() => onSort(column)}
        title={`按${SORT_LABELS[column] || label}排序`}
      >
        <span>{label}</span>
        <span className="vwb-sort-mark" aria-hidden="true">
          {active ? (sortDir === 'asc' ? '▲' : '▼') : '↕'}
        </span>
      </button>
    </th>
  )
}

function RowDetail({ row, boardKey }) {
  const price = row.price
  return (
    <div className="vwb-detail-grid">
      <div className="vwb-detail-item">
        <span className="vwb-detail-k">置信区间</span>
        <span className="vwb-detail-v">
          {row.ci !== null ? formatCiRange(row.elo, row.ci) : `暂无（仅 Elo ${formatElo(row.elo)}）`}
        </span>
      </div>
      <div className="vwb-detail-item">
        <span className="vwb-detail-k">人民币单价</span>
        <span className="vwb-detail-v">{price && price.cny !== null ? formatPrice(price, boardKey) : '—'}</span>
      </div>
      <div className="vwb-detail-item">
        <span className="vwb-detail-k">原币价格</span>
        <span className="vwb-detail-v">
          {price && price.usd !== null ? `${formatUsd(price.usd)}（${formatUsdPrice(price, boardKey)}）` : '—'}
        </span>
      </div>
      <div className="vwb-detail-item">
        <span className="vwb-detail-k">价格条件</span>
        <span className="vwb-detail-v">
          {price && price.spec ? price.spec : '—'}
          {price && priceTags(price).some((tag) => tag.key === 'from') ? (
            <span className="vwb-price-tag is-from" title="起步价，实际费用随规格或用量变化">
              起
            </span>
          ) : null}
        </span>
      </div>
      <div className="vwb-detail-item">
        <span className="vwb-detail-k">渠道</span>
        <span className="vwb-detail-v">
          {price && price.provider ? (
            <>
              {price.provider}
              <span className={`vwb-badge ${price.official ? 'is-good' : 'is-warn'}`}>
                {price.official ? '官方价' : '第三方报价'}
              </span>
            </>
          ) : (
            '—'
          )}
        </span>
      </div>
      <div className="vwb-detail-item">
        <span className="vwb-detail-k">价格来源</span>
        <span className="vwb-detail-v">
          {price && price.sourceUrl ? (
            <SafeLink href={price.sourceUrl} className="vwb-inline-link">
              查看来源
            </SafeLink>
          ) : (
            '—'
          )}
        </span>
      </div>
      <div className="vwb-detail-item">
        <span className="vwb-detail-k">价格更新时间</span>
        <span className="vwb-detail-v">{price && price.checkedAt ? formatStamp(price.checkedAt) : '—'}</span>
      </div>
      <div className="vwb-detail-item">
        <span className="vwb-detail-k">发布日期</span>
        <span className="vwb-detail-v">
          {formatReleaseDate(row.releaseDate)}
          {row.releaseUrl ? (
            <>
              {' '}
              <SafeLink href={row.releaseUrl} className="vwb-inline-link">
                发布页
              </SafeLink>
            </>
          ) : null}
        </span>
      </div>
      <div className="vwb-detail-item">
        <span className="vwb-detail-k">官网</span>
        <span className="vwb-detail-v">
          <SafeLink href={row.officialUrl} className="vwb-inline-link">
            打开官网
          </SafeLink>
        </span>
      </div>
      <div className="vwb-detail-item">
        <span className="vwb-detail-k">模型 ID</span>
        <span className="vwb-detail-v">
          <code className="vwb-code">{row.id}</code>
        </span>
      </div>
      <div className="vwb-detail-item">
        <span className="vwb-detail-k">数据来源</span>
        <span className="vwb-detail-v">Artificial Analysis · {BOARD_META[boardKey]?.label || boardKey}</span>
      </div>
    </div>
  )
}

/**
 * 榜单表格：可排序表头、跨页同榜对比勾选、官网外链、行内详情展开。
 * rows 仅当前页；compareIds 为整榜勾选（不随分页变化）。
 */
export default function BoardTable({
  boardKey,
  rows,
  sortKey,
  sortDir,
  onSort,
  compareIds,
  onToggleCompare,
  detailId,
  onToggleDetail,
  eloMax = 0
}) {
  let fullBoardMax = Number(eloMax)
  if (!Number.isFinite(fullBoardMax) || fullBoardMax <= 0) {
    fullBoardMax = 0
    for (const item of rows) {
      const value = Number(item && item.elo)
      if (Number.isFinite(value) && value > fullBoardMax) fullBoardMax = value
    }
  }
  return (
    <div className="vwb-table-wrap">
      <table className="vwb-table vwb-board-table">
        <caption className="vwb-sr-only">
          {BOARD_META[boardKey]?.label || boardKey}模型榜单，共 {rows.length} 条当前页记录
        </caption>
        <thead>
          <tr>
            <th scope="col" className="vwb-th vwb-th-check">
              <span className="vwb-sr-only">同榜对比</span>
              <span aria-hidden="true" title="勾选 2–4 款进行同榜对比">
                对比
              </span>
            </th>
            <SortHeader column="rank" label="排名" sortKey={sortKey} sortDir={sortDir} onSort={onSort} extraClass="vwb-col-rank" />
            <SortHeader column="change" label="变化" sortKey={sortKey} sortDir={sortDir} onSort={onSort} extraClass="vwb-col-change" />
            <SortHeader column="name" label="模型" sortKey={sortKey} sortDir={sortDir} onSort={onSort} extraClass="vwb-col-model" />
            <SortHeader column="creator" label="厂商" sortKey={sortKey} sortDir={sortDir} onSort={onSort} extraClass="vwb-col-creator" />
            <SortHeader column="region" label="地区" sortKey={sortKey} sortDir={sortDir} onSort={onSort} extraClass="vwb-col-region" />
            <SortHeader column="elo" label="Elo" sortKey={sortKey} sortDir={sortDir} onSort={onSort} extraClass="vwb-col-elo" />
            <SortHeader column="price" label="人民币价格" sortKey={sortKey} sortDir={sortDir} onSort={onSort} extraClass="vwb-col-price" />
            <SortHeader column="releaseDate" label="发布日期" sortKey={sortKey} sortDir={sortDir} onSort={onSort} extraClass="vwb-col-date" />
            <th scope="col" className="vwb-th vwb-col-official">
              官网
            </th>
            <th scope="col" className="vwb-th vwb-col-detail">
              详情
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const checked = compareIds.includes(row.id)
            const compareFull = !checked && compareIds.length >= COMPARE_MAX
            const expanded = detailId === row.id
            const detailDomId = `vwb-detail-${domSafeId(row.id)}`
            const priceText = rowPriceText(row, boardKey)
            const priceTitle =
              row.price && row.price.cny !== null
                ? [
                    `人民币 ${formatPrice(row.price, boardKey)}`,
                    row.price.usd !== null ? `原币 ${formatUsd(row.price.usd)}` : '',
                    row.price.provider ? `渠道 ${row.price.provider}${row.price.official ? '（官方价）' : '（第三方报价）'}` : '',
                    row.price.spec || ''
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : ''
            return (
              <React.Fragment key={row.id}>
                <tr
                  className={`${checked ? 'is-selected' : ''}${expanded ? ' is-expanded' : ''}`.trim()}
                  data-model-id={row.id}
                  style={{ '--vwb-brand-color': rowBrandColor(row) }}
                >
                  <td className="vwb-td vwb-td-check">
                    <input
                      type="checkbox"
                      className="vwb-checkbox"
                      checked={checked}
                      disabled={compareFull}
                      onChange={() => onToggleCompare(row)}
                      aria-label={`选择 ${row.name} 加入同榜对比`}
                      title={
                        checked
                          ? '取消同榜对比'
                          : compareFull
                            ? `同榜对比最多 ${COMPARE_MAX} 款`
                            : '加入同榜对比（2–4 款）'
                      }
                    />
                  </td>
                  <td className="vwb-td vwb-td-rank">
                    {row.rank ? <span className="vwb-rank">#{row.rank}</span> : <span className="vwb-muted">—</span>}
                  </td>
                  <td className="vwb-td vwb-td-change">
                    <DeltaText change={row.change} />
                  </td>
                  <td className="vwb-td vwb-td-model">
                    <div className="vwb-model-cell">
                      <BrandLogo creator={row.creator} model={row.name} />
                      <strong className="vwb-model-name" title={row.name}>
                        {row.name}
                      </strong>
                      {row.isNew ? (
                        <span className="vwb-new" title="本期新上榜">
                          新
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="vwb-td vwb-td-creator" title={row.creator || '厂商未知'}>
                    <span className="vwb-vendor-dot" aria-hidden="true" />
                    {row.creator || <span className="vwb-muted">—</span>}
                  </td>
                  <td className="vwb-td vwb-td-region">
                    <RegionBadge region={row.region} />
                  </td>
                  <td className="vwb-td vwb-td-elo">
                    <span className="vwb-elo-value">
                      <strong>{formatElo(row.elo)}</strong>
                      {row.ci !== null ? <span className="vwb-ci"> ± {formatElo(row.ci)}</span> : null}
                    </span>
                    <span className="vwb-elo-meter" aria-hidden="true">
                      <i style={{ width: eloMeterWidth(row, fullBoardMax) }} />
                    </span>
                  </td>
                  <td className="vwb-td vwb-td-price" title={priceTitle || '暂无人民币价格'}>
                    {priceText === '—' ? (
                      <span className="vwb-muted">—</span>
                    ) : (
                      <span className="vwb-price-cell">
                        <span className="vwb-price-value">{priceText}</span>
                        <PriceTags price={row.price} />
                      </span>
                    )}
                  </td>
                  <td className="vwb-td vwb-td-date">{row.releaseDate ? row.releaseDate : <span className="vwb-muted">—</span>}</td>
                  <td className="vwb-td vwb-td-official">
                    <SafeLink
                      href={row.officialUrl}
                      className="vwb-link-btn is-small"
                      title={`打开 ${row.name} 官网`}
                      fallback={null}
                    >
                      官网
                    </SafeLink>
                  </td>
                  <td className="vwb-td vwb-td-detail">
                    <button
                      type="button"
                      className={`vwb-btn is-quiet is-small${expanded ? ' is-on' : ''}`}
                      aria-expanded={expanded}
                      aria-controls={detailDomId}
                      onClick={() => onToggleDetail(row.id)}
                    >
                      {expanded ? '收起' : '详情'}
                    </button>
                  </td>
                </tr>
                {expanded ? (
                  <tr className="vwb-detail-row" id={detailDomId}>
                    <td colSpan={COLUMN_COUNT}>
                      <RowDetail row={row} boardKey={boardKey} />
                    </td>
                  </tr>
                ) : null}
              </React.Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/**
 * 同榜对比面板：勾选 1 款给出提示，2–4 款展示并列指标卡片；可逐个移除或清空。
 */
export function ComparePanel({ boardKey, compareIds, compareRows, hint, onRemove, onClear, onOpenDetail, eloMax = 0 }) {
  if (!compareIds.length) return null
  let fullBoardMax = Number(eloMax)
  if (!Number.isFinite(fullBoardMax) || fullBoardMax <= 0) {
    fullBoardMax = 0
    for (const item of compareRows) {
      const value = Number(item && item.elo)
      if (Number.isFinite(value) && value > fullBoardMax) fullBoardMax = value
    }
  }
  return (
    <section className="vwb-compare" aria-label="同榜对比" data-testid="vwb-compare">
      <div className="vwb-compare-head">
        <div>
          <h3>
            同榜对比 <span className="vwb-count">已选 {compareIds.length} / {COMPARE_MAX}</span>
          </h3>
          <p className="vwb-compare-hint" role="status">
            {hint || '跨页勾选 2–4 款模型即可对比；筛选和翻页不会清空已选模型。'}
          </p>
        </div>
        <button type="button" className="vwb-btn" onClick={onClear}>
          清空对比
        </button>
      </div>
      {compareRows.length >= 2 ? (
        <div className="vwb-compare-grid">
          {compareRows.map((row) => (
            <article
              className="vwb-compare-card"
              key={row.id}
              data-testid="vwb-compare-card"
              style={{ '--vwb-brand-color': rowBrandColor(row) }}
            >
              <header className="vwb-compare-card-head">
                <div className="vwb-compare-title">
                  <BrandLogo creator={row.creator} model={row.name} />
                  <strong title={row.name}>{row.name}</strong>
                  <span className="vwb-muted">
                    <span className="vwb-vendor-dot" aria-hidden="true" />
                    {row.creator || '厂商未知'}
                  </span>
                </div>
                <button
                  type="button"
                  className="vwb-icon-btn"
                  onClick={() => onRemove(row.id)}
                  aria-label={`从对比移除 ${row.name}`}
                  title="移除"
                >
                  ✕
                </button>
              </header>
              <dl className="vwb-compare-metrics">
                <div>
                  <dt>排名</dt>
                  <dd>
                    {row.rank ? `#${row.rank}` : '—'} {row.isNew ? <span className="vwb-new">新</span> : null}
                  </dd>
                </div>
                <div>
                  <dt>变化</dt>
                  <dd>
                    <DeltaText change={row.change} />
                  </dd>
                </div>
                <div>
                  <dt>Elo</dt>
                  <dd>
                    <span className="vwb-elo-value">
                      <strong>{formatElo(row.elo)}</strong>
                    </span>
                    <span className="vwb-elo-meter" aria-hidden="true">
                      <i style={{ width: eloMeterWidth(row, fullBoardMax) }} />
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>置信区间</dt>
                  <dd>{row.ci !== null ? formatCi(row.ci) : '暂无'}</dd>
                </div>
                <div>
                  <dt>人民币单价</dt>
                  <dd>
                    <span className="vwb-price-cell">
                      <span className="vwb-price-value">{rowPriceText(row, boardKey)}</span>
                      <PriceTags price={row.price} />
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>原币单价</dt>
                  <dd>{rowUsdText(row, boardKey)}</dd>
                </div>
                <div>
                  <dt>地区</dt>
                  <dd>
                    <RegionBadge region={row.region} />
                  </dd>
                </div>
                <div>
                  <dt>发布日期</dt>
                  <dd>{formatReleaseDate(row.releaseDate)}</dd>
                </div>
                <div>
                  <dt>官网</dt>
                  <dd>
                    <SafeLink href={row.officialUrl} className="vwb-link-btn is-small">
                      官网
                    </SafeLink>
                  </dd>
                </div>
              </dl>
              <footer className="vwb-compare-card-foot">
                <button type="button" className="vwb-btn is-quiet is-small" onClick={() => onOpenDetail(row)}>
                  在榜单中查看详情
                </button>
              </footer>
            </article>
          ))}
        </div>
      ) : null}
    </section>
  )
}
