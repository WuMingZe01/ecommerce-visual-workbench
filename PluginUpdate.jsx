import React from 'react'
import {
  PACKAGE_NAME,
  RELEASE_ASSET_URL,
  RELEASE_PAGE_URL,
  checkForUpdate,
  startUpdate,
  watchOperation
} from './market-update.mjs'

function createController() {
  return typeof AbortController === 'function' ? new AbortController() : null
}

function ReleaseLinks() {
  return (
    <div className="vwb-update-links">
      <a
        className="vwb-update-link"
        href={RELEASE_PAGE_URL}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
        title="查看 GitHub 最新发布版本"
      >
        查看最新版本
      </a>
      <a
        className="vwb-update-link"
        href={RELEASE_ASSET_URL}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
        title="从 GitHub Releases 下载 dsh-visual-workbench.tgz 最新安装包"
      >
        最新安装包
      </a>
    </div>
  )
}

function VersionChips({ installedVersion, latestVersion }) {
  return (
    <div className="vwb-update-versions">
      <span className="vwb-update-chip">
        已安装 <strong>{installedVersion || '未知'}</strong>
      </span>
      <span className="vwb-update-arrow" aria-hidden="true">→</span>
      <span className="vwb-update-chip is-target">
        可用版本 <strong>{latestVersion || '未知'}</strong>
      </span>
    </div>
  )
}

function checkTone(status) {
  if (status === 'up_to_date') return 'is-good'
  if (status === 'update_available') return 'is-info'
  if (status === 'unavailable' || status === 'invalid_response') return 'is-bad'
  return 'is-warn'
}

/**
 * 顶部“检查更新”控件：手动触发检查，展示已安装/可用版本；
 * 只有用户在结果区再次点击“更新到 x.y.z”才提交市场更新请求，不自动重载或重启 DSH。
 */
