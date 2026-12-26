/**
 * workbench/overview.js — 服务器总览编排：没有终端会话时占据工作区，一行一台显示已保存服务器的实时资源
 *
 * 数据模型在 server-overview.js，渲染在 server-overview-view.js；本模块负责：
 * 何时显示、何时与已保存连接对账（含首次信任列表）、离开页面时停掉后台监控，
 * 以及从其他打开的会话读取采样喂给对应行（活动会话那一行由 index 的 sample 负责）。
 */
import { createServerOverview } from '../server-overview.js'
import { createServerOverviewView } from '../server-overview-view.js'
import { isSshCompositionEvent } from './commands.js'
import { MONITOR_INTERVAL_DEFAULT, MONITOR_INTERVAL_MIN, WARN_THRESHOLD, DANGER_THRESHOLD } from '../constants.js'

/**
 * @param {object} ctx { bridge, store, host, workspace, nodes:{overview,overviewTitle}, onVisibilityChange, snapshotSession,
 *   prefs, isDisposed, connectProfile, isSettingsOpen }
 */
export function createOverview(ctx) {
  const { bridge, store, host, workspace, nodes, onVisibilityChange, prefs, isDisposed } = ctx
  const overview = nodes.overview, overviewTitle = nodes.overviewTitle
  let statusFilter = ''
  const search = overview.querySelector('.sov-search')
  search.oninput = () => {
    paintOverview()
    overview.querySelector('.sov-scroller').scrollTop = 0
  }
  let trustedHosts = null, overviewShown = false, overviewPinned = false
  const monitorApi = () => host?.ssh?.monitor

  const overviewData = createServerOverview({
    monitor: {
      sync: targets => monitorApi().sync(targets),
      stop: () => monitorApi().stop(),
      refresh: ids => monitorApi().refresh(ids),
      setInterval: ms => monitorApi().setInterval(ms),
    },
    profiles: () => store.state.profiles.filter(profile => store.matchesFilters(profile)).sort(store.sortProfiles),
    hasKeyHandle: id => !!id && !!window.SshApi?.hasLocalFileHandle?.(id),
    trusted: () => trustedHosts,
    // A server with a live terminal is sampled through that session, never through a monitor too.
    sessionProfileIds: () => new Set([...bridge.sessions.values()].filter(session => session.kind !== 'local' && session.sessionId && session.status === 'connected').map(session => session.profileId)),
    monitorDisabled: id => store.state.ui.monitorOff?.[id] === true,
    onChange: rows => paintOverview(rows),
  })
  const overviewView = createServerOverviewView(overview, {
    thresholds: () => ({ warn: Number(store.state.ui.warnThreshold) || WARN_THRESHOLD, danger: Number(store.state.ui.dangerThreshold) || DANGER_THRESHOLD }),
    onTerminal: id => void openTerminalFromOverview(id),
    onRetry: id => void overviewData.refresh([id]).catch(ctx.error),
    onToggleMonitor: id => void toggleMonitor(id),
  })

  /**
   * Switches live monitoring for one server. The preference is stored per profile and survives
   * restarts; turning it back on re-reconciles immediately so the card fills in without a reload.
   * A server that cannot sign in unattended stays `manual` either way: the switch only decides
   * whether the backend is allowed to try, it never grants credentials.
   */
  async function toggleMonitor(profileId) {
    const table = { ...(store.state.ui.monitorOff || {}) }
    if (table[profileId]) delete table[profileId]
    else table[profileId] = true
    store.setUi({ monitorOff: table })
    await overviewData.sync().catch(ctx.error)
  }

  function paintOverview(snapshot) {
    if (!overviewShown || isDisposed()) return
    const byId = Object.fromEntries(store.state.profiles.map(profile => [profile.id, profile]))
    const query = search.value.trim().toLowerCase()
    search.hidden = !store.state.profiles.length
    const rows = (snapshot || overviewData.snapshot()).filter(row => {
      const profile = byId[row.profileId]
      return !query || [profile?.name, profile?.host, profile?.username, profile?.group].join(' ').toLowerCase().includes(query)
    })
    const warn = Number(store.state.ui.warnThreshold) || WARN_THRESHOLD
    const alertNames = []
    const counts = { live: 0, manual: 0, failed: 0, stale: 0, off: 0, waiting: 0 }
    const stateOf = row => Object.hasOwn(counts, row.state) ? row.state : 'waiting'
    for (const row of rows) {
      counts[stateOf(row)]++
      if (row.state !== 'live' || !row.sample) continue
      const alert = peakAlert(row.sample, warn)
      if (alert) {
        const profile = byId[row.profileId]
        alertNames.push(`${profile?.name || profile?.host || row.profileId} · ${alert}`)
      }
    }
    // 统计按钮只筛选展示，不触碰监控订阅或正在运行的会话。
    const shown = statusFilter ? rows.filter(row => stateOf(row) === statusFilter) : rows
    if (!shown.length) {
      const empty = !store.state.profiles.length
      overviewTitle.textContent = empty ? '连接到服务器' : statusFilter ? '这个状态下暂无服务器' : '没有匹配的服务器'
      overview.querySelector('.sov-address').hidden = !empty
    }
    if (!shown.length && !overview.querySelector('.sov-quick-actions')) {
      const actions = document.createElement('div')
      actions.className = 'sov-quick-actions'
      for (const [name, label] of [['connections', '连接列表'], ['library', '命令库'], ['history', '历史与常用']]) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'sov-btn'
        button.textContent = label
        button.onclick = () => bridge.navigate(name)
        actions.append(button)
      }
      overviewTitle.parentElement.append(actions)
    }
    overviewView.render(shown, id => byId[id] || { id }, () => byId)
    for (const button of overview.querySelectorAll('[data-overview-state]')) {
      const key = button.dataset.overviewState
      const count = key ? counts[key] : rows.length
      button.hidden = !count && key !== statusFilter || !key && !rows.length && !statusFilter
      button.setAttribute('aria-pressed', String(key === statusFilter))
      button.querySelector('strong').textContent = count
    }
    const total = overview.querySelector('.sov-hero-total')
    const totalText = `${rows.length} 台`
    if (total.textContent !== totalText) total.textContent = totalText
    const lead = overview.querySelector('.sov-lead')
    const alertText = alertNames.length ? `${alertNames.length} 台达到告警线（${warn}%） · ${alertNames.slice(0, 3).join('、')}${alertNames.length > 3 ? ' 等' : ''}` : ''
    if (lead.textContent !== alertText) lead.textContent = alertText
    lead.hidden = !alertText
  }
  // 圆环显示系统盘，告警还需指明其他挂载点或显卡的超限读数。
  function peakAlert(sample, warn) {
    const metrics = [
      ['CPU', sample.cpuPercent], ['内存', sample.memPercent],
      ...(sample.disks || []).map(disk => [`磁盘 ${disk.mount || ''}`, disk.usedPercent]),
      ...(sample.gpus || []).map(gpu => [gpu.name || '显卡', gpu.utilPercent]),
    ]
    let highest = null
    for (const [label, value] of metrics) {
      if (Number.isFinite(value) && value >= warn && (!highest || value > highest.value)) highest = { label, value }
    }
    return highest ? `${highest.label} ${highest.value.toFixed(1)}%` : ''
  }
  // 没有会话时默认显示总览，有会话时从左侧主页进入。
  function syncOverviewVisibility() {
    const show = ctx.mode === 'shell' && (bridge.sessions.size === 0 || overviewPinned)
    if (show === overviewShown) return
    overviewShown = show
    overview.hidden = !show
    workspace.classList.toggle('has-overview', show)
    onVisibilityChange()
    if (show) {
      void ensureOverview().catch(ctx.error)
      requestAnimationFrame(() => { overviewView.resetPages(); paintOverview() })
    }
  }
  /** (Re)conciles the monitor set with the saved profiles; the first run also loads the trust list. */
  async function ensureOverview() {
    if (trustedHosts == null) { try { trustedHosts = await host.ssh.workbench({ action: 'trust.list' }) } catch { trustedHosts = null } }
    overviewData.setInterval(Math.max(MONITOR_INTERVAL_MIN, Number(prefs.monitorInterval) || MONITOR_INTERVAL_DEFAULT))
    await overviewData.sync()
  }
  async function openTerminalFromOverview(profileId) {
    const profile = store.findProfile(profileId)
    if (!profile) return
    // 连接成功后把工作区交还终端。
    overviewPinned = false
    await bridge.connectProfile(profile)
    if (overviewShown) syncOverviewVisibility()
  }
  /** 回到终端时解除固定；只有原本固定着才需要重新计算显隐（与原 changeView 内联逻辑一致） */
  function releasePin() {
    if (!overviewPinned) return
    overviewPinned = false
    syncOverviewVisibility()
  }
  function showOverview() {
    overviewPinned = bridge.sessions.size > 0
    syncOverviewVisibility()
    if (overviewShown) overviewView.focusFirst()
  }
  function handleAction(event) {
    const button = event.target.closest('[data-overview-state]')
    if (!button) return overviewView.handleAction(event)
    statusFilter = button.dataset.overviewState
    paintOverview()
    overview.querySelector('.sov-scroller').scrollTop = 0
    return true
  }
  /** Enter 激活聚焦的服务器卡片（按钮/链接上的 Enter 由控件自己处理） */
  function handleKeydown(event) {
    if (event.key !== 'Enter' || isSshCompositionEvent(event) || event.target.closest('[data-act],button')) return
    const card = event.target.closest('[data-server]')
    if (card) { event.preventDefault(); overviewView.activate(card.dataset.server) }
  }
  // Leaving the view stops every monitor so nothing stays signed in to a server in the background.
  const onVisibility = () => {
    if (document.hidden) void overviewData.stop().catch(() => {})
    else if (overviewShown) void overviewData.sync().catch(ctx.error)
  }
  document.addEventListener('visibilitychange', onVisibility)
  const onPageHide = () => void overviewData.stop().catch(() => {})
  window.addEventListener('pagehide', onPageHide)
  // 同一帧的多台服务器推送只更新一次总览，采样本身仍逐条保留。
  let paintFrame = 0
  const offMonitor = host?.on('ssh.monitor', payload => {
    overviewData.applyStatus(payload?.status || payload)
    if (paintFrame || !overviewShown || document.hidden) return
    paintFrame = requestAnimationFrame(() => {
      paintFrame = 0
      paintOverview()
    })
  })
  overview.addEventListener('keydown', handleKeydown)

  /* Other open sessions are sampled for the overview only; the workbench strip stays bound to the
     active one. Running them sequentially keeps the request queue short on a busy terminal. */
  const sessionSamplesInFlight = new Set()
  let overviewReconciled = '', sessionSampleTimer = null
  async function sampleOtherSessions() {
    if (isDisposed() || document.hidden) return
    const live = [...bridge.sessions.values()].filter(session => session.kind !== 'local' && session.sessionId && session.status === 'connected')
    // A session appearing or leaving changes which servers need a background monitor.
    const signature = live.map(session => session.profileId).sort().join('\n')
    if (signature !== overviewReconciled) { overviewReconciled = signature; if (trustedHosts != null) void overviewData.sync().catch(() => {}) }
    for (const session of live) {
      if (session === bridge.activeSession() || sessionSamplesInFlight.has(session.sessionId)) continue
      const sessionId = session.sessionId
      sessionSamplesInFlight.add(sessionId)
      try {
        const sample = await ctx.snapshotSession(sessionId)
        if (isDisposed()) return
        if (session.sessionId !== sessionId || session.status !== 'connected' || bridge.sessions.get(session.tabId) !== session) continue
        overviewData.applySessionSample(session.profileId, sample)
      } catch { /* the row keeps its last reading; the next round retries */ }
      finally { sessionSamplesInFlight.delete(sessionId) }
    }
    paintOverview()
  }
  function startSampler() {
    clearInterval(sessionSampleTimer)
    sessionSampleTimer = setInterval(() => void sampleOtherSessions(), Math.max(MONITOR_INTERVAL_MIN, Number(prefs.monitorInterval) || MONITOR_INTERVAL_DEFAULT))
  }
  function applyInterval(ms) {
    overviewData.setInterval(ms)
    startSampler()
  }
  /** 活动会话（或旧监控面板）采到新值时同步到对应行 */
  const onSessionSample = event => { overviewData.applySessionSample(event.detail.profileId, event.detail.sample); paintOverview() }
  window.addEventListener('ssh-session-sample', onSessionSample)

  function dispose() {
    clearInterval(sessionSampleTimer)
    offMonitor?.()
    cancelAnimationFrame(paintFrame)
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', onPageHide)
    window.removeEventListener('ssh-session-sample', onSessionSample)
    overview.removeEventListener('keydown', handleKeydown)
    overviewView.destroy()
    void overviewData.stop().catch(() => {})
  }

  return { paintOverview, syncOverviewVisibility, ensureOverview, showOverview, releasePin, handleAction, toggleMonitor, applySessionSample: (profileId, sample) => overviewData.applySessionSample(profileId, sample), startSampler, applyInterval, dispose }
}
