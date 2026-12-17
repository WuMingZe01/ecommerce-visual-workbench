import React from 'react'
import './visual-workbench.css'
import {
  ATTRIBUTIONS,
  BOARD_KEYS,
  BOARD_META,
  COMPARE_MAX,
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  REGION_OPTIONS,
  TOP_TABS,
  TREND_MAX,
  buildCompareRows,
  compareNotice,
  creatorOptions,
  defaultTrendIds,
  describeConfigureResult,
  describeRefreshResult,
  filterRows,
  formatDayLabel,
  formatRate,
  formatTime,
  normalizeBoardPayload,
  normalizePageSize,
  normalizeState,
  normalizeTrend,
  pageWindow,
  paginateRows,
  safeHttpsUrl,
  sortRows,
  stateSignature,
  toggleCompareIds,
  toggleSort,
  toggleTrendId
} from './view.mjs'
import BoardTable, { ComparePanel } from './BoardTable.jsx'
import ChartsSection from './Charts.jsx'
import TaskPanel from './TaskPanel.jsx'
import PluginUpdate from './PluginUpdate.jsx'

/** 宿主桥接：POST 相对路径 api/visual-workbench.call，成功返回 value，失败抛出中文错误。 */
async function callHost(action, payload = {}) {
  const res = await fetch('api/visual-workbench.call', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-VWB': '1'
    },
    body: JSON.stringify({ action, payload })
  })
  let data = null
  try {
    data = await res.json()
  } catch (err) {
    data = null
  }
  if (data && data.ok === true) return data.value
  const message =
    data && typeof data.error === 'string' && data.error.trim()
      ? data.error.trim()
      : `请求失败（HTTP ${res.status}）`
  const error = new Error(message)
  error.status = res.status
  error.action = action
  throw error
}

function createBoardView() {
  return {
    day: '', // '' 表示最新榜期
    page: 1,
    size: DEFAULT_PAGE_SIZE,
    keyword: '',
    region: 'all',
    creator: 'all',
    sortKey: 'rank',
    sortDir: 'asc',
    compare: [],
    compareHint: '',
    detailId: '',
    trendMode: 'rank',
    trendIds: null, // null = 默认（优先同榜对比），数组 = 用户显式选择
    data: {
      key: '',
      requestedDay: '',
      requestId: '',
      loading: false,
      error: '',
      loaded: false,
      rows: [],
      day: '',
      updatedAt: '',
      fx: null
    },
    trend: {
      key: '',
      requestId: '',
      loading: false,
      error: '',
      loaded: false,
      data: []
    }
  }
}

function createInitialViews() {
  const views = {}
  for (const key of BOARD_KEYS) views[key] = createBoardView()
  return views
}

