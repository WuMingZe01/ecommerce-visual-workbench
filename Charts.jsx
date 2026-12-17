import React from 'react'
import {
  BOARD_META,
  QUADRANT_SHORT,
  SCATTER_VIEW,
  TREND_METRICS,
  TREND_MAX,
  buildScatterModel,
  buildTopBars,
  buildTrendModel,
  compareRankThenElo,
  formatCny,
  formatDayShort,
  formatElo,
  formatTrendValue,
  splitTrendSegments,
  trendLabelIndexes,
  trendMetricLabel
} from './view.mjs'
import { RegionBadge } from './Ui.jsx'

const REGION_TONE = { 国产: 'cn', 海外: 'global', 未知: 'unknown' }

function regionTone(region) {
  return REGION_TONE[region] || 'unknown'
}

// ───────────────────────────── Top20 评分排名条形图 ─────────────────────────────

function TopBarsChart({ rows, onSelectRow }) {
  const model = React.useMemo(() => buildTopBars(rows), [rows])
  if (!model.items.length) {
    return <div className="vwb-chart-empty">当前筛选下暂无可用于评分排名的模型（需包含 Elo）。</div>
  }
  return (
    <div className="vwb-bars" role="list" aria-label="筛选后 Top20 评分排名条形图">
      {model.items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="listitem"
          className="vwb-bar-row"
          title={`${item.name} · ${item.creator || '厂商未知'} · 第 ${item.rank ?? item.order} 名 · Elo ${formatElo(item.elo)}（点击查看详情）`}
          onClick={() => onSelectRow(item.id)}
        >
          <span className="vwb-bar-order">#{item.rank ?? item.order}</span>
          <span className="vwb-bar-name">
            <span className="vwb-bar-name-text">{item.name}</span>
            <i className={`vwb-region-dot is-${regionTone(item.region)}`} aria-hidden="true" />
          </span>
          <span className="vwb-bar-track" aria-hidden="true">
            <i className={`is-${regionTone(item.region)}`} style={{ width: `${item.widthPct}%` }} />
          </span>
          <span className="vwb-bar-value">{formatElo(item.elo)}</span>
        </button>
      ))}
      <p className="vwb-chart-note">
        筛选后按原榜名次取前 {model.items.length} 名 · 条长按 Elo 区间 {formatElo(model.min)}–{formatElo(model.max)} 线性映射
      </p>
    </div>
  )
}

// ───────────────────────────── 费用 × Elo 象限散点图 ─────────────────────────────

const SCATTER_W = SCATTER_VIEW.width
const SCATTER_H = SCATTER_VIEW.height
const SCATTER_PAD = SCATTER_VIEW.pad

