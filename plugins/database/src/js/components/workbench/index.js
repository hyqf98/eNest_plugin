/**
 * index.js — 工作台（DatabaseWorkbench）：Tab 条与导航、编辑区三态、Quick↔桌面切换。
 * 本文件只保留实例状态、DOM 绑定与 Tab/页面切换；命令 / 页面 / 设置 / 事务 / 观测页拆到同目录各模块，这里保留同名委托以维持原型 API。
 */
import { CommandRegistry, createDialog } from '@enest/plugin-kit/workbench'
import { api } from '../../api.js'
import { rt } from '../../runtime.js'
import { state, getConnection } from '../../store.js'
import { objectPolicy } from '../../databaseObjectDetails.js'
import { getWorkspace, activeWorkspaceTab, openWorkspaceTab, activateWorkspaceTab, removeWorkspaceTab, moveWorkspaceTab, ensureQueryTab } from '../../workspaceState.js'
import { NavigationMotion } from '../../navigationMotion.js'
import { isWorkTab, tabsMarkup, tabListMarkup } from './tabs-markup.js'
import { TAB_KIND_ICON } from '../../constants.js'
import * as commands from './commands.js'
import * as pages from './pages.js'
import * as settings from './settings.js'
import * as transactions from './transactions.js'
import * as inspect from './inspect.js'
import * as taskPages from './task-pages.js'
import { closeSideSheets } from '../../sideSheet.js'
import { DatabaseDashboard } from '../dashboard/index.js'

export { normalizeShortcut } from './shared.js'

export class DatabaseWorkbench {
  constructor(context) {
    this.ctx = context; this.mode = 'shell'; this.page = 'empty'; this.resourceKind = 'client'; this.registry = new CommandRegistry()
    this.root = document.querySelector('#app'); this.workspace = this.root.querySelector('.workspace'); this.querySurface = this.root.querySelector('#query-surface')
    this.header = this.root.querySelector('.ide-tabbar'); this.tabList = this.root.querySelector('#workspace-tabs')
    this.pageHost = document.createElement('div'); this.pageHost.className = 'wb-page-host'; this.root.querySelector('.ide-editor-area').append(this.pageHost)
    this.pages = new Map(); this.pageRoot = document.createElement('section'); this.pageRoot.className = 'wb-page'; this.pageHost.append(this.pageRoot)
    this.dashboard = new DatabaseDashboard(this)
    this.connectionSeeds = new Map()
    this.importContexts = new Map()
    this.tableDesignTasks = new Map()
    this.navigation = new NavigationMotion(this.root, {
      items: () => this.navigationItems(),
      onCollapse: collapsed => rt.side?.setCollapsed(collapsed),
      onPick: (key) => {
        const item = this.navigationItems().find((entry) => entry.key === key)
        if (!item || item.disabled) return
        return Promise.resolve().then(() => key === 'newQuery' ? this.registry.run('newQuery') : this.navigate(key)).catch((error) => this.ctx.message(error, 'error', '页面打开失败，请重试。'))
      }
    })
    this.ctx.editor().fontSize = state.ui.editorFontSize || 13
    this.makeCommands(); this.ctx.editor().commandRegistry = this.registry; this.bind()
    document.addEventListener('database-run-command', (event) => {
      const command = this.registry.commands.get(event.detail?.id)
      if (command) void this.registry.run(command.id)
    })
  }
  async initialize() {
    this.registry.bindings = Object.fromEntries(Object.entries(state.ui.shortcuts || {}).filter(([id, value]) => this.registry.commands.has(id) && typeof value === 'string'))
    this.mode = await api?.getLaunchMode?.() === 'quick' ? 'quick' : 'shell'
    api?.onModeChange?.((mode) => this.setMode(mode))
    let active = activeWorkspaceTab()
    if (this.mode === 'quick' && !this.canPreviewTab(active)) active = getWorkspace().tabs.findLast((tab) => this.canPreviewTab(tab))
    if (active) await this.activateTab(active.id)
    else this.render()
  }

