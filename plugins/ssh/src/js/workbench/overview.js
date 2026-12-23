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
 * @param {object} ctx { bridge, store, host, workspace, nodes:{overview,overviewTitle}, contextActions, snapshotSession,
 *   prefs, isDisposed, connectProfile, isSettingsOpen }
 */
export function createOverview(ctx) {
  const { bridge, store, host, workspace, nodes, contextActions, prefs, isDisposed } = ctx
  const overview = nodes.overview, overviewTitle = nodes.overviewTitle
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
    onChange: () => paintOverview(),
  })
  const overviewView = createServerOverviewView(overview, {
    thresholds: () => ({ warn: Number(store.state.ui.warnThreshold) || WARN_THRESHOLD, danger: Number(store.state.ui.dangerThreshold) || DANGER_THRESHOLD }),
    onTerminal: id => void openTerminalFromOverview(id),
    onSignin: id => void openTerminalFromOverview(id),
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
    await overviewData.sync().then(paintOverview).catch(ctx.error)
  }

  function paintOverview() {
    if (!overviewShown) return
    const byId = Object.fromEntries(store.state.profiles.map(profile => [profile.id, profile]))
    const rows = overviewData.snapshot()
    if (!rows.length) {
      const hasProfiles = store.state.profiles.length > 0
      const title = hasProfiles ? '没有匹配的服务器' : '暂无服务器连接'
      if (overviewTitle.textContent !== title) overviewTitle.textContent = title
    }
    // 骨架节点用可选链：任何一个挂点缺失都不该让整页重绘中断（监控每次推送都会走到这里）
    const refreshButton = overview.querySelector('[data-overview-refresh]')
    if (refreshButton) refreshButton.disabled = !rows.length
    overviewView.render(rows, id => byId[id] || { id }, () => byId)
    const warn = Number(store.state.ui.warnThreshold) || WARN_THRESHOLD
    const live = rows.filter(row => row.state === 'live').length
    const alert = rows.filter(row => row.sample && rowAlertLevel(row.sample, warn) !== '').length
    const manual = rows.filter(row => row.state === 'manual').length
    const failed = rows.filter(row => row.state === 'failed').length
    const off = rows.filter(row => row.monitorOff).length
    const stats = [
      ['在线', live, ''], ['告警', alert, 'danger'], ['待登录', manual, 'warn'], ['连接失败', failed, 'danger'], ['已关闭', off, 'off'],
    ].filter(([, count]) => count > 0).map(([label, count, level]) => `<span class="sov-stat" data-level="${level}"><i class="sov-dot" aria-hidden="true"></i><strong>${count}</strong>${label}</span>`).join('')
    const summary = overview.querySelector('.sov-summary')
    const summaryHtml = stats || `<span class="sov-stat"><i class="sov-dot" data-level="off" aria-hidden="true"></i>尚无状态</span>`
    if (summary.dataset.html !== summaryHtml) { summary.innerHTML = summaryHtml; summary.dataset.html = summaryHtml }
    const hero = overview.querySelector('.sov-hero-copy')
    if (hero) {
      const total = rows.length
      const alertNames = rows.filter(row => row.sample && rowAlertLevel(row.sample, warn) !== '').map(row => store.findProfile(row.profileId)?.name || row.profileId)
      const greeting = hourGreeting()
      const lead = alertNames.length ? `<strong>${alertNames.length}</strong> 台超过告警线：${alertNames.slice(0, 3).map(escapeText).join('、')}${alertNames.length > 3 ? ` 等 ${alertNames.length} 台` : ''}`
        : live ? `全部正常，<strong>${live}</strong> 台正在采集实时性能`
        : manual ? `<strong>${manual}</strong> 台等你登录后开始采集`
        : off ? '实时性能都已关闭' : '登录一台服务器开始'
      const heroHtml = `<p class="sov-greeting">${escapeText(greeting)}</p><p class="sov-lead">${lead}</p>`
      if (hero.dataset.html !== heroHtml) { hero.innerHTML = heroHtml; hero.dataset.html = heroHtml }
      const totalNode = overview.querySelector('.sov-hero-total')
      if (totalNode) {
        const html = `${total}<small>台服务器</small>`
        if (totalNode.dataset.html !== html) { totalNode.innerHTML = html; totalNode.dataset.html = html }
      }
    }
  }
  const escapeText = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]))
  function hourGreeting() {
    const hour = new Date().getHours()
    if (hour < 6) return '夜深了'
    if (hour < 12) return '早上好'
    if (hour < 14) return '中午好'
    if (hour < 18) return '下午好'
    return '晚上好'
  }
  /** Highest threshold any headline metric crossed in a sample; '' when everything is under the warn line. */
  function rowAlertLevel(sample, warn) {
    const values = [sample.cpuPercent, sample.memPercent, ...(sample.disks || []).map(disk => disk.usedPercent), ...(sample.gpus || []).map(gpu => gpu.utilPercent)]
    return values.some(value => Number.isFinite(value) && value >= warn) ? 'alert' : ''
  }
  /**
   * The overview covers the workspace while no terminal session exists, and can be brought back
   * over the terminals from the session context bar. Hiding it never stops monitoring: sessions and
   * background monitors keep feeding rows either way, and only leaving the page releases connections.
   */
  function syncOverviewVisibility() {
    const show = ctx.mode === 'shell' && (bridge.sessions.size === 0 || overviewPinned)
    if (show === overviewShown) return
    overviewShown = show
    overview.hidden = !show
    workspace.classList.toggle('has-overview', show)
    const toggle = contextActions.querySelector('[data-overview-toggle]')
    if (toggle) { toggle.hidden = ctx.mode !== 'shell' || bridge.sessions.size === 0; toggle.setAttribute('aria-pressed', String(show)) }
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
    paintOverview()
  }
  async function openTerminalFromOverview(profileId) {
    const profile = store.findProfile(profileId)
    if (!profile) return
    // Opening a terminal always yields the workspace to it; the context bar button brings the overview back.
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
  function toggleOverview() {
    overviewPinned = !overviewShown
    syncOverviewVisibility()
    if (overviewShown) { overviewView.resetPages(); paintOverview(); overviewView.focusFirst() } else bridge.termFocus?.()
  }
  const handleAction = event => overviewView.handleAction(event)
  /** Enter 激活聚焦的服务器卡片（按钮/链接上的 Enter 由控件自己处理） */
  function handleKeydown(event) {
    if (event.key !== 'Enter' || isSshCompositionEvent(event) || event.target.closest('[data-act],button')) return
    const card = event.target.closest('[data-server]')
    if (card) { event.preventDefault(); overviewView.activate(card.dataset.server) }
  }
  // Leaving the view stops every monitor so nothing stays signed in to a server in the background.
  const onVisibility = () => {
    if (document.hidden) void overviewData.stop().catch(() => {})
    else if (overviewShown) void overviewData.sync().then(paintOverview).catch(ctx.error)
  }
  document.addEventListener('visibilitychange', onVisibility)
  const onPageHide = () => void overviewData.stop().catch(() => {})
  window.addEventListener('pagehide', onPageHide)
  const offMonitor = host?.on('ssh.monitor', payload => { overviewData.applyStatus(payload?.status || payload); paintOverview() })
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
  function applyInterval(ms) { overviewData.setInterval(ms) }
  /** 活动会话（或旧监控面板）采到新值时同步到对应行 */
  const onSessionSample = event => { overviewData.applySessionSample(event.detail.profileId, event.detail.sample); paintOverview() }
  window.addEventListener('ssh-session-sample', onSessionSample)

  function dispose() {
    clearInterval(sessionSampleTimer)
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', onPageHide)
    window.removeEventListener('ssh-session-sample', onSessionSample)
    overview.removeEventListener('keydown', handleKeydown)
    overviewView.destroy()
    void overviewData.stop().catch(() => {})
  }

  return { paintOverview, syncOverviewVisibility, ensureOverview, toggleOverview, releasePin, handleAction, toggleMonitor, applySessionSample: (profileId, sample) => overviewData.applySessionSample(profileId, sample), startSampler, applyInterval, dispose }
}
