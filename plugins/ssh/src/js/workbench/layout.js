/**
 * workbench/layout.js — 工作台壳层 DOM 注入与右列几何计算
 *
 * 这是下一轮 IDE 壳子改造的整体替换点：本文件只负责"把哪些节点挂到哪里"以及右列的
 * 显隐/宽度决策，不含任何业务请求。index.js 通过返回的 layout 对象访问节点与 paintRight，
 * 替换本文件时保持返回形状不变即可。
 */
import { bindDockResize, escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { icon } from '../icons.js'

/** 工具坞标签页：(data-tool id, 显示名) */
const TOOL_TABS = [['processes','进程'],['ports','端口'],['services','服务'],['docker','Docker'],['tunnels','隧道'],['transfers','传输'],['history','历史']]

/**
 * @param {object} deps
 * @param {HTMLElement} deps.app `.app`
 * @param {HTMLElement} deps.main `.main`
 * @param {HTMLElement} deps.workspace `.workspace`
 * @param {object} deps.bridge SshWorkbenchBridge（只读 store / activeSession）
 * @param {Function} deps.safe 把异常转 toast 的包装器
 * @param {Function} deps.onConnect 「连接」按钮点击（需列出已保存连接，属业务）
 * @param {Function} deps.onSelection 选中操作（填入/执行选中命令）
 * @param {Function} deps.onTerminalContextMenu 终端区右键菜单构建器
 * @param {Function} deps.onContextCommand 上下文条 `data-command` 按钮分发
 * @param {Function} deps.onToolTab 工具坞标签点击
 * @param {Function} deps.onToolClose 工具坞收起
 * @param {Function} deps.onToolRefresh 工具坞刷新
 * @param {Function} deps.onOverviewRefresh 总览刷新
 * @param {Function} deps.onOverviewAction 总览卡片动作 (id)
 * @param {Function} deps.onFocusToggle 专注终端开关
 * @param {Function} deps.onRightResized 右列宽度变化后回调（终端 refit）
 * @param {Function} deps.onDismissOverlays 右列 Esc / 点终端时收起整屏接管
 */
export function createWorkbenchLayout(deps) {
  const { app, main, workspace, bridge, safe } = deps
  const store = bridge.store

  /* 顶部不再有独立标题行（原「SSH 工作台 + 分割线」那一行）：壳的 Tab 条已经标明当前是 SSH，
     主区直接从会话标签开始，与数据库工作台对齐。原在这行里的入口移到会话上下文条（context）：
     它只在连上服务器后出现，而「服务器」「右侧面板」本来就只在连接后才有意义。 */
  main.querySelector('.topbar')?.remove()

  /* —— 会话上下文条 —— */
  const context = document.createElement('div'); context.className = 'wb-session-context'; context.innerHTML = '<span class="status-dot"></span><strong>SSH 工作区</strong><span class="wb-session-target">从左侧选择连接</span><span class="wb-session-status"></span><button data-connect>连接</button>'
  main.querySelector('.session-tabs').after(context)
  /* 会话上下文条右端的全局入口。命令面板保留快捷键（Mod+Shift+P）与命令表，不再占按钮位。 */
  const contextActions = document.createElement('span'); contextActions.className = 'wb-context-actions'
  contextActions.innerHTML = `<button data-overview-toggle type="button" title="显示或隐藏服务器总览" aria-pressed="false">服务器</button><button data-side-toggle type="button" title="显示或隐藏右侧工作列" aria-pressed="true">右侧面板</button><button class="wb-open-shell wb-icon-action" type="button" data-command="desktop" title="在桌面展开" aria-label="在桌面展开">${icon('expand', { size: 15 })}</button>`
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
  selectionActions.querySelector('[data-insert-selection]').onclick = safe(() => deps.onSelection(false))
  selectionActions.querySelector('[data-execute-selection]').onclick = safe(() => deps.onSelection(true))

  workspace.addEventListener('contextmenu', event => {
    const wrap = event.target.closest('.term-host')?.closest('[data-term-wrapper]'), target = wrap && bridge.sessions.get(wrap.dataset.termWrapper)
    if (!target) return
    event.preventDefault(); if (bridge.activeSession() !== target) bridge.setActiveTab(target.tabId)
    bridge.showContextMenu(event.clientX, event.clientY, deps.onTerminalContextMenu(event, target, wrap))
  })

  document.querySelectorAll('#panel-metrics,#panel-sftp,#view-chip').forEach(el => el.classList.add('wb-legacy-hidden'))

  /* —— 右侧工作列：连接成功后自动出现，自上而下＝资源概览 / 远程文件 / 工具坞 ——
     顶部「终端 / 文件 / 资源」切换随之取消——三者不再互斥，终端常驻中列，
     文件与资源同屏可见。quick 小窗仍走整屏视图（空间不够，列放不下）。 */
  const right = document.createElement('aside'); right.className = 'wb-right'; right.setAttribute('aria-label', '会话文件与工具'); right.hidden = true
  app.append(right)
  const backToTerminal = document.createElement('button'); backToTerminal.type='button'; backToTerminal.className='wb-quick-terminal'; backToTerminal.textContent='← 返回终端'; backToTerminal.onclick=()=>deps.changeView('terminal'); right.append(backToTerminal)
  const summary = document.createElement('div'); summary.className = 'wb-resource-strip'; summary.innerHTML = '<span>连接后显示服务器资源</span>'
  right.append(summary)
  const filesElement = document.createElement('aside'); filesElement.className = 'wb-files wb-remote-explorer'; right.append(filesElement)
  const dock = document.createElement('section'); dock.className = 'wb-dock open'; right.append(dock)
  dock.innerHTML = `<div class="wb-dock-resize"></div><div class="wb-tool-tabs"><nav>${TOOL_TABS.map(([id,label]) => `<button data-tool="${id}">${label}</button>`).join('')}</nav><button data-tool-close class="wb-icon-action" title="收起工具坞" aria-label="收起工具坞">${icon('chevronDown', { size: 15 })}</button></div><div class="wb-tool-toolbar"><input type="search" placeholder="过滤当前列表" aria-label="过滤当前列表"><span class="wb-tool-status"></span><button data-tool-refresh class="wb-icon-action" title="刷新" aria-label="刷新">${icon('refresh', { size: 15 })}</button></div><div class="wb-tool-body"></div>`
  bindDockResize(dock.querySelector('.wb-dock-resize'), dock, { axis: 'y', min: 120, max: 520, invert: true, onChange: height => store.setUi({ dockHeight: height }) })
  dock.style.height = `${store.state.ui.dockHeight || 260}px`
  const rightResize = document.createElement('div'); rightResize.className = 'wb-right-resize'; right.append(rightResize)
  rightResize.setAttribute('aria-label', '右侧工作列宽度')
  // 320px 起：资源卡 2×2 排布下每格 160px，再窄就装不下「标签 / 数值 / 说明」三行。
  const rightWidth = Math.min(560, Math.max(320, Number(store.state.ui.filesWidth) || 380))
  bindDockResize(rightResize, right, { axis: 'x', min: 320, max: 560, invert: true, onChange: width => { store.setUi({ filesWidth: width }); deps.onRightResized() } })
  right.style.width = `${rightWidth}px`
  const editorPane = document.createElement('section'); editorPane.className = 'wb-editor-pane'; editorPane.setAttribute('aria-label','文件预览和编辑'); right.append(editorPane)
  const resumeButton=document.createElement('button');resumeButton.type='button';resumeButton.className='wb-resume-files';resumeButton.hidden=true;filesElement.before(resumeButton)
  const localElement = document.createElement('aside'); localElement.className = 'wb-files wb-local-explorer'; right.append(localElement)

  /* —— 状态栏 —— */
  const statusbar = document.createElement('footer'); statusbar.className = 'wb-statusbar'; statusbar.innerHTML = '<span class="wb-connection-state">未连接</span><button class="wb-focus-terminal" type="button" aria-pressed="false">专注终端</button>'; main.append(statusbar)
  const focusButton=statusbar.querySelector('.wb-focus-terminal')
  focusButton.onclick = deps.onFocusToggle

  /* —— 服务器总览容器（数据与渲染在 server-overview*.js）—— */
  const overview = document.createElement('section'); overview.className = 'sov'; overview.hidden = true; overview.setAttribute('aria-label', '服务器总览')
  overview.innerHTML = `<div class="sov-toolbar"><span class="sov-summary"></span><span class="sov-toolbar-end"><button type="button" data-overview-widget aria-label="打开服务器资源小组件" title="打开服务器资源小组件"><svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="1.5" y="2" width="13" height="12" rx="2"/><path d="m4 9 2-2 2 3 3-4" stroke-linecap="round" stroke-linejoin="round"/></svg><span>资源小组件</span></button><button type="button" class="wb-icon-action" data-overview-refresh title="刷新" aria-label="刷新">${icon('refresh', { size: 15 })}</button></span></div><div class="sov-scroller"><div class="sov-list"></div><div class="sov-empty pk-empty-state" role="status" hidden><strong class="pk-empty-title"></strong></div></div>`
  workspace.prepend(overview)
  const overviewEmpty = overview.querySelector('.sov-empty')
  const overviewTitle = overviewEmpty.querySelector('.pk-empty-title')
  overview.querySelector('[data-overview-widget]').onclick = safe(deps.onResourceWidget)
  overview.addEventListener('click', event => {
    if (deps.onOverviewAction(event)) return
    if (event.target.closest('[data-overview-refresh]')) void deps.onOverviewRefresh()
  })

  /* —— 右列键盘 / 点击：overlay 态下点终端或 Esc 回终端 —— */
  workspace.addEventListener('pointerdown',event=>{if(app.dataset.rightOverlay==='true'&&event.target.closest('.term-host'))deps.changeView('terminal')},true)
  right.addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.defaultPrevented&&!event.isComposing&&(app.dataset.rightOverlay==='true'||deps.getMode()==='quick')&&!event.target.closest('input,textarea,[contenteditable=true],.monaco-editor')&&!editorPane.classList.contains('open')){event.preventDefault();deps.changeView('terminal')}})

  /* —— 工具坞事件 —— */
  dock.querySelectorAll('[data-tool]').forEach(button => button.onclick = () => deps.onToolTab(button.dataset.tool))
  dock.querySelector('[data-tool-close]').onclick = deps.onToolClose
  dock.querySelector('[data-tool-refresh]').onclick = safe(() => deps.onToolRefresh())
  dock.querySelector('input').oninput = () => deps.onToolFilter()

  /* —— 上下文条全局入口 —— */
  contextActions.querySelectorAll('[data-command]').forEach(button => button.onclick = () => safe(() => deps.onContextCommand(button.dataset.command))())
  contextActions.querySelector('[data-side-toggle]').onclick = () => deps.onSideToggle()

  const nodes = { context, contextActions, selectionActions, right, summary, filesElement, dock, editorPane, resumeButton, localElement, statusbar, focusButton, overview, overviewEmpty, overviewTitle }

  /**
   * 右列显隐与宽度决策。只做几何判断，不改业务状态。
   * @param {object} s { mode, view, rightOpen, settingsOpen, focusOnly, connected, local, terminalReady, navigationWidth, reserve }
   */
  function paintRight(s) {
    const shellMode=s.mode!=='quick',toolView=['files','resources'].includes(s.view),width=app.clientWidth
    const preferred=parseFloat(right.style.width)||320,reserve=Math.max(480,Math.ceil((Number(bridge.activeSession()?.term?.raw?.options.fontSize)||13)*.61*80)+32),chrome=84
    const overlay=shellMode&&(width<reserve+260+chrome||app.clientHeight<480),visible=!s.settingsOpen&&!s.focusOnly&&(shellMode?s.rightOpen&&(s.connected||s.local&&s.view==='files')&&(!overlay||toolView):toolView)
    const leftOverlay=s.local&&!store.state.profiles.length||width<reserve+s.navigationWidth+chrome+(visible&&!overlay?preferred:0)
    const roomLimited = s.focusOnly||leftOverlay
    right.dataset.local=String(s.local); app.dataset.settingsOpen=String(s.settingsOpen)
    app.dataset.rightOpen=String(shellMode&&visible&&!overlay);app.dataset.rightOverlay=String(visible&&overlay)
    right.style.maxWidth=!shellMode?'none':overlay?'calc(100% - var(--ssh-rail) - 12px)':`${Math.max(260,width-chrome-reserve-(leftOverlay||store.state.ui.sidebarCollapsed?0:s.navigationWidth))}px`
    right.hidden = !visible
    focusButton.hidden=!shellMode||!s.terminalReady;focusButton.textContent=s.focusOnly?'退出专注':'专注终端';focusButton.setAttribute('aria-pressed',String(s.focusOnly))
    // 开关在会话上下文条里，那条本身就只在连接后出现；这里只需管「小窗口放不下并列」。
    const toggle = contextActions.querySelector('[data-side-toggle]')
    toggle.hidden = !shellMode
    toggle.setAttribute('aria-pressed', String(visible))
    toggle.textContent = visible ? '收起右侧' : '右侧面板'
    return roomLimited
  }

  /** 总览开关按钮（显隐由 index 的 syncOverviewVisibility 决定） */
  const overviewToggle = contextActions.querySelector('[data-overview-toggle]')
  overviewToggle.onclick = () => deps.onOverviewToggle()

  return { nodes, paintRight, overviewToggle, selectedCommand, esc }
}