  bind() {
    // 打开监控或切换执行按钮后，标签栏会再次变窄。只在可用宽度变化时对齐活动标签。
    const tabSize = new ResizeObserver(() => this.revealActiveTab())
    tabSize.observe(this.tabList)
    window.addEventListener('pagehide', () => tabSize.disconnect(), { once: true })
    document.addEventListener('keydown', (event) => {
      if (event.target.matches?.('[data-key]')) return
      if (document.querySelector('dialog[open], .db-side-sheet, .db-column-popover, #modal-root .modal') || event.target.closest?.('.ctx-menu')) return
      if (event.key === 'Escape' && state.ui.rightOpen) { event.preventDefault(); rt.ui.closeRightTool?.(); return }
      if (event.key === 'Escape' && this.navigation.isOpen()) {
        if (event.isComposing || event.target.matches?.('.nav-search:not(:placeholder-shown)') || document.querySelector('.ctx-menu')) return
        event.preventDefault()
        this.navigation.close()
        return
      }
      this.handleShortcut(event)
    }, true)
    document.addEventListener('focusin', (event) => {
      const target = event.target
      const context = target.closest?.('dialog[open], .modal, .ctx-menu') ? 'overlay' : target.closest?.('.editor-host, textarea, input') ? 'editor' : 'workbench'
      api?.ui?.setInputContext?.(context)
    })
    this.header.addEventListener('click', (event) => {
      const action = event.target.closest('[data-wb]')?.dataset.wb
      if (action === 'newQuery') void this.ctx.newQuery()
      else if (action === 'openShell') void this.openShellAnd(null)
      else if (action === 'palette') this.openPalette()
      else if (action === 'tabs') this.openTabList()
      else if (action === 'format') this.ctx.editor().formatDocument()
    })
    this.tabList.addEventListener('click', (event) => {
      const close = event.target.closest('[data-close-tab]')
      if (close) { void this.closeTab(close.dataset.closeTab); return }
      const tab = event.target.closest('[data-workspace-tab]'); if (tab) void this.activateTab(tab.dataset.workspaceTab)
    })
    this.tabList.addEventListener('contextmenu', (event) => { const id = event.target.closest('[data-workspace-tab]')?.dataset.workspaceTab; const tab = getWorkspace().tabs.find((item) => item.id === id); if (tab?.kind === 'query') { event.preventDefault(); this.ctx.queryContextMenu?.(tab, event) } })
    this.tabList.addEventListener('keydown', (event) => {
      const button = event.target.closest('[role=tab]'); if (!button) return
      const tabs = getWorkspace().tabs.filter(tab => isWorkTab(tab.kind))
      const index = tabs.findIndex(tab => tab.id === button.dataset.workspaceTab)
      if (index === -1) return
      if (event.key === 'Delete') { event.preventDefault(); void this.closeTab(button.dataset.workspaceTab); return }
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown'
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (forward ? 1 : -1) + tabs.length) % tabs.length
      if (event.altKey) { const reordered = [...tabs]; const [item] = reordered.splice(index, 1); reordered.splice(next, 0, item); moveWorkspaceTab(item.id, reordered[next + 1]?.id || null); this.renderTabs() }
      else void this.activateTab(tabs[next].id).then(() => this.tabList.querySelector('[aria-selected=true]')?.focus())
    })
    this.tabList.addEventListener('dragstart', (event) => { const item = event.target.closest('[data-workspace-tab]'); if (item) { this.draggedTab = item.dataset.workspaceTab; event.dataTransfer.setData('text/plain', this.draggedTab); event.dataTransfer.effectAllowed = 'move' } })
    this.tabList.addEventListener('dragover', (event) => { if (!this.draggedTab) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move' })
    this.tabList.addEventListener('drop', (event) => { if (!this.draggedTab) return; event.preventDefault(); const target = event.target.closest('[data-workspace-tab]'); moveWorkspaceTab(this.draggedTab, target?.dataset.workspaceTab || null); this.draggedTab = null; this.renderTabs() })
    this.tabList.addEventListener('dragend', () => { this.draggedTab = null })
    document.addEventListener('visibilitychange', () => this.scheduleRefresh())
    window.addEventListener('pagehide', () => { clearTimeout(this.refreshTimer); this.completionSettings?.destroy(); this.unbindSettingsScroll?.(); this.navigation.destroy(); this.ctx.editor().themeObserver?.disconnect() })
  }
  setMode(mode) {
    const next = mode === 'quick' ? 'quick' : 'shell'; if (next === this.mode) return
    this.mode = next; this.navigation.close(false)
    if (next === 'quick' && !['query', 'object', 'empty'].includes(this.page)) { const tab = getWorkspace().tabs.findLast((item) => this.canPreviewTab(item)); if (tab) void this.activateTab(tab.id); else { this.page = 'empty'; this.render() } } else this.render()
    this.ctx.surfaceChanged?.()
  }
  canPreviewTab(tab) {
    return tab?.kind === 'query' || (tab?.kind === 'object' && tab.view !== 'structure' && objectPolicy(tab.objectType).browse)
  }
  async activateTab(id) {
    const tab = getWorkspace().tabs.find((item) => item.id === id); if (!tab) return
    if (activeWorkspaceTab()?.id !== id) closeSideSheets()
    if (this.mode === 'quick' && !this.canPreviewTab(tab)) return this.openShellAnd(null, () => this.activateTab(tab.id))
    const sequence = this.activationSequence = (this.activationSequence || 0) + 1
    this.ctx.beforeNavigate?.(); activateWorkspaceTab(id)
    if (await this.ctx.activateTab?.(tab) === false || sequence !== this.activationSequence) return
    if (tab.kind === 'object' && !objectPolicy(tab.objectType).browse) tab.view = 'structure'
    this.page = tab.kind === 'object' ? tab.view === 'structure' ? 'structure' : 'object' : tab.kind
    this.render(); this.navigation.close(false)
    api?.ui?.setInputContext?.(this.page === 'query' ? 'editor' : 'workbench')
    return tab
  }
  async closeTab(id) {
    const tab = getWorkspace().tabs.find((item) => item.id === id); if (!tab) return
    const existingPage = this.pages.get(id)
    if (existingPage?.__dbBeforeClose && await existingPage.__dbBeforeClose() === false) return
    if (['query', 'object'].includes(tab.kind)) {
      if (await this.ctx.closeTab?.(tab) === false) return
    } else if (state.runtime.activeQuery?.tabId === tab.id) {
      this.ctx.message('请先取消或等待此标签的任务完成', 'warn')
      return
    }
    if (activeWorkspaceTab()?.id === id) closeSideSheets()
    if (tab.kind === 'settings') { this.completionSettingsTicket = (this.completionSettingsTicket || 0) + 1; this.completionSettings?.destroy(); this.completionSettings = null; this.unbindSettingsScroll?.(); this.unbindSettingsScroll = null }
    const page = this.pages.get(id)
    page?.__dbDispose?.()
    page?.remove(); this.pages.delete(id); removeWorkspaceTab(id)
    this.connectionSeeds.delete(id)
    this.importContexts.delete(id)
    this.tableDesignTasks.delete(id)
    const active = activeWorkspaceTab(); if (active) await this.activateTab(active.id); else { this.page = 'empty'; this.render() }
  }
  openQuery(session, editor) {
    const tab = ensureQueryTab(session, editor, { activate: true })
    if (tab) { this.page = 'query'; this.render(); this.navigation.close(false) }
    return tab
  }
  openObject(node, connection, session, editor, view = 'data') {
    const tab = openWorkspaceTab({ kind: 'object', origin: session.origin || 'shell', title: node.name || node.label, connectionId: connection.id, consoleId: session.id, editorId: editor.id, database: node.database || session.database || connection.database || '', schema: node.schema || session.schema || '', objectName: node.name || node.label, objectType: node.type || 'table', view }, { activate: true })
    this.page = view === 'structure' ? 'structure' : 'object'; this.render(); this.navigation.close(false); return tab
  }
  navigationItems() {
    const hint = this.mode === 'quick' ? '桌面继续' : undefined
    return [
      { key: 'home', label: '工作入口' },
      { key: 'connections', label: '连接与对象', hint: `${state.connections.length} 个连接`, checked: ['query', 'object', 'empty'].includes(this.page) },
      { key: 'query', label: '工作标签', disabled: !this.currentQueryTab() },
      { key: 'newQuery', label: state.connections.length ? '新建查询' : '离线写查询', hint: !state.connections.length ? hint : undefined },
      'sep',
      { key: 'history', label: '文档与历史', checked: false, hint },
      { key: 'resources', label: '资源中心', checked: false, hint }
    ]
  }
  currentQueryTab() {
    const active = activeWorkspaceTab()
    if (active?.kind === 'query') return active
    const tabs = getWorkspace().tabs.filter((tab) => tab.kind === 'query')
    const editorId = this.ctx.session()?.activeEditorId
    return tabs.find((tab) => tab.id === this.lastQueryTabId) || tabs.find((tab) => tab.editorId === editorId) || tabs.at(-1)
  }
  async showConsole(revealConnections) {
    if (this.page !== 'query' && !(revealConnections && this.page === 'object')) {
      const tab = this.currentQueryTab()
      if (tab) {
        if (!await this.activateTab(tab.id)) return
      } else if (this.page !== 'empty') {
        this.ctx.beforeNavigate?.()
        this.activationSequence = (this.activationSequence || 0) + 1
        activateWorkspaceTab(null)
        this.page = 'empty'
        this.render()
      }
    }
    if (revealConnections || this.page === 'empty') this.navigation.open({ focus: 'connections' })
    else this.ctx.editor().focus()
  }
  navigate(page) {
    closeSideSheets()
    if (page === 'console' || page === 'connections') return this.showConsole(true)
    if (page === 'query') return this.showConsole(false)
    if (page === 'home') {
      this.ctx.beforeNavigate?.()
      const tab = openWorkspaceTab({ kind: 'home', title: '工作入口' }, { activate: true })
      this.page = 'home'; this.render(); this.navigation.close(false); return tab
    }
    this.ctx.beforeNavigate?.()
    if (page === 'compare') return this.openComparison()
    if (this.mode === 'quick' && !['query', 'object'].includes(page)) return this.openShellAnd(page)
    const titles = { structure: '结构', settings: '设置', documents: '查询文档', history: '查询历史', resources: '资源中心', assistant: 'AI 助手' }
    const session = this.ctx.session(), connection = this.ctx.connection()
    const tab = openWorkspaceTab({
      kind: page,
      title: titles[page] || page,
      ...(page === 'structure' || page === 'resources' || page === 'assistant' ? { connectionId: connection?.id, consoleId: session?.id, database: session?.database, schema: session?.schema } : {}),
    }, { activate: true })
    this.page = page; this.render(); this.navigation.close(false); return tab
  }
  async openShellAnd(page, run) {
    if (this.mode === 'quick') {
      try { const opened = await api?.ui?.openInShell?.(); if (opened === false || opened === undefined) throw new Error('无法打开完整工作台，请更新宿主后重试'); this.setMode('shell') } catch (error) { this.ctx.message(error, 'error', '无法打开完整工作台，请重试。'); return }
    }
    if (page) this.navigate(page); await run?.()
  }
  newConnection(existing, seed) { return this.openShellAnd(null, () => this.ctx.newConnection(existing, seed)) }
  renderTabs() {
    const workspace = getWorkspace(), active = this.page === 'empty' ? null : activeWorkspaceTab()
    const tabs = workspace.tabs.filter(tab => isWorkTab(tab.kind))
    const focusableId = isWorkTab(active?.kind) ? active.id : tabs[0]?.id
    const markup = tabsMarkup({ tabs: tabs.map(tab => ({ ...tab, summary: this.tabSummary(tab) })), activeId: active?.id, focusableId })
    // 编辑器与状态栏会重复请求更新。标签内容不变时保留焦点及手动滚动位置。
    if (this.tabMarkup === markup) return
    this.tabMarkup = markup
    const focused = this.tabList.contains(document.activeElement)
    this.tabList.innerHTML = markup
    if (focused) this.tabList.querySelector('[role=tab][tabindex="0"]')?.focus({ preventScroll: true })
    this.revealActiveTab()
  }
  revealActiveTab() {
    this.tabList.querySelector('.wb-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' })
  }
  /** 单个 Tab 的展示信息：图标 / 标题 / 副标题（连接名 · 库）/ 是否运行中 / 事务 */
  tabSummary(tab) {
    const session = state.sessions.find((item) => item.id === tab.consoleId), editor = session?.editors?.find((item) => item.id === tab.editorId)
    const connection = getConnection(tab.connectionId)
    const running = state.runtime.executing && (state.runtime.activeQuery?.tabId === tab.id || !!tab.editorId && state.runtime.activeQuery?.editorId === tab.editorId)
    const transaction = session?.transactionActive ? this.transactionLabel(session) : ''
    const icon = TAB_KIND_ICON[tab.kind] || 'documents'
    const title = tab.kind === 'query' ? editor?.title || tab.title || '查询' : tab.title
    const taskLabel = { connection: '连接配置', tableDesign: '表设计', import: '导入', history: '历史', documents: '文档', resources: '资源', assistant: '助手' }[tab.kind] || ''
    const readOnly = tab.kind === 'query' && (connection?.readOnly || session?.origin === 'quick')
    // 副标题只放「库名 · 表名」：连接名在状态栏和标题里已经有了，再放一次会把标签撑得很宽
    const subtitle = tab.kind === 'settings' ? ''
      : [tab.database, tab.schema && tab.schema !== tab.database ? tab.schema : '', readOnly ? '只读' : ''].filter(Boolean).join(' · ')
        || taskLabel || (tab.kind === 'object' ? '对象' : '')
    const context = [connection?.name, tab.database, tab.schema, readOnly ? '只读' : '', title].filter(Boolean).join(' / ')
    return { icon, title, subtitle, running, transaction, description: [context, running ? '任务执行中' : '', transaction].filter(Boolean).join(' · ') }
  }
  /** 左栏「会话」工具窗口的数据源 */
  tabSummaries() {
    return getWorkspace().tabs.map((tab) => { const s = this.tabSummary(tab); return { id: tab.id, kind: tab.kind, icon: s.icon, title: s.title, subtitle: s.subtitle, running: s.running, transaction: s.transaction } })
  }
  openTabList() {
    const modal = createDialog({ title: '打开的标签', content: tabListMarkup(getWorkspace().tabs.map(tab => ({ ...tab, connectionName: getConnection(tab.connectionId)?.name || '' }))) })
    modal.body.querySelectorAll('[data-jump-tab]').forEach((button) => button.onclick = () => { modal.close(); void this.activateTab(button.dataset.jumpTab) })
  }
  render() {
    const active = activeWorkspaceTab(), connected = this.ctx.isConnected()
    if (this.mode !== 'shell' || !['home', 'empty'].includes(this.page)) this.dashboard.leave(active)
    if (this.page === 'query' && active?.kind === 'query') this.lastQueryTabId = active.id
    this.root.dataset.surface = this.mode; this.root.dataset.page = this.page
    this.navigation.update(); this.renderTabs()
    this.ctx.onPageChange?.(this.page)
    // 编辑区三态：query → 编辑器；object → 只有对象条（数据在底部工具窗口）；其余 → 页面宿主
    const editorVisible = this.page === 'query'
    const pageVisible = !editorVisible && this.page !== 'object'
    this.workspace.hidden = false; this.querySurface.hidden = !editorVisible; this.pageHost.hidden = !pageVisible
    this.root.querySelector('[data-wb=openShell]').hidden = this.mode !== 'quick'
    this.renderObjectBar()
    if (pageVisible) {
      const key = this.page === 'empty' ? 'empty' : active?.id || this.page; let page = this.pages.get(key)
      const fresh = !page
      if (!page) { page = document.createElement('section'); page.className = 'wb-page'; page.id = `page-${key}`; page.setAttribute('role', 'tabpanel'); this.pages.set(key, page); this.pageHost.append(page) }
      if (this.pageHost.firstElementChild !== page || this.pageHost.childElementCount !== 1) this.pageHost.replaceChildren(page)
      this.pageRoot = page
      page.classList.toggle('wb-library-page', this.page === 'history' || this.page === 'documents')
      if (this.page === 'empty' || this.page === 'home') this.renderEmpty()
      else if (['connection', 'tableDesign', 'import', 'assistant', 'sync'].includes(this.page)) taskPages.renderTaskPage(this, active, page)
      else if (this.page === 'history' || this.page === 'documents') { if (fresh) this.renderLibrary(this.page, page) }
      else if (this.page === 'settings') {
        if (fresh) this.renderSettings()
        else this.renderDriverSettings()
      }
      else if (this.page === 'structure') void this.renderStructure()
      else if (this.page === 'compare' && fresh) this.renderComparison()
    }
    void this.ctx.editor().setSurface(this.mode, connected && this.page === 'query'); this.scheduleRefresh()
    this.refreshPerfPanel()
  }
  update() {
    this.renderTabs()
    if (['query', 'object'].includes(this.page)) this.renderObjectBar()
    else if (this.page === 'empty' || this.page === 'home') {
      if (this.mode === 'shell') this.dashboard.sync()
      else if (this.welcomeConnections !== state.connections || this.welcomeDrivers !== state.runtime.dialects) this.renderEmpty()
    }
    this.navigation.update()
    void this.ctx.editor().setSurface(this.mode, this.ctx.isConnected() && this.page === 'query')
  }