function ScatterChart({ rows, boardKey, onSelectRow }) {
  const model = React.useMemo(() => buildScatterModel(rows, boardKey), [rows, boardKey])
  const [activeId, setActiveId] = React.useState('')
  const [showAllLabels, setShowAllLabels] = React.useState(false)

  const plotW = SCATTER_W - SCATTER_PAD.left - SCATTER_PAD.right
  const plotH = SCATTER_H - SCATTER_PAD.top - SCATTER_PAD.bottom
  const xFor = (nx) => SCATTER_PAD.left + nx * plotW
  const yFor = (ny) => SCATTER_PAD.top + (1 - ny) * plotH
  const unitHint = (BOARD_META[boardKey] && BOARD_META[boardKey].unit) || '张'

  if (!model.points.length) {
    return (
      <div className="vwb-chart-empty">
        暂无可绘制散点：前 {model.candidateCount} 款候选中有 {model.missingPrice} 款缺少人民币价格
        {model.missingElo > 0 ? `、${model.missingElo} 款缺少 Elo` : ''}。
      </div>
    )
  }

  const active = activeId ? model.points.find((point) => point.id === activeId) || null : null
  const labelIds = new Set(showAllLabels ? model.points.map((point) => point.id) : model.labels.map((item) => item.id))
  if (active) labelIds.add(active.id)
  const medX = xFor(model.median.nx)
  const medY = yFor(model.median.ny)
  const unit = model.points[0].unit || unitHint
  const tipLeft = active ? ((xFor(active.nx) / SCATTER_W) * 100).toFixed(2) : '0'
  const tipTop = active ? ((yFor(active.ny) / SCATTER_H) * 100).toFixed(2) : '0'
  const tipClass = active && active.nx > 0.78 ? ' is-right' : active && active.nx < 0.22 ? ' is-left' : ''

  const handleEnter = (id) => setActiveId(id)
  const handleLeave = (id) => setActiveId((prev) => (prev === id ? '' : prev))

  return (
    <div>
      <div className="vwb-scatter-wrap">
        <svg
          viewBox={`0 0 ${SCATTER_W} ${SCATTER_H}`}
          className="vwb-scatter-svg"
          role="img"
          aria-label="费用与 Elo 象限散点图，仅包含有人民币价格的模型"
        >
          {/* 四象限底色与名称 */}
          <rect className="vwb-quad is-value" x={SCATTER_PAD.left} y={SCATTER_PAD.top} width={Math.max(0, medX - SCATTER_PAD.left)} height={Math.max(0, medY - SCATTER_PAD.top)} />
          <rect className="vwb-quad is-flagship" x={medX} y={SCATTER_PAD.top} width={Math.max(0, SCATTER_PAD.left + plotW - medX)} height={Math.max(0, medY - SCATTER_PAD.top)} />
          <rect className="vwb-quad is-budget" x={SCATTER_PAD.left} y={medY} width={Math.max(0, medX - SCATTER_PAD.left)} height={Math.max(0, SCATTER_PAD.top + plotH - medY)} />
          <rect className="vwb-quad is-overpriced" x={medX} y={medY} width={Math.max(0, SCATTER_PAD.left + plotW - medX)} height={Math.max(0, SCATTER_PAD.top + plotH - medY)} />

          <text className="vwb-quad-label" x={SCATTER_PAD.left + 8} y={SCATTER_PAD.top + 15} textAnchor="start">
            {QUADRANT_SHORT.value}
          </text>
          <text className="vwb-quad-label" x={SCATTER_PAD.left + plotW - 8} y={SCATTER_PAD.top + 15} textAnchor="end">
            {QUADRANT_SHORT.flagship}
          </text>
          <text className="vwb-quad-label" x={SCATTER_PAD.left + 8} y={SCATTER_PAD.top + plotH - 7} textAnchor="start">
            {QUADRANT_SHORT.budget}
          </text>
          <text className="vwb-quad-label" x={SCATTER_PAD.left + plotW - 8} y={SCATTER_PAD.top + plotH - 7} textAnchor="end">
            {QUADRANT_SHORT.overpriced}
          </text>

          {/* 中位数分界 */}
          <line className="vwb-median-line" x1={medX} x2={medX} y1={SCATTER_PAD.top} y2={SCATTER_PAD.top + plotH} />
          <line className="vwb-median-line" x1={SCATTER_PAD.left} x2={SCATTER_PAD.left + plotW} y1={medY} y2={medY} />

          {/* 坐标轴与刻度 */}
          <line className="vwb-axis-line" x1={SCATTER_PAD.left} x2={SCATTER_PAD.left + plotW} y1={SCATTER_PAD.top + plotH} y2={SCATTER_PAD.top + plotH} />
          <line className="vwb-axis-line" x1={SCATTER_PAD.left} x2={SCATTER_PAD.left} y1={SCATTER_PAD.top} y2={SCATTER_PAD.top + plotH} />
          {model.axes.x.ticks.map((tick, index) => {
            const x = xFor(tick.pos)
            return (
              <g key={`xtick-${index}`}>
                <line className="vwb-grid-line" x1={x} x2={x} y1={SCATTER_PAD.top} y2={SCATTER_PAD.top + plotH} />
                <line className="vwb-tick-line" x1={x} x2={x} y1={SCATTER_PAD.top + plotH} y2={SCATTER_PAD.top + plotH + 4} />
                <text className="vwb-axis-tick" x={x} y={SCATTER_PAD.top + plotH + 17} textAnchor="middle">
                  {formatCny(tick.value)}
                </text>
              </g>
            )
          })}
          {model.axes.y.ticks.map((tick, index) => {
            const y = yFor(tick.pos)
            return (
              <g key={`ytick-${index}`}>
                <line className="vwb-grid-line" x1={SCATTER_PAD.left} x2={SCATTER_PAD.left + plotW} y1={y} y2={y} />
                <line className="vwb-tick-line" x1={SCATTER_PAD.left - 4} x2={SCATTER_PAD.left} y1={y} y2={y} />
                <text className="vwb-axis-tick" x={SCATTER_PAD.left - 8} y={y + 3.5} textAnchor="end">
                  {formatElo(tick.value)}
                </text>
              </g>
            )
          })}
          <text className="vwb-axis-title" x={SCATTER_PAD.left + plotW / 2} y={SCATTER_H - 8} textAnchor="middle">
            人民币费用（¥/{unit}，{model.axes.x.scale === 'log' ? '对数轴' : '线性轴'}）→ 越右越贵
          </text>
          <text
            className="vwb-axis-title"
            x={14}
            y={SCATTER_PAD.top + plotH / 2}
            textAnchor="middle"
            transform={`rotate(-90 14 ${SCATTER_PAD.top + plotH / 2})`}
          >
            Elo → 越高越强
          </text>

          {/* 数据点：名次靠后的先画，头部模型在上层 */}
          {model.points.map((point) => {
            const cx = xFor(point.nx)
            const cy = yFor(point.ny)
            const tone = regionTone(point.region)
            const isActive = active && active.id === point.id
            const showLabel = labelIds.has(point.id)
            const flip = point.nx > 0.84
            const labelY = point.ny > 0.93 ? cy + 13 : cy - 7
            return (
              <g
                key={point.id}
                className={`vwb-point${isActive ? ' is-active' : ''}`}
                data-id={point.id}
                tabIndex={0}
                role="button"
                aria-label={`${point.name}，${point.creator || '厂商未知'}，第 ${point.rank ?? '—'} 名，Elo ${formatElo(point.elo)}，${formatCny(point.cny)}/${point.unit}`}
                onMouseEnter={() => handleEnter(point.id)}
                onMouseLeave={() => handleLeave(point.id)}
                onFocus={() => handleEnter(point.id)}
                onBlur={() => handleLeave(point.id)}
                onClick={() => onSelectRow(point.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onSelectRow(point.id)
                  }
                }}
              >
                <title>
                  {`${point.name} · ${point.creator || '厂商未知'} · 第 ${point.rank ?? '—'} 名 · Elo ${formatElo(point.elo)} · ${formatCny(point.cny)}/${point.unit}${point.usd !== null ? `（$${point.usd}）` : ''}${point.provider ? ` · ${point.provider}${point.official ? '' : '（渠道）'}` : ''}（点击查看详情）`}
                </title>
                <circle className="vwb-point-hit" cx={cx} cy={cy} r="11" />
                <circle className={`vwb-point-dot is-${tone}`} cx={cx} cy={cy} r={isActive ? 5.6 : 3.8} />
                {showLabel ? (
                  <text
                    className={`vwb-point-label${isActive ? ' is-active' : ''}`}
                    x={flip ? cx - 7 : cx + 7}
                    y={labelY}
                    textAnchor={flip ? 'end' : 'start'}
                  >
                    {point.name}
                  </text>
                ) : null}
              </g>
            )
          })}
        </svg>
        {active ? (
          <div className={`vwb-chart-tip${tipClass}`} style={{ left: `${tipLeft}%`, top: `${tipTop}%` }} role="status">
            <strong>{active.name}</strong>
            <span>
              {active.creator || '厂商未知'} · 第 {active.rank ?? '—'} 名 · Elo {formatElo(active.elo)}
            </span>
            <span>
              {formatCny(active.cny)}/{active.unit}
              {active.usd !== null ? `（$${active.usd}）` : ''}
              {active.provider ? ` · ${active.provider}${active.official ? '' : '（渠道报价）'}` : ''}
            </span>
            <span className="vwb-tip-muted">{QUADRANT_SHORT[active.quadrant]}</span>
          </div>
        ) : null}
      </div>
      <div className="vwb-chart-foot">
        <span className="vwb-chart-note">
          前 {model.candidateCount} 款候选（筛选共 {model.total} 款） · 实绘 {model.plotted} 款
          {model.missingPrice > 0 ? `（${model.missingPrice} 款缺价）` : ''}
          {model.missingElo > 0 ? `（${model.missingElo} 款缺 Elo）` : ''}
          · 分界为中位数 {formatCny(model.median.cny)}/{unit}、Elo {formatElo(model.median.elo)}
        </span>
        <label className="vwb-inline-check">
          <input type="checkbox" className="vwb-checkbox" checked={showAllLabels} onChange={(event) => setShowAllLabels(event.target.checked)} />
          显示全部名称（可能重叠）
        </label>
      </div>
    </div>
  )
}