function scrollToRow(modelId) {
  if (typeof document === 'undefined' || !modelId) return
  let escaped = modelId
  try {
    escaped = typeof window !== 'undefined' && window.CSS && typeof window.CSS.escape === 'function' ? window.CSS.escape(modelId) : String(modelId).replace(/["\\]/g, '\\$&')
  } catch (err) {
    escaped = String(modelId).replace(/["\\]/g, '\\$&')
  }
  const nodes = document.querySelectorAll(`.vwb-board-table tr[data-model-id="${escaped}"]`)
  const node = nodes && nodes[0]
  if (node && typeof node.scrollIntoView === 'function') {
    node.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }
}

/** 榜单页签展示名：去掉视频榜的“（有声）”后缀，榜单 key 与数据口径保持不变。 */
function boardTabLabel(key) {
  const label = (BOARD_META[key] && BOARD_META[key].label) || key
  return String(label).replace(/\s*[（(]\s*有声\s*[）)]\s*$/u, '')
}

function historyHeadKey(state) {
  const head = state && state.task && Array.isArray(state.task.history) ? state.task.history[0] : null
  if (!head) return ''
  return [head.at, head.trigger, head.status, head.message].join('|')
}

/** 判断状态里的榜单数据或刷新过程是否发生实质变化，避免仅时间推移触发重复拉取。 */
function stateDataChanged(prev, next) {
  if (!prev || !next) return false
  if (prev.running && !next.running) return true
  if (prev.configured !== next.configured) return true
  for (const key of BOARD_KEYS) {
    const a = Array.isArray(prev.dates[key]) ? prev.dates[key] : []
    const b = Array.isArray(next.dates[key]) ? next.dates[key] : []
    if (a.length !== b.length || a.some((day, index) => day !== b[index])) return true
    if ((prev.lastErrors[key] || '') !== (next.lastErrors[key] || '')) return true
  }
  return historyHeadKey(prev) !== historyHeadKey(next)
}

export default function VisualWorkbench() {
  const [topTab, setTopTab] = React.useState('analysis')
  const [activeKey, setActiveKey] = React.useState(BOARD_KEYS[0])
  const [appState, setAppState] = React.useState(null)
  const [stateLoading, setStateLoading] = React.useState(true)
  const [stateError, setStateError] = React.useState('')
  const [actionBusy, setActionBusy] = React.useState('')
  const [notice, setNotice] = React.useState(null)
  const [views, setViews] = React.useState(createInitialViews)

  const aliveRef = React.useRef(true)
  const viewsRef = React.useRef(views)
  viewsRef.current = views
  const activeKeyRef = React.useRef(activeKey)
  activeKeyRef.current = activeKey
  const stateSeqRef = React.useRef(0)
  const boardSeqRef = React.useRef({})
  const trendSeqRef = React.useRef({})
  const lastStateSigRef = React.useRef('')
  const prevStateRef = React.useRef(null)
  const stateInFlightRef = React.useRef(0)
  const actionBusyRef = React.useRef('')
  const pendingScrollRef = React.useRef('')

  const patchView = React.useCallback((key, patch) => {
    setViews((prev) => {
      const current = prev[key]
      if (!current) return prev
      const next = typeof patch === 'function' ? patch(current) : patch
      if (!next) return prev
      return { ...prev, [key]: { ...current, ...next } }
    })
  }, [])

  /** 读取单个榜单：按 key 维护请求序号，晚到的旧响应直接丢弃；切换日期时先清空旧榜期行。 */
  const loadBoard = React.useCallback(async (key, dayOverride) => {
    const view = viewsRef.current[key]
    if (!view) return
    const wanted = dayOverride === undefined ? view.day || '' : dayOverride || ''
    const requestId = `${key}|${wanted}`
    const seq = (boardSeqRef.current[key] || 0) + 1
    boardSeqRef.current[key] = seq
    setViews((prev) => {
      const current = prev[key]
      if (!current) return prev
      const sameRequest = current.data.requestId === requestId
      return {
        ...prev,
        [key]: {
          ...current,
          data: {
            ...current.data,
            key,
            requestedDay: wanted,
            requestId,
            loading: true,
            error: '',
            rows: sameRequest ? current.data.rows : [],
            day: sameRequest ? current.data.day : '',
            updatedAt: sameRequest ? current.data.updatedAt : '',
            fx: sameRequest ? current.data.fx : null,
            loaded: sameRequest ? current.data.loaded : false
          }
        }
      }
    })
    try {
      const payload = wanted ? { key, day: wanted } : { key }
      const value = await callHost('board', payload)
      if (!aliveRef.current || boardSeqRef.current[key] !== seq) return
      const data = normalizeBoardPayload(value)
      setViews((prev) => {
        const current = prev[key]
        if (!current) return prev
        const idSet = new Set(data.rows.map((row) => row.id))
        const nextCompare = current.compare.filter((id) => idSet.has(id))
        const creators = new Set(data.rows.map((row) => row.creator).filter(Boolean))
        const nextCreator = current.creator !== 'all' && !creators.has(current.creator) ? 'all' : current.creator
        return {
          ...prev,
          [key]: {
            ...current,
            compare: nextCompare,
            compareHint: nextCompare.length === current.compare.length ? current.compareHint : '',
            creator: nextCreator,
            data: {
              key,
              requestedDay: wanted,
              requestId,
              loading: false,
              error: '',
              loaded: true,
              rows: data.rows,
              day: data.day,
              updatedAt: data.updatedAt,
              fx: data.fx
            }
          }
        }
      })
    } catch (err) {
      if (!aliveRef.current || boardSeqRef.current[key] !== seq) return
      const message = err && err.message ? err.message : '榜单读取失败'
      setViews((prev) => {
        const current = prev[key]
        if (!current) return prev
        return {
          ...prev,
          [key]: {
            ...current,
            data: {
              ...current.data,
              key,
              requestedDay: wanted,
              requestId,
              loading: false,
              error: message,
              loaded: true
            }
          }
        }
      })
    }
  }, [])

  /** 读取状态：轮询 / 聚焦发现签名变化时，自动重读已加载的榜单（后台任务更新）。 */
  const loadState = React.useCallback(
    async ({ reason = 'manual', silent = false } = {}) => {
      const isPoll = reason === 'poll' || reason === 'refresh-poll'
      if (isPoll && stateInFlightRef.current) return null
      const seq = stateSeqRef.current + 1
      stateSeqRef.current = seq
      stateInFlightRef.current = seq
      if (!silent) setStateLoading(true)
      try {
        const value = await callHost('state', {})
        if (!aliveRef.current || stateSeqRef.current !== seq) return null
        const normalized = normalizeState(value)
        const sig = stateSignature(normalized)
        const previous = prevStateRef.current
        const previousSig = lastStateSigRef.current
        const changed = Boolean(previousSig) && previousSig !== sig
        lastStateSigRef.current = sig
        prevStateRef.current = normalized
        setAppState(normalized)
        setStateError('')
        setStateLoading(false)
        const dataChanged = stateDataChanged(previous, normalized)
        if (reason !== 'action' && !actionBusyRef.current && changed && dataChanged) {
          for (const key of BOARD_KEYS) {
            const view = viewsRef.current[key]
            if (view && (view.data.loaded || key === activeKeyRef.current)) {
              loadBoard(key)
            }
          }
        }
        return normalized
      } catch (err) {
        if (!aliveRef.current || stateSeqRef.current !== seq) return null
        setStateError(err && err.message ? err.message : '状态读取失败')
        setStateLoading(false)
        return null
      } finally {
        if (stateInFlightRef.current === seq) stateInFlightRef.current = 0
      }
    },
    [loadBoard]
  )

  /** 读取历史趋势：同样按 key 维护序号，防止快速勾选时旧响应覆盖新选择。 */
  const loadTrend = React.useCallback(async (key, ids, requestId) => {
    const seq = (trendSeqRef.current[key] || 0) + 1
    trendSeqRef.current[key] = seq
    setViews((prev) => {
      const current = prev[key]
      if (!current) return prev
      return {
        ...prev,
        [key]: {
          ...current,
          trend: { ...current.trend, key, requestId, loading: true, error: '' }
        }
      }
    })
    try {
      const value = await callHost('trend', { key, ids })
      if (!aliveRef.current || trendSeqRef.current[key] !== seq) return
      const data = normalizeTrend(value)
      setViews((prev) => {
        const current = prev[key]
        if (!current) return prev
        return {
          ...prev,
          [key]: {
            ...current,
            trend: { key, requestId, loading: false, error: '', loaded: true, data }
          }
        }
      })
    } catch (err) {
      if (!aliveRef.current || trendSeqRef.current[key] !== seq) return
      const message = err && err.message ? err.message : '趋势读取失败'
      setViews((prev) => {
        const current = prev[key]
        if (!current) return prev
        return {
          ...prev,
          [key]: {
            ...current,
            trend: { key, requestId, loading: false, error: message, loaded: true, data: [] }
          }
        }
      })
    }
  }, [])

  /**
   * 统一动作入口：refresh / configure / toggle。
   * 动作返回与重新读取的 state / 运行历史共同决定提示，取消与失败不显示成功。
   */
  const runAction = React.useCallback(
    async (action, payload, messages) => {
      if (actionBusyRef.current) return
      actionBusyRef.current = action
      setActionBusy(action)
      setNotice(null)
      let before = prevStateRef.current
      try {
        if (!before) {
          await loadState({ reason: 'action', silent: true })
          before = prevStateRef.current
        }
        const result = await callHost(action, payload)
        const nextState = await loadState({ reason: 'action' })
        const keys = BOARD_KEYS.filter((key) => {
          const view = viewsRef.current[key]
          return key === activeKeyRef.current || (view && view.data.loaded)
        })
        await Promise.all(keys.map((key) => loadBoard(key)))
        if (!aliveRef.current) return
        if (action === 'refresh') {
          setNotice(describeRefreshResult(result))
        } else if (action === 'configure') {
          setNotice(describeConfigureResult(result, before, nextState))
        } else if (action === 'toggle') {
          const enabledNow = Boolean(nextState && nextState.task && nextState.task.enabled)
          const wanted = Boolean(payload && payload.enabled)
          const nextHead = nextState && nextState.task && Array.isArray(nextState.task.history)
            ? nextState.task.history[0] || null
            : null
          const newRun = Boolean(nextHead && historyHeadKey(nextState) !== historyHeadKey(before))
          if (enabledNow === wanted) {
            if (wanted && newRun && nextHead && nextHead.status !== 'success') {
              const partial = nextHead.status === 'partial'
              setNotice({
                kind: partial ? 'warn' : 'bad',
                text: `已启用定时刷新，但${partial ? '部分刷新' : '刷新失败'}：${nextHead.message || '请查看运行历史'}`
              })
            } else {
              setNotice({ kind: 'good', text: wanted ? '已启用定时刷新' : '已停用定时刷新' })
            }
          } else {
            setNotice({ kind: 'warn', text: '定时刷新状态未变更，请稍后重试' })
          }
        } else {
          setNotice({ kind: 'good', text: messages && messages.ok ? messages.ok : '操作完成' })
        }
      } catch (err) {
        if (aliveRef.current) {
          setNotice({
            kind: 'bad',
            text: `${messages && messages.fail ? messages.fail : '操作失败'}：${err && err.message ? err.message : '请求失败'}`
          })
        }
        // 动作失败后也重读状态，让 lastErrors 与运行历史尽快出现在界面上
        try {
          await loadState({ reason: 'action' })
        } catch (ignored) {
          /* 二次读取失败由 stateError 呈现 */
        }
      } finally {
        actionBusyRef.current = ''
        if (aliveRef.current) setActionBusy('')
      }
    },
    [loadState, loadBoard]
  )

  const refreshing = Boolean(appState && appState.running) || actionBusy === 'refresh'

  // 初始读取 + 窗口聚焦刷新
  React.useEffect(() => {
    aliveRef.current = true
    loadState({ reason: 'initial' })
    const onFocus = () => {
      if (actionBusyRef.current) return
      loadState({ reason: 'focus', silent: true })
    }
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible' && !actionBusyRef.current) {
        loadState({ reason: 'focus', silent: true })
      }
    }
    if (typeof window !== 'undefined') window.addEventListener('focus', onFocus)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
    return () => {
      aliveRef.current = false
      if (typeof window !== 'undefined') window.removeEventListener('focus', onFocus)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [loadState])

  // 刷新中每 2 秒更新状态；空闲时保持 30 秒低频轮询，避免重复请求
  React.useEffect(() => {
    const delay = refreshing ? 2000 : 30000
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      if (actionBusyRef.current && actionBusyRef.current !== 'refresh') return
      loadState({ reason: refreshing ? 'refresh-poll' : 'poll', silent: true })
    }, delay)
    return () => clearInterval(timer)
  }, [refreshing, loadState])

  // 当前榜单 / 日期的数据守卫：未按当前请求加载过才发起请求
  React.useEffect(() => {
    const view = views[activeKey]
    if (!view) return
    const expected = `${activeKey}|${view.day || ''}`
    if (view.data.requestId === expected) return
    loadBoard(activeKey, view.day || '')
  }, [activeKey, views, loadBoard])

  // 当前视图派生数据（全部为纯函数，按引用缓存）
  const activeView = views[activeKey]
  const activeRows = activeView.data.rows
  // 整榜 Elo 上界：取当前榜期全部模型，不随筛选、排序或翻页变化。
  const fullBoardEloMax = React.useMemo(() => {
    let max = 0
    for (const row of activeRows) {
      const value = Number(row && row.elo)
      if (Number.isFinite(value) && value > max) max = value
    }
    return max
  }, [activeRows])
  const creatorList = React.useMemo(() => creatorOptions(activeRows), [activeRows])
  const filtered = React.useMemo(
    () =>
      filterRows(activeRows, {
        keyword: activeView.keyword,
        region: activeView.region,
        creator: activeView.creator
      }),
    [activeRows, activeView.keyword, activeView.region, activeView.creator]
  )
  const sorted = React.useMemo(
    () => sortRows(filtered, activeView.sortKey, activeView.sortDir),
    [filtered, activeView.sortKey, activeView.sortDir]
  )
  const paged = React.useMemo(
    () => paginateRows(sorted, activeView.page, activeView.size),
    [sorted, activeView.page, activeView.size]
  )
  const compareRows = React.useMemo(
    () => buildCompareRows(activeView.compare, activeRows),
    [activeView.compare, activeRows]
  )

  const effectiveTrendIds = React.useMemo(() => {
    if (activeView.trendIds !== null) return activeView.trendIds
    return defaultTrendIds(activeRows, activeView.compare, TREND_MAX)
  }, [activeView.trendIds, activeRows, activeView.compare])

  const trendRid =
    activeView.data.loaded && activeView.data.key === activeKey && effectiveTrendIds.length
      ? `${activeKey}|${effectiveTrendIds.join(',')}|${activeView.data.updatedAt || ''}|${activeView.data.day || ''}`
      : ''
  const trendPending = Boolean(trendRid) && (activeView.trend.loading || activeView.trend.requestId !== trendRid)

  // 趋势加载守卫：选择变化、榜单刷新（updatedAt / day 变化）后重新读取
  React.useEffect(() => {
    if (!trendRid) return
    if (!activeView.data.loaded || activeView.data.key !== activeKey) return
    if (activeView.trend.requestId === trendRid) return
    loadTrend(activeKey, effectiveTrendIds, trendRid)
  }, [activeKey, trendRid, effectiveTrendIds, activeView.data.loaded, activeView.data.key, activeView.trend.requestId, loadTrend])

  // 从图表或对比卡片定位榜单行：必要时跳页，被筛选隐藏时先重置筛选
  const handleSelectRow = (id) => {
    let index = sorted.findIndex((row) => row.id === id)
    if (index < 0) {
      const allSorted = sortRows(activeRows, activeView.sortKey, activeView.sortDir)
      const allIndex = allSorted.findIndex((row) => row.id === id)
      if (allIndex < 0) return
      pendingScrollRef.current = id
      patchView(activeKey, {
        keyword: '',
        region: 'all',
        creator: 'all',
        page: Math.floor(allIndex / paged.pageSize) + 1,
        detailId: id
      })
      return
    }
    pendingScrollRef.current = id
    patchView(activeKey, {
      page: Math.floor(index / paged.pageSize) + 1,
      detailId: id
    })
  }

  // 定位后把目标行滚动到可视区域
  React.useEffect(() => {
    const id = pendingScrollRef.current
    if (!id) return
    pendingScrollRef.current = ''
    scrollToRow(id)
  }, [views, activeKey])

  const handleSort = (column) => {
    const next = toggleSort(activeView.sortKey, activeView.sortDir, column)
    patchView(activeKey, { ...next, page: 1, detailId: '' })
  }

  const handleToggleCompare = (row) => {
    const outcome = toggleCompareIds(activeView.compare, row.id, COMPARE_MAX)
    patchView(activeKey, {
      compare: outcome.ids,
      compareHint: outcome.rejected ? compareNotice(outcome.ids.length, true) : ''
    })
  }

  const handleRemoveCompare = (id) => {
    const outcome = toggleCompareIds(activeView.compare, id, COMPARE_MAX)
    patchView(activeKey, { compare: outcome.ids, compareHint: '' })
  }

  const handleClearCompare = () => {
    patchView(activeKey, { compare: [], compareHint: '' })
  }

  const handleResetFilters = () => {
    patchView(activeKey, {
      keyword: '',
      region: 'all',
      creator: 'all',
      sortKey: 'rank',
      sortDir: 'asc',
      page: 1,
      detailId: ''
    })
  }

  const handlePageChange = (nextPage) => {
    patchView(activeKey, { page: nextPage, detailId: '' })
  }

  const handleRefresh = () =>
    runAction('refresh', {}, { ok: '刷新完成，已重新读取状态与榜单。', fail: '刷新榜单失败' })
  const handleConfigure = () =>
    runAction('configure', {}, { ok: '已重新读取密钥配置状态。', fail: '配置密钥失败' })
  const handleToggle = (enabled) =>
    runAction(
      'toggle',
      { enabled },
      {
        ok: enabled ? '已启用定时刷新，并重新读取状态与榜单。' : '已停用定时刷新，并重新读取状态与榜单。',
        fail: '切换定时刷新失败'
      }
    )

  const data = activeView.data
  const hasRows = data.rows.length > 0
  const meta = BOARD_META[activeKey]
  const dayOptions = appState ? appState.dates[activeKey] || [] : []
  const selectDayValue = activeView.day || ''
  const dayOptionsAll = activeView.day && !dayOptions.includes(activeView.day) ? [activeView.day, ...dayOptions] : dayOptions
  const creatorValue = activeView.creator !== 'all' && !creatorList.includes(activeView.creator) ? 'all' : activeView.creator
  const lastBoardError = appState && appState.lastErrors ? appState.lastErrors[activeKey] || '' : ''
  const compareHint = activeView.compareHint || compareNotice(activeView.compare.length)
  const pageNumbers = pageWindow(paged.page, paged.totalPages)
  const filtersActive =
    Boolean(activeView.keyword) || activeView.region !== 'all' || activeView.creator !== 'all'

  const handleTrendRetry = () => {
    if (trendRid) loadTrend(activeKey, effectiveTrendIds, trendRid)
  }

  const handleToggleTrendId = (id) => {
    const next = toggleTrendId(effectiveTrendIds, id, TREND_MAX)
    patchView(activeKey, { trendIds: next })
  }

  const handleResetTrendIds = () => {
    patchView(activeKey, { trendIds: null })
  }

  return (
    <div className="vwb" data-testid="vwb-root">
      <div className="vwb-shell">
        <header className="vwb-head">
          <nav className="vwb-tabs" role="tablist" aria-label="视觉工作台页签">
            {TOP_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={topTab === tab.key}
                className={`vwb-tab${topTab === tab.key ? ' is-active' : ''}`}
                onClick={() => setTopTab(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </nav>
          <div className="vwb-head-actions">
            {refreshing ? (
              <span className="vwb-refreshing" role="status">
                正在刷新…
              </span>
            ) : null}
            <PluginUpdate />
            <button
              type="button"
              className="vwb-btn"
              onClick={handleConfigure}
              disabled={Boolean(actionBusy)}
              title="在 Windows 原生掩码输入框中录入 AA API Key，不经过页面"
            >
              {actionBusy === 'configure' ? '等待录入…' : appState && appState.configured ? '更新密钥' : '配置密钥'}
            </button>
            <button
              type="button"
              className="vwb-btn is-primary"
              onClick={handleRefresh}
              disabled={Boolean(actionBusy)}
              title="立即刷新 AA 榜单，完成后重新读取状态与当前榜单"
            >
              {actionBusy === 'refresh' ? '刷新中…' : '刷新'}
            </button>
          </div>
        </header>

        {notice ? (
          <div className={`vwb-alert is-${notice.kind}`} role="status">
            <span>{notice.text}</span>
            <button type="button" className="vwb-icon-btn" onClick={() => setNotice(null)} aria-label="关闭提示">
              ✕
            </button>
          </div>
        ) : null}
        {stateError ? (
          <div className="vwb-alert is-bad" role="alert">
            <span>工作台状态读取失败：{stateError}</span>
            <button type="button" className="vwb-btn is-small" onClick={() => loadState({ reason: 'manual' })}>
              重试
            </button>
          </div>
        ) : null}

        {topTab === 'analysis' ? (
          <main className="vwb-panel" role="tabpanel" aria-label="模型分析">
            <div className="vwb-boards" role="tablist" aria-label="榜单类型">
              {BOARD_KEYS.map((key) => {
                const days = appState && appState.dates[key] ? appState.dates[key].length : 0
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={activeKey === key}
                    className={`vwb-board-tab${activeKey === key ? ' is-active' : ''}`}
                    onClick={() => setActiveKey(key)}
                  >
                    <span>{boardTabLabel(key)}</span>
                    {days ? <span className="vwb-board-tab-count">{days} 天</span> : null}
                  </button>
                )
              })}
            </div>

            <section className="vwb-toolbar" aria-label="筛选与排序">
              <div className="vwb-toolbar-row">
                <label className="vwb-select-wrap">
                  <span className="vwb-field-label">榜期日期</span>
                  <select
                    className="vwb-select"
                    value={selectDayValue}
                    onChange={(event) => patchView(activeKey, { day: event.target.value, page: 1, detailId: '' })}
                    aria-label="选择榜期日期"
                  >
                    <option value="">最新榜期</option>
                    {dayOptionsAll.map((day) => (
                      <option key={day} value={day}>
                        {formatDayLabel(day)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="vwb-search-wrap">
                  <span className="vwb-field-label">搜索</span>
                  <input
                    type="search"
                    className="vwb-input"
                    value={activeView.keyword}
                    placeholder="模型名 / 厂商 / ID"
                    aria-label="搜索模型、厂商或 ID"
                    onChange={(event) => patchView(activeKey, { keyword: event.target.value, page: 1, detailId: '' })}
                  />
                </label>
                <label className="vwb-select-wrap">
                  <span className="vwb-field-label">地区</span>
                  <select
                    className="vwb-select"
                    value={activeView.region}
                    onChange={(event) => patchView(activeKey, { region: event.target.value, page: 1, detailId: '' })}
                    aria-label="筛选国产或海外厂商"
                  >
                    {REGION_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="vwb-select-wrap">
                  <span className="vwb-field-label">厂商</span>
                  <select
                    className="vwb-select"
                    value={creatorValue}
                    onChange={(event) => patchView(activeKey, { creator: event.target.value, page: 1, detailId: '' })}
                    aria-label="筛选厂商"
                  >
                    <option value="all">全部厂商</option>
                    {creatorList.map((creator) => (
                      <option key={creator} value={creator}>
                        {creator}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="vwb-size-group" role="group" aria-label="每页条数">
                  <span className="vwb-field-label">每页</span>
                  <div className="vwb-seg">
                    {PAGE_SIZES.map((size) => (
                      <button
                        key={size}
                        type="button"
                        className={`vwb-seg-btn${activeView.size === size ? ' is-active' : ''}`}
                        aria-pressed={activeView.size === size}
                        onClick={() => patchView(activeKey, { size: normalizePageSize(size), page: 1, detailId: '' })}
                      >
                        {size}
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  className="vwb-btn is-quiet"
                  onClick={handleResetFilters}
                  disabled={!filtersActive && activeView.sortKey === 'rank' && activeView.sortDir === 'asc'}
                  title="清空搜索、地区、厂商与排序并回到第 1 页"
                >
                  重置筛选
                </button>
              </div>
              <div className="vwb-meta-row">
                <span>
                  榜期：<strong>{data.day || '—'}</strong>
                </span>
                <span>
                  榜单更新：<strong>{formatTime(data.updatedAt)}</strong>
                </span>
                <span>
                  汇率：<strong>{formatRate(data.fx)}</strong>
                </span>
                <span>
                  筛选：<strong>{filtered.length}</strong> / 共 {data.rows.length} 条
                </span>
                {data.loading && hasRows ? <span className="vwb-badge is-warn">更新中…</span> : null}
              </div>
            </section>

            {lastBoardError ? (
              <div className="vwb-alert is-warn" role="status">
                <span>最近一次拉取的错误（{meta.label}）：{lastBoardError}</span>
              </div>
            ) : null}
            {data.error ? (
              <div className="vwb-alert is-bad" role="alert">
                <span>榜单读取失败：{data.error}</span>
                <button type="button" className="vwb-btn is-small" onClick={() => loadBoard(activeKey, activeView.day || '')}>
                  重试
                </button>
              </div>
            ) : null}

            {!hasRows ? (
              (data.loading || (!data.loaded && !data.error)) ? (
                <div className="vwb-state-box" role="status">
                  正在读取「{meta.label}」榜单…
                </div>
              ) : data.error ? (
                <div className="vwb-state-box is-bad" role="alert">
                  <strong>无法读取「{meta.label}」榜单</strong>
                  <p>{data.error}</p>
                  <button type="button" className="vwb-btn is-primary" onClick={() => loadBoard(activeKey, activeView.day || '')}>
                    重试
                  </button>
                </div>
              ) : activeView.day ? (
                <div className="vwb-state-box">
                  <strong>该日期暂无榜单快照</strong>
                  <p>所选日期 {activeView.day} 没有「{meta.label}」记录，请切换其他日期或回到最新榜期。</p>
                  <button
                    type="button"
                    className="vwb-btn is-primary"
                    onClick={() => patchView(activeKey, { day: '', page: 1, detailId: '' })}
                  >
                    查看最新榜期
                  </button>
                </div>
              ) : (
                <div className="vwb-state-box">
                  <strong>暂无榜期数据</strong>
                  <p>
                    {appState && !appState.configured
                      ? '请先配置 AA API Key，再刷新获取首日数据。'
                      : '点击刷新获取首日数据。'}
                  </p>
                  <div className="vwb-state-actions">
                    <button type="button" className="vwb-btn is-primary" onClick={handleRefresh} disabled={Boolean(actionBusy)}>
                      {actionBusy === 'refresh' ? '刷新中…' : '刷新榜单'}
                    </button>
                    <button type="button" className="vwb-btn" onClick={handleConfigure} disabled={Boolean(actionBusy)}>
                      {appState && appState.configured ? '更新密钥' : '配置密钥'}
                    </button>
                  </div>
                </div>
              )
            ) : (
              <>
                {!filtered.length ? (
                  <div className="vwb-alert is-warn" role="status">
                    <span>当前筛选没有匹配模型（共 {data.rows.length} 条）。</span>
                    <button type="button" className="vwb-btn is-small" onClick={handleResetFilters}>
                      重置筛选
                    </button>
                  </div>
                ) : null}

                {filtered.length ? (
                  <BoardTable
                    boardKey={activeKey}
                    rows={paged.rows}
                    sortKey={activeView.sortKey}
                    sortDir={activeView.sortDir}
                    onSort={handleSort}
                    compareIds={activeView.compare}
                    onToggleCompare={handleToggleCompare}
                    detailId={activeView.detailId}
                    onToggleDetail={(id) =>
                      patchView(activeKey, { detailId: activeView.detailId === id ? '' : id })
                    }
                    eloMax={fullBoardEloMax}
                  />
                ) : (
                  <div className="vwb-table-wrap">
                    <div className="vwb-chart-empty">没有可显示的模型，请调整筛选条件。</div>
                  </div>
                )}

                <div className="vwb-pager" aria-label="分页">
                  <span className="vwb-pager-info">
                    {paged.total
                      ? `第 ${paged.startIndex}–${paged.endIndex} 条 / 共 ${paged.total} 条 · 每页 ${paged.pageSize} 条`
                      : '共 0 条'}
                  </span>
                  <div className="vwb-pager-controls">
                    <button
                      type="button"
                      className="vwb-btn is-small"
                      onClick={() => handlePageChange(paged.page - 1)}
                      disabled={paged.page <= 1}
                      aria-label="上一页"
                    >
                      上一页
                    </button>
                    {pageNumbers.map((pageNumber) => (
                      <button
                        key={pageNumber}
                        type="button"
                        className={`vwb-btn is-small${pageNumber === paged.page ? ' is-on' : ''}`}
                        aria-current={pageNumber === paged.page ? 'page' : undefined}
                        onClick={() => handlePageChange(pageNumber)}
                      >
                        {pageNumber}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="vwb-btn is-small"
                      onClick={() => handlePageChange(paged.page + 1)}
                      disabled={paged.page >= paged.totalPages}
                      aria-label="下一页"
                    >
                      下一页
                    </button>
                  </div>
                  <span className="vwb-pager-tip">同榜对比可跨页勾选 2–4 款</span>
                </div>

                <ComparePanel
                  boardKey={activeKey}
                  compareIds={activeView.compare}
                  compareRows={compareRows}
                  hint={compareHint}
                  onRemove={handleRemoveCompare}
                  onClear={handleClearCompare}
                  onOpenDetail={(row) => handleSelectRow(row.id)}
                  eloMax={fullBoardEloMax}
                />

                <ChartsSection
                  boardKey={activeKey}
                  filteredRows={filtered}
                  allRows={activeRows}
                  trend={activeView.trend}
                  trendPending={trendPending}
                  trendIds={effectiveTrendIds}
                  trendCustom={activeView.trendIds !== null}
                  trendMode={activeView.trendMode}
                  onTrendModeChange={(mode) => patchView(activeKey, { trendMode: mode })}
                  onToggleTrendId={handleToggleTrendId}
                  onResetTrendIds={handleResetTrendIds}
                  onRetryTrend={handleTrendRetry}
                  onSelectRow={handleSelectRow}
                />
              </>
            )}
          </main>
        ) : (
          <main className="vwb-panel" role="tabpanel" aria-label="定时任务">
            <TaskPanel
              state={appState}
              stateLoading={stateLoading}
              stateError={stateError}
              busy={actionBusy}
              onReload={() => loadState({ reason: 'manual' })}
              onRefresh={handleRefresh}
              onConfigure={handleConfigure}
              onToggle={handleToggle}
            />
          </main>
        )}

        <footer className="vwb-attrib">
          <span className="vwb-attrib-title">数据归属：</span>
          {ATTRIBUTIONS.map((item) => {
            const url = safeHttpsUrl(item.url)
            return url ? (
              <a
                key={item.key}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                title={item.note}
              >
                {item.label} ↗
              </a>
            ) : (
              <span key={item.key}>{item.label}</span>
            )
          })}
          <span className="vwb-attrib-note">榜单分数、价格与置信区间以各来源页面为准。</span>
        </footer>
      </div>
    </div>
  )
}
