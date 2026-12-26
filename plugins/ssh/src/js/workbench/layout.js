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
 * @param {Function} deps.onTerminalContextMenu 终端区右键菜单构建器
 * @param {Function} deps.onToolTab 工具坞标签点击
 * @param {Function} deps.onToolClose 工具坞收起
 * @param {Function} deps.onToolRefresh 工具坞刷新
 * @param {Function} deps.onOverviewRefresh 总览刷新
 * @param {Function} deps.onOverviewAction 总览卡片动作 (id)
 * @param {Function} deps.onOverviewNew 首页横幅「新建连接」
 * @param {Function} deps.onOverviewLocal 首页横幅「本机终端」
 * @param {Function} deps.onFocusToggle 专注终端开关
 * @param {Function} deps.onRightResized 右列宽度变化后回调（终端 refit）
 */
export function createWorkbenchLayout(deps) {
  const { app, main, workspace, bridge, safe } = deps
  const store = bridge.store
  const sidebar = app.querySelector('#sidebar')

  // 服务器总览、文件和资源都由左栏切换，终端上方只放标签和分屏工具。
  main.querySelector('.topbar')?.remove()
  const selectedCommand = () => bridge.activeSession()?.term?.getSelection?.() || ''

  /* —— 状态栏：左＝连接名 · user@host · 连接状态；右＝延迟 · 当前目录或最后一条命令 · 专注终端 —— */
  const statusbar = document.createElement('footer'); statusbar.className = 'wb-statusbar'
  statusbar.innerHTML = '<span class="wb-connection-state"><strong class="wb-conn-name"></strong><span class="wb-conn-target"></span><span class="wb-conn-status"><i class="status-dot"></i><span class="wb-conn-status-text"></span></span></span><span class="wb-session-meta"><span class="wb-latency" hidden></span><span class="wb-last-command"></span></span><button class="wb-focus-terminal" type="button" aria-pressed="false">专注终端</button>'
  main.append(statusbar)
  const focusButton = statusbar.querySelector('.wb-focus-terminal')
  focusButton.onclick = deps.onFocusToggle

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
  const right = document.createElement('aside'); right.className = 'wb-right'; right.setAttribute('aria-label', '会话文件、工具与 AI 助手'); right.hidden = true
  // AI 助手视图的容器：和文件面板、资源条、工具坞并列，内容在第一次切到该视图时才加载
  const aiBody = document.createElement('div'); aiBody.className = 'wb-ai-body'; aiBody.id = 'ssh-ai-body'; aiBody.hidden = true; right.append(aiBody)
  app.append(right)
  const backToTerminal = document.createElement('button'); backToTerminal.type='button'; backToTerminal.className='wb-quick-terminal'; backToTerminal.textContent='← 返回终端'; backToTerminal.onclick=()=>deps.changeView('terminal'); right.append(backToTerminal)
  // 资源按钮在整个会话内复用，刷新读数时保留焦点和点击目标。
  const summary = document.createElement('div')
  summary.className = 'wb-resource-strip'
  summary.innerHTML = `
    <div class="wb-resource-message" role="status"><span></span><button data-retry hidden>重试</button></div>
    <header class="wb-monitor-head"><strong>资源监控</strong><time></time>
      <button type="button" class="wb-icon-action" data-monitor-refresh title="更新资源采样" aria-label="更新资源采样">${icon('refresh', { size: 15 })}</button>
    </header>`
  for (const [metric, title, tool] of [['cpu', 'CPU', 'processes'], ['memory', '内存', 'processes'], ['disk', '磁盘', 'disks'], ['net', '网络', 'ports']]) {
    const button = document.createElement('button')
    button.dataset.resource = tool
    button.dataset.metric = metric
    const meter = metric === 'net'
      ? '<span class="wb-network-rates"><span data-rx></span><span data-tx></span></span>'
      : '<span class="wb-meter" aria-hidden="true"><i></i></span>'
    button.innerHTML = `<span class="wb-monitor-label">${title}</span><strong></strong><small></small>${meter}
      <svg class="wb-trend" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
        <path vector-effect="non-scaling-stroke"/>${metric === 'net' ? '<path class="wb-tx-line" vector-effect="non-scaling-stroke"/>' : ''}
        <line y1="0" y2="30" vector-effect="non-scaling-stroke"/>
      </svg>`
    summary.append(button)
  }
  right.append(summary)
  const filesElement = document.createElement('aside'); filesElement.className = 'wb-files wb-remote-explorer'; right.append(filesElement)
  const dock = document.createElement('section'); dock.className = 'wb-dock open'; right.append(dock)
  dock.innerHTML = `<div class="wb-dock-resize"></div><div class="wb-tool-tabs"><nav>${TOOL_TABS.map(([id,label]) => `<button data-tool="${id}">${label}</button>`).join('')}</nav><button data-tool-close class="wb-icon-action" title="收起工具坞" aria-label="收起工具坞">${icon('chevronDown', { size: 15 })}</button></div><div class="wb-tool-toolbar"><div class="wb-field wb-tool-filter">${icon('search', { size: 13 })}<input type="search" placeholder="过滤当前列表" aria-label="过滤当前列表"><button data-tool-refresh class="wb-icon-action" title="刷新" aria-label="刷新">${icon('refresh', { size: 15 })}</button></div></div><div class="wb-tool-body"></div>`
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

  /* —— 服务器总览容器（数据与渲染在 server-overview*.js）—— */
  const overview = document.createElement('section'); overview.className = 'sov'; overview.hidden = true; overview.setAttribute('aria-label', '服务器总览')
  // 概览标题独占一行，告警和各状态统计可以按列宽换行。
  overview.innerHTML = `
    <div class="sov-hero">
      <h2>服务器总览 <span class="sov-hero-total"></span></h2>
      <div class="sov-hero-actions">
        <input class="sov-search" type="search" aria-label="筛选服务器" placeholder="服务器或主机名" />
        ${bridge.canOpenLocal() ? '<button type="button" class="sov-btn" data-overview-local>本机终端</button>' : ''}
        <button type="button" class="sov-btn sov-btn-primary" data-overview-new>${icon('plus', { size: 15, className: 'sov-icon' })}<span>新建连接</span></button>
        <button type="button" class="wb-icon-action" data-overview-more aria-label="总览操作" aria-haspopup="menu" aria-expanded="false" title="总览操作">${icon('more', { size: 16 })}</button>
      </div>
      <div class="sov-summary" role="group" aria-label="按连接状态筛选">
        ${[
          ['', '全部', ''], ['live', '在线', ''], ['waiting', '采集中', 'off'], ['manual', '待登录', 'warn'],
          ['failed', '连接失败', 'danger'], ['stale', '已中断', 'warn'], ['off', '已关闭', 'off'],
        ].map(([key, label, level]) => `<button type="button" class="sov-stat" data-overview-state="${key}" aria-pressed="false" hidden>
          ${key ? `<i class="sov-dot" data-level="${level}" aria-hidden="true"></i>` : ''}${label}<strong></strong>
        </button>`).join('')}
      </div>
      <p class="sov-lead" hidden></p>
    </div>
    <div class="sov-scroller">
      <div class="sov-list"></div><div class="sov-sentinel-slot"></div>
      <div class="sov-empty pk-empty-state" hidden>
        <strong class="pk-empty-title" role="status"></strong>
        <form class="sov-address" hidden>
          <input aria-label="服务器地址" autocomplete="off" spellcheck="false" placeholder="用户名@主机:端口" required />
          <button class="sov-btn sov-btn-primary" type="submit">填写连接信息</button>
        </form>
      </div>
    </div>
    <footer class="sov-recent" hidden><span class="sov-recent-title">最近连接</span><div class="sov-recent-list" hidden></div></footer>
  `
  workspace.prepend(overview)
  const overviewEmpty = overview.querySelector('.sov-empty')
  const overviewTitle = overviewEmpty.querySelector('.pk-empty-title')
  const address = overviewEmpty.querySelector('.sov-address')
  address.onsubmit = event => {
    event.preventDefault()
    bridge.openProfileForm(null, address.querySelector('input').value)
  }
  overview.querySelector('[data-overview-new]').onclick = safe(deps.onOverviewNew)
  overview.querySelector('[data-overview-local]')?.addEventListener('click', safe(deps.onOverviewLocal))
  const overviewMore = overview.querySelector('[data-overview-more]')
  const overviewActions = () => [
    { label: '刷新总览', disabled: !store.state.profiles.length, onAct: safe(deps.onOverviewRefresh) },
    { label: '打开服务器资源小组件', onAct: safe(deps.onResourceWidget) }
  ]
  overviewMore.onclick = () => {
    const bounds = overviewMore.getBoundingClientRect()
    bridge.showContextMenu(bounds.left, bounds.bottom + 4, overviewActions(), overviewMore)
  }
  overview.querySelector('.sov-hero').oncontextmenu = event => {
    event.preventDefault()
    bridge.showContextMenu(event.clientX, event.clientY, overviewActions())
  }
  overview.addEventListener('click', event => deps.onOverviewAction(event))

  /* —— 右列键盘 / 点击：overlay 态下点终端或 Esc 回终端 —— */
  workspace.addEventListener('pointerdown',event=>{if(app.dataset.rightOverlay==='true'&&event.target.closest('.term-host'))deps.changeView('terminal')},true)
  right.addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.defaultPrevented&&!event.isComposing&&(app.dataset.rightOverlay==='true'||deps.getMode()==='quick')&&!event.target.closest('input,textarea,[contenteditable=true],.monaco-editor')&&!editorPane.classList.contains('open')){event.preventDefault();deps.changeView('terminal')}})

  /* —— 工具坞事件 —— */
  dock.querySelectorAll('[data-tool]').forEach(button => button.onclick = () => deps.onToolTab(button.dataset.tool))
  dock.querySelector('[data-tool-close]').onclick = deps.onToolClose
  dock.querySelector('[data-tool-refresh]').onclick = safe(() => deps.onToolRefresh())
  dock.querySelector('input').oninput = () => deps.onToolFilter()

  const nodes = { statusbar, focusButton, right, summary, filesElement, dock, editorPane, resumeButton, localElement, overview, overviewEmpty, overviewTitle }

  /**
   * 右列显隐与宽度决策。只做几何判断，不改业务状态。
   * @param {object} s { mode, view, rightOpen, settingsOpen, focusOnly, connected, local, terminalReady }
   */
  function paintRight(s) {
    // 先为导航和连接列表保留实际宽度。右侧放不下时按需浮出，避免登录后连接树突然消失。
    const desktop = s.mode !== 'quick'
    const toolView = ['files', 'resources', 'ai'].includes(s.view)
    const fontSize = Number(bridge.activeSession()?.term?.raw?.options.fontSize) || 13
    const terminalMin = Math.max(420, Math.ceil(fontSize * .61 * 60) + 24)
    const style = getComputedStyle(app)
    const gutters = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 2 * (parseFloat(style.columnGap) || 0)
    const free = app.clientWidth - sidebar.offsetWidth - gutters - terminalMin
    const overlay = desktop && (free < 320 || app.clientHeight < 480)
    const available = s.view === 'ai' || (overview.hidden && (s.connected || (s.local && s.view === 'files')))
    const visible = !s.settingsOpen && !s.focusOnly && (desktop ? s.rightOpen && available && (!overlay || toolView) : toolView)
    right.dataset.local = String(s.local)
    app.dataset.settingsOpen = String(s.settingsOpen)
    app.dataset.rightOpen = String(desktop && visible && !overlay)
    app.dataset.rightOverlay = String(visible && overlay)
    right.style.maxWidth = !desktop ? 'none' : overlay ? 'calc(100% - var(--ssh-rail) - 24px)' : `${Math.max(320, free)}px`
    right.hidden = !visible
    focusButton.hidden = !desktop || !s.terminalReady || !overview.hidden
    focusButton.textContent = s.focusOnly ? '退出专注' : '专注终端'
    focusButton.setAttribute('aria-pressed', String(s.focusOnly))
  }

  return { nodes, paintRight, selectedCommand, esc }
}