  /* ── 以下方法体已按职责搬到各子模块，这里保留同名委托以维持原型 API ── */
  makeCommands(...args) { return commands.makeCommands(this, ...args) }
  shortcutContext(...args) { return commands.shortcutContext(this, ...args) }
  setCommandBinding(...args) { return commands.setCommandBinding(this, ...args) }
  handleShortcut(...args) { return commands.handleShortcut(this, ...args) }
  renderObjectBar(...args) { return pages.renderObjectBar(this, ...args) }
  renderEmpty(...args) { return pages.renderEmpty(this, ...args) }
  renderLibrary(...args) { return pages.renderLibrary(this, ...args) }
  renderRightTool(...args) { return rt.rightMode === 'resources' ? this.refreshPerfPanel() : pages.renderRightTool(this, ...args) }
  transactionLabel(...args) { return transactions.transactionLabel(this, ...args) }
  openTransactionMenu(...args) { return transactions.openTransactionMenu(this, ...args) }
  async chooseDatabase(...args) { return pages.chooseDatabase(this, ...args) }
  openTemplates(...args) { return pages.openTemplates(this, ...args) }
  openPalette(...args) { return commands.openPalette(this, ...args) }
  renderSettings(...args) { return settings.renderSettings(this, ...args) }
  renderDriverSettings(...args) { return settings.renderDriverSettings(this, ...args) }
  showCurrentSettingsSection(...args) { return settings.showCurrentSettingsSection(this, ...args) }
  jumpToSettingsSection(...args) { return settings.jumpToSettingsSection(this, ...args) }
  bindSettingsScroll(...args) { return settings.bindSettingsScroll(this, ...args) }
  async bindCompletionSettings(...args) { return settings.bindCompletionSettings(this, ...args) }
  async bindAiSettings(...args) { return settings.bindAiSettings(this, ...args) }
  bindShortcutSettings(...args) { return commands.bindShortcutSettings(this, ...args) }
  updateCommandLabels(...args) { return commands.updateCommandLabels(this, ...args) }
  scheduleRefresh(...args) { return inspect.scheduleRefresh(this, ...args) }
  async renderResources(...args) { return inspect.renderPerfPanel(this, ...args) }
  refreshPerfPanel(...args) { return inspect.refreshPerfPanel(this, ...args) }
  observeEmptyCard(...args) { return inspect.observeEmptyCard(this, ...args) }
  async renderStructure(...args) { return inspect.renderStructure(this, ...args) }
  async renderScannableKeys(...args) { return inspect.renderScannableKeys(this, ...args) }
  async showDefinition(...args) { return inspect.showDefinition(this, ...args) }
  createTableDesigner(...args) { return inspect.createTableDesigner(this, ...args) }
  openComparison(...args) { return inspect.openComparison(this, ...args) }
  /** 数据同步：独立任务页，源表可以预填 */
  openSync(seed = {}) {
    if (this.mode === 'quick') return this.ctx.message('请在桌面里做数据同步', 'warn')
    this.ctx.beforeNavigate?.()
    openWorkspaceTab({ kind: 'sync', title: '数据同步', syncSeed: seed }, { activate: true })
    this.page = 'sync'
    this.render()
    this.navigation.close(false)
  }
  renderComparison(...args) { return inspect.renderComparison(this, ...args) }
  openConnectionTask(...args) { return taskPages.openConnectionTask(this, ...args) }
  openImportTask(...args) { return taskPages.openImportTask(this, ...args) }
}