// ───────────────────────────── 历史趋势折线图 ─────────────────────────────

const TREND_W = 720
const TREND_H = 270
const TREND_PAD = { left: 58, right: 24, top: 20, bottom: 42 }

function TrendChart({
  boardKey,
  allRows,
  trend,
  pending,
  ids,
  custom,
  mode,
  onModeChange,
  onToggleId,
  onResetIds,
  onRetry,
  onSelectRow
}) {
  const [active, setActive] = React.useState(null)
  const model = React.useMemo(() => buildTrendModel(trend?.data, ids, mode, boardKey), [trend?.data, ids, mode, boardKey])
  const sortedRows = React.useMemo(() => [...(Array.isArray(allRows) ? allRows : [])].sort(compareRankThenElo), [allRows])

  const plotW = TREND_W - TREND_PAD.left - TREND_PAD.right
  const plotH = TREND_H - TREND_PAD.top - TREND_PAD.bottom
  const unitHint = (BOARD_META[boardKey] && BOARD_META[boardKey].unit) || '张'
  const unit = model.unit || unitHint

  let domainLow = 0
  let domainHigh = 1
  if (model.hasData) {
    const min = model.min
    const max = model.max
    if (min === max) {
      const pad = mode === 'rank' ? 0.5 : Math.max(Math.abs(min) * 0.05, 0.5)
      domainLow = min - pad
      domainHigh = max + pad
    } else {
      domainLow = min
      domainHigh = max
    }
  }
  const span = domainHigh - domainLow || 1
  const xFor = (index) => (model.days.length <= 1 ? TREND_PAD.left + plotW / 2 : TREND_PAD.left + (index * plotW) / (model.days.length - 1))
  const yFor = (value) => {
    const ratio = (value - domainLow) / span
    if (mode === 'rank') return TREND_PAD.top + ratio * plotH
    return TREND_PAD.top + (1 - ratio) * plotH
  }
  const tickValues = [domainHigh, (domainLow + domainHigh) / 2, domainLow]
  const labelIndexes = new Set(trendLabelIndexes(model.days.length))

  let body = null
  if (!ids.length) {
    body = <div className="vwb-chart-empty">请至少勾选 1 款模型查看历史趋势。</div>
  } else if (trend?.error && !pending) {
    body = (
      <div className="vwb-chart-empty is-bad">
        历史趋势读取失败：{trend.error}{' '}
        <button type="button" className="vwb-btn is-small" onClick={onRetry}>
          重试
        </button>
      </div>
    )
  } else if (pending || !trend?.loaded) {
    body = <div className="vwb-chart-empty">正在读取历史趋势…</div>
  } else if (!model.days.length) {
    body = <div className="vwb-chart-empty">暂无历史榜期快照，暂时无法绘制趋势。</div>
  } else if (!model.enoughDays) {
    body = (
      <div className="vwb-chart-empty">
        首日暂无趋势，至少需要 2 个榜期才能绘制{trendMetricLabel(mode)}走势。
      </div>
    )
  } else if (!model.hasData) {
    body = (
      <div className="vwb-chart-empty">
        所选模型在已有 {model.days.length} 个榜期中暂无{trendMetricLabel(mode)}数据。
      </div>
    )
  } else {
    const activePoint = active ? model.series[active.seriesIndex]?.points[active.pointIndex] || null : null
    const activeSeries = active ? model.series[active.seriesIndex] || null : null
    const tipLeft = activePoint ? ((xFor(activePoint.dayIndex) / TREND_W) * 100).toFixed(2) : '0'
    const tipTop = activePoint ? ((yFor(activePoint.value) / TREND_H) * 100).toFixed(2) : '0'
    body = (
      <div className="vwb-trend-wrap">
        <svg viewBox={`0 0 ${TREND_W} ${TREND_H}`} className="vwb-trend-svg" role="img" aria-label={`历史${trendMetricLabel(mode)}趋势折线图`}>
          {tickValues.map((value, index) => {
            const y = yFor(value)
            const textValue = mode === 'rank' ? Math.round(value) : value
            return (
              <g key={`ttick-${index}`}>
                <line className="vwb-grid-line" x1={TREND_PAD.left} x2={TREND_PAD.left + plotW} y1={y} y2={y} />
                <text className="vwb-axis-tick" x={TREND_PAD.left - 8} y={y + 3.5} textAnchor="end">
                  {formatTrendValue(mode, textValue, '')}
                </text>
              </g>
            )
          })}
          <line className="vwb-axis-line" x1={TREND_PAD.left} x2={TREND_PAD.left + plotW} y1={TREND_PAD.top + plotH} y2={TREND_PAD.top + plotH} />
          {model.days.map((day, index) =>
            labelIndexes.has(index) ? (
              <text
                key={`tlabel-${day}`}
                className="vwb-axis-tick"
                x={xFor(index)}
                y={TREND_H - 14}
                textAnchor={index === 0 ? 'start' : index === model.days.length - 1 ? 'end' : 'middle'}
              >
                {model.days.length <= 4 ? day : formatDayShort(day)}
              </text>
            ) : null
          )}
          {model.series.map((series) => {
            const segments = splitTrendSegments(series.points)
            return (
              <g key={`tseries-${series.id}`}>
                {segments.map((segment, index) =>
                  segment.length >= 2 ? (
                    <polyline
                      key={`tseg-${series.id}-${index}`}
                      fill="none"
                      stroke={series.color}
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={segment.map((point) => `${xFor(point.dayIndex).toFixed(1)},${yFor(point.value).toFixed(1)}`).join(' ')}
                    />
                  ) : null
                )}
              </g>
            )
          })}
          {model.series.map((series, seriesIndex) =>
            series.points.map((point) => {
              if (point.value === null) return null
              const cx = xFor(point.dayIndex)
              const cy = yFor(point.value)
              const isActive = active && active.seriesIndex === seriesIndex && active.pointIndex === point.dayIndex
              return (
                <g
                  key={`tpoint-${series.id}-${point.day}`}
                  className={`vwb-trend-point${isActive ? ' is-active' : ''}`}
                  tabIndex={0}
                  role="button"
                  aria-label={`${point.day} ${series.name} ${trendMetricLabel(mode)} ${formatTrendValue(mode, point.value, unit)}`}
                  onMouseEnter={() => setActive({ seriesIndex, pointIndex: point.dayIndex })}
                  onMouseLeave={() => setActive((prev) => (prev && prev.seriesIndex === seriesIndex && prev.pointIndex === point.dayIndex ? null : prev))}
                  onFocus={() => setActive({ seriesIndex, pointIndex: point.dayIndex })}
                  onBlur={() => setActive((prev) => (prev && prev.seriesIndex === seriesIndex && prev.pointIndex === point.dayIndex ? null : prev))}
                  onClick={() => onSelectRow(series.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onSelectRow(series.id)
                    }
                  }}
                >
                  <title>{`${point.day} · ${series.name} · ${trendMetricLabel(mode)} ${formatTrendValue(mode, point.value, unit)}（点击查看详情）`}</title>
                  <circle cx={cx} cy={cy} r="9" fill="transparent" />
                  <circle cx={cx} cy={cy} r={isActive ? 4.6 : 3.2} fill="var(--panel, var(--vwb-panel))" stroke={series.color} strokeWidth="2" />
                </g>
              )
            })
          )}
        </svg>
        {activePoint && activeSeries ? (
          <div
            className={`vwb-chart-tip${activePoint.dayIndex > model.days.length * 0.72 ? ' is-right' : activePoint.dayIndex < model.days.length * 0.28 ? ' is-left' : ''}`}
            style={{ left: `${tipLeft}%`, top: `${tipTop}%` }}
            role="status"
          >
            <strong>{activeSeries.name}</strong>
            <span>
              {activePoint.day} · {trendMetricLabel(mode)} {formatTrendValue(mode, activePoint.value, unit)}
            </span>
            <span className="vwb-tip-muted">点击可在榜单中查看详情</span>
          </div>
        ) : null}
      </div>
    )
  }

  const hasSeries = model.series.length > 0
  return (
    <div className="vwb-trend">
      <div className="vwb-trend-bar">
        <div className="vwb-trend-switch" role="tablist" aria-label="趋势指标">
          {TREND_METRICS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={mode === item.key}
              className={`vwb-seg-btn${mode === item.key ? ' is-active' : ''}`}
              onClick={() => onModeChange(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="vwb-trend-meta">
          {trend?.loading ? <span className="vwb-badge is-warn">更新中…</span> : null}
          {model.days.length >= 2 ? (
            <span className="vwb-chart-note">
              共 {model.days.length} 个榜期 · {model.days[0]} → {model.days[model.days.length - 1]}
              {mode === 'rank' ? ' · 排名越靠上越好' : mode === 'price' ? ` · 单位 ¥/${unit}` : ''}
            </span>
          ) : null}
        </div>
      </div>

      <div className="vwb-trend-picker">
        <div className="vwb-trend-picker-head">
          <span className="vwb-trend-picker-label">展示模型（已选 {ids.length} / {TREND_MAX}）</span>
          {custom ? (
            <button type="button" className="vwb-btn is-quiet is-small" onClick={onResetIds}>
              恢复默认（优先同榜对比）
            </button>
          ) : (
            <span className="vwb-chart-note">{ids.length ? '默认优先跟随同榜对比勾选；未勾选时取榜首模型' : '暂无可选模型'}</span>
          )}
        </div>
        {sortedRows.length ? (
          <div className="vwb-chips" role="group" aria-label="选择趋势图展示的模型，最多 4 款">
            {sortedRows.map((row) => {
              const checked = ids.includes(row.id)
              const full = !checked && ids.length >= TREND_MAX
              return (
                <button
                  key={row.id}
                  type="button"
                  className={`vwb-chip${checked ? ' is-on' : ''}`}
                  aria-pressed={checked}
                  disabled={full}
                  title={full ? `最多同时展示 ${TREND_MAX} 款模型` : checked ? '点击取消展示' : '点击加入趋势图'}
                  onClick={() => onToggleId(row.id)}
                >
                  <i className={`vwb-region-dot is-${regionTone(row.region)}`} aria-hidden="true" />
                  <span className="vwb-chip-name">{row.name}</span>
                  {row.rank ? <span className="vwb-chip-rank">#{row.rank}</span> : null}
                </button>
              )
            })}
          </div>
        ) : null}
      </div>

      <div className="vwb-trend-chart">{body}</div>

      {hasSeries && model.enoughDays && model.hasData && !pending && !trend?.error ? (
        <div className="vwb-trend-legend" aria-label="趋势图例">
          {model.series.map((series) => (
            <button
              key={series.id}
              type="button"
              className="vwb-legend-item"
              title={`${series.name} · ${series.creator || '厂商未知'}（点击在榜单中查看详情）`}
              onClick={() => onSelectRow(series.id)}
            >
              <i style={{ background: series.color }} />
              <span>{series.name}</span>
              <RegionBadge region={series.region} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

// ───────────────────────────── 图表面板容器 ─────────────────────────────

export default function ChartsSection({
  boardKey,
  filteredRows,
  allRows,
  trend,
  trendPending,
  trendIds,
  trendCustom,
  trendMode,
  onTrendModeChange,
  onToggleTrendId,
  onResetTrendIds,
  onRetryTrend,
  onSelectRow
}) {
  return (
    <section className="vwb-charts" aria-label="榜单图表分析">
      <div className="vwb-charts-grid">
        <article className="vwb-card vwb-chart-card">
          <header className="vwb-card-head">
            <h3>筛选后 Top20 评分排名</h3>
            <span>按原榜名次</span>
          </header>
          <TopBarsChart rows={filteredRows} onSelectRow={onSelectRow} />
        </article>
        <article className="vwb-card vwb-chart-card">
          <header className="vwb-card-head">
            <h3>费用 × Elo 象限散点</h3>
            <span>前 20 候选 · 仅含人民币价格</span>
          </header>
          <ScatterChart rows={filteredRows} boardKey={boardKey} onSelectRow={onSelectRow} />
        </article>
        <article className="vwb-card vwb-chart-card vwb-chart-card-wide">
          <header className="vwb-card-head">
            <h3>历史趋势</h3>
            <span>排名 / Elo / 价格</span>
          </header>
          <TrendChart
            boardKey={boardKey}
            allRows={allRows}
            trend={trend}
            pending={trendPending}
            ids={trendIds}
            custom={trendCustom}
            mode={trendMode}
            onModeChange={onTrendModeChange}
            onToggleId={onToggleTrendId}
            onResetIds={onResetTrendIds}
            onRetry={onRetryTrend}
            onSelectRow={onSelectRow}
          />
        </article>
      </div>
    </section>
  )
}
