import { CommandRegistry, createDialog, bindDockResize, normalizeShortcut, escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { createSshHost } from '@enest/ssh-backend/client'
import { RemoteFiles } from './files.js'
import { createFilePane } from './filePane.js'
import { applySyntax } from './commandHighlight.js'
import { renderHighlightSettings } from './highlightSettings.js'
import { createLocalExplorer } from './localExplorer.js'
import { fileIntent } from './fileIntent.js'
import { createWorkspaceNavigation } from './workspaceNavigation.js'
import { renderCompletionSettings } from './completionSettings.js'
import { renderPackLibrary } from './packs/page.js'
import { isReservedSshShortcut, displaySshShortcut } from './shortcutPolicy.js'
import { PAPER_OPTIONS, applyPaper, normalizePaper } from './paper-theme.js'
import { publishResourceState } from './resource-state.js'
import { sshIndexedView, sshLaunchIndex } from './launch-index.js'
import { createServerOverview } from './server-overview.js'
import { createServerOverviewView } from './server-overview-view.js'

const host = createSshHost(window.enest || window.zapi)
const mac = /Mac/.test(navigator.platform)
const formatBytes = n => n == null ? '—' : n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`
const percentage = n => Number.isFinite(n) ? n.toFixed(1) + '%' : '采样中'
const PREFERENCES = 'ssh.preferences.v2'

export const isSshCompositionEvent = event => event.isComposing || event.keyCode === 229 || event.key === 'Process'

/** Terminal actions may be invoked from menus, but their keys belong to the focused terminal. */
export function canRouteSshShortcut(command, target, session) {
  return !command?.terminalShortcut || !!session?.term?.el?.contains(target)
}

async function boot() {
  const bridge = window.SshWorkbenchBridge, store = bridge.store, app = document.querySelector('#app'), main = document.querySelector('.main'), workspace = document.querySelector('.workspace')
  if (!bridge || app.dataset.workbench) return
  app.dataset.workbench = 'ready'
  let mode = host?.getLaunchMode?.() || 'shell', view = 'terminal', tool = 'processes', toolRevision = 0, activeKey = '', prefs = { shortcuts: {}, monitorInterval: 5000, ...await host?.storage?.get(PREFERENCES) }, toolData = [], sampleBusy = false, lastSample = null, transferTimer = null, disposed = false
  const registry = new CommandRegistry()
  const refreshSyntax=()=>{applySyntax(store.state.ui.commandHighlight);for(const session of bridge.sessions.values())session.draft?.repaint()}
  refreshSyntax();const syntaxTheme=new MutationObserver(refreshSyntax);syntaxTheme.observe(document.documentElement,{attributes:true,attributeFilter:['data-paper','data-theme','data-scheme']})
  const toast = (message, type = 'info') => bridge.api.toast(message, type)
  const error = e => toast(e?.message || String(e), 'error')
  const safe = fn => (...args) => Promise.resolve().then(() => fn(...args)).catch(error)
  const request = (action, values = {}) => {
    if (!host?.ssh?.workbench) return Promise.reject(new Error('请更新宿主以使用 SSH 工作台'))
    const input = { action, sessionId: remoteSession()?.sessionId, ...values }; if (input.sessionId?.startsWith('local:')) return Promise.reject(new Error('本机终端不是 SSH 服务器'))
    return host.ssh.workbench(input)
  }
  const remoteSession = () => bridge.activeSession()?.kind === 'local' ? null : bridge.activeSession()
  const connected = () => !!remoteSession()?.sessionId, terminalReady = () => !!bridge.activeSession()?.sessionId
  /* 顶部不再有独立标题行（原「SSH 工作台 + 分割线」那一行）：壳的 Tab 条已经标明当前是 SSH，
     主区直接从会话标签开始，与数据库工作台对齐。原在这行里的入口移到会话上下文条（context）：
     它只在连上服务器后出现，而「服务器」「右侧面板」本来就只在连接后才有意义。 */
  main.querySelector('.topbar')?.remove()
  const context = document.createElement('div'); context.className = 'wb-session-context'; context.innerHTML = '<span class="status-dot"></span><strong>SSH 工作区</strong><span class="wb-session-target">从左侧选择连接</span><span class="wb-session-status"></span><button data-connect>连接</button>'
  main.querySelector('.session-tabs').after(context)
  /* 会话上下文条右端的全局入口。命令面板保留快捷键（Mod+Shift+P）与命令表，不再占按钮位。 */
  const contextActions = document.createElement('span'); contextActions.className = 'wb-context-actions'
  contextActions.innerHTML = '<button data-overview-toggle type="button" title="显示或隐藏服务器总览" aria-pressed="false">服务器</button><button data-side-toggle type="button" title="显示或隐藏右侧工作列" aria-pressed="true">右侧面板</button><button class="wb-open-shell" type="button" data-command="desktop" title="在桌面展开">在桌面展开 ↗</button>'
  // 「连接」在未选中任何连接时列出已保存连接供挑选；没有连接则直接开新建表单，
  // 绝不把焦点甩到左侧搜索框（旧行为让人误以为点错了按钮）。
  context.querySelector('[data-connect]').onclick = safe(async () => {
    const session = bridge.activeSession(), profile = store.findProfile(session?.profileId || store.state.ui.selectedProfileId)
    if (profile) return bridge.connectProfile(profile)
    if (!store.state.profiles.length) return bridge.openProfileForm(null)
    const button = context.querySelector('[data-connect]'), rect = button.getBoundingClientRect()
    bridge.showContextMenu(rect.left, rect.bottom + 4, [
      ...store.state.profiles.slice(0, 12).map(item => ({ label: `${item.name || item.host} · ${item.username || ''}@${item.host}`, onAct: () => { store.setUi({ selectedProfileId: item.id }); bridge.renderLeft(); return bridge.connectProfile(item) } })),
      { sep: true },
      { label: '新建连接', onAct: () => bridge.openProfileForm(null) },
    ])
  })
  const selectionActions = document.createElement('span'); selectionActions.className = 'wb-selection-actions'; selectionActions.hidden = true
  selectionActions.innerHTML = '<button data-insert-selection title="选中单行命令后填入，保留当前输入">填入选中</button><button data-execute-selection title="执行选中的单行命令">执行选中</button>'
  context.append(selectionActions)
  // 全局入口排在最右：选中操作（填入选中 / 执行选中）紧挨会话信息，它们只在选了终端文字时出现
  context.append(contextActions)
  const selectedCommand = () => bridge.activeSession()?.term?.getSelection?.() || ''
  const selectionState = () => { selectionActions.hidden = !selectedCommand().trim() }
  window.addEventListener('ssh-selection-change', selectionState)
  window.addEventListener('ssh-workspace-change', selectionState)
  selectionActions.querySelector('[data-insert-selection]').onclick = safe(() => selectionCommand(false))
  selectionActions.querySelector('[data-execute-selection]').onclick = safe(() => selectionCommand(true))
  function selectionCommand(execute, commandText = selectedCommand(), target = bridge.activeSession()) { return execute ? bridge.runHint(commandText, target) : bridge.fillHint(commandText, target) }
  workspace.addEventListener('contextmenu', event => {
    const wrap = event.target.closest('.term-host')?.closest('[data-term-wrapper]'), target = wrap && bridge.sessions.get(wrap.dataset.termWrapper)
    if (!target) return
    event.preventDefault(); if (bridge.activeSession() !== target) bridge.setActiveTab(target.tabId)
    const draft = target.draft, snapshot = draft?.active ? draft.snapshot() : target.term?.readCommand?.(), selection = getSelection()
    const text = draft?.active && wrap.contains(selection?.anchorNode) && wrap.contains(selection.focusNode) ? selection.toString() : target.term?.getSelection?.() || ''
    const sessionId = target.sessionId, guard = action => () => { if (bridge.activeSession() === target && target.sessionId === sessionId) return action() }
    const slots = draft?.active && draft.phase === 'slots'
    bridge.showContextMenu(event.clientX, event.clientY, [
      { label: '填入选中命令', disabled: !text.trim() || draft?.active, onAct: guard(() => selectionCommand(false, text, target)) },
      { label: '执行选中命令', disabled: !text.trim() || draft?.active, onAct: guard(() => selectionCommand(true, text, target)) },
      { label: '复制选中内容', disabled: !text, onAct: () => bridge.api.copyText(text) },
      { label: '复制当前命令', disabled: !snapshot?.text, onAct: () => bridge.api.copyText(snapshot.text) },
      ...(slots ? [{sep:true}, {label:'上一个参数',onAct:guard(()=>draft.stepSlot(-1))},{label:'下一个参数',onAct:guard(()=>draft.stepSlot(1))}] : []),
      { sep: true }, { label: '上一条 shell 历史 ↑', disabled:!snapshot || draft?.active, onAct: guard(() => bridge.navigateHistory(-1, target)) }, { label: '下一条 shell 历史 ↓', disabled:!snapshot || draft?.active, onAct: guard(() => bridge.navigateHistory(1, target)) },
      { sep: true }, { label: '在侧栏打开命令中的文件', disabled:!snapshot || !fileIntent(snapshot.text,snapshot.cwd,target.target?.shell), onAct:guard(()=>openCommandFile(target)) },
      { label: '显示命令提示', disabled:!snapshot || slots, onAct: guard(() => bridge.runCompletion(true)) }, { label: '打开命令库', onAct: () => settings('library') }, { label: '命令提示设置', onAct: () => settings('completion') },
    ])
  })
  document.querySelectorAll('#panel-metrics,#panel-sftp,#view-chip').forEach(el => el.classList.add('wb-legacy-hidden'))
  // 右侧工作列：连接成功后自动出现，自上而下＝资源概览 / 远程文件 / 工具坞。
  // 顶部「终端 / 文件 / 资源」切换随之取消——三者不再互斥，终端常驻中列，
  // 文件与资源同屏可见。quick 小窗仍走整屏视图（空间不够，列放不下）。
  const right = document.createElement('aside'); right.className = 'wb-right'; right.setAttribute('aria-label', '会话文件与工具'); right.hidden = true
  app.append(right)
  const backToTerminal = document.createElement('button'); backToTerminal.type='button'; backToTerminal.className='wb-quick-terminal'; backToTerminal.textContent='← 返回终端'; backToTerminal.onclick=()=>changeView('terminal'); right.append(backToTerminal)
  const summary = document.createElement('div'); summary.className = 'wb-resource-strip'; summary.innerHTML = '<span>连接后显示服务器资源</span>'
  right.append(summary)
  const filesElement = document.createElement('aside'); filesElement.className = 'wb-files wb-remote-explorer'; right.append(filesElement)
  const dock = document.createElement('section'); dock.className = 'wb-dock open'; right.append(dock)
  dock.innerHTML = `<div class="wb-dock-resize"></div><div class="wb-tool-tabs"><nav>${[['processes','进程'],['ports','端口'],['services','服务'],['docker','Docker'],['tunnels','隧道'],['transfers','传输'],['history','历史']].map(([id,label]) => `<button data-tool="${id}">${label}</button>`).join('')}</nav><button data-tool-close title="收起工具坞">⌄</button></div><div class="wb-tool-toolbar"><input type="search" placeholder="过滤当前列表" aria-label="过滤当前列表"><span class="wb-tool-status"></span><button data-tool-refresh>刷新</button></div><div class="wb-tool-body"></div>`
  bindDockResize(dock.querySelector('.wb-dock-resize'), dock, { axis: 'y', min: 120, max: 520, invert: true, onChange: height => store.setUi({ dockHeight: height }) })
  dock.style.height = `${store.state.ui.dockHeight || 260}px`
  const rightResize = document.createElement('div'); rightResize.className = 'wb-right-resize'; right.append(rightResize)
  rightResize.setAttribute('aria-label', '右侧工作列宽度')
  const rightWidth = Math.min(560, Math.max(260, Number(store.state.ui.filesWidth) || 360))
  bindDockResize(rightResize, right, { axis: 'x', min: 260, max: 560, invert: true, onChange: width => { store.setUi({ filesWidth: width }); requestAnimationFrame(() => bridge.activeSession()?.term?.fit()) } })
  right.style.width = `${rightWidth}px`
  const editorPane = document.createElement('section'); editorPane.className = 'wb-editor-pane'; editorPane.setAttribute('aria-label','文件预览和编辑'); right.append(editorPane)
  const resumeButton=document.createElement('button');resumeButton.type='button';resumeButton.className='wb-resume-files';resumeButton.hidden=true;filesElement.before(resumeButton)
  const localElement = document.createElement('aside'); localElement.className = 'wb-files wb-local-explorer'; right.append(localElement)
  const statusbar = document.createElement('footer'); statusbar.className = 'wb-statusbar'; statusbar.innerHTML = '<span class="wb-connection-state">未连接</span><button class="wb-focus-terminal" type="button" aria-pressed="false">专注终端</button>'; main.append(statusbar)
  const focusButton=statusbar.querySelector('.wb-focus-terminal')

  /* 服务器总览：没有任何终端会话时占据整个工作区，一行一台显示已保存服务器的实时资源。
     有会话后让位给终端；进入页面即对能免交互登录的服务器建立后台监控连接（不开 shell、
     不进会话表），需要人工的连接只标出来、绝不弹窗。 */
  const overview = document.createElement('section'); overview.className = 'sov'; overview.hidden = true; overview.setAttribute('aria-label', '服务器总览')
  overview.innerHTML = `<div class="sov-toolbar"><span class="sov-summary"></span><span class="sov-toolbar-end"><button type="button" data-overview-refresh title="重新读取全部服务器">刷新</button></span></div><div class="sov-scroller"><div class="sov-list"></div><div class="sov-empty pk-empty-state" role="status" hidden><strong class="pk-empty-title"></strong></div></div>`
  workspace.prepend(overview)
  const overviewEmpty = overview.querySelector('.sov-empty')
  const overviewTitle = overviewEmpty.querySelector('.pk-empty-title')
  let trustedHosts = null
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
    onChange: () => paintOverview(),
  })
  const overviewView = createServerOverviewView(overview, {
    thresholds: () => ({ warn: Number(store.state.ui.warnThreshold) || 85, danger: Number(store.state.ui.dangerThreshold) || 95 }),
    onTerminal: id => void openTerminalFromOverview(id),
    onSignin: id => void openTerminalFromOverview(id),
    onRetry: id => void overviewData.refresh([id]).catch(error),
  })
  function paintOverview() {
    if (!overviewShown) return
    const byId = Object.fromEntries(store.state.profiles.map(profile => [profile.id, profile]))
    const rows = overviewData.snapshot()
    if (!rows.length) {
      const hasProfiles = store.state.profiles.length > 0
      const title = hasProfiles ? '没有匹配的服务器' : '暂无服务器连接'
      if (overviewTitle.textContent !== title) overviewTitle.textContent = title
    }
    overview.querySelector('[data-overview-refresh]').disabled = !rows.length
    overviewView.render(rows, id => byId[id] || { id })
    const warn = Number(store.state.ui.warnThreshold) || 85
    const live = rows.filter(row => row.state === 'live').length
    const alert = rows.filter(row => row.sample && rowAlertLevel(row.sample, warn) !== '').length
    const manual = rows.filter(row => row.state === 'manual').length
    const failed = rows.filter(row => row.state === 'failed').length
    overview.querySelector('.sov-summary').innerHTML = `<span><i class="sov-dot" data-level="${alert ? 'danger' : live ? '' : 'off'}"></i><strong>${rows.length}</strong> 台服务器</span>${live ? `<span><strong>${live}</strong> 台在线</span>` : ''}${alert ? `<span><strong>${alert}</strong> 台告警</span>` : ''}${manual ? `<span><strong>${manual}</strong> 台待登录</span>` : ''}${failed ? `<span><strong>${failed}</strong> 台连接失败</span>` : ''}`
  }
  /** Highest threshold any headline metric crossed in a sample; '' when everything is under the warn line. */
  function rowAlertLevel(sample, warn) {
    const values = [sample.cpuPercent, sample.memPercent, ...(sample.disks || []).map(disk => disk.usedPercent), ...(sample.gpus || []).map(gpu => gpu.utilPercent)]
    return values.some(value => Number.isFinite(value) && value >= warn) ? 'alert' : ''
  }
  let overviewShown = false
  /**
   * The overview covers the workspace while no terminal session exists, and can be brought back
   * over the terminals from the session context bar. Hiding it never stops monitoring: sessions and
   * background monitors keep feeding rows either way, and only leaving the page releases connections.
   */
  function syncOverviewVisibility() {
    const show = mode === 'shell' && (bridge.sessions.size === 0 || overviewPinned)
    if (show === overviewShown) return
    overviewShown = show
    overview.hidden = !show
    workspace.classList.toggle('has-overview', show)
    const toggle = contextActions.querySelector('[data-overview-toggle]')
    if (toggle) { toggle.hidden = mode !== 'shell' || bridge.sessions.size === 0; toggle.setAttribute('aria-pressed', String(show)) }
    if (show) {
      void ensureOverview().catch(error)
      requestAnimationFrame(() => { overviewView.resetPages(); paintOverview() })
    }
  }
  let overviewPinned = false
  /** (Re)conciles the monitor set with the saved profiles; the first run also loads the trust list. */
  async function ensureOverview() {
    if (trustedHosts == null) { try { trustedHosts = await host.ssh.workbench({ action: 'trust.list' }) } catch { trustedHosts = null } }
    overviewData.setInterval(Math.max(2000, Number(prefs.monitorInterval) || 5000))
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
  const overviewToggle = contextActions.querySelector('[data-overview-toggle]')
  overviewToggle.onclick = () => {
    overviewPinned = !overviewShown
    syncOverviewVisibility()
    if (overviewShown) { overviewView.resetPages(); paintOverview(); overviewView.focusFirst() } else bridge.termFocus?.()
  }
  overview.addEventListener('click', event => {
    if (overviewView.handleAction(event)) return
    if (event.target.closest('[data-overview-refresh]')) void ensureOverview().catch(error)
  })
  overview.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || isSshCompositionEvent(event) || event.target.closest('[data-act],button')) return
    const card = event.target.closest('[data-server]')
    if (card) { event.preventDefault(); overviewView.activate(card.dataset.server) }
  })
  // Leaving the view stops every monitor so nothing stays signed in to a server in the background.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void overviewData.stop().catch(() => {})
    else if (overviewShown) void overviewData.sync().then(paintOverview).catch(error)
  })
  window.addEventListener('pagehide', () => void overviewData.stop().catch(() => {}))
  host?.on('ssh.monitor', payload => { overviewData.applyStatus(payload?.status || payload); paintOverview() })

  const files = new RemoteFiles(filesElement, { session: remoteSession, mode: () => mode, request, error, message: toast, prompt: bridge.promptDialog, confirm: bridge.confirmDialog, menu: bridge.showContextMenu, copy: bridge.api.copyText, edit: (path,options) => safe(openFile)(path,options), inspect, transfers: () => openTool('transfers') })
  const localFiles=createLocalExplorer(localElement,{host,session:bridge.activeSession,open:openFile,menu:bridge.showContextMenu,error,formatBytes})
  const filePane=createFilePane(editorPane,{
    session:bridge.activeSession,confirm:bridge.confirmDialog,error,formatBytes,resumeButton,terminal:()=>changeView('terminal'),
    read:(doc,action,values={})=>doc.sessionId.startsWith('local:')?host.backend.call('local.file',[doc.sessionId,{action,path:doc.path,handleId:doc.handleId,...values}]):request(action,{sessionId:doc.sessionId,path:doc.path,...values}),
    reveal:()=>{focusOnly=false;view='files';app.dataset.view=view;document.documentElement.dataset.sshView=view;navigation.setView(view);if(mode!=='quick'&&!rightOpen)setRightOpen(true);paintRight()},
    back:()=>{changeView('files');(bridge.activeSession()?.kind==='local'?localElement:filesElement).querySelector('button:not(:disabled)')?.focus()},
    download:doc=>doc.sessionId.startsWith('local:')?host.localFiles.reveal(doc.handleId):files.download([doc.path]),
  })
  bridge.hasDirtyFile=id=>filePane.hasDirty(id)
  let layoutFrame=0,focusOnly=false,focusReturn='terminal',settingsOpen=false,settingsReturnFocus=null
  function scheduleLayout(){if(!layoutFrame)layoutFrame=requestAnimationFrame(()=>{layoutFrame=0;paintRight();bridge.activeSession()?.term?.fit()})}
  const navigation = createWorkspaceNavigation({ app, bridge, changeView, closeToolView, openSettings: section => void settings(section), onLayout:scheduleLayout })
  bridge.navigate = navigation.navigate

  /* 右侧工作列：只有进入服务器后才出现（未连接时列里全是空态，纯噪音）。
     用户的显隐偏好记在 ui.rightOpen；quick 小窗放不下并列，改整屏接管。 */
  let rightOpen = store.state.ui.rightOpen !== false
  function paintRight() {
    const shellMode=mode!=='quick',local=bridge.activeSession()?.kind==='local',toolView=['files','resources'].includes(view),width=app.clientWidth
    const preferred=parseFloat(right.style.width)||320,reserve=Math.max(480,Math.ceil((Number(bridge.activeSession()?.term?.raw?.options.fontSize)||13)*.61*80)+32),chrome=84
    const overlay=shellMode&&width<reserve+260+chrome,visible=!settingsOpen&&!focusOnly&&(shellMode?rightOpen&&(connected()||local&&view==='files')&&(!overlay||toolView):toolView)
    const leftOverlay=local&&!store.state.profiles.length||width<reserve+navigation.width()+chrome+(visible&&!overlay?preferred:0)
    navigation.setRoom(focusOnly||leftOverlay)
    right.dataset.local=String(local); app.dataset.settingsOpen=String(settingsOpen)
    app.dataset.rightOpen=String(shellMode&&visible&&!overlay);app.dataset.rightOverlay=String(visible&&overlay)
    right.style.maxWidth=!shellMode?'none':overlay?'calc(100% - var(--ssh-rail) - 12px)':`${Math.max(260,width-chrome-reserve-(leftOverlay||store.state.ui.sidebarCollapsed?0:navigation.width()))}px`
    right.hidden = !visible
    focusButton.hidden=!shellMode||!terminalReady();focusButton.textContent=focusOnly?'退出专注':'专注终端';focusButton.setAttribute('aria-pressed',String(focusOnly))
    // 开关在会话上下文条里，那条本身就只在连接后出现；这里只需管「小窗口放不下并列」。
    const toggle = contextActions.querySelector('[data-side-toggle]')
    toggle.hidden = !shellMode
    toggle.setAttribute('aria-pressed', String(visible))
    toggle.textContent = visible ? '收起右侧' : '右侧面板'
  }
  const layoutObserver=new ResizeObserver(scheduleLayout);layoutObserver.observe(app);layoutObserver.observe(right)
  workspace.addEventListener('pointerdown',event=>{if(app.dataset.rightOverlay==='true'&&event.target.closest('.term-host'))changeView('terminal')},true)
  right.addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.defaultPrevented&&!event.isComposing&&(app.dataset.rightOverlay==='true'||mode==='quick')&&!event.target.closest('input,textarea,[contenteditable=true],.monaco-editor')&&!editorPane.classList.contains('open')){event.preventDefault();changeView('terminal')}})
  function toggleFocus(){if(focusOnly){focusOnly=false;changeView(focusReturn)}else{focusReturn=view;focusOnly=true;navigation.closeOverlay();changeView('terminal')}scheduleLayout()}
  focusButton.onclick=toggleFocus
  function setRightOpen(open) { rightOpen = !!open; if (!rightOpen) filePane.hide(); store.setUi({ rightOpen }); paintRight(); requestAnimationFrame(() => bridge.activeSession()?.term?.fit()) }
  function closeToolView(target) {
    if (target === 'files' && editorPane.classList.contains('open')) return changeView('files')
    if (mode !== 'quick' && app.dataset.rightOverlay !== 'true') setRightOpen(false)
    changeView('terminal')
  }
  contextActions.querySelector('[data-side-toggle]').onclick = () => {if(right.hidden){focusOnly=false;changeView('files')}else closeToolView()}

  function changeView(next, dismissOverlays = true) {
    if (next === 'resources' && bridge.activeSession()?.kind === 'local') return toast('服务器资源仅在 SSH 会话中可用')
    if (next === 'connections') { navigation.revealConnections(); return }
    if (dismissOverlays) navigation.dismissOverlays()
    if (next === 'terminal' && overviewPinned) { overviewPinned = false; syncOverviewVisibility() }
    const settingsPage = main.querySelector('.wb-settings-page'); if (settingsPage) settingsPage.hidden = true
    settingsOpen=false;if(next!=='terminal')focusOnly=false
    view = next; app.dataset.view = view; document.documentElement.dataset.sshView = view
    navigation.setView(view)
    filePane.hide(); paintRight()
    if (next === 'files') {
      if (mode !== 'quick' && !rightOpen) setRightOpen(true)
      if (bridge.activeSession()?.kind==='local') localFiles.render()
      else if (!files.state.entries.length) void files.refresh(); else files.render()
    }
    if (next === 'resources') { if (mode !== 'quick' && !rightOpen) setRightOpen(true); dock.classList.add('open'); void loadTool(); dock.scrollIntoView({ block: 'nearest' }) }
    if (next === 'terminal') {
      editorPane.classList.remove('open'); document.querySelector('#panel-term').classList.add('active')
      const opener = document.activeElement
      requestAnimationFrame(() => {
        bridge.activeSession()?.term?.fit()
        if (document.activeElement === opener && view === 'terminal' && !settingsOpen && !(app.dataset.compactNavigation === 'true' && app.dataset.sidebarOpen === 'true') && !document.querySelector('#drawer.open,#ctx-menu.show,.modal-root.show,dialog[open]') && sshIndexedView.isForeground() && !document.hidden) bridge.termFocus()
      })
    }
  }
  function setMode(next) {
    mode = next; document.documentElement.dataset.launchMode = mode
    bridge.renderLeft()
    bridge.renderRight()
    navigation.setMode(mode)
    if (mode === 'quick') void host?.ui?.resize?.({ width: 720, height: 420 })
    paintRight()
    if (!settingsOpen) changeView(view, false)
    if (!terminalReady() && mode === 'quick' && !settingsOpen && !app.querySelector('#drawer.open')) navigation.revealConnections()
    bridge.mountActiveTerminal()
    requestAnimationFrame(() => bridge.activeSession()?.term?.fit())
  }
  host?.onModeChange?.(setMode)
  setMode(host?.getLaunchMode?.() || mode)
  contextActions.querySelectorAll('[data-command]').forEach(button => button.onclick = () => safe(() => registry.run(button.dataset.command))())
  dock.querySelectorAll('[data-tool]').forEach(button => button.onclick = () => openTool(button.dataset.tool))
  dock.querySelector('[data-tool-close]').onclick = () => { dock.classList.remove('open'); if (view === 'resources') changeView(mode === 'quick' ? 'terminal' : 'files'); else bridge.activeSession()?.term?.fit() }
  dock.querySelector('[data-tool-refresh]').onclick = safe(() => loadTool())
  dock.querySelector('input').oninput = () => renderTool()

  function inspect(title, content) { createDialog({ title, content: `<pre class="wb-inspect">${esc(content)}</pre>` }) }
  function command(id, label, run, shortcut = '', options = {}) { registry.register({ id, label, run: safe(run), shortcut, ...options }) }
  command('palette', '快捷命令列表', () => palette(), 'Mod+Shift+P', { inEditor: true })
  command('settings', 'SSH 插件设置', () => settings(), 'Mod+Shift+,', { inEditor: true })
  command('desktop', '在桌面展开', () => host.ui.openInShell())
  command('new', '新建连接', () => bridge.openProfileForm(null), 'Mod+Shift+N')
  command('import-ssh', '导入 OpenSSH config', importConfig)
  command('terminal', '返回终端', () => changeView('terminal'), 'Mod+Shift+T', { inEditor: true })
  command('focus-terminal','专注终端 / 恢复布局',toggleFocus,'Mod+Shift+J',{inEditor:true,enabled:terminalReady})
  command('files', '打开文件侧栏', () => changeView('files'), 'Mod+Shift+E', { inEditor:true })
  command('open-file-intent','在侧栏打开命令中的文件',()=>openCommandFile(bridge.activeSession()),'Mod+Shift+O',{inEditor:true,terminalShortcut:true,enabled:terminalReady})
  command('transfers', '传输任务', () => openTool('transfers'))
  command('history', '命令历史', () => palette('history'), 'Mod+Shift+H', { inEditor: true })
  command('find', '查找终端内容', () => bridge.openTermSearch(), mac ? 'Mod+F' : 'Mod+Shift+F', { inEditor: true, terminalShortcut: true })
  command('completion', '显示命令补全', () => { if (!bridge.activeSession()?.term?.readCommand?.()) return toast('请回到已识别的空闲命令行；旧会话可重新连接'); return bridge.runCompletion(true) }, 'Mod+Shift+Space', { inEditor: true, terminalShortcut: true })
  command('completion-previous', '选择上一条补全候选', () => bridge.completionMove(-1), 'Alt+ArrowUp', { inEditor: true, terminalShortcut: true, enabled: () => bridge.completionVisible() })
  command('completion-next', '选择下一条补全候选', () => bridge.completionMove(1), 'Alt+ArrowDown', { inEditor: true, terminalShortcut: true, enabled: () => bridge.completionVisible() })
  command('completion-accept', '填入选中的补全候选', () => bridge.completionAccept(), 'Alt+Enter', { inEditor: true, terminalShortcut: true, enabled: () => bridge.completionVisible() })
  bridge.completionShortcuts = () => Object.fromEntries([['trigger','completion'],['previous','completion-previous'],['next','completion-next'],['accept','completion-accept']].map(([key, id]) => [key, displaySshShortcut(registry.shortcut(id), mac)]))
  command('insert-selection', '填入终端选中命令', () => selectionCommand(false), 'Mod+Shift+I', { inEditor: true, terminalShortcut: true, enabled: terminalReady })
  command('execute-selection', '执行终端选中命令', () => selectionCommand(true), 'Mod+Shift+R', { inEditor: true, terminalShortcut: true, enabled: terminalReady })
  command('history-previous', '上一条终端历史', () => bridge.navigateHistory(-1), '', { inEditor: true, terminalShortcut: true, enabled: terminalReady })
  command('history-next', '下一条终端历史', () => bridge.navigateHistory(1), '', { inEditor: true, terminalShortcut: true, enabled: terminalReady })
  command('library', '命令库', () => settings('library'))
  command('split-session', '同一服务器新会话', async () => { const s = bridge.activeSession(), profile = store.findProfile(s?.profileId); if (profile) await bridge.connectProfile(profile, { newSession: true }) }, '', { enabled: connected })
  command('split-horizontal', '左右分屏终端', () => splitTerminal('horizontal'), 'Mod+Shift+\\', { enabled: terminalReady, inEditor: true })
  command('split-vertical', '上下分屏终端', () => splitTerminal('vertical'), '', { enabled: terminalReady })
  command('unsplit', '合并终端分屏', () => bridge.setTerminalLayout('single'), '', { enabled: bridge.canMergeTerminalSplit })
  command('broadcast', '广播命令到多个会话', broadcast, '', { enabled: connected })
  command('export-log', '导出当前终端日志', async () => {
    const session = bridge.activeSession(), buffer = session?.term?.raw?.buffer?.active
    const content = buffer ? Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString(true) || '').join('\n') : session?.buffer || ''
    const result = await host.shell.saveTextFile({ defaultName: `ssh-${store.findProfile(session?.profileId)?.name || 'terminal'}.log`, content }); if (result?.ok) toast('终端日志已保存')
  }, '', { enabled: terminalReady })
  command('clear', '清空终端显示', () => bridge.activeSession()?.term?.clear(), '', { enabled: terminalReady })
  command('processes', '查看进程', () => openTool('processes'), '', { enabled: connected })
  command('ports', '查看监听端口', () => openTool('ports'), '', { enabled: connected })
  command('services', '管理服务', () => openTool('services'), '', { enabled: connected })
  command('docker', '管理 Docker 容器', () => openTool('docker'), '', { enabled: connected })
  for (const [id, key] of Object.entries(prefs.shortcuts || {})) try { if (!isReservedSshShortcut(key, mac, id)) registry.setBinding(id, key) } catch { /* invalid saved bindings retain their defaults */ }
  window.addEventListener('ssh-activate-terminal', () => { changeView('terminal'); if (!document.hidden && sshIndexedView.isForeground()) void host?.ui?.focus?.().catch(error) })
  window.addEventListener('ssh-terminal-command', event => { void registry.run(event.detail) })
  document.addEventListener('keydown', event => {
    if (isSshCompositionEvent(event) || event.defaultPrevented || event.target.closest?.('[data-binding]') || document.querySelector('dialog[open],.modal-root.show')) return
    // macOS Control belongs to the remote terminal; Mod shortcuts require Command.
    if (mac && event.ctrlKey && !event.metaKey) return
    const chord = normalizeShortcut(event), bound = registry.list().find(command => registry.shortcut(command.id) === chord)
    if (!canRouteSshShortcut(bound, event.target, bridge.activeSession())) return
    const inEditor = !!event.target.closest?.('.xterm,.ssh-inline-draft,.wb-editor-pane,input,textarea')
    if (registry.handle(event, { inEditor })) event.stopImmediatePropagation()
  }, true)
  document.addEventListener('focusin', event => { void host?.ui?.setInputContext?.(event.target.closest('dialog,[role="dialog"]') ? 'overlay' : event.target.closest('.xterm,.term-fallback,.ssh-inline-draft') ? 'terminal' : event.target.closest('.wb-editor-pane,input,textarea') ? 'editor' : 'workbench') })
  const authDialogs = new Map()
  host?.on('ssh.auth', event => {
    let answered = false
    const dialog = createDialog({ title: `服务器认证 · ${event.host}`, content: `${event.instructions ? `<p>${esc(event.instructions)}</p>` : ''}<form class="wb-settings-form">${event.prompts.map((p,i) => `<label>${esc(p.prompt)}<input data-answer="${i}" type="${p.echo ? 'text' : 'password'}" autocomplete="off" required></label>`).join('')}<button class="btn primary">继续连接</button></form>`, onClose: () => { authDialogs.delete(event.sessionId); if (!answered) void request('auth.respond', { id: event.challengeId }).catch(() => {}) } })
    authDialogs.set(event.sessionId, dialog)
    dialog.body.querySelector('form').onsubmit = formEvent => { formEvent.preventDefault(); void safe(async () => { const answers = [...dialog.body.querySelectorAll('[data-answer]')].map(input => input.value); await request('auth.respond', { id: event.challengeId, answers }); answered = true; dialog.close() })() }
    dialog.body.querySelector('input')?.focus()
  })
  host?.on('ssh.error', event => { const dialog = authDialogs.get(event.sessionId); if (dialog) dialog.close() })

  async function splitTerminal(layout) {
    const original = bridge.activeSession()
    const others = [...bridge.sessions.values()].filter(s => s !== original && s.sessionId)
    const dialog = createDialog({ title: layout === 'horizontal' ? '左右分屏' : '上下分屏', content: `<label>另一侧会话<select class="wb-split-target"><option value="new">${original.kind === 'local' ? '新建本机终端' : '为当前服务器新建会话'}</option>${others.map(s => `<option value="${esc(s.tabId)}">${esc(s.title || store.findProfile(s.profileId)?.name || s.profileId)}</option>`).join('')}</select></label><button class="btn primary" data-split>分屏</button>` })
    dialog.body.querySelector('[data-split]').onclick = safe(async () => {
      const value = dialog.body.querySelector('select').value; dialog.close()
      const next = value === 'new' ? original.kind === 'local' ? await bridge.openLocal() : await bridge.connectProfile(store.findProfile(original.profileId), { newSession: true }) : bridge.sessions.get(value)
      if (next) { bridge.setTerminalLayout(layout, [original.tabId, next.tabId]); changeView('terminal') }
    })
  }
  async function importConfig() {
    const handles = await host.localFiles.pick({ kind: 'file' }); if (!handles?.length) return
    const result = await request('config.import', { localHandleId: handles[0].id })
    if (!result.profiles.length) return toast('未找到明确命名的 Host；通配 Host 仅作为默认配置', 'warn')
    const dialog = createDialog({ title: '导入 OpenSSH 连接', content: `<p>将导入 ${result.profiles.length} 个连接。私钥文件需在连接时重新选择授权，密码在连接时输入。</p><div class="wb-import-hosts">${result.profiles.map((p,i) => `<label><input type="checkbox" value="${i}" checked><strong>${esc(p.name)}</strong><small>${esc(p.username)}@${esc(p.host)}:${p.port} · ${p.authType === 'agent' ? 'SSH Agent' : p.authType === 'key' ? '私钥' : '密码'}${p.jumps?.length ? ` · ${p.jumps.length} 级跳板` : ''}</small></label>`).join('')}</div>${result.warnings.map(w => `<p class="wb-inline-error">${esc(w)}</p>`).join('')}<button class="btn primary" data-import>导入所选</button>` })
    dialog.body.querySelector('[data-import]').onclick = safe(async () => {
      const selected = [...dialog.body.querySelectorAll('input:checked')].map(el => result.profiles[Number(el.value)])
      for (const profile of selected) {
        if (!await store.upsertProfile({ ...profile, id: store.uid('prof'), tags: ['OpenSSH'], groupId: '', env: 'dev' })) return
      }
      dialog.close(); bridge.renderLeft(); toast(`已导入 ${selected.length} 个连接`)
    })
  }

  function palette(kind = 'all') {
    let current = 0, items = []
    const dialog = createDialog({ title: kind === 'history' ? '命令历史' : '快捷命令', className: 'wb-palette', content: '<input class="wb-palette-search" placeholder="搜索操作、常用命令或历史" aria-label="搜索命令"><div class="wb-palette-items" role="listbox"></div><details class="ssh-inline-help"><summary>键盘操作</summary><p><kbd>↑</kbd> <kbd>↓</kbd> 循环选择，<kbd>Enter</kbd> 确认，<kbd>Esc</kbd> 关闭。历史与常用命令只填入，不自动执行。</p></details>' })
    const input = dialog.body.querySelector('input'), list = dialog.body.querySelector('[role=listbox]')
    function render() {
      const q = input.value.toLowerCase(), profileId = bridge.activeSession()?.profileId
      const commands = kind === 'history' ? [] : registry.list(q).filter(c => c.id !== 'palette').map(c => ({ label: c.label, detail: registry.shortcut(c.id), run: () => registry.run(c.id) }))
      const snippets = kind === 'history' ? [] : store.state.snippets.filter(s => `${s.title} ${s.command}`.toLowerCase().includes(q)).map(s => ({ label: s.title || s.command, detail: s.command, run: () => fillCommand(s.command) }))
      const history = store.state.history.filter(h => (!profileId || h.profileId === profileId) && h.command.toLowerCase().includes(q)).slice(0, 60).map(h => ({ label: h.command, detail: new Date(h.ts).toLocaleString(), run: () => fillCommand(h.command) }))
      items = [...commands, ...snippets, ...history]; current = Math.min(current, Math.max(0, items.length - 1))
      list.innerHTML = items.length ? items.map((x, i) => `<button role="option" aria-selected="${i === current}" data-index="${i}" class="${i === current ? 'selected' : ''}"><span>${esc(x.label)}</span><small>${esc(x.detail)}</small></button>`).join('') : '<div class="wb-empty">没有匹配的命令</div>'
      list.querySelectorAll('button').forEach(button => button.onclick = () => choose(Number(button.dataset.index)))
      list.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
    }
    function choose(index) { const item = items[index]; if (item) { dialog.close(); void safe(item.run)() } }
    input.oninput = () => { current = 0; render() }
    input.onkeydown = event => {
      if (isSshCompositionEvent(event)) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); current = (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % (items.length || 1); render() }
      else if (event.key === 'Enter') { event.preventDefault(); choose(current) }
    }
    render(); input.focus()
  }
  async function fillCommand(text) {
    const session = bridge.activeSession()
    if (!session?.sessionId) throw new Error('请先连接服务器')
    if (/[\x00-\x1f\x7f]/.test(text)) {
      const dialog = createDialog({ title: '多行命令', content: `<p>这段命令包含换行或控制字符，请复制后检查，或使用广播面板明确执行。</p><pre class="wb-inspect">${esc(text)}</pre><button class="btn primary" data-copy>复制命令</button>` })
      dialog.body.querySelector('[data-copy]').onclick = safe(async () => { await bridge.api.copyText(text); dialog.close(); toast('命令已复制') })
      return
    }
    changeView('terminal')
    await bridge.fillHint(text)
  }
  async function broadcast() {
    const sessions = [...bridge.sessions.values()].filter(s => s.kind !== 'local' && s.sessionId && s.status === 'connected')
    const dialog = createDialog({ title: '广播命令', content: `<div class="wb-broadcast-targets" role="group" aria-label="目标服务器">${sessions.map(s => `<label><input type="checkbox" value="${esc(s.sessionId)}">${esc(store.findProfile(s.profileId)?.name || s.profileId)}</label>`).join('')}</div><textarea class="wb-broadcast-command" rows="4" placeholder="输入要执行的命令" aria-label="广播命令"></textarea><button class="btn primary" data-run>执行到所选服务器</button><pre class="wb-inspect" data-result></pre>` })
    dialog.body.querySelector('[data-run]').onclick = safe(async () => {
      const targets = [...dialog.body.querySelectorAll('input:checked')].map(x => x.value), commandText = dialog.body.querySelector('textarea').value.trim()
      if (!targets.length || !commandText) throw new Error('请选择目标服务器并输入命令')
      if (!await bridge.confirmDialog(`将向 ${targets.length} 台服务器执行：\n${commandText}`, { title: '确认广播', okText: '执行', danger: true })) return
      const output = dialog.body.querySelector('[data-result]'); output.textContent = ''; dialog.body.querySelector('[data-run]').disabled = true
      await Promise.all(targets.map(async sessionId => {
        const session = sessions.find(s => s.sessionId === sessionId), name = store.findProfile(session.profileId)?.name || sessionId
        try { const result = await host.ssh.exec({ sessionId, command: commandText, timeoutMs: 30000 }); output.textContent += `${name} · exit ${result.exitCode}\n${result.stdout}${result.stderr}\n` }
        catch (e) { output.textContent += `${name} · ${e.message}\n` }
      })); dialog.body.querySelector('[data-run]').disabled = false
    })
  }

  function openTool(next) {
    tool = next
    dock.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === tool))
    changeView('resources')
  }
  const transferStatuses = new Map()
  async function loadTool(silent = false) {
    const revision = ++toolRevision, selectedTool = tool, sessionId = remoteSession()?.sessionId, body = dock.querySelector('.wb-tool-body'), scroll = body.scrollTop
    if (!silent) body.innerHTML = '<div class="pk-empty-state" role="status">正在读取…</div>'
    let data, platform
    try {
      if (selectedTool === 'history') data = store.state.history.filter(h => !bridge.activeSession() || h.profileId === bridge.activeSession().profileId)
      else if (selectedTool === 'transfers') {
        data = await request('transfer.list')
        for (const task of data) {
          if (task.status === 'completed' && transferStatuses.get(task.id) !== 'completed' && task.sessionId === sessionId) void files.refresh()
          transferStatuses.set(task.id, task.status)
        }
      }
      else if (selectedTool === 'tunnels') data = await request('tunnel.list')
      else if (!connected()) { toolData = []; body.innerHTML = '<div class="pk-empty-state" role="status"><strong class="pk-empty-title">尚未连接服务器</strong></div>'; return }
      else {
        ;[data, platform] = await Promise.all([request(`system.${selectedTool}`, { sessionId }), lastSample ? Promise.resolve(lastSample) : request('system.snapshot', { sessionId })])
      }
      if (revision === toolRevision) { toolData = data; if (platform) lastSample = platform; renderTool(); if (silent) body.scrollTop = scroll }
    } catch (e) { if (revision === toolRevision) body.innerHTML = `<div class="wb-inline-error">${esc(e.message)}<p>请检查当前账号权限及服务器工具是否可用。</p></div>` }
  }
  function table(headers, rows) {
    const numeric = title => ['PID', 'CPU', '内存', '本地端口', '端口'].includes(title)
    const widths = headers.map(title => numeric(title) ? 90 : title === '操作' ? 260 : ['命令','来源 → 目标','说明','镜像','指纹'].includes(title) ? 280 : 160)
    const markup = document.createElement('template')
    markup.innerHTML = `<table class="wb-data-table" style="--table-width:${widths.reduce((sum, width) => sum + width, 0)}px"><colgroup>${widths.map(width => `<col style="width:${width}px">`).join('')}</colgroup><thead><tr>${headers.map(title => `<th scope="col" class="${numeric(title) ? 'numeric' : ''}">${esc(title)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`
    for (const row of markup.content.querySelectorAll('tbody tr')) [...row.cells].forEach((cell, index) => { if (numeric(headers[index])) cell.classList.add('numeric'); if (headers[index] === '操作') cell.classList.add('actions'); else if (!cell.title) cell.title = cell.textContent })
    return markup.innerHTML
  }
  function renderTool() {
    const body = dock.querySelector('.wb-tool-body'), query = mode === 'quick' ? '' : dock.querySelector('input').value.trim().toLowerCase(), data = query ? toolData.filter(item => JSON.stringify(item).toLowerCase().includes(query)) : toolData
    const noMatches = !!(toolData.length && query)
    dock.querySelector('.wb-tool-status').textContent = `${data.length} 项${lastSample?.platform ? ' · ' + ({ linux: 'Linux', darwin: 'macOS', win32: 'Windows' })[lastSample.platform] : ''}`
    if (tool === 'tunnels') {
      body.innerHTML = `<div class="wb-table-actions"><button data-create-tunnel ${connected() ? '' : 'disabled'}>新建隧道</button></div>` + (data.length ? table(['方向', '本地端口', '目标', '操作'], data.map(x => `<tr><td>${x.direction === 'local' ? '本地转发' : '远程转发'}</td><td>${x.localPort}</td><td>${esc(x.remoteHost)}:${x.remotePort}</td><td><button data-close-tunnel="${esc(x.id)}">关闭</button></td></tr>`)) : `<div class="pk-empty-state" role="status"><strong class="pk-empty-title">${noMatches ? '没有匹配的隧道' : '暂无隧道'}</strong></div>`)
      body.querySelector('[data-create-tunnel]').onclick = newTunnel
      body.querySelectorAll('[data-close-tunnel]').forEach(b => b.onclick = safe(async () => { await request('tunnel.close', { id: b.dataset.closeTunnel }); await loadTool() })); return
    }
    if (!data.length) { body.innerHTML = `<div class="pk-empty-state" role="status"><strong class="pk-empty-title">${noMatches ? '没有匹配的记录' : '暂无记录'}</strong></div>`; return }
    const rows = data.slice(0, 2000)
    if (tool === 'processes') body.innerHTML = table(['PID','进程','用户','CPU','内存','操作'], rows.map(x => `<tr><td>${x.pid}</td><td title="${esc(x.name)}">${esc(x.name)}</td><td>${esc(x.user || '—')}</td><td>${x.cpuPercent == null ? '—' : x.cpuPercent.toFixed(1) + '%'}</td><td>${formatBytes(x.memoryBytes)}</td><td><button data-stop="${x.pid}" ${x.startTime && x.pid > 1 ? '' : 'disabled'}>${lastSample?.platform === 'win32' ? '终止' : '停止'}</button><button data-kill="${x.pid}" title="强制终止" ${x.startTime && x.pid > 1 ? '' : 'disabled'}>强制</button></td></tr>`))
    if (tool === 'ports') body.innerHTML = table(['协议','监听地址','端口','PID / 进程','操作'], rows.map(x => `<tr><td>${esc(x.protocol)}</td><td>${esc(x.address)}</td><td>${x.port}</td><td>${x.pid || '无权读取'} ${esc(x.process || '')}</td><td><button data-port-stop="${x.pid || ''}" ${x.pid > 1 ? '' : 'disabled'}>结束占用进程</button></td></tr>`))
    if (tool === 'services') body.innerHTML = table(['服务','状态','说明','操作'], rows.map((x,i) => `<tr><td>${esc(x.name)}</td><td>${esc(x.state)}</td><td>${esc(x.description || '')}</td><td>${['start','stop','restart'].map(op => `<button data-service="${i}" data-operation="${op}">${({ start:'启动',stop:'停止',restart:'重启' })[op]}</button>`).join('')}</td></tr>`))
    if (tool === 'docker') body.innerHTML = table(['容器','镜像','状态','端口','操作'], rows.map((x,i) => `<tr><td>${esc(x.Names)}</td><td>${esc(x.Image)}</td><td>${esc(x.Status)}</td><td>${esc(x.Ports)}</td><td>${['start','stop','restart','logs','inspect'].map(op => `<button data-docker="${i}" data-operation="${op}">${({ start:'启动',stop:'停止',restart:'重启',logs:'日志',inspect:'详情' })[op]}</button>`).join('')}</td></tr>`))
    if (tool === 'history') body.innerHTML = table(['命令','时间','操作'], rows.map((x,i) => `<tr><td><code>${esc(x.command)}</code></td><td>${new Date(x.ts).toLocaleString()}</td><td><button data-history="${i}">填入终端</button></td></tr>`))
    if (tool === 'transfers') body.innerHTML = table(['传输','来源 → 目标','进度','状态','操作'], rows.map(x => `<tr><td>${({ upload: '上传', download: '下载', copy: '服务器复制', move: '移动' })[x.direction] || x.direction}</td><td title="${esc(x.source)} → ${esc(x.destination)}">${esc(x.source.split(/[\\/]/).pop())} → ${esc(x.destination)}</td><td>${formatBytes(x.transferred)} / ${x.total ? formatBytes(x.total) : '计算中'}</td><td title="${esc(x.error || '')}">${({ queued:'等待中',running:'传输中',completed:'完成',failed:'失败',cancelled:'已取消' })[x.status]}${x.error ? `<small>${esc(x.error)}</small>` : ''}</td><td>${['running','queued'].includes(x.status) ? `<button data-cancel-transfer="${esc(x.id)}">取消</button>` : ['failed','cancelled'].includes(x.status) && x.canRetry !== false ? `<button data-retry-transfer="${esc(x.id)}">${x.resumable ? '校验并续传' : '重试'}</button>${x.resumable ? `<button data-restart-transfer="${esc(x.id)}">重新开始…</button>` : ''}${/已存在/.test(x.error || '') ? `<button data-overwrite-transfer="${esc(x.id)}">覆盖重试…</button>` : ''}` : ''}</td></tr>`))
    body.querySelectorAll('[data-stop],[data-kill],[data-port-stop]').forEach(button => button.onclick = safe(async () => {
      const sessionId = bridge.activeSession()?.sessionId
      const pid = Number(button.dataset.stop || button.dataset.kill || button.dataset.portStop), force = !!button.dataset.kill
      const processes = tool === 'ports' ? await request('system.processes') : toolData, process = processes.find(p => p.pid === pid)
      if (!process?.startTime) throw new Error('无法验证进程身份，请刷新列表')
      if (!await bridge.confirmDialog(`${lastSample?.platform === 'win32' ? 'Windows 将终止该进程。' : force ? '发送 SIGKILL，进程无法保存未完成的工作。' : '发送 SIGTERM，请求进程退出。'}\nPID ${pid} · ${process.name}`, { title: '确认结束进程', okText: '结束进程', danger: true })) return
      await request('process.signal', { sessionId, pid, startTime: process.startTime, signal: force ? 'KILL' : 'TERM', confirmed: true }); await loadTool()
    }))
    body.querySelectorAll('[data-service],[data-docker]').forEach(button => button.onclick = safe(async () => {
      const sessionId = bridge.activeSession()?.sessionId
      const isDocker = button.dataset.docker !== undefined, item = rows[Number(isDocker ? button.dataset.docker : button.dataset.service)], operation = button.dataset.operation
      if (!['logs','inspect'].includes(operation) && !await bridge.confirmDialog(`${button.textContent} ${item.Names || item.name}？`, { title: '确认服务器操作', okText: button.textContent, danger: operation !== 'start' })) return
      const result = await request(isDocker ? 'docker.action' : 'service.action', { sessionId, name: item.name, id: item.ID, operation, confirmed: true })
      if (['logs','inspect'].includes(operation)) inspect(`${item.Names} · ${button.textContent}`, result); else await loadTool()
    }))
    body.querySelectorAll('[data-history]').forEach(button => button.onclick = safe(() => fillCommand(rows[Number(button.dataset.history)].command)))
    body.querySelectorAll('[data-restart-transfer]').forEach(button => button.onclick = safe(async () => { if (!await bridge.confirmDialog('删除该任务的临时断点文件并从头开始？已成功传输的文件会保留。', { title: '重新开始传输', okText: '重新开始' })) return; await request('transfer.retry', { id: button.dataset.restartTransfer, operation: 'restart' }); await loadTool() }))
    body.querySelectorAll('[data-retry-transfer],[data-overwrite-transfer]').forEach(button => button.onclick = safe(async () => { const overwrite = !!button.dataset.overwriteTransfer; if (overwrite && !await bridge.confirmDialog('覆盖目标目录中的同名文件？已有文件将被替换。', { title: '覆盖重试', okText: '覆盖', danger: true })) return; await request('transfer.retry', { id: button.dataset.retryTransfer || button.dataset.overwriteTransfer, overwrite, confirmed: overwrite }); await loadTool() }))
    body.querySelectorAll('[data-cancel-transfer]').forEach(button => button.onclick = safe(async () => { await request('transfer.cancel', { id: button.dataset.cancelTransfer }); await loadTool() }))
  }
  function newTunnel() {
    const sessionId = bridge.activeSession()?.sessionId
    const dialog = createDialog({ title: '新建 SSH 隧道', content: '<form class="wb-settings-form"><label>方向<select name="direction"><option value="local">本地 → 服务器</option><option value="remote">服务器 → 本地</option></select></label><label>本地端口<input name="localPort" type="number" min="1" max="65535" required value="13306"></label><label>远程目标主机<input name="remoteHost" value="127.0.0.1" required></label><label>远程端口<input name="remotePort" type="number" min="1" max="65535" required value="3306"></label><details class="ssh-inline-help"><summary>监听范围</summary><p>本地与远端监听均仅绑定 127.0.0.1；反向转发目标固定为本机 127.0.0.1。若转发被拒绝，请检查 sshd 配置。</p></details><button class="btn primary" type="submit">建立隧道</button></form>' })
    dialog.body.querySelector('form').onsubmit = event => { event.preventDefault(); void safe(async () => { const values = Object.fromEntries(new FormData(event.target)); await request('tunnel.open', { sessionId, ...values, localPort: Number(values.localPort), remotePort: Number(values.remotePort) }); dialog.close(); await loadTool() })() }
  }

  async function sample() {
    if (disposed || !connected() || sampleBusy || document.hidden) return
    const sessionId = bridge.activeSession().sessionId; sampleBusy = true
    publishResourceState({ loading: true })
    try {
      const value = await request('system.snapshot')
      if (disposed || bridge.activeSession()?.sessionId !== sessionId) return
      lastSample = value
      publishResourceState({ sample: value, sampledAt: value.ts || Date.now(), loading: false, error: '' })
      // The active session feeds its overview row from this same reading (sampleOtherSessions skips it).
      overviewData.applySessionSample(bridge.activeSession()?.profileId, value)
      paintOverview()
      const network = value.net.reduce((sum,x) => sum + x.rxKbps + x.txKbps, 0)
      // 右列是窄列：四个指标排成 2×2 小卡，点卡片进对应工具页。
      summary.innerHTML = `<button data-resource="processes"><span>CPU</span><strong>${percentage(value.cpuPercent)}</strong><small>${({ linux:'Linux',darwin:'macOS',win32:'Windows' })[value.platform] || ''}</small></button><button data-resource="processes"><span>内存</span><strong>${percentage(value.memPercent)}</strong><small>${formatBytes(value.memUsed)} / ${formatBytes(value.memTotal)}</small></button><button data-resource="disks"><span>磁盘</span><strong>${percentage(value.disks[0]?.usedPercent)}</strong><small>${esc(value.disks[0]?.mount || '')}</small></button><button data-resource="ports"><span>网络</span><strong>${network.toFixed(1)} KB/s</strong><small>收发合计</small></button>`
      summary.querySelectorAll('[data-resource]').forEach(button => button.onclick = () => { const resource = button.dataset.resource; if (resource === 'disks') inspect('磁盘使用', value.disks.map(d => `${d.mount} · ${percentage(d.usedPercent)} · ${formatBytes(d.used)} / ${formatBytes(d.total)}`).join('\n')); else openTool(resource) })
    } catch (e) {
      if (disposed || bridge.activeSession()?.sessionId !== sessionId) return
      publishResourceState({ loading: false, error: e?.message || '资源采集暂不可用' })
      summary.innerHTML = `<span class="wb-inline-error" title="${esc(e.message)}">资源采集暂不可用</span><button data-retry>重试</button>`; summary.querySelector('[data-retry]').onclick = sample
    } finally {
      sampleBusy = false
      if (!disposed && connected() && bridge.activeSession()?.sessionId !== sessionId) void sample()
    }
  }
  function onWorkspaceChange(event) {
    const session = bridge.activeSession(), key = session?.sessionId || session?.tabId || ''
    const profile = store.findProfile(session?.profileId)
    // 没选中连接时这一条不显示：空状态圆点、「SSH 工作区」占位标题和「从左侧选择连接」
    // 引导语都是重复信息（插件名已在壳标题栏）。
    context.dataset.idle = profile ? 'false' : 'true'
    context.querySelector('strong').textContent = session?.title || profile?.name || 'SSH 工作区'
    context.querySelector('.wb-session-target').textContent = profile ? `${profile.username}@${profile.host}:${profile.port || 22}` : '从左侧选择连接'
    context.querySelector('.wb-session-target').title = context.querySelector('.wb-session-target').textContent
    context.querySelector('.status-dot').className = `status-dot ${session?.status || ''}`
    context.querySelector('.wb-session-status').textContent = ({ connected: '已连接', connecting: '连接中', disconnected: '尚未重新连接', exited: '已退出' })[session?.status] || ''
    context.querySelector('[data-connect]').hidden = !!session?.sessionId || session?.status === 'connecting'
    statusbar.querySelector('.wb-connection-state').textContent = session ? `${session.title || profile?.name || session.profileId} · ${session.status === 'connected' ? (session.target?.shell || '已连接') : session.status === 'connecting' ? '连接中' : '未连接'}` : '未连接'
    statusbar.querySelector('.wb-connection-state').title = statusbar.querySelector('.wb-connection-state').textContent
    const changed = key !== activeKey
    if ((view === 'resources' && !connected()) || (view === 'files' && !terminalReady())) {
      if (settingsOpen) { view = 'terminal'; app.dataset.view = view; document.documentElement.dataset.sshView = view }
      else changeView('terminal', false)
    }
    navigation.syncRail()
    const liveIds=new Set([...bridge.sessions.values()].map(item=>item.sessionId).filter(Boolean));filePane.sync(liveIds);localFiles.sync(liveIds);files.sync(liveIds)
    publishResourceState({
      sessionId: remoteSession()?.sessionId || null,
      name: session?.title || profile?.name || '',
      target: profile ? `${profile.username}@${profile.host}:${profile.port || 22}` : '',
      status: session?.status || 'idle',
      ...(changed ? { sample: null, sampledAt: 0, loading: connected(), error: '' } : {}),
    })
    // 右侧工作列随会话出现：连上即显示；断开时收起（列内全是空态没有意义）。
    paintRight()
    // 会话表一空（全部关闭）总览重新接管工作区；出现任何会话则让位给终端。
    syncOverviewVisibility()
    if (changed) {
      activeKey = key; lastSample = null; toolRevision++; summary.innerHTML = connected() ? '<span>正在读取服务器资源…</span>' : '<span>连接后显示服务器资源</span>'
      if (session?.kind==='local') localFiles.render(); else void files.refresh()
      void sample()
      if (dock.classList.contains('open')) void loadTool()
    }
    if (event?.detail?.connected && !settingsOpen && !app.querySelector('#drawer.open')) changeView('terminal')
  }
  window.addEventListener('ssh-workspace-change', onWorkspaceChange)
  host?.on('ssh.exit', () => setTimeout(onWorkspaceChange, 0))
  onWorkspaceChange()
  bridge.refreshResources = sample
  let sampleTimer = setInterval(() => void sample(), Math.max(2000, Number(prefs.monitorInterval) || 5000))
  /* Other open sessions are sampled for the overview only; the workbench strip stays bound to the
     active one. Running them sequentially keeps the request queue short on a busy terminal. */
  const sessionSamplesInFlight = new Set()
  let overviewReconciled = '', sessionSampleTimer = null
  async function sampleOtherSessions() {
    if (disposed || document.hidden) return
    const live = [...bridge.sessions.values()].filter(session => session.kind !== 'local' && session.sessionId && session.status === 'connected')
    // A session appearing or leaving changes which servers need a background monitor.
    const signature = live.map(session => session.profileId).sort().join('\n')
    if (signature !== overviewReconciled) { overviewReconciled = signature; if (trustedHosts != null) void overviewData.sync().catch(() => {}) }
    for (const session of live) {
      if (session === bridge.activeSession() || sessionSamplesInFlight.has(session.sessionId)) continue
      sessionSamplesInFlight.add(session.sessionId)
      try {
        const sample = await request('system.snapshot', { sessionId: session.sessionId })
        if (disposed) return
        overviewData.applySessionSample(session.profileId, sample)
      } catch { /* the row keeps its last reading; the next round retries */ }
      finally { sessionSamplesInFlight.delete(session.sessionId) }
    }
    paintOverview()
  }
  sessionSampleTimer = setInterval(() => void sampleOtherSessions(), Math.max(2000, Number(prefs.monitorInterval) || 5000))
  window.addEventListener('ssh-session-sample', event => { overviewData.applySessionSample(event.detail.profileId, event.detail.sample); paintOverview() })
  /** One interval drives the active strip, the other open sessions and the background monitors together. */
  function applyMonitorInterval(ms) {
    const value = Math.max(2000, Number(ms) || 5000)
    prefs.monitorInterval = value
    clearInterval(sampleTimer); sampleTimer = setInterval(() => void sample(), value)
    clearInterval(sessionSampleTimer); sessionSampleTimer = setInterval(() => void sampleOtherSessions(), value)
    overviewData.setInterval(value)
  }
  transferTimer = setInterval(() => { if (dock.classList.contains('open') && tool === 'transfers') void loadTool(true) }, 1000)
  host?.onOut?.(()=>filePane.hide())
  document.addEventListener('visibilitychange',()=>{if(document.hidden)filePane.hide()})
  host?.onDestroy?.(() => { disposed = true; delete bridge.refreshResources; clearInterval(sampleTimer); clearInterval(sessionSampleTimer); clearInterval(transferTimer); layoutObserver.disconnect();syntaxTheme.disconnect();cancelAnimationFrame(layoutFrame);navigation.dispose(); overviewView.destroy(); void overviewData.stop().catch(() => {}); filePane.dispose() })
  host?.onEnter?.(event => { if (event.code === 'settings') void settings(); else if (event.code === 'files') changeView('files'); else onWorkspaceChange() })

  async function openFile(path, options={}) {
    const target=bridge.activeSession(),id=options.sessionId||target?.sessionId
    if (!id || target?.sessionId!==id) return false
    if (target.kind==='local' && !options.handleId) {
      const file=await localFiles.locate(path)
      if (!file || bridge.activeSession()!==target || options.valid && !options.valid()) return false
      return filePane.open(file.displayPath,{...options,sessionId:id,handleId:file.id})
    }
    return filePane.open(path,{...options,sessionId:id})
  }
  function openCommandFile(target) {
    const snapshot=target?.draft?.active ? target.draft.snapshot() : target?.term?.readCommand(), intent=snapshot && fileIntent(snapshot.text,snapshot.cwd,target.target?.shell)
    if (!intent || target!==bridge.activeSession()) return toast('请在空闲命令行输入 cat 或 vim 加一个文件名；管道、选项和展开表达式保留给终端')
    const valid=()=>{const now=target.draft?.active?target.draft.snapshot():target.term.readCommand();return target===bridge.activeSession() && now?.promptId===snapshot.promptId && now.text===snapshot.text && now.cwd===snapshot.cwd}
    return openFile(intent.path,{sessionId:target.sessionId,readOnly:intent.readOnly,valid})
  }
  bridge.matchFile=(line,target)=>store.state.ui.openFileCommands && target===bridge.activeSession() && fileIntent(line,target.term.readCommand()?.cwd,target.target?.shell)
  bridge.fileIntent=(line,target,valid)=>{
    const intent=bridge.matchFile(line,target)
    return intent ? openFile(intent.path,{sessionId:target.sessionId,readOnly:intent.readOnly,valid}) : null
  }

  async function settings(section = 'terminal') {
    navigation.dismissOverlays(); filePane.hide()
    if (!settingsOpen || !document.activeElement?.closest('.wb-settings-page')) settingsReturnFocus = document.activeElement
    settingsOpen=true;paintRight()
    let existing = document.querySelector('.wb-settings-page'); if (existing) { existing.hidden = false; navigation.setView('settings'); existing.querySelector(`[data-section="${section}"]`)?.click(); existing.querySelector('[data-back]').focus(); return }
    const page = document.createElement('section'); page.className = 'wb-settings-page'; page.setAttribute('aria-label', 'SSH 设置'); main.append(page); navigation.setView('settings')
    page.innerHTML = `<header><button data-back>← 返回工作区</button><strong>SSH 设置</strong></header><div class="wb-settings-layout"><nav>${[['appearance','界面主题'],['terminal','终端与历史'],['highlight','命令高亮'],['completion','命令提示'],['library','命令库'],['shortcuts','快捷键'],['monitor','资源监控'],['trust','可信服务器']].map(([id,label]) => `<button data-section="${id}">${label}</button>`).join('')}</nav><div class="wb-settings-content"></div></div>`
    const content = page.querySelector('.wb-settings-content')
    const close = () => { page.hidden = true;settingsOpen=false;paintRight(); navigation.setView(view); if (settingsReturnFocus?.isConnected && settingsReturnFocus.checkVisibility()) settingsReturnFocus.focus({preventScroll:true}); else bridge.termFocus() }
    page.querySelector('[data-back]').onclick = close
    page.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } })
    async function show(next) {
      section = next; navigation.setView(next === 'library' ? 'library' : 'settings'); page.querySelectorAll('[data-section]').forEach(button => button.classList.toggle('active', button.dataset.section === next))
      if (next === 'appearance') {
        const paper = normalizePaper(store.state.ui.paper)
        content.innerHTML = `<h2>界面主题</h2><div class="wb-theme-options" role="group" aria-label="纸面界面主题">${PAPER_OPTIONS.map((item) => `<button type="button" class="wb-theme-option" data-paper-option="${item.id}" aria-pressed="${paper === item.id}"><span class="wb-theme-swatch" aria-hidden="true">${item.swatch.map((c) => `<i style="background:${c}"></i>`).join('')}</span><strong>${item.label}</strong></button>`).join('')}</div><form class="wb-settings-form"><label class="wb-follow-theme"><input type="checkbox" name="followShellTheme" ${bridge.followShellTheme ? 'checked' : ''}>跟随 eNest 主题配色</label></form>`
        content.querySelectorAll('[data-paper-option]').forEach((button) => button.onclick = () => {
          const next2 = normalizePaper(button.dataset.paperOption)
          store.setUi({ paper: next2 }, true)
          applyPaper(next2)
          content.querySelectorAll('[data-paper-option]').forEach((item) => item.setAttribute('aria-pressed', String(item === button)))
        })
        const followBox = content.querySelector('input[name="followShellTheme"]')
        if (followBox) followBox.onchange = () => { void bridge.setFollowShellThemePref?.(followBox.checked) }
      }
      if (next === 'highlight') renderHighlightSettings(content,{store,apply:refreshSyntax})
      if (next === 'completion') renderCompletionSettings(content, { store, toast, openLibrary:() => show('library') })
      if (next === 'library') renderPackLibrary(content,{ library:bridge.library,host,confirm:bridge.confirmDialog,menu:bridge.showContextMenu,copy:bridge.api.copyText })
      if (next === 'terminal') {
        content.innerHTML = `<h2>终端与历史</h2><form class="wb-settings-form"><label>终端字号<input name="fontSize" type="number" min="10" max="28" value="${store.state.ui.fontSize || 13}"></label><label><input type="checkbox" name="selectCopy" ${store.state.ui.selectCopy ? 'checked' : ''}>选中后复制</label><label><input type="checkbox" name="recordHistory" ${store.state.ui.recordHistory ? 'checked' : ''}>记录识别到的命令历史</label><label><input type="checkbox" name="maskHistory" ${store.state.ui.maskHistory ? 'checked' : ''}>历史中的常见密钥字段脱敏</label><label><input type="checkbox" name="openFileCommands" ${store.state.ui.openFileCommands?'checked':''}>在侧栏打开单文件 cat / vim 等命令</label><button class="btn primary" type="submit">保存</button></form><details class="ssh-inline-help"><summary>历史采集与侧栏文件范围</summary><p>历史仅采集识别到的 Bash / Zsh 命令提示符，跳过密码输入和全屏程序。</p><p>侧栏打开仅接管空闲 Bash / Zsh 中的单个字面路径；管道、选项和多文件命令仍在终端执行。也可按 <kbd>${mac?'⌘':'Ctrl'}+Shift+O</kbd> 单次打开。</p></details>`
        const form=content.querySelector('form')
        form.onsubmit = event => { event.preventDefault(); store.setUi({ fontSize: Math.min(28, Math.max(10, Number(form.fontSize.value))), selectCopy: form.selectCopy.checked, recordHistory: form.recordHistory.checked, maskHistory: form.maskHistory.checked, openFileCommands:form.openFileCommands.checked }, true); for (const session of bridge.sessions.values()) session.term?.setFontSize(store.state.ui.fontSize); toast('设置已保存') }
      }
      if (next === 'shortcuts') {
        content.innerHTML = `<h2>快捷键</h2><details class="ssh-inline-help"><summary>修改方法与常用按键</summary><p>聚焦输入框后按组合键；按 <kbd>Backspace</kbd> 清除。此平台使用 ${mac ? 'Command / Option' : 'Ctrl / Alt'}，系统及终端保留键不可覆盖。</p><p>文件编辑：<kbd>Ctrl / ⌘ + S</kbd> 保存，写入前校验文件版本。</p><p>远端 shell：<kbd>Ctrl+C</kbd> 中断 · <kbd>Ctrl+D</kbd> EOF / 退出 · <kbd>Ctrl+Z</kbd> 挂起 · <kbd>Ctrl+L</kbd> 清屏<br><kbd>Ctrl+A / E</kbd> 行首 / 行尾 · <kbd>Ctrl+U / K</kbd> 删至行首 / 行尾 · <kbd>Ctrl+W</kbd> 删前词 · <kbd>Ctrl+R</kbd> 搜索历史。实际行为由远端 shell 决定。</p></details><div class="wb-shortcut-list">${registry.list().map(command => `<label><span>${esc(command.label)}</span><input readonly data-binding="${command.id}" value="${esc(displaySshShortcut(registry.shortcut(command.id), mac))}" placeholder="未设置"></label>`).join('')}</div><button data-reset>恢复默认快捷键</button>`
        content.querySelectorAll('[data-binding]').forEach(input => input.onkeydown = event => {
          event.preventDefault(); event.stopPropagation(); if (event.isComposing || ['Meta','Control','Shift','Alt'].includes(event.key)) return
          const value = event.key === 'Backspace' && !event.metaKey && !event.ctrlKey ? '' : [event.metaKey || event.ctrlKey ? 'Mod' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', event.code === 'Space' ? 'Space' : event.key.length === 1 ? event.key.toUpperCase() : event.key].filter(Boolean).join('+')
          if (isReservedSshShortcut(value, mac, input.dataset.binding)) { error(new Error(`此组合用于系统、远端终端或提示列表，请使用 ${mac ? 'Command' : 'Ctrl+Shift'} 组合键`)); return }
          try { registry.setBinding(input.dataset.binding, value); input.value = displaySshShortcut(value, mac); prefs.shortcuts = { ...registry.bindings }; void host.storage.set(PREFERENCES, prefs).catch(error) } catch (e) { error(e) }
        })
        content.querySelector('[data-reset]').onclick = () => { registry.bindings = {}; prefs.shortcuts = {}; void host.storage.set(PREFERENCES, prefs); void show('shortcuts') }
      }
      if (next === 'monitor') {
        content.innerHTML = `<h2>资源采集</h2><form class="wb-settings-form"><label>刷新间隔<select name="interval">${[2000,5000,10000,30000].map(n => `<option value="${n}" ${Number(prefs.monitorInterval) === n ? 'selected' : ''}>${n / 1000} 秒</option>`).join('')}</select></label><button class="btn primary">保存</button></form><details class="ssh-inline-help"><summary>采集范围</summary><p>打开工作台后，在后台读取可直接登录的已保存服务器，已有终端会话时复用该连接。需要密码、私钥授权或双因素时只标记，不弹窗。CPU 与网络速率按服务器独立计算。</p></details>`
        content.querySelector('form').onsubmit = event => { event.preventDefault(); applyMonitorInterval(Number(event.target.interval.value)); void host.storage.set(PREFERENCES, prefs); toast('刷新间隔已更新') }
      }
      if (next === 'trust') {
        content.innerHTML = '<h2>可信服务器</h2><details class="ssh-inline-help"><summary>指纹校验说明</summary><p>首次信任时记录服务器指纹，后续指纹变化会阻止连接。</p></details>'
        try { const hosts = await request('trust.list'); content.insertAdjacentHTML('beforeend', hosts.length ? table(['主机','指纹','首次连接','操作'], hosts.map((x,i) => `<tr><td>${esc(x.host)}:${x.port}</td><td><code>${esc(x.fingerprint)}</code></td><td>${new Date(x.firstSeen).toLocaleString()}</td><td><button data-forget="${i}">移除</button></td></tr>`)) : '<div class="wb-empty">尚无信任记录</div>'); content.querySelectorAll('[data-forget]').forEach(button => button.onclick = safe(async () => { const item = hosts[Number(button.dataset.forget)]; if (!await bridge.confirmDialog(`移除 ${item.host}:${item.port} 的已保存指纹？请先通过其他渠道核实服务器身份。下次连接将重新建立信任。`, { title: '移除服务器信任', danger: true })) return; await request('trust.remove', { name: `${item.host}:${item.port}`, confirmed: true }); await show('trust') })) } catch (e) { content.insertAdjacentHTML('beforeend', `<p class="wb-inline-error">${esc(e.message)}</p>`) }
      }
    }
    page.querySelectorAll('[data-section]').forEach(button => button.onclick = () => void show(button.dataset.section))
    await show(section)
    page.querySelector('[data-back]').focus()
  }
  if (host?.getEnterCode?.() === 'settings') void settings()
  sshIndexedView.ready()
  void sshLaunchIndex.refresh().catch(() => {})
}

const start = () => { void boot().catch(error => sshIndexedView.fail(error)) }
if (window.SshWorkbenchBridge) start()
else window.addEventListener('ssh-workbench-ready', start, { once: true })
