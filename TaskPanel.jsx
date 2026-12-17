import React from 'react'
import {
  BOARD_KEYS,
  BOARD_META,
  formatTime,
  historyStatusLabel,
  triggerLabel
} from './view.mjs'

function StatusBadge({ ok, okText, badText, warn = false }) {
  const tone = ok ? 'is-good' : warn ? 'is-warn' : 'is-bad'
  return <span className={`vwb-badge ${tone}`}>{ok ? okText : badText}</span>
}

function historyTone(status) {
  if (status === 'success') return 'is-good'
  if (status === 'partial') return 'is-warn'
  return 'is-bad'
}

/**
 * 定时任务页：刷新状态、密钥配置、每日任务启停、立即执行、下次执行时间与运行历史。
 * 所有动作由父组件统一调用后端，动作完成后父组件会重新读取 state 与 board。
 */
export default function TaskPanel({
  state,
  stateLoading,
  stateError,
  busy,
  onReload,
  onRefresh,
  onConfigure,
  onToggle
}) {
  if (!state) {
    return (
      <section className="vwb-task" aria-label="定时任务">
        <div className="vwb-card">
          {stateLoading ? (
            <div className="vwb-empty-line">正在读取定时任务状态…</div>
          ) : (
            <div className="vwb-empty-line is-bad">
              定时任务状态读取失败：{stateError || '未知错误'}{' '}
              <button type="button" className="vwb-btn is-small" onClick={onReload}>
                重新读取
              </button>
            </div>
          )}
        </div>
      </section>
    )
  }

  const task = state.task
  const history = task.history
  const latest = history[0] || null
  const nextText =
    task.enabled && task.nextRunAt
      ? `${formatTime(task.nextRunAt)}（北京时间）`
      : task.enabled
        ? '等待调度器安排'
        : '已停用，不安排下次执行'

  return (
    <section className="vwb-task" aria-label="定时任务">
      <div className="vwb-task-grid">
        <div className="vwb-card">
          <header className="vwb-card-head">
            <h3>每日更新视觉模型排行榜</h3>
            <span>每天 09:00（北京时间）</span>
            {stateLoading ? <span className="vwb-chart-note">读取中…</span> : null}
          </header>
          <dl className="vwb-kv">
            <div>
              <dt>刷新状态</dt>
              <dd>
                <span className={`vwb-badge ${state.running ? 'is-warn' : 'is-line'}`}>
                  {state.running ? '正在刷新' : '待命'}
                </span>
              </dd>
            </div>
            <div>
              <dt>AA 密钥</dt>
              <dd>
                <StatusBadge ok={state.configured} okText="已配置" badText="未配置" warn />
                <span className="vwb-kv-note">
                  {state.configured ? '仅保存在本机系统凭据库' : '配置后可刷新获取最新榜单'}
                </span>
              </dd>
            </div>
            <div>
              <dt>定时刷新</dt>
              <dd>
                <StatusBadge ok={task.enabled} okText="已启用" badText="已停用" warn />
                <span className="vwb-kv-note">每天 09:00（北京时间）自动执行一次</span>
              </dd>
            </div>
            <div>
              <dt>下次执行</dt>
              <dd>
                <strong title={task.nextRunAt || ''}>{nextText}</strong>
              </dd>
            </div>
            <div>
              <dt>最近一次运行</dt>
              <dd>
                {latest ? (
                  <>
                    <span className={`vwb-badge ${historyTone(latest.status)}`}>{historyStatusLabel(latest.status)}</span>{' '}
                    {formatTime(latest.at)} · {triggerLabel(latest.trigger)}
                  </>
                ) : (
                  <span className="vwb-muted">暂无运行记录</span>
                )}
              </dd>
            </div>
          </dl>
          <div className="vwb-task-actions">
            <button
              type="button"
              className="vwb-btn is-primary"
              onClick={onRefresh}
              disabled={Boolean(busy)}
              title="立即拉取最新榜单，完成后会重新读取状态与榜单"
            >
              {busy === 'refresh' ? '正在执行…' : '立即执行'}
            </button>
            <button
              type="button"
              className="vwb-btn"
              onClick={onConfigure}
              disabled={Boolean(busy)}
              title="使用系统安全输入框录入 AA API Key"
            >
              {busy === 'configure' ? '等待录入…' : state.configured ? '更新密钥' : '配置密钥'}
            </button>
            <button
              type="button"
              className="vwb-btn"
              onClick={() => onToggle(!task.enabled)}
              disabled={Boolean(busy)}
            >
              {busy === 'toggle' ? '处理中…' : task.enabled ? '停用定时刷新' : '启用定时刷新'}
            </button>
          </div>
          <p className="vwb-task-tip">
            密钥通过系统安全输入框录入，保存在本机系统凭据库（Windows 凭据管理器 / macOS 钥匙串），不经过本页面、不写入文件或日志。取消或留空不会覆盖已有密钥。
            定时任务在 DSH 运行期间自动执行，与「刷新」共用同一刷新动作。
          </p>
        </div>

        <div className="vwb-card">
          <header className="vwb-card-head">
            <h3>榜期归档</h3>
          </header>
          <ul className="vwb-dates">
            {BOARD_KEYS.map((key) => {
              const list = state.dates[key] || []
              const error = state.lastErrors[key] || ''
              return (
                <li key={key}>
                  <div className="vwb-date-row">
                    <span className="vwb-date-label">{BOARD_META[key].label}</span>
                    <strong className="vwb-date-day">{list.length ? `最新 ${list[0]}` : '暂无快照'}</strong>
                    <span className="vwb-count">{list.length} 个榜期</span>
                  </div>
                  {list.length ? <div className="vwb-date-list">最近日期：{list.slice(0, 5).join('、')}{list.length > 5 ? ` 等 ${list.length} 天` : ''}</div> : null}
                  {error ? <div className="vwb-inline-error">最近错误：{error}</div> : null}
                </li>
              )
            })}
          </ul>
        </div>
      </div>

      <div className="vwb-card">
        <header className="vwb-card-head">
          <h3>运行历史</h3>
          <span>最新在前 · 共 {history.length} 条</span>
        </header>
        {history.length ? (
          <div className="vwb-history-wrap">
            <table className="vwb-table vwb-history-table">
              <thead>
                <tr>
                  <th scope="col" className="vwb-th">时间（北京时间）</th>
                  <th scope="col" className="vwb-th">触发方式</th>
                  <th scope="col" className="vwb-th">状态</th>
                  <th scope="col" className="vwb-th">说明</th>
                </tr>
              </thead>
              <tbody>
                {history.map((item, index) => (
                  <tr key={`${item.at}-${index}`}>
                    <td className="vwb-td vwb-nowrap">{formatTime(item.at)}</td>
                    <td className="vwb-td vwb-nowrap">{triggerLabel(item.trigger)}</td>
                    <td className="vwb-td vwb-nowrap">
                      <span className={`vwb-badge ${historyTone(item.status)}`}>{historyStatusLabel(item.status)}</span>
                    </td>
                    <td className="vwb-td vwb-history-msg">{item.message || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="vwb-empty-line">暂无运行记录</div>
        )}
      </div>
    </section>
  )
}
