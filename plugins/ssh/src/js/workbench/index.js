/**
 * workbench/index.js — SSH 工作台编排：把壳层（layout）、命令（commands）、工具坞（dock）、
 * 设置页（settings）、服务器总览（overview）和文件面板装配起来，并驱动视图切换与资源采样。
 *
 * 这里是唯一持有可变视图状态（mode / view / settingsOpen / focusOnly / rightOpen）的地方；
 * 各子模块通过 ctx 读写。app.js 在 boot 末尾派发 ssh-workbench-ready 后由 workbench.js 调用 boot()。
 * 子模块之间存在环状调用（dock 需要 files，settings 需要 navigation），统一经 ctx 上的 getter 延迟取值。
 */
import { CommandRegistry, createDialog, escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { createSshHost } from '@enest/ssh-backend/client'
import { RemoteFiles } from '../files.js'
import { createFilePane } from '../filePane.js'
import { applySyntax } from '../commandHighlight.js'
import { sessionTitle } from '../services/display.js'
import { createLocalExplorer } from '../localExplorer.js'
import { fileIntent } from '../fileIntent.js'
import { createWorkspaceNavigation } from '../workspaceNavigation.js'
import { failSshStartup, sshIndexedView, sshLaunchIndex, sshResourceWidget } from '../launch-index.js'
import { publishResourceState, readSessionResources, lastActiveSessionResource } from '../resource-state.js'
import { MONITOR_INTERVAL_DEFAULT, MONITOR_INTERVAL_MIN, WARN_THRESHOLD, DANGER_THRESHOLD } from '../constants.js'
import { createWorkbenchLayout } from './layout.js'
import { createWorkbenchCommands } from './commands.js'
import { createDock, formatBytes, platformLabel } from './dock.js'
import { createSettings } from './settings.js'
import { networkTotal, rateText, rootDisk } from '../server-overview.js'
import { createOverview } from './overview.js'
import { createSshAssistant, togglePanel, disposeAssistant } from '../ai/index.mjs'

export { isSshCompositionEvent, canRouteSshShortcut } from './commands.js'

const host = createSshHost(window.enest || window.zapi)
const mac = /Mac/.test(navigator.platform)
const PREFERENCES = 'ssh.preferences.v2'

async function boot() {
  const bridge = window.SshWorkbenchBridge, store = bridge.store, app = document.querySelector('#app'), main = document.querySelector('.main'), workspace = document.querySelector('.workspace')
  if (!bridge || app.dataset.workbench) return
  app.dataset.workbench = 'ready'

  /* —— 共享可变状态（子模块经 ctx 读写）—— */
  const state = { mode: host?.getLaunchMode?.() || 'shell', view: 'terminal', tool: 'processes', toolRevision: 0, activeKey: '', lastSample: null, toolData: [], sampleBusy: false, disposed: false, rightOpen: store.state.ui.rightOpen !== false, settingsOpen: false, focusOnly: false, focusReturn: 'terminal', layoutFrame: 0 }
  const prefs = { shortcuts: {}, monitorInterval: MONITOR_INTERVAL_DEFAULT, ...await host?.storage?.get(PREFERENCES) }
  const registry = new CommandRegistry()
  let sampleTimer = null, statusTimer = null
  // filePane 提前用 let 声明。changeView 是函数声明会提升，而 createWorkbenchCommands
  // 在它下面几行就注册了 ssh-activate-terminal 监听器；该事件若在 filePane 赋值前到达，
  // 读取未初始化的 const 会抛「Cannot access before initialization」。
  // 提前声明后读到的是 undefined，下面按条件调用即可。
  let filePane

  /* —— 基础设施 —— */
  const refreshSyntax=()=>{applySyntax(store.state.ui.commandHighlight);for(const session of bridge.sessions.values())session.draft?.repaint()}
  refreshSyntax();const syntaxTheme=new MutationObserver(refreshSyntax);syntaxTheme.observe(document.documentElement,{attributes:true,attributeFilter:['data-paper','data-theme','data-scheme']})
  const toast = (message, type = 'info') => bridge.api.toast(message, type)
  const error = e => toast(e?.message || String(e), 'error')
  const safe = fn => (...args) => Promise.resolve().then(() => fn(...args)).catch(error)
  const remoteSession = () => bridge.activeSession()?.kind === 'local' ? null : bridge.activeSession()
  const connected = () => !!remoteSession()?.sessionId, terminalReady = () => !!bridge.activeSession()?.sessionId
  const request = (action, values = {}) => {
    if (!host?.ssh?.workbench) return Promise.reject(new Error('请更新宿主以使用 SSH 工作台'))
    const input = { action, sessionId: remoteSession()?.sessionId, ...values }; if (input.sessionId?.startsWith('local:')) return Promise.reject(new Error('本机终端不是 SSH 服务器'))
    return host.ssh.workbench(input)
  }
  const snapshotSession = sessionId => readSessionResources(sessionId, id => request('system.snapshot', { sessionId: id }))
  const inspect = (title, content) => createDialog({ title, content: `<pre class="wb-inspect">${esc(content)}</pre>` })

  /* —— 壳层（下一轮 IDE 改造替换点）：只注入 DOM，回调全部转发到下方编排函数 —— */
  const layout = createWorkbenchLayout({
    app, main, workspace, bridge, safe,
    getMode: () => state.mode,
    changeView: (...a) => changeView(...a),
    onTerminalContextMenu: (event, target, wrap) => terminalContextMenu(event, target, wrap),
    onToolTab: id => dock.openTool(id),
    onToolClose: () => dock.close(),
    onToolRefresh: () => dock.loadTool(),
    onToolFilter: () => dock.filterChanged(),
    onFocusToggle: () => toggleFocus(),
    onRightResized: () => requestAnimationFrame(() => bridge.activeSession()?.term?.fit()),
  })
  const { nodes } = layout

  /* —— 导航（settings / files 的回调需要它，先建）—— */
  const navigation = createWorkspaceNavigation({ app, bridge, changeView, closeToolView, openSettings: section => void settings(section), onLayout:scheduleLayout })
  bridge.navigate = navigation.navigate
  bridge.toggleTools = () => {
    if (nodes.right.hidden) { state.focusOnly = false; changeView('files') }
    else closeToolView()
  }

  /* —— 子模块装配（ctx 上的 getter 延迟取值，解决相互引用）—— */
  const commands = createWorkbenchCommands({ registry, bridge, store, host, mac, prefs, toast, safe, connected, terminalReady, request, inspect, sshIndexedView, navigation, changeView: (...a) => changeView(...a), openTool: id => dock.openTool(id), settings: (...a) => settings(...a), openCommandFile: (...a) => openCommandFile(...a), selectionCommand: (...a) => selectionCommand(...a), fillCommand: (...a) => commands.fillCommand(...a), toggleFocus: () => toggleFocus() })
  const overview = createOverview({
    bridge, store, host, workspace, nodes, prefs, error, snapshotSession,
    onVisibilityChange() { navigation.syncRail(); scheduleLayout() },
    isDisposed: () => state.disposed,
    get mode() { return state.mode },
    get settingsOpen() { return state.settingsOpen },
  })
  // AI 助手：装配即可，面板模块在用户第一次切到「助手」视图时才加载
  createSshAssistant(host)
  const releaseWidgetSources = sshResourceWidget.bindWorkbench({
    profiles: () => store.state.profiles,
    session: profileId => {
      const matches = session => session?.profileId === profileId && session.kind !== 'local' && session.status === 'connected' && !!session.sessionId
      const active = remoteSession()
      return matches(active) ? active.sessionId : [...bridge.sessions.values()].find(matches)?.sessionId
    },
    snapshot: snapshotSession,
    cached: lastActiveSessionResource,
    monitorInterval: () => prefs.monitorInterval,
  })
  const dock = createDock({ bridge, store, host, dock: nodes.dock, request, snapshotSession, safe, toast, connected, changeView: (...a) => changeView(...a), fillCommand: (...a) => commands.fillCommand(...a), inspect, remoteSession, get files() { return files }, get tool() { return state.tool }, set tool(v) { state.tool = v }, get toolData() { return state.toolData }, set toolData(v) { state.toolData = v }, get lastSample() { return state.lastSample }, set lastSample(v) { state.lastSample = v }, get toolRevision() { return state.toolRevision }, set toolRevision(v) { state.toolRevision = v }, get mode() { return state.mode }, get view() { return state.view } })
  const { settings } = createSettings({ bridge, store, host, mac, prefs, registry, main, navigation, toast, safe, request, error, refreshSyntax, applyMonitorInterval, PREFERENCES, get filePane() { return filePane }, get view() { return state.view }, get settingsOpen() { return state.settingsOpen }, set settingsOpen(v) { state.settingsOpen = v; overview.syncOverviewVisibility() }, paintRight })
  // AI 助手的「配置供应商」要按分区打开设置页。settings 在这个闭包里，AI 模块拿不到；
  // 挂到桥上（和上面的 bridge.navigate 同一种做法），AI 那边经 globalBridge() 调用，避免两边互相 import
  bridge.openSettingsPage = section => void settings(section)

  /* —— 文件面板 —— */
  const files = new RemoteFiles(nodes.filesElement, { session: remoteSession, mode: () => state.mode, request, error, message: toast, prompt: bridge.promptDialog, confirm: bridge.confirmDialog, menu: bridge.showContextMenu, copy: bridge.api.copyText, edit: (path,options) => safe(openFile)(path,options), inspect, transfers: () => dock.openTool('transfers') })
  const localFiles=createLocalExplorer(nodes.localElement,{host,session:bridge.activeSession,open:openFile,menu:bridge.showContextMenu,error,formatBytes})
  filePane=createFilePane(nodes.editorPane,{
    session:bridge.activeSession,confirm:bridge.confirmDialog,error,formatBytes,resumeButton:nodes.resumeButton,terminal:()=>changeView('terminal'),
    read:(doc,action,values={})=>doc.sessionId.startsWith('local:')?host.backend.call('local.file',[doc.sessionId,{action,path:doc.path,handleId:doc.handleId,...values}]):request(action,{sessionId:doc.sessionId,path:doc.path,...values}),
    reveal:()=>{state.focusOnly=false;state.view='files';app.dataset.view=state.view;document.documentElement.dataset.sshView=state.view;navigation.setView(state.view);if(state.mode!=='quick'&&!state.rightOpen)setRightOpen(true);paintRight()},
    back:()=>{changeView('files');(bridge.activeSession()?.kind==='local'?nodes.localElement:nodes.filesElement).querySelector('button:not(:disabled)')?.focus()},
    download:doc=>doc.sessionId.startsWith('local:')?host.localFiles.reveal(doc.handleId):files.download([doc.path]),
  })
  bridge.hasDirtyFile=id=>filePane.hasDirty(id)

  /* —— 布局与视图切换 —— */
  function scheduleLayout(){if(!state.layoutFrame)state.layoutFrame=requestAnimationFrame(()=>{state.layoutFrame=0;paintRight();bridge.activeSession()?.term?.fit()})}
  /* 右侧工作列：只有进入服务器后才出现（未连接时列里全是空态，纯噪音）。
     用户的显隐偏好记在 ui.rightOpen；quick 小窗放不下并列，改整屏接管。 */
  function paintRight() {
    const local = bridge.activeSession()?.kind === 'local'
    const overviewVisible = !nodes.overview.hidden && !state.settingsOpen && state.mode === 'shell'
    app.classList.toggle('overview-visible', overviewVisible)
    navigation.setRoom(overviewVisible || state.focusOnly || (local && !store.state.profiles.length))
    layout.paintRight({
      mode: state.mode, view: state.view, rightOpen: state.rightOpen, settingsOpen: state.settingsOpen,
      focusOnly: state.focusOnly, connected: connected(), local, terminalReady: terminalReady()
    })
  }
  const layoutObserver=new ResizeObserver(scheduleLayout);layoutObserver.observe(app);layoutObserver.observe(nodes.right)
  function toggleFocus(){if(state.focusOnly){state.focusOnly=false;changeView(state.focusReturn)}else{state.focusReturn=state.view;state.focusOnly=true;navigation.closeOverlay();changeView('terminal')}scheduleLayout()}
  function setRightOpen(open) { state.rightOpen = !!open; if (!state.rightOpen) filePane?.hide(); store.setUi({ rightOpen: state.rightOpen }); paintRight(); requestAnimationFrame(() => bridge.activeSession()?.term?.fit()) }
  function closeToolView(target) {
    if (target === 'files' && nodes.editorPane.classList.contains('open')) return changeView('files')
    if (state.mode !== 'quick' && app.dataset.rightOverlay !== 'true') setRightOpen(false)
    changeView('terminal')
  }

  function changeView(next, dismissOverlays = true) {
    if (next === 'resources' && bridge.activeSession()?.kind === 'local') return toast('服务器资源仅在 SSH 会话中可用')
    if (next === 'connections') { navigation.revealConnections(); return }
    if (dismissOverlays) navigation.dismissOverlays()
    const showOverview = next === 'overview'
    if (showOverview) next = 'terminal'
    const settingsPage = main.querySelector('.wb-settings-page'); if (settingsPage) settingsPage.hidden = true
    state.settingsOpen = false
    if (!showOverview) overview.releasePin()
    if (showOverview || next !== 'terminal') state.focusOnly = false
    state.view = next; app.dataset.view = state.view; document.documentElement.dataset.sshView = state.view
    navigation.setView(state.view)
    filePane?.hide()
    if (showOverview) overview.showOverview()
    paintRight()
    if (next === 'files') {
      if (state.mode !== 'quick' && !state.rightOpen) setRightOpen(true)
      if (bridge.activeSession()?.kind==='local') localFiles.render()
      else if (!files.state.entries.length) void files.refresh(); else files.render()
    }
    if (next === 'resources') { if (state.mode !== 'quick' && !state.rightOpen) setRightOpen(true); nodes.dock.classList.add('open'); void dock.loadTool(); nodes.dock.scrollIntoView({ block: 'nearest' }) }
    // AI 助手：右栏的第三个视图，和文件 / 资源并列；面板模块在第一次切过来时才加载
    if (next === 'ai') {
      if (state.mode !== 'quick' && !state.rightOpen) setRightOpen(true)
      nodes.dock.classList.remove('open')
      void togglePanel(true).catch(error => toast('AI 助手加载失败：' + (error?.message || error), 'error'))
    } else {
      void togglePanel(false).catch(() => {})
    }
    if (next === 'terminal') {
      nodes.editorPane.classList.remove('open')
      document.querySelector('#panel-term').classList.add('active')
      if (showOverview) return
      const opener = document.activeElement
      requestAnimationFrame(() => {
        bridge.activeSession()?.term?.fit()
        if (document.activeElement === opener && state.view === 'terminal' && !state.settingsOpen && !(app.dataset.compactNavigation === 'true' && app.dataset.sidebarOpen === 'true') && !document.querySelector('#drawer.open,#ctx-menu.show,.modal-root.show,dialog[open]') && sshIndexedView.isForeground() && !document.hidden) bridge.termFocus()
      })
    }
  }
  function setMode(next) {
    // 宿主仅调整桌面尺寸时也可能重发模式，保留用户固定的服务器总览。
    const keepOverview = next === 'shell' && state.mode === next && state.view === 'terminal' && !nodes.overview.hidden
    state.mode = next; document.documentElement.dataset.launchMode = state.mode
    bridge.renderLeft()
    bridge.renderRight()
    navigation.setMode(state.mode)
    if (state.mode === 'quick') void host?.ui?.resize?.({ width: 720, height: 420 })
    paintRight()
    if (!state.settingsOpen) changeView(keepOverview ? 'overview' : state.view, false)
    if (!terminalReady() && state.mode === 'quick' && !state.settingsOpen && !app.querySelector('#drawer.open')) navigation.revealConnections()
    bridge.mountActiveTerminal()
    requestAnimationFrame(() => bridge.activeSession()?.term?.fit())
  }
  host?.onModeChange?.(setMode)
  setMode(host?.getLaunchMode?.() || state.mode)

  /* —— 终端右键菜单 / 选中命令 —— */
  function selectionCommand(execute, commandText = layout.selectedCommand(), target = bridge.activeSession()) { return execute ? bridge.runHint(commandText, target) : bridge.fillHint(commandText, target) }
  function terminalContextMenu(event, target, wrap) {
    const draft = target.draft, snapshot = draft?.active ? draft.snapshot() : target.term?.readCommand?.(), selection = getSelection()
    const text = draft?.active && wrap.contains(selection?.anchorNode) && wrap.contains(selection.focusNode) ? selection.toString() : target.term?.getSelection?.() || ''
    const sessionId = target.sessionId, guard = action => () => { if (bridge.activeSession() === target && target.sessionId === sessionId) return action() }
    const slots = draft?.active && draft.phase === 'slots'
    return [
      { label: '填入选中命令', disabled: !text.trim() || draft?.active, onAct: guard(() => selectionCommand(false, text, target)) },
      { label: '执行选中命令', disabled: !text.trim() || draft?.active, onAct: guard(() => selectionCommand(true, text, target)) },
      { label: '复制选中内容', disabled: !text, onAct: () => bridge.api.copyText(text) },
      { label: '分屏与会话…', onAct: guard(() => bridge.showContextMenu(event.clientX, event.clientY, bridge.terminalPaneMenuItems(target.tabId))) },
      { label: '复制当前命令', disabled: !snapshot?.text, onAct: () => bridge.api.copyText(snapshot.text) },
      ...(slots ? [{sep:true}, {label:'上一个参数',onAct:guard(()=>draft.stepSlot(-1))},{label:'下一个参数',onAct:guard(()=>draft.stepSlot(1))}] : []),
      { sep: true }, { label: '上一条 shell 历史 ↑', disabled:!snapshot || draft?.active, onAct: guard(() => bridge.navigateHistory(-1, target)) }, { label: '下一条 shell 历史 ↓', disabled:!snapshot || draft?.active, onAct: guard(() => bridge.navigateHistory(1, target)) },
      { sep: true }, { label: '在侧栏打开命令中的文件', disabled:!snapshot || !fileIntent(snapshot.text,snapshot.cwd,target.target?.shell), onAct:guard(()=>openCommandFile(target)) },
      { label: '显示命令提示', disabled:!snapshot || slots, onAct: guard(() => bridge.runCompletion(true)) }, { label: '打开命令库', onAct: () => settings('library') }, { label: '命令提示设置', onAct: () => settings('completion') },
    ]
  }

  /* 只展示当前会话最近的采样。数据缺失时断开曲线，切换会话时清空。 */
  const message = nodes.summary.querySelector('.wb-resource-message')
  const resourceButtons = [...nodes.summary.querySelectorAll('[data-resource]')]
  const readings = []
  const monitorTime = nodes.summary.querySelector('time')
  const refreshButton = nodes.summary.querySelector('[data-monitor-refresh]')
  const formatTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  refreshButton.onclick = sample
  function showLatest() {
    const latest = readings.at(-1)
    if (latest) monitorTime.textContent = `采样 ${formatTime.format(latest.ts)}`
  }
  function inspectTrend(event) {
    const graph = event.currentTarget
    const bounds = graph.getBoundingClientRect()
    const start = readings[0]?.ts
    const duration = readings.at(-1)?.ts - start
    if (!duration || !bounds.width) return
    const target = start + duration * (event.clientX - bounds.left) / bounds.width
    const nearest = readings.reduce((best, point) => Math.abs(point.ts - target) < Math.abs(best.ts - target) ? point : best)
    const metric = graph.parentElement.dataset.metric
    const marker = graph.querySelector('line')
    const x = String((nearest.ts - start) * 100 / duration)
    marker.setAttribute('x1', x)
    marker.setAttribute('x2', x)
    const reading = metric === 'net' ? `↓ ${rateText(nearest.rx)}  ↑ ${rateText(nearest.tx)}`
      : Number.isFinite(nearest[metric]) ? dock.pct(nearest[metric]) : '—'
    monitorTime.textContent = `${formatTime.format(nearest.ts)} · ${reading}`
  }

  function resourceMessage(text, retry = false, loading = false) {
    if (!text && message.hidden) return
    message.hidden = !text
    const caption = message.querySelector('span')
    caption.classList.toggle('pk-loading-state', loading)
    caption.classList.toggle('is-compact', loading)
    caption.textContent = text
    message.querySelector('[data-retry]').hidden = !retry
  }
  message.querySelector('[data-retry]').onclick = sample
  for (const button of resourceButtons) {
    const graph = button.querySelector('.wb-trend')
    graph.addEventListener('pointermove', inspectTrend)
    graph.addEventListener('pointerleave', showLatest)
    button.onclick = () => {
      if (button.dataset.resource !== 'disks') return dock.openTool(button.dataset.resource)
      const disks = state.lastSample?.disks || []
      inspect('磁盘使用', disks.map(d => `${d.mount} · ${dock.pct(d.usedPercent)} · ${formatBytes(d.used)} / ${formatBytes(d.total)}`).join('\n') || '暂无磁盘数据')
    }
  }
  // 曲线放大近期波动，悬停读取准确的时间和值。占用条始终使用 0 到 100 的完整刻度。
  function paintTrends(button, metric) {
    const network = metric === 'net'
    const keys = network ? ['rx', 'tx'] : [metric]
    const values = readings.flatMap(point => keys.map(key => point[key])).filter(Number.isFinite)
    const start = readings[0].ts
    const duration = readings.at(-1).ts - start
    const low = Math.min(...values), high = Math.max(...values)
    const padding = Math.max(network ? 1 : 2, (high - low) * .12)
    const lower = network ? 0 : Math.max(0, low - padding)
    const upper = network ? high + padding : Math.min(100, high + padding)
    const gap = 2.1 * Math.max(MONITOR_INTERVAL_MIN, Number(prefs.monitorInterval) || MONITOR_INTERVAL_DEFAULT)
    button.querySelectorAll('.wb-trend path').forEach((path, index) => {
      const key = keys[index]
      const line = duration && values.length ? readings.map((point, i) => {
        if (!Number.isFinite(point[key])) return ''
        const previous = readings[i - 1]
        const linked = Number.isFinite(previous?.[key]) && point.ts - previous.ts <= gap
        const x = 100 * (point.ts - start) / duration
        const y = 28 - 26 * (point[key] - lower) / Math.max(upper - lower, 1)
        return `${linked ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`
      }).join('') : ''
      if (path.getAttribute('d') !== line) path.setAttribute('d', line)
    })
  }

  function paintResources(value) {
    const disk = rootDisk(value)
    const total = networkTotal(value)
    const sumRate = key => value.net?.length && value.net.every(item => Number.isFinite(item[key]))
      ? value.net.reduce((sum, item) => sum + item[key], 0) : undefined
    const point = {
      ts: value.ts || Date.now(), cpu: value.cpuPercent, memory: value.memPercent,
      disk: disk?.usedPercent, net: total, rx: sumRate('rxKbps'), tx: sumRate('txKbps'),
    }
    if (readings.at(-1)?.ts > point.ts) return
    if (readings.at(-1)?.ts === point.ts) readings.pop()
    readings.push(point)
    if (readings.length > 40) readings.shift()
    const details = {
      cpu: [platformLabel(value.platform), value.cpuCores && `${value.cpuCores} 核`, Number.isFinite(value.load1) && `负载 ${value.load1.toFixed(2)}`].filter(Boolean).join(' · '),
      memory: `${formatBytes(value.memUsed)} / ${formatBytes(value.memTotal)}`,
      disk: disk ? `${disk.mount} · ${formatBytes(disk.used)} / ${formatBytes(disk.total)}` : '暂无磁盘数据',
      net: '收发合计',
    }
    resourceMessage('')
    showLatest()
    const warn = Number(store.state.ui.warnThreshold) || WARN_THRESHOLD
    const danger = Number(store.state.ui.dangerThreshold) || DANGER_THRESHOLD
    for (const button of resourceButtons) {
      const metric = button.dataset.metric
      const current = point[metric]
      const network = metric === 'net'
      const reading = network ? rateText(current) : Number.isFinite(current) ? dock.pct(current) : '—'
      const number = button.querySelector('strong')
      const detail = button.querySelector('small')
      if (number.textContent !== reading) number.textContent = reading
      if (detail.textContent !== details[metric]) detail.textContent = details[metric]
      const action = network ? '查看端口' : metric === 'disk' ? '查看全部磁盘' : '查看进程'
      button.title = `${reading} · ${details[metric]} · ${action}`
      if (network) {
        button.querySelector('[data-rx]').textContent = `↓ ${rateText(point.rx)}`
        button.querySelector('[data-tx]').textContent = `↑ ${rateText(point.tx)}`
      } else {
        const level = current >= danger ? 'danger' : current >= warn ? 'warn' : ''
        if (button.dataset.level !== level) button.dataset.level = level
        button.querySelector('.wb-meter i').style.width = Number.isFinite(current) ? `${Math.min(100, Math.max(0, current))}%` : '0%'
      }
      paintTrends(button, metric)
    }
  }

  async function sample() {
    if (state.disposed || !nodes.overview.hidden || state.settingsOpen || state.sampleBusy || document.hidden) return
    if (!connected() || remoteSession().status !== 'connected') return
    const sessionId = bridge.activeSession().sessionId; state.sampleBusy = true
    refreshButton.disabled = true
    publishResourceState({ loading: true })
    try {
      const value = await snapshotSession(sessionId)
      if (state.disposed || bridge.activeSession()?.sessionId !== sessionId) return
      state.lastSample = value
      publishResourceState({ sample: value, sampledAt: value.ts || Date.now(), loading: false, error: '' })
      overview.applySessionSample(bridge.activeSession(), value)
      paintResources(value)
    } catch (e) {
      if (state.disposed || bridge.activeSession()?.sessionId !== sessionId) return
      overview.applySessionSample(bridge.activeSession(), null)
      publishResourceState({ loading: false, error: e?.message || '资源采集暂不可用' })
      readings.length = 0
      resourceMessage('资源采集暂不可用', true)
      message.title = e?.message || ''
    } finally {
      state.sampleBusy = false
      refreshButton.disabled = false
      if (!state.disposed && connected() && bridge.activeSession()?.sessionId !== sessionId) void sample()
    }
  }
  /** 底部状态栏：左＝连接名 · user@host · 状态点 + 文案；右＝延迟 · 当前目录或最后一条命令。
      没有会话时整条隐藏（服务器总览页不需要「未连接」这种噪音）。 */
  function paintStatusbar(session, profile) {
    const bar = nodes.statusbar, q = selector => bar.querySelector(selector)
    const has = !!session
    bar.hidden = !has
    if (!has) return
    const name = sessionTitle(session, profile)
    const target = session.kind === 'local' ? '本机终端' : profile ? `${profile.username}@${profile.host}` : ''
    const statusText = ({ connected: '已连接', connecting: '连接中', disconnected: '未连接', exited: '已退出' })[session?.status] || '未连接'
    const setText = (selector, value, withTitle = false) => { const node = q(selector); if (node.textContent !== value) node.textContent = value; if (withTitle) node.title = value }
    setText('.wb-conn-name', name, true)
    setText('.wb-conn-target', target, true)
    q('.wb-conn-target').hidden = !target
    const dot = q('.wb-conn-status .status-dot')
    const dotClass = `status-dot ${session.status === 'connected' ? 'connected' : session.status === 'connecting' ? 'connecting' : ''}`
    if (dot.className !== dotClass) dot.className = dotClass
    setText('.wb-conn-status-text', statusText)
    // 右侧：延迟（按键 → 回显，只在量到过才显示），当前目录优先，没有目录时退回这个会话最后执行的一条命令。
    // 「最后一条命令」取自历史记录（store.pushHistory 写入，新条目在最前），受「记录历史」开关控制；
    // 不能用 session.lastCommand：那是编辑中的草稿位，每次回车后就被清空。
    const latency = Number.isFinite(session.lastEchoMs) ? session.lastEchoMs : null
    const latencyNode = q('.wb-latency')
    latencyNode.hidden = latency == null || session.status !== 'connected'
    setText('.wb-latency', latency == null ? '' : `延迟 ${latency} ms`)
    const cwd = session.term?.getCwd?.() || ''
    const owner = session.kind === 'local' ? 'local:mac' : session.profileId
    // 固定的历史条目会被排到数组最前，所以按时间戳取最新的，不能直接取第一条。
    const latest = cwd ? null : store.state.history.reduce((best, entry) => entry.profileId === owner && (!best || (entry.ts || 0) > (best.ts || 0)) ? entry : best, null)
    const metaText = cwd || latest?.command || ''
    setText('.wb-last-command', metaText, true)
  }
  function onWorkspaceChange(event) {
    const session = bridge.activeSession(), key = session?.sessionId || session?.tabId || ''
    const profile = store.findProfile(session?.profileId)
    const changed = key !== state.activeKey
    // 连接名、user@host、连接状态都落在底部状态栏（原「会话上下文条」已并进标签条）。
    paintStatusbar(session, profile)
    if ((state.view === 'resources' && !connected()) || (state.view === 'files' && !terminalReady())) {
      if (state.settingsOpen) { state.view = 'terminal'; app.dataset.view = state.view; document.documentElement.dataset.sshView = state.view }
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
    // 总览优先占满主区，切回会话再按用户偏好显示右列。
    overview.syncOverviewVisibility()
    paintRight()
    if (changed) {
      state.activeKey = key
      state.lastSample = null
      state.toolRevision++
      readings.length = 0
      message.title = ''
      const loading = connected()
      resourceMessage(loading ? '正在读取服务器资源…' : '连接后显示服务器资源', false, loading)
      if (session?.kind==='local') localFiles.render(); else void files.refresh()
      void sample()
      if (dock.isOpen()) void dock.loadTool()
    }
    if (event?.detail?.connected && !state.settingsOpen && !app.querySelector('#drawer.open')) changeView('terminal')
  }
  window.addEventListener('ssh-workspace-change', onWorkspaceChange)
  host?.on('ssh.exit', () => setTimeout(onWorkspaceChange, 0))
  onWorkspaceChange()
  bridge.refreshResources = sample
  sampleTimer = setInterval(() => void sample(), Math.max(MONITOR_INTERVAL_MIN, Number(prefs.monitorInterval) || MONITOR_INTERVAL_DEFAULT))
  // 状态栏右侧的延迟 / 当前目录跟着按键走，会话本身没变时 onWorkspaceChange 不会跑，这里低频补刷。
  statusTimer = setInterval(() => { if (!state.disposed && !document.hidden && connected() && !nodes.statusbar.hidden) paintStatusbar(bridge.activeSession(), store.findProfile(bridge.activeSession()?.profileId)) }, 1000)
  /** 终端右栏和首页使用同一采样周期，各自在可见时启动采集。 */
  function applyMonitorInterval(ms) {
    const value = Math.max(MONITOR_INTERVAL_MIN, Number(ms) || MONITOR_INTERVAL_DEFAULT)
    prefs.monitorInterval = value
    clearInterval(sampleTimer); sampleTimer = setInterval(() => void sample(), value)
    overview.startSampler()
  }
  const transferTimer = setInterval(() => { if (dock.isOpen() && state.tool === 'transfers') void dock.loadTool(true) }, 1000)
  host?.onOut?.(()=>filePane.hide())
  const onHide = () => { if (document.hidden) filePane.hide() }
  document.addEventListener('visibilitychange', onHide)
  host?.onDestroy?.(() => { state.disposed = true; releaseWidgetSources(); disposeAssistant(); delete bridge.refreshResources; clearInterval(sampleTimer); clearInterval(statusTimer); clearInterval(transferTimer); layoutObserver.disconnect();syntaxTheme.disconnect();cancelAnimationFrame(state.layoutFrame);navigation.dispose(); overview.dispose(); filePane.dispose(); document.removeEventListener('visibilitychange', onHide) })

  /* —— 打开文件（含命令意图）—— */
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

  host?.onEnter?.(event => { if (event.code === 'settings') void settings(); else if (event.code === 'files') changeView('files'); else onWorkspaceChange() })
  if (host?.getEnterCode?.() === 'settings') void settings()
  // 工作区恢复后才有资格提示选择连接。已有会话时占位节点所在容器由终端布局隐藏。
  const placeholder = document.getElementById('term-empty')
  placeholder.classList.replace('pk-loading-state', 'pk-empty-state')
  placeholder.querySelector('span').textContent = '选择连接后开始'
  sshIndexedView.ready()
  void sshLaunchIndex.refresh().catch(() => {})
}

const start = () => { void boot().catch(failSshStartup) }
if (window.SshWorkbenchBridge) start()
else window.addEventListener('ssh-workbench-ready', start, { once: true })