export default function PluginUpdate({ fetchImpl } = {}) {
  const [open, setOpen] = React.useState(false)
  const [phase, setPhase] = React.useState('idle')
  const [check, setCheck] = React.useState(null)
  const [run, setRun] = React.useState(null)
  const [busy, setBusy] = React.useState(false)

  const aliveRef = React.useRef(true)
  const busyRef = React.useRef(false)
  const taskSeqRef = React.useRef(0)
  const abortRef = React.useRef(null)

  React.useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      const controller = abortRef.current
      abortRef.current = null
      if (controller && typeof controller.abort === 'function') controller.abort()
    }
  }, [])

  const fetchDep = typeof fetchImpl === 'function' ? fetchImpl : undefined

  const handleCheck = async () => {
    if (busyRef.current) return
    const seq = taskSeqRef.current + 1
    taskSeqRef.current = seq
    busyRef.current = true
    if (abortRef.current && typeof abortRef.current.abort === 'function') abortRef.current.abort()
    const controller = createController()
    abortRef.current = controller
    setBusy(true)
    setOpen(true)
    setPhase('checking')
    setRun(null)
    try {
      const result = await checkForUpdate({
        fetchImpl: fetchDep,
        signal: controller ? controller.signal : undefined
      })
      if (!aliveRef.current || taskSeqRef.current !== seq) return
      setCheck(result)
      setPhase('result')
    } catch (err) {
      if (!aliveRef.current || taskSeqRef.current !== seq) return
      setCheck({
        status: 'unavailable',
        installedVersion: '',
        latestVersion: '',
        canUpdate: false,
        message: `检查更新失败：${err && err.message ? err.message : '未知错误'}。可前往 GitHub Releases 获取安装包。`
      })
      setPhase('result')
    } finally {
      if (taskSeqRef.current === seq) {
        busyRef.current = false
        if (aliveRef.current) setBusy(false)
      }
    }
  }

  const handleStartUpdate = async () => {
    if (busyRef.current) return
    const current = check
    // 只有在检查结果明确可更新时才允许提交；POST 仅由本点击处理函数触发。
    if (!current || current.status !== 'update_available' || current.canUpdate !== true) return
    const targetVersion = current.latestVersion
    const seq = taskSeqRef.current + 1
    taskSeqRef.current = seq
    busyRef.current = true
    const controller = createController()
    abortRef.current = controller
    setBusy(true)
    setPhase('starting')
    setRun({
      status: 'pending',
      message: `正在提交更新到 ${targetVersion} 的请求…`,
      guidance: '提交后由社区市场执行更新；本页面不会自动重载或重启 DSH。'
    })
    try {
      const started = await startUpdate({
        fetchImpl: fetchDep,
        signal: controller ? controller.signal : undefined
      })
      if (!aliveRef.current || taskSeqRef.current !== seq) return
      if (!started.ok) {
        setRun({
          status: started.aborted ? 'aborted' : 'failed',
          code: started.code || '',
          retryable: started.retryable === true,
          message: started.message || '更新请求未成功提交。',
          guidance:
            '请稍后重新检查已安装版本；如更新过程中已发生文件变更或界面异常，请重启 DSH 后重试。本页面不会自动重载或重启 DSH。'
        })
        setPhase('done')
        return
      }
      setPhase('updating')
      setRun({
        status: 'pending',
        operationId: started.operationId,
        message: `已提交更新到 ${targetVersion}，等待市场处理…`,
        guidance: '更新期间请保持 DSH 打开；完成后会提示是否需要重新加载或重启。本页面不会自动重载或重启 DSH。'
      })
      const result = await watchOperation({
        operationId: started.operationId,
        bootId: started.bootId,
        targetVersion,
        beforeVersion: current.installedVersion,
        fetchImpl: fetchDep,
        signal: controller ? controller.signal : undefined,
        onProgress(info) {
          if (!aliveRef.current || taskSeqRef.current !== seq) return
          setRun({
            ...info,
            status: 'pending',
            message: info.message || '市场正在执行更新…',
            guidance: info.guidance || '更新期间请保持 DSH 打开；本页面不会自动重载或重启 DSH。'
          })
        }
      })
      if (!aliveRef.current || taskSeqRef.current !== seq) return
      setRun(result)
      setPhase('done')
    } catch (err) {
      if (!aliveRef.current || taskSeqRef.current !== seq) return
      setRun({
        status: 'failed',
        code: 'CLIENT_ERROR',
        message: `更新请求出错：${err && err.message ? err.message : '未知错误'}`,
        guidance:
          '请重新检查已安装版本；如界面异常，请重启 DSH 后确认。本页面不会自动重载或重启 DSH。'
      })
      setPhase('done')
    } finally {
      if (taskSeqRef.current === seq) {
        busyRef.current = false
        if (aliveRef.current) setBusy(false)
      }
    }
  }

  const handleAbortWait = () => {
    const controller = abortRef.current
    if (controller && typeof controller.abort === 'function') controller.abort()
  }

  const handleClose = () => {
    if (busyRef.current) return
    setOpen(false)
  }

  const updateAvailable = Boolean(check && check.status === 'update_available' && check.canUpdate === true)

  let body = null
  if (phase === 'checking') {
    body = (
      <div className="vwb-update-block">
        <div className="vwb-update-line" role="status">正在检查市场更新信息…</div>
        <div className="vwb-update-actions">
          <button type="button" className="vwb-btn is-small is-quiet" onClick={handleAbortWait}>
            停止等待
          </button>
        </div>
      </div>
    )
  } else if (phase === 'result' && check) {
    if (check.status === 'aborted') {
      body = <div className="vwb-update-line is-warn">已取消检查更新。</div>
    } else {
      body = (
        <div className="vwb-update-block">
          {check.installedVersion || check.latestVersion ? (
            <VersionChips installedVersion={check.installedVersion} latestVersion={check.latestVersion} />
          ) : null}
          <div className={`vwb-update-msg ${checkTone(check.status)}`} role="status">
            {check.message}
          </div>
          {check.channelSwitch ? (
            <div className="vwb-update-note">
              市场提示存在通道切换选项；本控件不会自动切换发布通道，如需换源请前往社区市场。
            </div>
          ) : null}
          {check.status === 'update_available' ? (
            <div className="vwb-update-actions">
              <button
                type="button"
                className="vwb-btn is-update"
                onClick={handleStartUpdate}
                disabled={busy || !updateAvailable}
                title="确认后才会向同源市场接口提交更新请求，不自动更新或重启"
              >
                更新到 {check.latestVersion}
              </button>
              <button type="button" className="vwb-btn is-small is-quiet" onClick={handleCheck} disabled={busy}>
                重新检查
              </button>
            </div>
          ) : (
            <div className="vwb-update-actions">
              <button type="button" className="vwb-btn is-small" onClick={handleCheck} disabled={busy}>
                重新检查
              </button>
            </div>
          )}
          {check.status !== 'up_to_date' && check.status !== 'update_available' ? <ReleaseLinks /> : null}
        </div>
      )
    }
  } else if (phase === 'starting' || phase === 'updating') {
    const percent = run && run.progress && typeof run.progress.percent === 'number' ? run.progress.percent : null
    body = (
      <div className="vwb-update-block">
        <div className="vwb-update-line is-info" role="status" aria-live="polite">
          {run && run.message ? run.message : '正在等待市场处理更新…'}
        </div>
        {percent !== null ? (
          <div
            className="vwb-update-bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <span style={{ width: `${percent}%` }} />
          </div>
        ) : null}
        <div className="vwb-update-note">
          {run && run.guidance ? run.guidance : '更新期间请保持 DSH 打开；本页面不会自动重载或重启 DSH。'}
        </div>
        <div className="vwb-update-actions">
          <button type="button" className="vwb-btn is-small is-quiet" onClick={handleAbortWait}>
            停止等待
          </button>
        </div>
      </div>
    )
  } else if (phase === 'done' && run) {
    const tone =
      run.status === 'succeeded'
        ? 'is-good'
        : run.status === 'failed' || run.status === 'verify_failed' || run.status === 'lost' || run.status === 'stale'
          ? 'is-bad'
          : 'is-warn'
    body = (
      <div className="vwb-update-block">
        <div className={`vwb-update-msg ${tone}`} role="status" aria-live="polite">
          {run.message || '更新流程已结束。'}
        </div>
        {run.guidance ? <div className="vwb-update-note">{run.guidance}</div> : null}
        <div className="vwb-update-actions">
          <button type="button" className="vwb-btn is-small" onClick={handleCheck} disabled={busy}>
            重新检查
          </button>
        </div>
        {run.status !== 'succeeded' ? <ReleaseLinks /> : null}
      </div>
    )
  }

  return (
    <div className="vwb-update-control">
      <button
        type="button"
        className="vwb-btn vwb-update-trigger"
        onClick={handleCheck}
        disabled={busy}
        aria-expanded={open}
        title="手动检查 dsh-visual-workbench 是否有新版本；不会自动更新或更改榜单"
      >
        {phase === 'checking' ? '检查中…' : '检查更新'}
      </button>
      {open ? (
        <section className="vwb-update-panel" aria-label="插件更新" aria-live="polite">
          <header className="vwb-update-head">
            <strong>插件更新</strong>
            <span className="vwb-update-pkg">{PACKAGE_NAME}</span>
            <button
              type="button"
              className="vwb-icon-btn"
              onClick={handleClose}
              disabled={busy}
              aria-label="关闭插件更新面板"
              title="关闭"
            >
              ✕
            </button>
          </header>
          {body}
        </section>
      ) : null}
    </div>
  )
}
