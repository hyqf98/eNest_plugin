/** 首页复用用户打开的 SSH 终端，不为未连接的档案建立监控连接。 */
import { createServerOverview } from '../server-overview.js'
import { createServerOverviewView } from '../server-overview-view.js'
import { serverHistory } from '../services/server-history.js'
import { MONITOR_INTERVAL_DEFAULT, MONITOR_INTERVAL_MIN } from '../constants.js'

export function createOverview(ctx) {
  const { bridge, store, host, workspace, prefs, isDisposed } = ctx
  const { overview } = ctx.nodes
  const data = createServerOverview(bridge, store)
  const view = createServerOverviewView(overview, {
    add: () => bridge.openProfileForm(null),
    activate: (id, action) => void activate(id, action).catch(ctx.error),
  })
  const interval = () => Math.max(MONITOR_INTERVAL_MIN, Number(prefs.monitorInterval) || MONITOR_INTERVAL_DEFAULT)
  const pending = new Set()
  let pinned = false, hiddenByHost = false, timer, frame, sampling = false
  let returnHost
  const visible = () => !overview.hidden && !hiddenByHost && !document.hidden && !ctx.settingsOpen && !isDisposed()

  function paint() {
    if (frame || !visible()) return
    frame = requestAnimationFrame(() => {
      frame = null
      if (!visible()) return
      view.render(data.snapshot(interval()), data.thresholds(), store.state.groups.length, returnHost)
      returnHost = null
    })
  }

  async function activate(id, action) {
    const row = data.snapshot(interval()).find(item => item.profile.id === id)
    if (!visible() || !row || row.action !== action || action === 'connecting') return
    if (row.session) {
      returnHost = id
      bridge.setActiveTab(row.session.tabId)
      bridge.navigate('terminal')
      return
    }
    // 首页只发起认证。用户可能在密码或指纹确认期间改看其他会话，回执不抢焦点。
    pinned = true
    await bridge.connectProfile(row.profile, { background: true, tabId: row.reusableTab, newSession: !row.reusableTab })
    paint()
  }

  async function sample(row) {
    const { session } = row
    if (session.metricsOn || pending.has(session.sessionId)) return
    const { sessionId, tabId } = session
    pending.add(sessionId)
    let value
    try {
      value = await ctx.snapshotSession(sessionId)
    } catch {
      value = null
    } finally {
      pending.delete(sessionId)
    }
    if (!visible() || bridge.sessions.get(tabId) !== session || session.sessionId !== sessionId) return
    data.applySessionSample(session, value, interval())
    paint()
  }

  // 旧监控面板已开启时直接接收它的完整快照，不另读一次。
  function onMetrics(event) {
    if (!visible()) return
    const { sessionId, sample } = event.detail
    const session = [...bridge.sessions.values()].find(item => item.sessionId === sessionId)
    if (session) {
      data.applySessionSample(session, sample?.error ? null : sample, interval())
      paint()
    }
  }

  function stopTimer() {
    clearInterval(timer)
    timer = null
  }

  // 会话切换时只补读新打开的主机。定时器按配置的周期更新所有已连接主机。
  function refresh(force = false) {
    if (!visible()) return
    const rows = data.snapshot(interval()).filter(row => row.session && !row.monitorOff)
    if (rows.length) timer ??= setInterval(() => refresh(true), interval())
    else stopTimer()
    for (const row of rows) {
      if (force || !row.series.length || row.series.at(-1).at <= Date.now() - interval()) void sample(row)
    }
    paint()
  }

  function startSampler() {
    stopTimer()
    sampling = visible()
    view.setVisible(sampling)
    if (!sampling) {
      cancelAnimationFrame(frame)
      frame = null
      return
    }
    refresh()
  }

  function syncOverviewVisibility() {
    if (isDisposed()) return
    data.prune()
    const show = ctx.mode === 'shell' && (!bridge.sessions.size || pinned)
    if (show === overview.hidden) {
      if (!show) view.setVisible(false)
      overview.hidden = !show
      workspace.classList.toggle('has-overview', show)
      ctx.onVisibilityChange()
    }
    if (sampling !== visible()) startSampler()
    else refresh()
  }

  function refreshProfiles() {
    store.retainServerHistory()
    data.prune()
    refresh()
  }
  bridge.refreshOverview = refreshProfiles
  refreshProfiles()
  document.addEventListener('visibilitychange', syncOverviewVisibility)
  window.addEventListener('ssh-session-sample', onMetrics)
  function pause() {
    hiddenByHost = true
    startSampler()
    return serverHistory.flush()
  }
  const leave = host?.onOut?.(pause)
  const suspend = host?.onBeforeSuspend?.(pause)
  const enter = host?.onEnter?.(() => { hiddenByHost = false; syncOverviewVisibility() })

  function dispose() {
    delete bridge.refreshOverview
    stopTimer()
    cancelAnimationFrame(frame)
    document.removeEventListener('visibilitychange', syncOverviewVisibility)
    window.removeEventListener('ssh-session-sample', onMetrics)
    if (typeof leave === 'function') leave()
    if (typeof suspend === 'function') suspend()
    if (typeof enter === 'function') enter()
    view.destroy()
  }

  return {
    showOverview() { pinned = true; syncOverviewVisibility() },
    releasePin() { pinned = false; syncOverviewVisibility() },
    syncOverviewVisibility, startSampler, dispose,
    applySessionSample(session, value) { data.applySessionSample(session, value, interval()); paint() },
  }
}
