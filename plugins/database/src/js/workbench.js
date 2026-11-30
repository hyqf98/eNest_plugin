import { CommandRegistry, createDialog, escapeHtml as esc, normalizeShortcut as sharedShortcut } from '@enest/plugin-kit/workbench'
import { createPaperChoices, createSettingsNotice } from '@enest/plugin-kit/paper-settings'
import { renderDriverSettingsList } from '@enest/workbench-market'
import { api, DbHost, StorageKeys, storageSet, saveTextFile, setFollowShellTheme, getFollowShellTheme, applyShellTheme } from './api.js'
import { state, setUiPref, getConnection } from './store.js'
import { structureDiff } from './comparison.js'
import { queryTemplates } from './queryTemplates.js'
import { hasExtendedDetails, objectPolicy, readDatabaseObject, renderDatabaseObjectDetails } from './databaseObjectDetails.js'
import { openTableDesigner } from './tableDesigner.js'
import { getWorkspace, activeWorkspaceTab, openWorkspaceTab, activateWorkspaceTab, removeWorkspaceTab, moveWorkspaceTab, ensureQueryTab, persistWorkspace } from './workspaceState.js'
import { NavigationMotion } from './navigationMotion.js'
import { runDatabaseTask } from './operationTask.js'
import { openCtxMenu } from './ctxMenu.js'
import { databaseSettingsSections, svg as navIcon } from './schemaTree.js'
import { getCompletionCatalog, warmCompletionCatalog, ensureCompletionColumns, previewSqlCompletion, completionContextKey, captureCompletionMetadataRead, validateCompletionMetadataRead } from './completion.js'
import { PAPER_OPTIONS, applyPaper, normalizePaper } from './paper-theme.js'
import { helpDisclosure } from './helpDisclosure.js'
import { driverDescriptor, driverUsesSqlCompletion } from './driverDirectory.js'
import { listProviders, saveProvider, removeProvider, setDefaultProvider, fetchModels, normalizeBaseUrl } from './ai/models.mjs'
import { getAiPanel } from './ai/registry.mjs'

// Modified Option keys can produce non-letter glyphs on macOS; bindings use the physical letter.
export function normalizeShortcut(event) {
  const key = event.altKey && (event.metaKey || event.ctrlKey) && /^Key[A-Z]$/.test(event.code || '') ? event.code.slice(3) : event.key
  return sharedShortcut({ key, code: event.code, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, shiftKey: event.shiftKey })
}

const statusLabel = { equal: '相同', different: '修改', 'left-only': '仅左侧', 'right-only': '仅右侧', ambiguous: '键不唯一' }
const inspectTabs = { client: '本插件连接池', sessions: '服务器会话', queries: '运行中查询', resources: '资源指标', locks: '锁与阻塞', jobs: '后台任务' }
const textValue = (value) => value === null ? 'NULL' : value === undefined ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value)

function tableHtml(columns, rows, empty = '没有数据') {
  if (!rows?.length) return `<div class="wb-empty">${esc(empty)}</div>`
  return `<div class="wb-table-wrap"><table class="wb-table"><thead><tr>${columns.map((column) => `<th>${esc(column.name || column)}${column.unit ? ` <small>${esc(column.unit)}</small>` : ''}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td title="${esc(textValue(cell))}">${esc(textValue(cell))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
}

/* —— 资源中心：按 kind 提取关键指标（中英文列名包含匹配），匹配不到回退带 unit 的数值列 —— */
const OBSERVE_KPI_PLANS = {
  client: [{ label: '连接总数', match: ['total', 'count', 'pool', 'size', '总数'] }, { label: '活跃', match: ['active', 'busy', 'used', '活跃'] }, { label: '空闲', match: ['idle', 'free', '空闲'] }, { label: '等待中', match: ['wait', 'pending', 'queue', '等待'] }],
  sessions: [{ label: '会话总数', match: ['total', 'count', '总数'] }, { label: '活跃', match: ['active', 'running', '活跃'] }, { label: '睡眠', match: ['sleep', '睡眠'] }],
  queries: [{ label: '运行中', match: ['count', 'total', '运行'] }, { label: '最长耗时', match: ['time', 'duration', '耗时'] }],
  locks: [{ label: '等待锁', match: ['wait', '等待'] }, { label: '持有锁', match: ['hold', 'grant', '持有'] }],
  jobs: [{ label: '进行中', match: ['running', 'active', '进行'] }, { label: '排队', match: ['wait', 'pending', 'queue', '排队'] }]
}
function observeKpiEntries(kind, columns, rows) {
  if (!rows?.length) return []
  const cols = columns.map((column, index) => ({ name: String(column?.name ?? column), unit: column?.unit || '', index }))
  const first = rows[0]
  const entries = []
  for (const plan of OBSERVE_KPI_PLANS[kind] || []) {
    const col = cols.find((item) => plan.match.some((needle) => item.name.toLowerCase().includes(needle)))
    const value = col ? first[col.index] : undefined
    if (value !== null && value !== undefined && value !== '') entries.push({ label: plan.label, value: textValue(value), unit: col?.unit || '' })
  }
  if (entries.length < 2) {
    for (const col of cols) {
      if (!col.unit || entries.some((entry) => entry.label === col.name)) continue
      const value = first[col.index]
      if (value !== null && value !== undefined && /^-?\d/.test(textValue(value))) entries.push({ label: col.name, value: textValue(value), unit: col.unit })
      if (entries.length >= 4) break
    }
  }
  if (entries.length < 2) entries.push({ label: '记录数', value: String(rows.length), unit: '行' })
  return entries.slice(0, 4)
}
function observeKpiHtml(kind, columns, rows) {
  const entries = observeKpiEntries(kind, columns, rows)
  if (!entries.length) return ''
  return `<div class="wb-observe-kpis">${entries.map((entry) => `<div class="wb-observe-kpi"><b>${esc(entry.value)}${entry.unit ? `<small>${esc(entry.unit)}</small>` : ''}</b><span>${esc(entry.label)}</span></div>`).join('')}</div>`
}

/* —— 资源中心表格：数值右对齐 + 状态徽章 + 斑马纹（不改动共用 tableHtml）—— */
const OBSERVE_STATE_TONES = [
  [/run|active|执行|运行|进行|grant/i, 'run'],
  [/sleep|idle|空闲|睡眠/i, 'idle'],
  [/wait|pend|等待|阻塞|block|lock/i, 'wait'],
  [/error|fail|dead|abort|取消|失败|kill/i, 'bad']
]
function observeStateTone(text) {
  for (const [pattern, tone] of OBSERVE_STATE_TONES) if (pattern.test(text)) return tone
  return ''
}
function inspectTableHtml(columns, rows, empty = '没有数据') {
  if (!rows?.length) return `<div class="wb-observe-card"><strong>${esc(empty)}</strong></div>`
  const cols = columns.map((column, index) => {
    const name = String(column?.name ?? column)
    const numeric = rows.slice(0, 20).filter((row) => row[index] !== null && row[index] !== '' && /^-?[\d.,]+\s*[kmgbi%]?$|^null$/i.test(textValue(row[index]))).length >= Math.min(rows.length, 5)
    // 仅明确的「状态」列渲染徽章，避免把普通文本列（如等待原因）误判为状态
    const state = /state|status|状态/i.test(name)
    return { name, unit: column?.unit || '', numeric, state, index }
  })
  return `<div class="wb-observe-table-wrap"><table class="wb-observe-table"><thead><tr>${cols.map((col) => `<th class="${col.numeric ? 'num' : ''}">${esc(col.name)}${col.unit ? ` <small>${esc(col.unit)}</small>` : ''}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${cols.map((col) => {
    const text = textValue(row[col.index])
    if (col.state) { const tone = observeStateTone(text.slice(0, 24)); if (tone) return `<td><span class="wb-observe-badge tone-${tone}" title="${esc(text)}">${esc(text)}</span></td>` }
    return `<td class="${col.numeric ? 'num' : ''} ${col.index === 0 ? 'lead' : ''}" title="${esc(text)}">${esc(text)}</td>`
  }).join('')}</tr>`).join('')}</tbody></table></div>`
}

export class DatabaseWorkbench {
  constructor(context) {
    this.ctx = context; this.mode = 'shell'; this.page = 'empty'; this.resourceKind = 'client'; this.registry = new CommandRegistry()
    this.root = document.querySelector('#app'); this.workspace = this.root.querySelector('.workspace'); this.querySurface = this.root.querySelector('#query-surface')
    this.header = this.root.querySelector('.mid-chrome'); this.tabList = this.root.querySelector('#workspace-tabs')
    this.pageHost = document.createElement('div'); this.pageHost.className = 'wb-page-host'; this.workspace.querySelector('.mid-col').append(this.pageHost)
    // 右侧功能轨：进入连接后显示（表结构 / 资源中心 / 数据比较），视觉镜像左侧 toolrail
    this.funcRail = document.createElement('nav')
    this.funcRail.className = 'wb-func-rail wb-toolrail'; this.funcRail.setAttribute('aria-label', '连接功能'); this.funcRail.hidden = true
    this.funcRail.innerHTML = [['structure', '表结构'], ['resources', '资源中心'], ['compare', '数据比较']].map(([id, label]) => `<button type="button" class="nav-toolrail-button wb-toolrail-button" data-func="${id}" aria-label="${label}" title="${label}">${navIcon(id === 'structure' ? 'table' : id)}</button>`).join('')
    this.workspace.insertBefore(this.funcRail, this.workspace.querySelector('#resizer-right'))
    this.pages = new Map(); this.pageRoot = document.createElement('section'); this.pageRoot.className = 'wb-page'; this.pageHost.append(this.pageRoot)
    this.navigation = new NavigationMotion(this.root, {
      items: () => this.navigationItems(),
      onPick: (key) => {
        const item = this.navigationItems().find((entry) => entry.key === key)
        if (!item || item.disabled) return
        return Promise.resolve().then(() => key === 'newQuery' ? this.registry.run('newQuery') : this.navigate(key)).catch((error) => this.ctx.message(error.message || String(error), 'error'))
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
  makeCommands() {
    const query = () => activeWorkspaceTab()?.kind === 'query'
    const hasResults = () => ['query', 'object'].includes(activeWorkspaceTab()?.kind) && !!state.results.get(activeWorkspaceTab()?.editorId)?.tabs?.length
    const register = (id, label, shortcut, run, enabled, group = '工作台', scope = 'workbench') => this.registry.register({
      id, label, shortcut, group, scope, inEditor: scope !== 'grid', enabled,
      run: async () => { try { return await run() } catch (error) { this.ctx.message(error.message || String(error), 'error') } }
    })
    const canRun = () => query() && !!this.ctx.connection() && !state.runtime.executing && (this.mode !== 'quick' || this.ctx.session()?.origin === 'quick')
    register('run', '执行选区或当前语句', 'Mod+Enter', () => this.ctx.execute({ mode: 'selection' }), canRun, '查询', 'query')
    register('runF5', '执行当前语句或选区（F5）', 'F5', () => this.ctx.execute({ mode: 'current' }), canRun, '查询', 'query')
    register('runAll', '执行整篇查询', 'Mod+Shift+Enter', () => this.ctx.execute({ mode: 'all' }), () => canRun() && this.mode === 'shell', '查询', 'query')
    register('cancel', '取消正在执行的查询', 'Alt+Escape', () => this.ctx.cancel(), () => state.runtime.executing && state.runtime.activeQuery?.kind === 'query', '查询')
    register('save', '保存查询文档', 'Mod+S', () => this.ctx.save(), query, '查询', 'query')
    register('templates', '查询模板与原生语法', 'Mod+Shift+Space', () => this.openTemplates(), query, '查询', 'query')
    register('format', '格式化整篇查询', 'Mod+Shift+F', () => this.ctx.editor().formatDocument(), query, '编辑器', 'editor')
    register('formatSelection', '格式化选中内容', 'Mod+Alt+Shift+F', () => this.ctx.editor().formatDocument(true), query, '编辑器', 'editor')
    register('comment', '切换行注释', 'Mod+/', () => this.ctx.editor().toggleComment(), query, '编辑器', 'editor')
    register('indent', '增加缩进', 'Mod+]', () => this.ctx.editor().indentSelection(1), query, '编辑器', 'editor')
    register('outdent', '减少缩进', 'Mod+[', () => this.ctx.editor().indentSelection(-1), query, '编辑器', 'editor')
    register('completion', '显示查询补全', 'Mod+Space', () => this.ctx.editor().triggerCompletion(true), query, '编辑器', 'editor')
    register('expandColumns', '展开全部／常用字段', '', () => this.ctx.editor().expandColumns(), query, '编辑器', 'editor')
    register('find', '查找查询文本', 'Mod+F', () => this.ctx.editor().openFind(), query, '编辑器', 'editor')
    register('replace', '查找与替换', 'Mod+Alt+H', () => this.ctx.editor().openFind(true), query, '编辑器', 'editor')
    register('export', '导出当前结果', 'Mod+Shift+E', () => this.ctx.export(), hasResults, '结果')
    const gridCommands = [
      ['selectAll', '选择当前结果全部行', 'Mod+A'], ['insertRow', '插入一行', 'Mod+Alt+N'],
      ['duplicateRow', '复制选中行', 'Mod+D'], ['deleteRows', '标记删除选中行', 'Delete'],
      ['revertRows', '还原选中行修改', 'Mod+Alt+Backspace'], ['editRows', '批量编辑选中行', 'Mod+Alt+B'],
      ['paste', '粘贴表格数据', 'Mod+V'], ['commit', '预览并提交行修改', 'Mod+Enter'],
      ['exportSelected', '导出选中行', 'Mod+Alt+E']
    ]
    for (const [id, label, shortcut] of gridCommands) register(`grid.${id}`, label, shortcut, () => this.ctx.gridAction?.(id), () => hasResults() && this.ctx.gridAvailable?.(id) === true, '结果', 'grid')
    register('newQuery', '新建查询', 'Mod+T', () => this.ctx.newQuery())
    register('compare', '比较数据与结构', 'Mod+Shift+D', () => this.openComparison(), () => this.mode === 'shell')
    register('settings', '插件设置与快捷键', 'Mod+,', () => this.navigate('settings'))
    register('palette', '搜索工作台命令', 'Mod+Shift+P', () => this.openPalette())
    register('resources', '打开资源中心', 'Mod+Shift+R', () => this.navigate('resources'), () => this.mode === 'shell')
    register('documents', '打开查询文档', '', () => this.navigate('documents'))
    register('history', '打开查询历史', '', () => this.navigate('history'))
  }
  shortcutContext(target) {
    const editor = !!target.closest?.('.editor-host') && !target.closest?.('.find-widget, .db-editor-find, .suggest-input-container') && (target === this.ctx.editor().el.ta || !!target.closest?.('.monaco-editor') && !!target.matches?.('textarea.inputarea, .native-edit-context'))
    const input = !!target.closest?.('input, textarea, select, [contenteditable="true"], [role="textbox"]')
    return { editor, input, grid: !input && !!this.ctx.gridFocused?.(), query: activeWorkspaceTab()?.kind === 'query' }
  }
  setCommandBinding(id, chord) {
    const command = this.registry.commands.get(id)
    const overlap = (other) => command.scope === 'workbench' || other.scope === 'workbench' || (command.scope === 'grid') === (other.scope === 'grid')
    const duplicate = this.registry.list().find(other => other.id !== id && chord && this.registry.shortcut(other.id) === chord && overlap(other))
    if (duplicate) throw new Error(`与“${duplicate.label}”冲突`)
    this.registry.bindings[id] = chord
  }
  handleShortcut(event) {
    if (event.isComposing || event.defaultPrevented) return false
    const context = this.shortcutContext(event.target)
    if (context.input && !context.editor) return false
    const matchesScope = command => command.scope === 'editor' ? context.editor && context.query : command.scope === 'grid' ? context.grid : command.scope === 'query' ? context.query && !context.grid : true
    const chord = normalizeShortcut(event), commands = this.registry.list()
    const bound = commands.find(command => this.registry.shortcut(command.id) === chord && matchesScope(command))
    if (bound) {
      // Own a configured chord even while disabled: Monaco/browser defaults must not turn it into a different action.
      event.preventDefault(); event.stopPropagation()
      if (['run', 'runF5', 'runAll'].includes(bound.id) && this.mode === 'quick' && this.ctx.session()?.origin !== 'quick') this.ctx.message('此桌面控制台请在桌面继续，或新建独立快捷查询', 'warn')
      else void this.registry.run(bound.id)
      return true
    }
    if (commands.some(command => command.shortcut === chord && this.registry.shortcut(command.id) !== chord && matchesScope(command))) {
      event.preventDefault(); event.stopPropagation(); return true
    }
    return false
  }
  bind() {
    this.funcRail.addEventListener('click', (event) => {
      const button = event.target.closest('[data-func]'); if (!button) return
      void this.navigate(button.dataset.func)
    })
    document.addEventListener('keydown', (event) => {
      if (event.target.matches?.('[data-key]')) return
      if (document.querySelector('dialog[open]') || document.querySelector('#modal-root .modal') || event.target.closest?.('.ctx-menu')) return
      if (event.key === 'Escape' && this.navigation.isOpen()) { event.preventDefault(); this.navigation.close(); return }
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
    })
    this.tabList.addEventListener('click', (event) => {
      const close = event.target.closest('[data-close-tab]')
      if (close) { void this.closeTab(close.dataset.closeTab); return }
      const tab = event.target.closest('[data-workspace-tab]'); if (tab) void this.activateTab(tab.dataset.workspaceTab)
    })
    this.tabList.addEventListener('contextmenu', (event) => { const id = event.target.closest('[data-workspace-tab]')?.dataset.workspaceTab; const tab = getWorkspace().tabs.find((item) => item.id === id); if (tab?.kind === 'query') { event.preventDefault(); this.ctx.queryContextMenu?.(tab, event) } })
    this.tabList.addEventListener('keydown', (event) => {
      const button = event.target.closest('[role=tab]'); if (!button) return
      const tabs = getWorkspace().tabs, index = tabs.findIndex((tab) => tab.id === button.dataset.workspaceTab)
      if (event.key === 'Delete') { event.preventDefault(); void this.closeTab(button.dataset.workspaceTab); return }
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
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
    if (this.mode === 'quick' && !this.canPreviewTab(tab)) return this.openShellAnd(null, () => this.activateTab(tab.id))
    const sequence = this.activationSequence = (this.activationSequence || 0) + 1
    this.ctx.beforeNavigate?.(); activateWorkspaceTab(id)
    if (await this.ctx.activateTab?.(tab) === false || sequence !== this.activationSequence) return
    this.page = tab.kind === 'object' ? tab.view === 'structure' ? 'structure' : 'object' : tab.kind === 'history' && tab.view === 'documents' ? 'documents' : tab.kind
    this.render(); this.navigation.close(false)
    api?.ui?.setInputContext?.(this.page === 'query' ? 'editor' : 'workbench')
    return tab
  }
  async closeTab(id) {
    const tab = getWorkspace().tabs.find((item) => item.id === id); if (!tab) return
    if (await this.ctx.closeTab?.(tab) === false) return
    if (tab.kind === 'settings') { this.completionSettingsTicket = (this.completionSettingsTicket || 0) + 1; this.completionSettings?.destroy(); this.completionSettings = null; this.unbindSettingsScroll?.(); this.unbindSettingsScroll = null }
    this.pages.get(id)?.remove(); this.pages.delete(id); removeWorkspaceTab(id)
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
      { key: 'connections', label: '查询控制台', hint: `${state.connections.length} 个连接`, checked: ['query', 'object', 'empty'].includes(this.page) },
      { key: 'query', label: '返回当前查询', disabled: !this.currentQueryTab() },
      { key: 'newQuery', label: '新建查询', disabled: !state.connections.length },
      'sep',
      { key: 'history', label: '查询历史', checked: this.page === 'history', hint },
      { key: 'documents', label: '查询文档', checked: this.page === 'documents', hint },
      { key: 'settings', label: '设置', checked: this.page === 'settings', hint }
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
    if (page === 'console' || page === 'connections') return this.showConsole(true)
    if (page === 'query') return this.showConsole(false)
    this.ctx.beforeNavigate?.()
    if (page === 'compare') return this.openComparison()
    if (this.mode === 'quick' && !['query', 'object'].includes(page)) return this.openShellAnd(page)
    const titles = { resources: '资源', structure: '结构', settings: '设置', history: '历史' }
    const session = this.ctx.session(), connection = this.ctx.connection()
    // 文档列表并入查询历史页：kind 统一为 history，子标签存 tab.view
    const kind = page === 'documents' ? 'history' : page
    const tab = openWorkspaceTab({ kind, title: titles[kind] || kind, ...(['resources', 'structure'].includes(kind) ? { connectionId: connection?.id, consoleId: session?.id, database: session?.database, schema: session?.schema } : {}) }, { activate: true })
    if (page === 'documents') { tab.view = 'documents'; persistWorkspace() }
    this.page = page; this.render(); this.navigation.close(false); return tab
  }
  async openShellAnd(page, run) {
    if (this.mode === 'quick') {
      try { const opened = await api?.ui?.openInShell?.(); if (opened === false || opened === undefined) throw new Error('无法打开完整工作台，请更新宿主后重试'); this.setMode('shell') } catch (error) { this.ctx.message(error.message, 'error'); return }
    }
    if (page) this.navigate(page); await run?.()
  }
  newConnection(existing) { return this.openShellAnd(null, () => this.ctx.newConnection(existing)) }
  renderTabs() {
    const workspace = getWorkspace(), active = this.page === 'empty' ? null : activeWorkspaceTab()
    const focusableId = active?.id ?? workspace.tabs[0]?.id
    const icons = { query: 'console', object: 'table', resources: 'resources', compare: 'compare', documents: 'documents', history: 'history', settings: 'settings', structure: 'table' }
    this.tabList.innerHTML = workspace.tabs.map((tab) => {
      const session = state.sessions.find((item) => item.id === tab.consoleId), editor = session?.editors?.find((item) => item.id === tab.editorId)
      const title = tab.kind === 'query' ? editor?.title || tab.title || '查询' : tab.title
      const running = state.runtime.executing && (state.runtime.activeQuery?.tabId === tab.id || !!tab.editorId && state.runtime.activeQuery?.editorId === tab.editorId)
      const transaction = session?.transactionActive ? this.transactionLabel(session) : ''
      const context = [getConnection(tab.connectionId)?.name, tab.database, tab.schema, title].filter(Boolean).join(' / ')
      const description = [context, running ? '任务执行中' : '', transaction].filter(Boolean).join(' · ')
      return `<div class="wb-tab ${active?.id === tab.id ? 'active' : ''}" draggable="true" data-workspace-tab="${esc(tab.id)}"><button type="button" role="tab" id="tab-${esc(tab.id)}" aria-selected="${active?.id === tab.id}" aria-controls="${['query', 'object'].includes(tab.kind) ? 'query-surface' : `page-${esc(tab.id)}`}" tabindex="${focusableId === tab.id ? '0' : '-1'}" data-workspace-tab="${esc(tab.id)}" title="${esc(description)}"><span class="wb-tab-icon ${running ? 'running' : ''}">${navIcon(running ? 'running' : icons[tab.kind] || 'documents')}</span><span class="wb-tab-title">${esc(title)}</span>${transaction ? '<span class="wb-tab-transaction" aria-hidden="true"></span>' : ''}</button><button type="button" class="wb-tab-close" data-close-tab="${esc(tab.id)}" aria-label="关闭 ${esc(title)}" title="关闭标签">×</button></div>`
    }).join('')
    this.tabList.querySelector('.wb-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  openTabList() {
    const modal = createDialog({ title: '打开的标签', content: `<div class="wb-command-list">${getWorkspace().tabs.map((tab) => `<button data-jump-tab="${esc(tab.id)}">${esc(tab.title)}<small>${esc(getConnection(tab.connectionId)?.name || '')}</small></button>`).join('') || '<p class="muted">尚未打开标签</p>'}</div>` })
    modal.body.querySelectorAll('[data-jump-tab]').forEach((button) => button.onclick = () => { modal.close(); void this.activateTab(button.dataset.jumpTab) })
  }
  render() {
    const active = activeWorkspaceTab(), connected = this.ctx.isConnected()
    if (this.page === 'query' && active?.kind === 'query') this.lastQueryTabId = active.id
    this.root.dataset.surface = this.mode; this.root.dataset.page = this.page; this.root.dataset.resultDock = state.ui.resultDock || 'bottom'
    this.navigation.update(); this.renderTabs()
    const railPage = ['query', 'object', 'empty'].includes(this.page) ? 'console' : this.page === 'documents' ? 'history' : this.page
    this.root.querySelectorAll('[data-nav]').forEach((button) => { const selected = button.dataset.nav === railPage; button.classList.toggle('active', selected); button.setAttribute('aria-pressed', String(selected)) })
    // 右侧功能轨：仅在 shell 模式且已有控制台连接时显示；active 随当前页
    const funcVisible = this.mode !== 'quick' && !!(active?.consoleId || this.ctx.isConnected())
    this.funcRail.hidden = !funcVisible
    this.funcRail.querySelectorAll('[data-func]').forEach((button) => button.classList.toggle('active', button.dataset.func === this.page))
    this.ctx.onPageChange?.(this.page)
    const queryVisible = ['query', 'object'].includes(this.page)
    this.workspace.hidden = false; this.querySurface.hidden = !queryVisible; this.pageHost.hidden = queryVisible
    this.root.querySelector('[data-wb=openShell]').hidden = this.mode !== 'quick'
    if (!queryVisible) {
      const key = this.page === 'empty' ? 'empty' : active?.id || this.page; let page = this.pages.get(key)
      const fresh = !page
      if (!page) { page = document.createElement('section'); page.className = 'wb-page'; page.id = `page-${key}`; page.setAttribute('role', 'tabpanel'); this.pages.set(key, page); this.pageHost.append(page) }
      this.pageHost.replaceChildren(page); this.pageRoot = page
      page.classList.toggle('wb-library-page', this.page === 'documents' || this.page === 'history')
      if (this.page === 'empty') this.renderEmpty()
      else if (this.page === 'documents' || this.page === 'history') this.renderLibrary(this.page)
      else if (this.page === 'settings') {
        if (fresh) this.renderSettings()
        else this.renderDriverSettings()
      }
      else if (this.page === 'resources') void this.renderResources()
      else if (this.page === 'structure') void this.renderStructure()
      else if (this.page === 'compare' && fresh) this.renderComparison()
    } else this.renderQueryBar()
    void this.ctx.editor().setSurface(this.mode, connected && this.page === 'query'); this.scheduleRefresh()
  }
  update() {
    this.renderTabs()
    if (['query', 'object'].includes(this.page)) this.renderQueryBar()
    else if (this.page === 'empty' && this.pageRoot && this.emptyHasConnections !== (state.connections.length > 0)) this.renderEmpty()
    this.navigation.update()
    void this.ctx.editor().setSurface(this.mode, this.ctx.isConnected() && this.page === 'query')
  }
  renderEmpty() {
    const hasConnections = state.connections.length > 0
    this.emptyHasConnections = hasConnections
    const title = hasConnections ? '选择连接开始' : '暂无数据库连接'
    const description = hasConnections ? '打开连接后可以浏览数据库对象并执行查询。' : '添加数据库后，可以在这里运行查询和查看结果。'
    this.pageRoot.innerHTML = `<section class="wb-start">${navIcon('connection')}<h1>${title}</h1><p>${description}</p><div class="wb-start-actions">${hasConnections ? '<button type="button" class="btn primary" data-empty-connections>查看连接</button>' : '<button type="button" class="btn primary" data-empty-new>新建连接</button>'}${this.mode === 'shell' ? '<button type="button" class="btn ghost" data-documents>打开查询中心</button>' : ''}</div></section>`
    const create = this.pageRoot.querySelector('[data-empty-new]')
    if (create) create.onclick = () => this.newConnection()
    const browse = this.pageRoot.querySelector('[data-empty-connections]')
    if (browse) browse.onclick = () => this.navigate('connections')
    const documents = this.pageRoot.querySelector('[data-documents]')
    if (documents) documents.onclick = () => this.navigate('documents')
  }
  renderLibrary(kind) {
    // 文档与历史合并为一页，子标签存 tab.view（documents | history）
    const sub = kind === 'documents' ? 'documents' : 'history'
    const tab = activeWorkspaceTab()
    const documents = state.sessions.flatMap((session) => (session.editors || []).map((editor) => ({ id: editor.id, session, title: editor.title || '未命名查询', sql: editor.sql || editor.content || '', connectionId: session.connectionId })))
    const history = state.queryHistory.map((item) => ({ ...item, title: item.sql?.split('\n')[0] || '查询', date: item.ts || item.createdAt }))
    const items = sub === 'documents' ? documents : history
    const labels = sub === 'documents'
      ? { name: '查询文档', search: '搜索文档或连接' }
      : { name: '查询历史', search: '搜索查询或连接' }
    const sections = [['documents', '文档', documents.length], ['history', '历史', history.length]]
    this.pageRoot.innerHTML = `<div class="wb-page-title"><h1>查询中心</h1><button type="button" class="btn ghost" data-back-to-query>返回查询</button></div><div class="wb-library-toolbar"><nav class="wb-library-tabs" role="tablist" aria-label="查询中心">${sections.map(([id, label, count]) => `<button type="button" role="tab" id="db-library-${id}" aria-selected="${sub === id}" aria-controls="db-library-results" tabindex="${sub === id ? 0 : -1}" data-library-tab="${id}">${label}<span class="wb-library-count">${count}</span></button>`).join('')}</nav><input class="wb-search" type="search" placeholder="${labels.search}" aria-label="${labels.search}"></div><div class="wb-library" id="db-library-results" role="tabpanel" aria-labelledby="db-library-${sub}"></div>`
    this.pageRoot.querySelector('[data-back-to-query]').onclick = () => this.navigate('query')
    const switchTab = (next) => {
      if (sub === next) return
      if (tab && tab.kind === 'history') { tab.view = next; persistWorkspace() }
      this.page = next; this.renderLibrary(next)
      this.pageRoot.querySelector('[aria-selected=true][data-library-tab]')?.focus({ preventScroll: true })
    }
    this.pageRoot.querySelectorAll('[data-library-tab]').forEach((button) => button.onclick = () => switchTab(button.dataset.libraryTab))
    this.pageRoot.querySelector('.wb-library-tabs').onkeydown = (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      switchTab(event.key === 'Home' ? 'documents' : event.key === 'End' ? 'history' : sub === 'documents' ? 'history' : 'documents')
    }
    const results = this.pageRoot.querySelector('.wb-library')
    const render = (query = '') => {
      const filtered = items.filter((item) => `${item.title} ${item.sql} ${getConnection(item.connectionId)?.name || ''}`.toLowerCase().includes(query.toLowerCase()))
      results.innerHTML = filtered.map((item) => `<article class="wb-library-row"><button data-open-document="${esc(item.id)}"><strong>${esc(item.title.slice(0, 100))}</strong><span>${esc(getConnection(item.connectionId)?.name || '连接已删除')}${item.date ? ` · ${new Date(item.date).toLocaleString()}` : ''}</span><code>${esc(item.sql?.slice(0, 220) || '空白查询')}</code></button></article>`).join('') || `<div class="pk-empty-state" role="status"><strong class="pk-empty-title">${items.length ? '没有匹配的' : '暂无'}${labels.name}</strong></div>`
      results.querySelectorAll('[data-open-document]').forEach((button) => button.onclick = async () => {
        const item = items.find((entry) => entry.id === button.dataset.openDocument)
        if (sub === 'documents') await this.ctx.openDocument?.(item.session.id, item.id)
        else await this.ctx.historyAction?.(item.id, 'insert')
      })
    }
    render(); this.pageRoot.querySelector('.wb-search').oninput = (event) => render(event.target.value.trim())
  }
  renderQueryBar() {
    let toolbar = this.workspace.querySelector('.wb-querybar')
    if (!toolbar) { toolbar = document.createElement('div'); toolbar.className = 'wb-querybar'; this.querySurface.prepend(toolbar) }
    const conn = this.ctx.connection(), session = this.ctx.session(), connected = this.ctx.isConnected(), tab = activeWorkspaceTab()
    this.querySurface.querySelector('.wb-object-state')?.remove()
    if (tab?.kind === 'object') {
      const policy = objectPolicy(tab.objectType)
      const results = state.results.get(tab.editorId), hasData = !!results?.tabs?.[results.activeTab || 0]?.result
      toolbar.innerHTML = `<div class="wb-object-identity"><strong>${esc(tab.objectName)}</strong><span>${esc([conn?.name, tab.database, tab.schema].filter(Boolean).join(' / '))}</span></div><div class="wb-segmented" role="tablist" aria-label="对象视图"><button role="tab" aria-selected="${tab.view !== 'structure'}" data-object-view="data">数据</button><button role="tab" aria-selected="${tab.view === 'structure'}" data-object-view="structure">结构</button></div><span class="spacer"></span><button class="btn" data-object-refresh ${results?.loading ? 'disabled' : ''}>${results?.loading ? '读取中…' : '重新读取'}</button>`
      if (!hasData) { const empty = document.createElement('div'); empty.className = 'wb-object-state pk-empty-state'; empty.setAttribute('role', 'status'); const error = results?.error?.message || results?.error; empty.innerHTML = `<strong class="pk-empty-title">${results?.loading ? '正在读取数据…' : error ? '无法读取数据' : '尚未读取数据'}</strong>${!results?.loading && error ? `<p class="pk-empty-hint">${esc(error)}</p>` : ''}`; toolbar.after(empty) }
      toolbar.querySelectorAll('[data-object-view]').forEach((button) => button.onclick = () => { tab.view = button.dataset.objectView; void persistWorkspace(); this.page = tab.view === 'structure' ? 'structure' : 'object'; this.render() })
      toolbar.querySelector('[data-object-refresh]').onclick = () => void this.ctx.browse({ name: tab.objectName, type: tab.objectType, origin: tab.origin, database: tab.database, schema: tab.schema }, conn, 'data', true)
      if (!policy.browse) { tab.view = 'structure'; this.page = 'structure'; this.render(); return }
      this.appendTransactionControls(toolbar, session, conn)
      return
    }
    if (this.mode === 'quick' && session && session.origin !== 'quick') {
      toolbar.innerHTML = '<span class="wb-session-note" role="status">桌面控制台，请在桌面执行</span><span class="spacer"></span><button class="btn" data-action="desktop">桌面继续</button><button class="btn" data-action="newQuick" title="创建空白、独立、只读的快捷控制台">新建快捷查询</button>'
      toolbar.onclick = (event) => { const action = event.target.closest('[data-action]')?.dataset.action; if (action === 'desktop') void this.openShellAnd(null); else if (action === 'newQuick') void this.ctx.newQuick() }
      return
    }
    const running = state.runtime.executing
    const queryRunning = running && state.runtime.activeQuery?.kind === 'query'
    const runningDocument = state.sessions.flatMap((item) => item.editors || []).find((item) => item.id === state.runtime.activeQuery?.editorId)
    const connectionStatus = connected ? '已连接' : '未连接'
    toolbar.innerHTML = `${running ? `<span class="wb-query-progress" role="status">${queryRunning ? '查询执行中' : '任务执行中'}</span>` : ''}${queryRunning ? `<button class="btn danger" data-action="cancel" title="取消 ${esc(runningDocument?.title || '正在执行的查询')}">取消查询</button>` : ''}<span class="wb-query-context" data-connected="${connected}" title="${esc(conn?.name ? `${conn.name} · ${connectionStatus}` : '未选择连接')}">${esc(conn?.name || '未选择连接')}</span><button class="btn" data-action="connect">${connected ? '断开' : '连接'}</button><label class="wb-database-label">数据库 <button class="btn" data-action="database">${esc(session?.database || conn?.database || '默认')}</button></label>${this.mode === 'quick' || session?.origin === 'quick' ? '<span class="wb-session-note">只读 · 最多 200 行</span>' : ''}<span class="spacer"></span>`
    this.updateCommandLabels()
    this.appendTransactionControls(toolbar, session, conn)
    toolbar.onclick = async (event) => {
      const action = event.target.closest('[data-action]')?.dataset.action; if (!action) return
      if (action === 'database') return this.chooseDatabase()
      if (action === 'connect') { await this.ctx.connect(); this.update(); return }
      if (action === 'cancel') void this.registry.run('cancel')
    }
  }
  transactionLabel(session) {
    const pending = this.ctx.transactionPending?.(session) || 0
    if (session?.transactionActive && pending === -2) return '事务状态待核实，请重试事务操作'
    if (session?.transactionActive && pending < 0) return '事务中 · 写入已部分回滚，请检查后提交'
    return session?.transactionActive ? pending ? `事务中 · ${pending} 项待提交` : '事务进行中' : '自动提交'
  }
  appendTransactionControls(toolbar, session, connection) {
    if (this.mode !== 'shell' || !session) return
    const status = document.createElement('span'); status.className = `wb-transaction-status ${session.transactionActive ? 'active' : ''}`; status.textContent = this.transactionLabel(session); status.title = status.textContent
    const trigger = document.createElement('button'); trigger.className = 'btn'; trigger.type = 'button'; trigger.textContent = '事务 ⌄'; trigger.dataset.objectTransaction = ''; trigger.setAttribute('aria-haspopup', 'menu')
    toolbar.append(status, trigger)
    trigger.onclick = () => {
      const capability = state.runtime.dialects.find(driver => driver.id === connection?.driver)?.capabilities?.transaction
      const reason = state.runtime.executing ? '请等待当前任务完成' : !this.ctx.isConnected() ? '请先连接并读取此对象' : connection?.readOnly || session.origin === 'quick' ? '当前会话只读' : capability?.state !== 'available' ? capability?.reason || '当前驱动不支持事务' : ''
      const rect = trigger.getBoundingClientRect(), labels = { begin: '开始事务', commit: '提交事务', rollback: '回滚事务' }
      const menu = openCtxMenu({ clientX: rect.right - 180, clientY: rect.bottom + 4 }, Object.entries(labels), async operation => {
        trigger.focus()
        try { await this.ctx.transaction(operation, session); this.update(); if (this.page === 'structure' && toolbar.isConnected) { status.textContent = this.transactionLabel(session); status.title = status.textContent; status.classList.toggle('active', !!session.transactionActive) }; this.ctx.message({ begin: '事务已开始', commit: '事务已提交', rollback: '事务已回滚' }[operation], 'success') } catch (error) { this.ctx.message(error.message, 'error') }
      })
      menu.querySelectorAll('[data-k]').forEach(button => { const unavailable = reason || (button.dataset.k === 'begin' ? session.transactionActive ? '此控制台已有活动事务' : '' : !session.transactionActive ? '此控制台没有活动事务' : ''); button.disabled = !!unavailable; button.title = unavailable })
      menu.querySelector('button:not(:disabled)')?.focus()
      menu.addEventListener('keydown', event => { if (event.key === 'Escape') { trigger.focus(); return }; if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return; event.preventDefault(); const buttons = [...menu.querySelectorAll('button:not(:disabled)')], index = buttons.indexOf(document.activeElement); buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length]?.focus() })
    }
  }
  async chooseDatabase() {
    const sourceSession = this.ctx.session(), sourceKey = this.ctx.sessionKey()
    const modal = createDialog({ title: '切换数据库', content: '<p class="muted">正在读取数据库…</p>' })
    try {
      const databases = await DbHost.schema.databases({ sessionKey: sourceKey })
      modal.body.innerHTML = `<div class="wb-command-list">${databases.map((db) => `<button data-db="${esc(db.name || db.label)}">${esc(db.name || db.label)}</button>`).join('') || '<p>当前驱动未返回数据库列表。</p>'}</div>`
      modal.body.querySelectorAll('[data-db]').forEach((button) => button.onclick = async () => { try { await this.ctx.switchDatabase(button.dataset.db, sourceSession); modal.close(); this.update() } catch (error) { this.ctx.message(error.message, 'error') } })
    } catch (error) { modal.body.textContent = error.message }
  }
  openTemplates() {
    const connection = this.ctx.connection(); if (!connection) return this.ctx.message('请先选择数据库连接', 'warn')
    if (driverUsesSqlCompletion(connection.driver)) return this.ctx.editor().showTemplates()
    const templates = queryTemplates(connection.driver, connection)
    const modal = createDialog({ title: `${connection.driver} 查询模板`, content: `<div class="wb-command-list">${templates.map((item, index) => `<button data-template="${index}">${esc(item.label)}</button>`).join('')}</div>` })
    modal.body.querySelectorAll('[data-template]').forEach((button) => button.onclick = async () => { await this.ctx.newQuery(); this.ctx.editor().setValue(templates[Number(button.dataset.template)].text); modal.close(); this.navigate('query') })
  }
  openPalette() {
    const modal = createDialog({ title: '工作台命令', content: '<input class="wb-search" type="search" placeholder="搜索操作…" aria-label="搜索操作"><div class="wb-command-list" role="listbox"></div>' })
    const search = modal.body.querySelector('input'), list = modal.body.querySelector('[role=listbox]'); let active = 0, commands = []
    const render = () => { commands = this.registry.list(search.value); active = Math.min(active, Math.max(0, commands.length - 1)); list.innerHTML = commands.map((command, index) => `<button role="option" aria-selected="${index === active}" data-command="${command.id}" ${command.enabled?.() === false ? 'disabled' : ''}>${esc(command.label)}<kbd>${esc(this.registry.shortcut(command.id))}</kbd></button>`).join(''); list.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }
    search.oninput = () => { active = 0; render() }; search.onkeydown = (event) => { if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); active = (active + (event.key === 'ArrowDown' ? 1 : -1) + commands.length) % Math.max(commands.length, 1); render() } else if (event.key === 'Enter' && commands[active]?.enabled?.() !== false) { event.preventDefault(); const id = commands[active]?.id; modal.close(); void this.registry.run(id) } }
    list.onclick = (event) => { const id = event.target.closest('[data-command]')?.dataset.command; if (id) { modal.close(); void this.registry.run(id) } }; render(); search.focus()
  }
  renderSettings() {
    this.unbindSettingsScroll?.()
    this.pageRoot.classList.add('wb-prefs-canvas', 'db-settings-page')
    this.pageRoot.innerHTML = `<div class="wb-prefs-stack">
      <header class="db-settings-header">
        <h1>数据库设置</h1>
        <select class="db-settings-index" aria-label="设置分区" data-settings-index>${databaseSettingsSections.map(([id, title]) => `<option value="${id}">${title}</option>`).join('')}</select>
        <button type="button" class="btn ghost" data-back>返回查询</button>
      </header>
        <section class="wb-settings-section wb-prefs-card" id="settings-appearance">
          <header class="wb-prefs-cardhead"><h2>界面主题</h2></header>
          <div data-paper-choices></div>
          <div class="wb-prefs-row"><span>自动明暗</span><label class="wb-setting-check"><input type="checkbox" data-follow-theme ${getFollowShellTheme() ? 'checked' : ''}> 跟随 eNest（关闭时跟随系统）</label></div>
        </section>
        <section class="wb-settings-section wb-prefs-card" id="settings-editor">
          <header class="wb-prefs-cardhead"><h2>编辑器与查询</h2></header>
          <div class="wb-prefs-row"><label for="db-setting-max-rows">工作台最大返回行数</label><input class="db-prefs-control" id="db-setting-max-rows" type="number" min="200" max="10000" step="200" data-pref="maxRows" value="${state.ui.maxRows || 1000}"></div>
          <div class="wb-prefs-row"><label for="db-setting-editor-size">编辑器字号</label><input class="db-prefs-control" id="db-setting-editor-size" type="number" min="11" max="24" data-pref="editorFontSize" value="${state.ui.editorFontSize || 13}"></div>
          <div class="wb-prefs-row"><span>资源中心自动刷新</span><label class="wb-setting-check"><input type="checkbox" data-pref="resourceAutoRefresh" ${state.ui.resourceAutoRefresh ? 'checked' : ''}> 可见时每 5 秒刷新</label></div>
        </section>
        <section class="wb-settings-section wb-prefs-card" id="settings-layout">
          <header class="wb-prefs-cardhead"><h2>布局与数据</h2></header>
          <div class="wb-prefs-row"><label for="db-setting-result-dock">结果区域位置</label><select class="db-prefs-control" id="db-setting-result-dock" data-pref="resultDock"><option value="bottom" ${state.ui.resultDock !== 'right' ? 'selected' : ''}>编辑器下方</option><option value="right" ${state.ui.resultDock === 'right' ? 'selected' : ''}>编辑器右侧</option></select></div>
          <div class="wb-prefs-row"><span>工作台布局</span><div><button type="button" class="btn" data-reset-layout>重置侧栏与结果区</button></div></div>
          <div class="wb-prefs-row"><span>查询历史</span><div><button type="button" class="btn" data-clear-history>清空本插件历史</button></div></div>
        </section>
        <section class="wb-settings-section wb-prefs-card" id="settings-drivers">
          <header class="wb-prefs-cardhead"><h2>数据库驱动</h2><button type="button" class="btn" data-driver-market>驱动市场</button></header>
          <div data-driver-settings-list></div>
        </section>
        <section class="wb-settings-section wb-shortcuts" id="settings-shortcuts">
          <div class="wb-prefs-card">
            <header class="wb-prefs-cardhead"><h2>快捷键</h2><button type="button" class="btn" data-reset-keys>恢复全部默认</button></header>
            <div class="db-shortcut-filters"><input type="search" class="wb-search" data-shortcut-search aria-label="搜索快捷键" placeholder="搜索命令、按键或作用域"><select data-shortcut-group aria-label="快捷键分组"><option value="">全部分组</option>${['查询', '编辑器', '结果', '工作台'].map(group => `<option>${group}</option>`).join('')}</select></div>
            ${helpDisclosure('录制说明', '聚焦快捷键后按下组合键。Backspace 停用，Escape 退出录制。Mod 在 macOS 为 Command，在 Windows/Linux 为 Ctrl。普通输入框保留系统编辑快捷键。')}
            <p class="db-shortcut-status" data-shortcut-status role="status" aria-live="polite"></p>
          </div>
          <div class="wb-prefs-stack" data-shortcut-list></div>
        </section>
        <section class="wb-settings-section wb-prefs-stack" id="settings-ai" data-ai-settings><div class="wb-prefs-card"><header class="wb-prefs-cardhead"><h2>AI 助手</h2></header></div></section>
        <section class="wb-settings-section wb-prefs-stack" id="settings-completion" data-completion-settings><div class="wb-prefs-card"><header class="wb-prefs-cardhead"><h2>SQL 补全</h2></header></div></section>
    </div>`
    this.pageRoot.querySelector('[data-back]').onclick = () => this.navigate('query')
    this.pageRoot.querySelector('[data-settings-index]').onchange = (event) => this.jumpToSettingsSection(event.target.value)
    this.pageRoot.querySelectorAll('[data-pref]').forEach((input) => input.onchange = () => {
      const value = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Math.max(Number(input.min), Math.min(Number(input.max), Number(input.value) || Number(input.min))) : input.value
      setUiPref(input.dataset.pref, value); this.ctx.editor().fontSize = state.ui.editorFontSize || 13; this.root.dataset.resultDock = state.ui.resultDock || 'bottom'; this.ctx.editor().instance?.updateOptions({ fontSize: state.ui.editorFontSize || 13 })
    })
    this.pageRoot.querySelector('[data-paper-choices]').append(createPaperChoices({
      options: PAPER_OPTIONS,
      value: normalizePaper(state.ui.paper),
      onChange: (next) => { setUiPref('paper', next); applyPaper(next) }
    }))
    const followBox = this.pageRoot.querySelector('[data-follow-theme]')
    if (followBox) followBox.onchange = async () => {
      setFollowShellTheme(followBox.checked)
      applyPaper(normalizePaper(state.ui.paper))
      try { await storageSet(StorageKeys.followShellTheme, followBox.checked); await applyShellTheme() } catch (error) { this.ctx.message(error.message, 'error') }
    }
    this.bindShortcutSettings()
    void this.bindAiSettings().catch(error => this.ctx.message(error.message, 'error'))
    void this.bindCompletionSettings().catch(error => this.ctx.message(error.message, 'error'))
    this.pageRoot.querySelector('[data-reset-layout]').onclick = () => { for (const [key, value] of Object.entries({ leftWidth: 240, rightWidth: 280, bottomHeight: 300, resultDock: 'bottom', sidebarCollapsed: false })) setUiPref(key, value); this.root.dataset.resultDock = 'bottom'; this.ctx.resetLayout(); this.ctx.message('默认布局已恢复', 'success') }
    this.pageRoot.querySelector('[data-clear-history]').onclick = async () => { try { await storageSet(StorageKeys.queryHistory, []); state.queryHistory = []; this.ctx.message('查询历史已清空', 'success') } catch (error) { this.ctx.message(error.message, 'error') } }
    this.pageRoot.querySelector('[data-driver-market]').onclick = () => this.ctx.openDriverMarket?.()
    this.renderDriverSettings()
    this.bindSettingsScroll()
  }
  renderDriverSettings() {
    const root = this.pageRoot.querySelector('[data-driver-settings-list]')
    if (!root) return
    if (!state.runtime.driverError) {
      renderDriverSettingsList(root, state.runtime.dialects, (driver, viewId) => this.ctx.openDriverSettings?.(driver.id, viewId))
      return
    }
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.className = 'btn'
    retry.dataset.retryDriverDirectory = ''
    retry.textContent = this.retryingDriverDirectory ? '正在重试…' : '重试'
    retry.setAttribute('aria-disabled', String(!!this.retryingDriverDirectory))
    retry.onclick = async () => {
      if (this.retryingDriverDirectory) return
      this.retryingDriverDirectory = true
      retry.textContent = '正在重试…'
      retry.setAttribute('aria-disabled', 'true')
      try { await this.ctx.refreshDriverDirectory() }
      catch (error) { this.ctx.message(error.message, 'error') }
      finally {
        this.retryingDriverDirectory = false
        if (this.page === 'settings') {
          const restoreFocus = document.activeElement?.matches('[data-retry-driver-directory]')
          this.renderDriverSettings()
          if (restoreFocus) {
            const list = this.pageRoot.querySelector('[data-driver-settings-list]')
            const next = list?.querySelector('button') || list?.querySelector('[role=status]')
            if (next) {
              if (next.tagName !== 'BUTTON') next.tabIndex = -1
              next.focus({ preventScroll: true })
            }
          }
        }
      }
    }
    root.replaceChildren(createSettingsNotice({ title: '无法读取已安装数据库驱动', detail: state.runtime.driverError, action: retry }))
  }
  showCurrentSettingsSection(id, page = this.pageRoot) {
    const index = page.querySelector('[data-settings-index]')
    if (index.value !== id) index.value = id
    for (const button of this.root.querySelectorAll('[data-settings-jump]')) {
      const active = button.dataset.settingsJump === id
      button.classList.toggle('active', active)
      if (active) button.setAttribute('aria-current', 'location')
      else button.removeAttribute('aria-current')
    }
  }
  jumpToSettingsSection(id, { fromSidebar = false, keyboard = false } = {}) {
    if (this.page !== 'settings') return
    const section = this.pageRoot.querySelector(`#${CSS.escape(id)}`)
    if (!section) return
    const closeDrawer = fromSidebar && this.navigation.isOpen()
    if (closeDrawer) this.navigation.close(false)
    if (closeDrawer || keyboard) {
      const heading = section.querySelector('h2')
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }) }
    }
    section.scrollIntoView({ behavior: 'instant', block: 'start' })
    this.showCurrentSettingsSection(id)
  }
  bindSettingsScroll() {
    const page = this.pageRoot
    const header = page.querySelector('.db-settings-header')
    const sections = [...page.querySelectorAll('.wb-settings-section[id]')]
    let frame
    const sync = () => {
      frame = undefined
      if (!page.isConnected) return
      const marker = header.getBoundingClientRect().bottom + 14
      const atEnd = page.scrollTop > 0 && page.scrollHeight - page.clientHeight - page.scrollTop < 2
      const active = atEnd ? sections.at(-1) : sections.findLast((section) => section.getBoundingClientRect().top <= marker) || sections[0]
      this.showCurrentSettingsSection(active.id, page)
    }
    const onScroll = () => { if (frame === undefined) frame = requestAnimationFrame(sync) }
    page.addEventListener('scroll', onScroll, { passive: true })
    sync()
    this.unbindSettingsScroll = () => { page.removeEventListener('scroll', onScroll); if (frame !== undefined) cancelAnimationFrame(frame) }
  }
  async bindCompletionSettings() {
    this.completionSettings?.destroy()
    const root = this.pageRoot.querySelector('[data-completion-settings]')
    const ticket = this.completionSettingsTicket = (this.completionSettingsTicket || 0) + 1
    const [{ mountCompletionSettings }, { normalizeConfig }, { settingsMetadataScope }] = await Promise.all([
      import('@db/sql-intelligence/settings/completionSettings.js'),
      import('@db/sql-intelligence/configuration/index.js'),
      import('@db/sql-intelligence/settings/metadataScope.js')
    ])
    if (ticket !== this.completionSettingsTicket) return
    const currentScope = () => {
      const scope = this.ctx.editor().completionScope()
      return { ...scope, dialectId: scope.dialect || this.ctx.connection()?.driver }
    }
    const metadataScope = (input, explicit = false) => {
      const active = currentScope(), connection = getConnection(input.connectionId || active.connectionId)
      if (!connection) throw new Error('请先选择连接')
      // Choosing another saved connection never borrows the active transaction console.
      return settingsMetadataScope(input, active, connection, this.mode, explicit)
    }
    this.completionSettings = mountCompletionSettings(root, {
      getConfig: () => state.ui.completion || normalizeConfig({}, state.ui),
      getConnections: () => state.connections,
      getScope: currentScope,
      getCatalog: scope => getCompletionCatalog(metadataScope(scope)),
      ensureCatalog: async (scope, request) => {
        const target = metadataScope(scope, true)
        await warmCompletionCatalog(target)
        if (request.table) await ensureCompletionColumns(target, [{ name: request.table, schema: request.schema === undefined ? target.schema : request.schema ?? '', database: target.database }])
        return getCompletionCatalog(target)
      },
      getQueryColumnSet: async () => {
        const editor = this.ctx.editor(), sql = editor.getValue(), position = editor.getCursor()
        const cursor = sql.split('\n').slice(0, position.line).reduce((length, line) => length + line.length + 1, 0) + position.ch
        const scope = currentScope(), key = completionContextKey(scope), documentId = editor.documentId
        const current = () => editor.documentId === documentId && editor.getValue() === sql && key === completionContextKey(currentScope())
        const { queryColumnSet } = await import('@db/sql-intelligence/settings/queryColumnSet.js')
        const metadataTicket = await captureCompletionMetadataRead(scope)
        let catalog = await getCompletionCatalog(scope)
        if (scope.connected && ['unloaded', 'stale'].includes(catalog.status)) {
          await warmCompletionCatalog(scope); catalog = await getCompletionCatalog(scope)
        }
        const request = { ...scope, sql, cursor }
        let selection = queryColumnSet(request, catalog)
        if (selection.requiredTables.length) {
          if (!scope.connected) throw new Error('请先连接来源数据库，再提取查询字段。')
          await ensureCompletionColumns(scope, selection.requiredTables)
          catalog = await getCompletionCatalog(scope)
          selection = queryColumnSet(request, catalog)
        }
        const metadataCurrent = await validateCompletionMetadataRead(scope, metadataTicket)
        if (!current() || !metadataCurrent) throw new Error('来源查询或连接已变化，请重新提取字段。')
        if (!selection.columns.length) throw new Error(selection.reason)
        return selection
      },
      previewCompletion: previewSqlCompletion,
      showMessage: message => this.ctx.message(message, 'info'),
      exportConfig: text => saveTextFile('enest-sql-completion.json', text),
      clearUsage: async () => {
        await storageSet(StorageKeys.completionUsage, {})
        state.completionUsage = {}
      },
      saveConfig: async config => {
        const updates = { completion: config, autoAliasAfterTable: config.behavior.autoAlias, learnUsage: config.behavior.learnUsage }
        await storageSet(StorageKeys.ui, { ...state.ui, ...updates })
        Object.assign(state.ui, updates)
        this.ctx.editor().closeCompletion()
        this.ctx.editor().updateCompletionOptions?.()
        this.ctx.editor().scheduleDiagnostics?.()
      }
    })
  }
  /** AI 助手设置：供应商 CRUD（名称/地址/模型/密钥/默认）+ 写操作确认开关 + 面板位置复位 */
  async bindAiSettings() {
    const root = this.pageRoot.querySelector('[data-ai-settings]')
    if (!root) return
    const message = (text, type = 'info') => this.ctx.message(text, type)
    const render = async () => {
      const providers = await listProviders()
      const active = document.activeElement
      const previousProvider = root.contains(active) ? active.closest('[data-ai-provider]') : null
      const restoreFocus = previousProvider || root.contains(active) && active.matches('[data-ai-add]')
      const providerId = previousProvider?.dataset.aiProvider
      root.innerHTML = `
        <div class="wb-prefs-card">
          <header class="wb-prefs-cardhead"><h2>AI 助手 · 模型供应商</h2><button type="button" class="btn" data-ai-add>添加供应商</button></header>
          ${providers.length ? `<ul class="db-provider-list" data-ai-provider-list>
          ${providers.map((provider) => `
            <li class="db-provider-row" data-ai-provider="${esc(provider.id)}">
              <div class="db-provider-copy"><strong>${esc(provider.name)}</strong>${provider.isDefault ? ' <span class="db-provider-default">默认</span>' : ''}<small class="muted">${esc(provider.model)} · ${esc(normalizeBaseUrl(provider.baseUrl))}${provider.secretRef ? ' · 已存密钥' : ' · 无密钥'}</small></div>
              <div class="db-provider-actions">
                ${provider.isDefault ? '' : `<button type="button" class="btn ghost" data-ai-default="${esc(provider.id)}">设为默认</button>`}
                <button type="button" class="btn ghost" data-ai-edit="${esc(provider.id)}">编辑</button>
                <button type="button" class="btn ghost" data-ai-remove="${esc(provider.id)}">删除</button>
              </div>
            </li>`).join('')}
          </ul>` : '<p class="db-settings-empty">尚未添加可供助手使用的模型供应商。</p>'}
        </div>
        <section class="wb-prefs-card">
          <header class="wb-prefs-cardhead"><h3>助手行为</h3></header>
          <div class="wb-prefs-row"><span>写操作需确认</span><label class="wb-setting-check"><input type="checkbox" data-ai-confirm-writes ${state.ui.aiConfirmWrites !== false ? 'checked' : ''}> AI 执行 INSERT/UPDATE/DELETE 等写操作前弹出确认卡</label></div>
          <div class="wb-prefs-row"><span>悬浮助手位置</span><div><button type="button" class="btn" data-ai-reset-panel>重置面板位置</button></div></div>
        </section>
      `
      const providerForm = (provider = {}) => {
        const modal = createDialog({
          title: provider.id ? '编辑供应商' : '添加供应商',
          className: 'db-provider-dialog',
          content: `<div class="db-provider-fields">
            <label class="wb-prefs-row"><span>名称</span><input data-k="name" value="${esc(provider.name || '')}"></label>
            <label class="wb-prefs-row"><span>服务地址 Base URL</span><input data-k="baseUrl" inputmode="url" value="${esc(provider.baseUrl || '')}"></label>
            <div class="wb-prefs-row"><label for="db-provider-model">模型</label><div class="db-provider-model"><input id="db-provider-model" data-k="model" value="${esc(provider.model || '')}"><button type="button" class="btn" data-act="fetch-models">拉取模型列表</button></div></div>
            <label class="wb-prefs-row"><span>API Key</span><input data-k="secret" type="password" autocomplete="new-password"${provider.secretRef ? ' placeholder="已保存，留空保留"' : ''}></label>
            <div class="wb-prefs-row"><span>默认供应商</span><label class="wb-setting-check"><input data-k="isDefault" type="checkbox" ${provider.isDefault !== false ? 'checked' : ''}> 设为默认供应商</label></div>
          </div>${helpDisclosure('供应商接入说明', '接口需兼容 OpenAI Chat Completions。服务地址缺少协议或版本路径时默认补全 HTTPS 和 /v1。API Key 仅存本机凭据库，由宿主注入鉴权；联网需授权 net.fetch。')}<p class="hint" data-el="ai-hint" role="status"></p><div class="db-provider-footer"><button type="button" class="btn" data-act="cancel">取消</button><button type="button" class="btn primary" data-act="save">保存</button></div>`
        })
        const body = modal.body
        const hint = body.querySelector('[data-el=ai-hint]')
        const get = (k) => body.querySelector(`[data-k=${k}]`)
        const draft = () => ({
          id: provider.id,
          name: get('name').value.trim(),
          baseUrl: get('baseUrl').value.trim(),
          model: get('model').value.trim(),
          secret: get('secret').value,
          isDefault: get('isDefault').checked
        })
        body.querySelector('[data-act=cancel]').onclick = modal.close
        body.querySelector('[data-act=fetch-models]').onclick = async (event) => {
          const button = event.target
          button.disabled = true; hint.textContent = '正在拉取模型…'
          try {
            const models = await fetchModels(draft())
            const model = get('model')
            model.setAttribute('list', 'ai-model-options')
            let list = body.querySelector('#ai-model-options')
            if (!list) { list = document.createElement('datalist'); list.id = 'ai-model-options'; body.append(list) }
            list.innerHTML = models.map((m) => `<option value="${esc(m)}"></option>`).join('')
            hint.textContent = models.length ? `拉取到 ${models.length} 个模型，输入框可选择` : '网关未返回模型列表'
          } catch (error) { hint.textContent = `拉取失败：${error.message}` }
          button.disabled = false
        }
        body.querySelector('[data-act=save]').onclick = async (event) => {
          const button = event.target
          button.disabled = true
          try {
            await saveProvider(draft())
            modal.close(); message('供应商已保存', 'success'); await render()
          } catch (error) { hint.textContent = error.message; button.disabled = false }
        }
        get('name').focus()
      }
      root.querySelector('[data-ai-add]').onclick = () => providerForm()
      for (const button of root.querySelectorAll('[data-ai-edit]')) button.onclick = () => providerForm(providers.find((p) => p.id === button.dataset.aiEdit))
      for (const button of root.querySelectorAll('[data-ai-remove]')) button.onclick = async () => {
        if (!window.confirm('删除该供应商配置？（不会影响已保存密钥以外的数据）')) return
        await removeProvider(button.dataset.aiRemove)
        await render()
      }
      for (const button of root.querySelectorAll('[data-ai-default]')) button.onclick = async () => { await setDefaultProvider(button.dataset.aiDefault); await render() }
      const confirmBox = root.querySelector('[data-ai-confirm-writes]')
      if (confirmBox) confirmBox.onchange = () => setUiPref('aiConfirmWrites', confirmBox.checked)
      root.querySelector('[data-ai-reset-panel]').onclick = () => { getAiPanel()?.resetPositions(); message('AI 面板位置已重置', 'success') }
      if (restoreFocus) {
        const editButton = providerId && root.querySelector(`[data-ai-edit="${CSS.escape(providerId)}"]`)
        const target = editButton || root.querySelector('[data-ai-add]')
        target.focus({ preventScroll: true })
      }
    }
    await render().catch((error) => message(error.message, 'error'))
  }
  bindShortcutSettings() {
    const root = this.pageRoot.querySelector('.wb-shortcuts'), search = root.querySelector('[data-shortcut-search]'), group = root.querySelector('[data-shortcut-group]'), status = root.querySelector('[data-shortcut-status]')
    search.value = this.shortcutSearch || ''; group.value = this.shortcutGroup || ''
    const scopes = { editor: '查询编辑器', query: '查询标签', grid: '结果表格', workbench: '工作台' }
    const setStatus = (message, error = false) => { status.textContent = message; status.classList.toggle('error', error) }
    const save = () => { setUiPref('shortcuts', { ...this.registry.bindings }); this.updateCommandLabels() }
    const render = () => {
      this.shortcutSearch = search.value; this.shortcutGroup = group.value
      const query = search.value.trim().toLowerCase()
      const commands = this.registry.list().filter(command => (!group.value || command.group === group.value) && `${command.label} ${command.id} ${command.group} ${scopes[command.scope]} ${this.registry.shortcut(command.id)}`.toLowerCase().includes(query))
      root.querySelector('[data-shortcut-list]').innerHTML = ['查询', '编辑器', '结果', '工作台'].map(name => {
        const items = commands.filter(command => command.group === name)
        return items.length ? `<section class="wb-prefs-card db-shortcut-group"><header class="wb-prefs-cardhead"><h3>${name}</h3></header>${items.map(command => `<div class="wb-prefs-row db-shortcut-row" data-command-row="${command.id}"><label for="shortcut-${command.id}">${esc(command.label)}</label><div class="db-shortcut-control"><input id="shortcut-${command.id}" readonly aria-label="${esc(command.label)}快捷键，${scopes[command.scope]}" data-key="${command.id}" value="${esc(this.registry.shortcut(command.id))}" placeholder="未分配"><button class="btn" type="button" data-reset-key="${command.id}" ${Object.hasOwn(this.registry.bindings, command.id) ? '' : 'disabled'} aria-label="恢复${esc(command.label)}默认快捷键">恢复</button></div></div>`).join('')}</section>` : ''
      }).join('') || '<div class="wb-prefs-card"><p class="db-settings-empty">没有匹配的快捷键。</p></div>'
      root.querySelectorAll('[data-key]').forEach(input => {
        input.onfocus = () => { input.closest('.db-shortcut-row').classList.add('recording'); setStatus(`正在录制“${this.registry.commands.get(input.dataset.key).label}”：请按组合键，或按 Escape 退出。`) }
        input.onblur = () => input.closest('.db-shortcut-row').classList.remove('recording')
        input.onkeydown = event => {
          if (event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey) return
          event.preventDefault(); event.stopPropagation()
          if (event.isComposing || ['Control', 'Meta', 'Shift', 'Alt'].includes(event.key)) return
          if (event.key === 'Escape') { input.blur(); setStatus('已退出录制。'); return }
          const chord = event.key === 'Backspace' && !event.metaKey && !event.ctrlKey && !event.altKey ? '' : normalizeShortcut(event)
          const command = this.registry.commands.get(input.dataset.key)
          if (chord && !event.metaKey && !event.ctrlKey && !event.altKey && !/^F\d{1,2}$/.test(event.key)) { setStatus('请使用组合键或功能键，避免占用输入与导航键。', true); return }
          if (['Mod+A', 'Mod+C', 'Mod+V', 'Mod+X', 'Mod+Z', 'Mod+Y', 'Mod+Shift+Z'].includes(chord) && !(command.scope === 'grid' && command.shortcut === chord)) { setStatus('此按键用于文本选择、剪贴板或撤销，请使用其他组合键。', true); return }
          try {
            this.setCommandBinding(command.id, chord); input.value = this.registry.shortcut(command.id)
            input.closest('.db-shortcut-row').querySelector('[data-reset-key]').disabled = false
            save(); setStatus(`${command.label}：${chord || '已停用快捷键'}，已保存。`)
          } catch (error) { setStatus(error.message, true) }
        }
      })
      root.querySelectorAll('[data-reset-key]').forEach(button => button.onclick = () => {
        const command = this.registry.commands.get(button.dataset.resetKey)
        try { this.setCommandBinding(command.id, command.shortcut || ''); delete this.registry.bindings[command.id]; save(); render(); (root.querySelector(`[data-key="${CSS.escape(command.id)}"]`) || search).focus({ preventScroll: true }); setStatus(`“${command.label}”已恢复默认。`) } catch (error) { setStatus(`无法恢复：${error.message}`, true) }
      })
    }
    search.oninput = render; group.onchange = render; render()
    root.querySelector('[data-reset-keys]').onclick = () => { this.registry.bindings = {}; save(); render(); setStatus('全部快捷键已恢复默认。') }
  }
  updateCommandLabels() {
    this.root.querySelectorAll('[data-action]').forEach(button => {
      const id = button.dataset.action, command = this.registry.commands.get(id)
      if (command) button.title = `${command.label}${this.registry.shortcut(id) ? ` · ${this.registry.shortcut(id)}` : ''}`
    })
  }
  scheduleRefresh() {
    clearTimeout(this.refreshTimer)
    if (this.page === 'resources' && !document.hidden && state.ui.resourceAutoRefresh) this.refreshTimer = setTimeout(async () => { await this.renderResources(); this.scheduleRefresh() }, 5000)
  }
  async renderResources() {
    const tab = activeWorkspaceTab(); this.resourceKind = tab?.view || 'client'
    const ticket = this.resourceTicket = (this.resourceTicket || 0) + 1
    const auto = !!state.ui.resourceAutoRefresh
    const connectionName = this.ctx.connection()?.name
    this.pageRoot.innerHTML = `<div class="wb-observe"><div class="wb-page-title"><div><h1>资源中心</h1>${connectionName ? `<p class="muted">${esc(connectionName)}</p>` : ''}</div><div class="wb-observe-actions">${auto ? `<span class="wb-observe-auto">${navIcon('history')}自动刷新</span>` : ''}<button class="btn" data-refresh>刷新</button></div></div><nav class="wb-subtabs wb-observe-tabs" role="tablist" aria-label="资源中心分类">${Object.entries(inspectTabs).map(([id, label]) => `<button type="button" role="tab" aria-selected="${this.resourceKind === id}" data-kind="${id}" class="${this.resourceKind === id ? 'active' : ''}">${label}</button>`).join('')}</nav><div data-inspection aria-live="polite"><div class="wb-observe-skeleton" aria-hidden="true">${'<div class="wb-observe-sk-row"></div>'.repeat(6)}</div></div></div>`
    this.pageRoot.querySelector('[data-refresh]').onclick = () => void this.renderResources()
    this.pageRoot.querySelectorAll('[data-kind]').forEach((button) => button.onclick = () => { this.resourceKind = button.dataset.kind; if (tab) { tab.view = this.resourceKind; persistWorkspace() }; void this.renderResources() })
    try {
      const context = this.ctx.contextForTab?.(activeWorkspaceTab()), requestKind = this.resourceKind
      let sessionKey = context?.sessionKey
      if (requestKind !== 'client' && !sessionKey) { const target = this.pageRoot.querySelector('[data-inspection]'); target.innerHTML = this.observeEmptyCard('尚未读取服务器指标', '', [{ label: '连接并读取', action: 'connect' }]); target.querySelector('[data-observe-connect]')?.addEventListener('click', async () => { try { await this.ctx.ensureConnected(context); if (target.isConnected && ticket === this.resourceTicket) await this.renderResources() } catch (error) { this.ctx.message(error.message, 'error') } }); return }
      const result = await DbHost.inspect({ sessionKey, kind: requestKind })
      if (this.page !== 'resources' || ticket !== this.resourceTicket) return
      const target = this.pageRoot.querySelector('[data-inspection]')
      target.innerHTML = result.state === 'available'
        ? `<div class="wb-observe-meta"><span class="wb-observe-source">${result.source === 'enest-client' ? '本插件客户端' : '数据库服务器'}</span><span>采样 ${new Date(result.sampledAt).toLocaleTimeString()}</span><span class="spacer"></span><button class="btn" data-export-inspection>导出 JSON</button></div>${observeKpiHtml(requestKind, result.columns, result.rows)}${inspectTableHtml(result.columns, result.rows)}${result.note ? `<p class="wb-setting-note">${esc(result.note)}</p>` : ''}`
        : this.observeEmptyCard(result.state === 'permission-denied' ? '权限不足' : '当前指标不可用', result.reason || '当前驱动未提供此能力')
      target.querySelector('[data-export-inspection]')?.addEventListener('click', () => void saveTextFile(`database-${this.resourceKind}.json`, JSON.stringify(result, null, 2)))
    } catch (error) { if (this.page === 'resources' && ticket === this.resourceTicket) this.pageRoot.querySelector('[data-inspection]').innerHTML = this.observeEmptyCard('无法读取资源', error.message) }
  }
  observeEmptyCard(title, desc, actions = []) {
    return `<div class="wb-observe-card">${navIcon('resources')}<strong>${esc(title)}</strong>${desc ? `<p>${esc(desc)}</p>` : ''}${actions.map((action) => `<button type="button" class="btn primary" data-observe-connect>${esc(action.label)}</button>`).join('')}</div>`
  }
  async renderStructure() {
    const tab = activeWorkspaceTab()
    if (tab?.kind === 'object') {
      this.pageRoot.innerHTML = '<div class="wb-object-context"></div><section data-definition></section>'
      const bar = this.pageRoot.querySelector('.wb-object-context')
      bar.innerHTML = `<div class="wb-object-identity"><strong>${esc(tab.objectName)}</strong><span>${esc([getConnection(tab.connectionId)?.name, tab.database, tab.schema].filter(Boolean).join(' / '))}</span></div><div class="wb-segmented" role="tablist" aria-label="对象视图"><button role="tab" aria-selected="false" data-data>数据</button><button role="tab" aria-selected="true">结构</button></div><span class="spacer"></span><button class="btn" data-create-table>设计新表</button>`
      const policy = objectPolicy(tab.objectType)
      if (!policy.browse) bar.querySelector('[data-data]').hidden = true
      if (!policy.design) bar.querySelector('[data-create-table]').hidden = true
      this.appendTransactionControls(bar, this.ctx.session(), getConnection(tab.connectionId))
      const create = bar.querySelector('[data-create-table]'); const capability = state.runtime.dialects.find((driver) => driver.id === getConnection(tab.connectionId)?.driver)?.capabilities?.tableDesign; create.disabled = capability?.state !== 'available'; create.title = capability?.reason || '预览并执行建表 DDL'; create.onclick = () => this.createTableDesigner()
      bar.querySelector('[data-data]').onclick = () => void this.ctx.browse({ name: tab.objectName, type: tab.objectType, origin: tab.origin, database: tab.database, schema: tab.schema }, getConnection(tab.connectionId), 'data')
      return this.showDefinition(tab.objectName)
    }
    this.pageRoot.innerHTML = `<div class="wb-page-title"><h1>结构与关系</h1><button class="btn" data-create-table>设计新表</button></div><div class="wb-structure-layout"><aside data-objects><div class="wb-empty">读取对象…</div></aside><section data-definition><div class="wb-empty">未选择对象</div></section></div>`
    const designCapability = state.runtime.dialects.find((driver) => driver.id === this.ctx.connection()?.driver)?.capabilities?.tableDesign
    const create = this.pageRoot.querySelector('[data-create-table]'); create.disabled = designCapability?.state !== 'available'; create.title = designCapability?.reason || (create.disabled ? '当前驱动不支持结构设计' : '预览并执行建表 DDL')
    create.onclick = () => this.createTableDesigner()
    if (driverDescriptor(this.ctx.connection()?.driver)?.capabilities?.keyScan?.state === 'available') return this.renderScannableKeys()
    try {
      const list = await DbHost.schema.tables({ sessionKey: this.ctx.sessionKey(), database: this.ctx.session()?.database || this.ctx.connection()?.database, schema: this.ctx.session()?.schema })
      if (this.page !== 'structure') return
      const objects = Array.isArray(list) ? list : list.nodes || []
      this.pageRoot.querySelector('[data-objects]').innerHTML = `<input class="wb-search" placeholder="筛选表或视图" aria-label="筛选对象"><div class="wb-object-list">${objects.map((node) => `<button data-object="${esc(node.name || node.label)}">${esc(node.name || node.label)}<small>${esc(node.type || 'table')}</small></button>`).join('') || '<p class="muted">没有可见对象</p>'}</div>`
      this.pageRoot.querySelector('[data-objects] input').oninput = (event) => this.pageRoot.querySelectorAll('[data-object]').forEach((button) => button.hidden = !button.dataset.object.toLowerCase().includes(event.target.value.toLowerCase()))
      this.pageRoot.querySelectorAll('[data-object]').forEach((button) => button.onclick = () => void this.showDefinition(button.dataset.object))
    } catch (error) { if (this.page === 'structure') this.pageRoot.querySelector('[data-objects]').textContent = error.message }
  }
  async renderScannableKeys() {
    const target = this.pageRoot.querySelector('[data-objects]'); let cursor, keys = new Set()
    target.innerHTML = '<label class="wb-field">键模式<input data-pattern value="*" aria-label="键模式"></label><button class="btn" data-scan>扫描</button><div class="wb-object-list"></div><button class="btn" data-scan-more hidden>继续扫描</button><p class="muted" data-scan-status></p>'
    const scan = async (restart) => {
      const status = target.querySelector('[data-scan-status]'); if (restart) { cursor = undefined; keys = new Set() }; status.textContent = '扫描中…'
      try { const result = await DbHost.workbench('keys.scan', { sessionKey: this.ctx.sessionKey(), cursor, match: target.querySelector('[data-pattern]').value || '*', count: 200 }); if (!target.isConnected) return; cursor = result.cursor; result.keys.forEach((key) => keys.add(key)); target.querySelector('.wb-object-list').innerHTML = [...keys].map((key) => `<button data-object="${esc(key)}">${esc(key)}</button>`).join(''); target.querySelectorAll('[data-object]').forEach((button) => button.onclick = () => void this.showDefinition(button.dataset.object)); target.querySelector('[data-scan-more]').hidden = !result.hasMore; status.textContent = `已扫描 ${keys.size} 个键${result.hasMore ? ' · 仍有后续游标' : ' · 本轮完成'}` } catch (error) { status.textContent = error.message }
    }
    target.querySelector('[data-scan]').onclick = () => void scan(true); target.querySelector('[data-scan-more]').onclick = () => void scan(false); await scan(true)
  }
  async showDefinition(table) {
    const ticket = this.definitionTicket = (this.definitionTicket || 0) + 1
    const target = this.pageRoot.querySelector('[data-definition]'); target.innerHTML = '<div class="wb-empty">读取结构…</div>'
    const context = this.ctx.contextForTab?.(activeWorkspaceTab()) || { sessionKey: this.ctx.sessionKey(), session: this.ctx.session(), connection: this.ctx.connection() }
    const objectTab = activeWorkspaceTab()
    const req = { sessionKey: context.sessionKey, database: objectTab?.database || context.session?.database || context.connection?.database, schema: objectTab?.schema || context.session?.schema, table }
    const connection = context.connection
    try {
      if (!req.sessionKey) { target.innerHTML = '<div class="wb-empty"><strong>尚未读取结构</strong><button class="btn primary" data-read-definition>连接并读取</button></div>'; target.querySelector('[data-read-definition]').onclick = async () => { try { await this.ctx.ensureConnected(context); if (target.isConnected && ticket === this.definitionTicket) await this.showDefinition(table) } catch (error) { this.ctx.message(error.message, 'error') } }; return }
      const isKeyStore = driverDescriptor(connection?.driver)?.capabilities?.keyScan?.state === 'available'
      const policy = objectPolicy(objectTab?.objectType || (isKeyStore ? 'key' : 'table'))
      if (policy.special || hasExtendedDetails(connection?.driver, policy.type)) {
        const object = { name: table, type: policy.type, database: req.database, schema: req.schema }
        const detail = await readDatabaseObject(connection, object, { surface: this.mode, isCurrent: () => target.isConnected && ticket === this.definitionTicket && this.ctx.contextValid(context) })
        if (!target.isConnected || ticket !== this.definitionTicket || !this.ctx.contextValid(context)) return
        target.innerHTML = `<div class="wb-section-heading"><h2>${esc(policy.label)} · ${esc(table)}</h2>${policy.browse ? '<button class="btn" data-browse>打开数据</button>' : ''}<button class="btn" data-object-definition>在查询中打开定义</button>${policy.template ? '<button class="btn" data-invocation>生成调用模板</button>' : ''}<button class="btn" data-refresh-definition>重新读取</button></div>${renderDatabaseObjectDetails(detail)}`
        target.querySelector('[data-browse]')?.addEventListener('click', () => this.ctx.browse(object, connection, 'data'))
        const definition = target.querySelector('[data-object-definition]'); definition.disabled = !detail.definition; definition.title = detail.definition ? '打开为查询文档，确认后手动执行' : detail.reason || '服务器未返回定义'; definition.onclick = () => this.ctx.openSqlDocument(context, detail.definition, `${table}.definition.sql`)
        const invocation = target.querySelector('[data-invocation]')
        if (invocation) { invocation.disabled = detail.state !== 'available' || !detail.invocationTemplate; invocation.title = invocation.disabled ? '当前对象未提供可用的调用模板' : '生成带参数说明的注释模板，不自动执行'; invocation.onclick = () => this.ctx.openSqlDocument(context, detail.invocationTemplate, `${table}.call.sql`) }
        target.querySelector('[data-refresh-definition]').onclick = () => void this.showDefinition(table)
        return
      }
      const metadata = await readDatabaseObject(connection, { name: table, type: policy.type, database: req.database, schema: req.schema }, { surface: this.mode, isCurrent: () => target.isConnected && ticket === this.definitionTicket && this.ctx.contextValid(context) })
      if (!target.isConnected || ticket !== this.definitionTicket || !this.ctx.contextValid(context)) return
      if (metadata.state !== 'available') { target.innerHTML = renderDatabaseObjectDetails(metadata); return }
      const detail = metadata.describe || { columns: metadata.columns || [] }
      if (isKeyStore && policy.type === 'key') {
        const metadata = detail.metadata || {}, ttl = metadata.ttlState === 'persistent' ? '永不过期' : metadata.ttlState === 'expired' ? '键已不存在' : metadata.ttlSeconds !== undefined ? `${metadata.ttlSeconds} 秒（本次采样）` : '未返回'
        target.innerHTML = `<div class="wb-section-heading"><h2>${esc(table)}</h2><button class="btn" data-browse>读取值</button><button class="btn" data-key-refresh>刷新</button></div>${tableHtml([{ name: '属性' }, { name: '值' }], [['类型', metadata.type || '未返回'], ['TTL', ttl]])}${helpDisclosure('读取范围', '列表、集合和流只读取有限范围。使用原生查询可继续读取。')}`
        target.querySelector('[data-browse]').onclick = () => this.ctx.browse({ name: table, type: objectTab?.objectType || 'key', origin: objectTab?.origin, database: req.database }, connection); target.querySelector('[data-key-refresh]').onclick = () => void this.showDefinition(table); return
      }
      target.innerHTML = `<div class="wb-section-heading"><h2>${esc(table)}</h2><button class="btn" data-browse>打开数据</button><button class="btn" data-design>表设计</button><button class="btn" data-ddl>在编辑器打开 DDL</button></div><h3>字段</h3>${tableHtml([{ name: '名称' }, { name: '类型' }, { name: '可空' }, { name: '默认值' }, { name: '主键' }], (detail.columns || []).map((col) => [col.name, col.dataType || col.type, col.nullable === undefined ? '未知' : col.nullable ? '是' : '否', col.defaultValue ?? col.default, col.primaryKey || col.pk ? 'PK' : '']))}<h3>索引</h3>${tableHtml([{ name: '名称' }, { name: '列' }, { name: '唯一' }], (detail.indexes || []).map((index) => [index.name, index.columns, index.unique ? '是' : '否']), '当前对象没有返回索引信息')}<h3>关系图</h3><div class="wb-er"><article><strong>${esc(table)}</strong>${(detail.columns || []).map((col) => `<div>${col.primaryKey || col.pk ? 'PK · ' : ''}${esc(col.name)}<small>${esc(col.dataType || col.type)}</small></div>`).join('')}</article>${(detail.foreignKeys || []).map((fk) => `<div class="wb-er-edge"><span>${esc((fk.columns || []).join(', '))} → ${esc((fk.referencedColumns || []).join(', '))}</span><span class="wb-er-line"></span></div><article><strong>${esc(fk.referencedTable || fk.targetTable || '引用表')}</strong><p>${esc(fk.name || '外键关系')}</p></article>`).join('')}</div>${!detail.foreignKeys?.length ? '<p class="muted">没有返回外键关系；不会按字段名称推测关系。</p>' : ''}`
      if (detail.comment) { const note = document.createElement('p'); note.className = 'muted'; note.textContent = detail.comment; target.prepend(note) }
      if (detail.metadata?.tags) { const tags = document.createElement('section'); tags.innerHTML = `<h3>TDengine 标签</h3>${tableHtml([{ name: '标签' }, { name: '类型' }], detail.metadata.tags.map((tag) => [tag.name, tag.dataType]), '此对象没有标签')}`; target.prepend(tags) }
      target.querySelector('[data-browse]').onclick = () => this.ctx.browse({ name: table, type: objectTab?.objectType || 'table', origin: objectTab?.origin, database: req.database, schema: req.schema }, connection)
      const design = target.querySelector('[data-design]'); design.hidden = !policy.design; design.disabled = !policy.design || state.runtime.dialects.find((driver) => driver.id === connection?.driver)?.capabilities?.tableDesign?.state !== 'available'; design.onclick = () => this.createTableDesigner(table, detail, context)
      const ddl = target.querySelector('[data-ddl]'); ddl.disabled = !metadata.definition; ddl.title = metadata.definition ? '打开为查询文档，确认后手动执行' : metadata.reason || '当前驱动没有返回对象定义'
      ddl.onclick = async () => { try { await this.ctx.openSqlDocument(context, metadata.definition, `${table}.ddl.sql`) } catch (error) { this.ctx.message(error.message, 'error') } }
    } catch (error) { if (target.isConnected && ticket === this.definitionTicket) target.textContent = error.message }
  }
  createTableDesigner(table, detail, capturedContext) {
    if (this.mode === 'quick') return this.openShellAnd('structure', () => this.createTableDesigner(table, detail, capturedContext))
    const context = capturedContext || this.ctx.contextForTab?.(activeWorkspaceTab()) || { sessionKey: this.ctx.sessionKey(), session: this.ctx.session(), connection: this.ctx.connection() }; const tabId = activeWorkspaceTab()?.id
    return openTableDesigner({ sessionKey: context.sessionKey, taskContext: { consoleId: context.session?.id, editorId: context.editor?.id, tabId: context.tabId }, isCurrent: () => this.ctx.contextValid(context), table: { database: context.session?.database || context.connection?.database, schema: context.session?.schema, table }, detail, readOnly: context.connection?.readOnly || context.session?.origin === 'quick', onApplied: () => { if (activeWorkspaceTab()?.id === tabId && this.page === 'structure') return table ? this.showDefinition(table) : this.renderStructure() } })
  }
  openComparison() {
    if (this.mode === 'quick') return this.openShellAnd('compare')
    this.ctx.beforeNavigate?.()
    openWorkspaceTab({ kind: 'compare', title: '比较' }, { activate: true }); this.page = 'compare'; this.render(); this.navigation.close(false)
  }
  renderComparison() {
    const sourceTabId = activeWorkspaceTab()?.id
    const sessions = state.sessions.filter((session) => state.runtime.consoleSessionKeys.has(session.id))
    const options = sessions.map((session) => `<option value="${esc(session.id)}" ${session.id === this.ctx.session()?.id ? 'selected' : ''}>${esc(getConnection(session.connectionId)?.name || '连接已删除')} / ${esc(session.name || '控制台')}${session.database ? ` / ${esc(session.database)}` : ''}${session.transactionActive ? ' · 事务进行中' : ''}</option>`).join('')
    const sql = this.ctx.editor().getValue()
    const modal = { body: this.pageRoot }; modal.body.innerHTML = `<div class="wb-page-title"><h1>数据与结构比较</h1></div><div class="wb-compare-controls"><label>比较内容<select data-kind><option value="data">数据</option><option value="structure">结构</option></select></label><label>对齐键列<input data-keys placeholder="id 或 id,region"></label><label>每侧行数上限<input data-limit type="number" value="1000" min="1" max="10000"></label><button class="btn" data-swap>交换左右</button><button class="btn primary" data-compare ${!sessions.length ? 'disabled' : ''}>开始比较</button></div>${sessions.length ? '' : '<p class="muted" role="status">请先连接至少一个数据源。</p>'}<details class="wb-compare-advanced"><summary>列映射与比较规则</summary><p class="muted">留空时按同名列比较；填写后仅比较映射的列。对齐键使用左侧列名。两侧分别读取，不是同一时刻的事务快照。</p><label>默认规则<select data-default-rule><option value="strict">严格类型</option><option value="text">文本</option><option value="numeric">数值</option><option value="json">JSON 结构</option></select></label><div data-mappings></div><button class="btn" data-add-mapping>添加列映射</button></details><div class="wb-compare-inputs">${['left', 'right'].map((side) => `<section><label>${side === 'left' ? '左侧来源' : '右侧来源'}<select data-side="${side}">${options}</select></label><textarea data-query="${side}" rows="4" spellcheck="false" placeholder="输入只读 SQL" aria-label="${side === 'left' ? '左' : '右'}侧查询或表名">${esc(sql)}</textarea></section>`).join('')}</div><div class="wb-compare-summary" role="status"></div><div class="wb-compare-actions" hidden><label><input type="checkbox" data-diff-only> 仅看差异</label><button class="btn" data-prev>上一个差异</button><button class="btn" data-next>下一个差异</button><span class="spacer"></span><button class="btn" data-export>导出比较结果</button></div><div class="wb-compare-results"></div>`
    const mappings = []
    const renderMappings = () => { modal.body.querySelector('[data-mappings]').innerHTML = mappings.map((mapping, index) => `<div class="wb-mapping-row"><input data-mapping="${index}" data-prop="left" aria-label="左侧列名" placeholder="左侧列名" value="${esc(mapping.left)}"><span>→</span><input data-mapping="${index}" data-prop="right" aria-label="右侧列名" placeholder="右侧列名" value="${esc(mapping.right)}"><select data-mapping="${index}" data-prop="rule" aria-label="比较规则">${Object.entries({ '': '默认规则', strict: '严格类型', text: '文本', numeric: '数值', json: 'JSON 结构' }).map(([id, label]) => `<option value="${id}" ${mapping.rule === id ? 'selected' : ''}>${label}</option>`).join('')}</select><button class="btn" data-remove-mapping="${index}" aria-label="移除映射">×</button></div>`).join(''); modal.body.querySelectorAll('[data-mapping]').forEach((input) => input.oninput = () => mappings[input.dataset.mapping][input.dataset.prop] = input.value.trim()); modal.body.querySelectorAll('[data-remove-mapping]').forEach((button) => button.onclick = () => { mappings.splice(Number(button.dataset.removeMapping), 1); renderMappings() }) }
    modal.body.querySelector('[data-add-mapping]').onclick = () => { mappings.push({ left: '', right: '', rule: '' }); renderMappings() }
    let result = null, kind = 'data', differenceIndex = -1
    const render = () => {
      if (!result) return
      const rows = result.rows.filter((row) => !modal.body.querySelector('[data-diff-only]').checked || row.status !== 'equal')
      const projected = (side) => kind === 'data' && result.columnMappings?.length ? result.columnMappings.map((mapping) => result[side].columns.find((column) => column.name === mapping[side])).filter(Boolean) : result[side].columns || []
      const columns = projected('left'), rightColumns = projected('right')
      const renderSide = (side, cols) => `<section class="wb-diff-pane" data-pane="${side}"><div class="wb-diff-scroll"><table class="wb-table"><thead><tr><th>差异</th>${kind === 'data' ? cols.map((col) => `<th>${esc(col.name)}</th>`).join('') : '<th>结构定义</th>'}</tr></thead><tbody>${rows.map((row, index) => `<tr data-diff-row="${index}" data-status="${row.status}"><td>${statusLabel[row.status]}</td>${kind === 'data' ? cols.map((col) => `<td>${esc(textValue(row[side]?.[result[side].columns.findIndex((source) => source.name === col.name)]))}</td>`).join('') : `<td><pre>${esc(row[side] ? JSON.stringify(row[side], null, 2) : '—')}</pre></td>`}</tr>`).join('')}</tbody></table></div></section>`
      modal.body.querySelector('.wb-compare-results').innerHTML = renderSide('left', columns) + renderSide('right', rightColumns)
      const panes = [...modal.body.querySelectorAll('.wb-diff-scroll')]; let synchronizing = false
      panes.forEach((pane, index) => pane.onscroll = () => { if (synchronizing) return; synchronizing = true; panes[1 - index].scrollTop = pane.scrollTop; panes[1 - index].scrollLeft = pane.scrollLeft; requestAnimationFrame(() => synchronizing = false) })
    }
    modal.body.querySelector('[data-kind]').onchange = (event) => { kind = event.target.value; modal.body.querySelector('[data-keys]').disabled = kind === 'structure'; modal.body.querySelector('[data-limit]').disabled = kind === 'structure'; modal.body.querySelectorAll('[data-query]').forEach((input) => { input.placeholder = kind === 'data' ? 'SELECT …' : '表名'; input.value = '' }) }
    modal.body.querySelector('[data-swap]').onclick = () => { for (const attr of ['data-side', 'data-query']) { const left = modal.body.querySelector(`[${attr}=left]`), right = modal.body.querySelector(`[${attr}=right]`); [left.value, right.value] = [right.value, left.value] } }
    modal.body.querySelector('[data-compare]').onclick = async (event) => {
      const button = event.target, summary = modal.body.querySelector('.wb-compare-summary'); button.disabled = true; summary.textContent = '正在读取两侧并比较…'
      const controls = [...modal.body.querySelectorAll('input,select,textarea,[data-swap],[data-add-mapping],[data-remove-mapping]')]; controls.forEach((control) => { control.dataset.wasDisabled = String(control.disabled); control.disabled = true })
      try {
        const readSide = (side) => ({ sessionKey: state.runtime.consoleSessionKeys.get(modal.body.querySelector(`[data-side=${side}]`).value), sql: modal.body.querySelector(`[data-query=${side}]`).value.trim() })
        const left = readSide('left'), right = readSide('right')
        const task = { kind: 'compare', tabId: sourceTabId, sessionKey: left.sessionKey, consoleIds: [...state.runtime.consoleSessionKeys].filter(([, key]) => key === left.sessionKey || key === right.sessionKey).map(([id]) => id) }
        if (!left.sessionKey || !right.sessionKey) throw new Error('所选来源已断开，请重新连接后比较')
        if (!left.sql || !right.sql) throw new Error('请填写左右两侧的查询或表名')
        if (kind === 'data') {
          const keyColumns = modal.body.querySelector('[data-keys]').value.split(',').map((key) => key.trim()).filter(Boolean)
          if (!keyColumns.length) throw new Error('请选择可唯一标识数据行的对齐键列')
          if (mappings.some((mapping) => !mapping.left || !mapping.right)) throw new Error('请填写每行映射的左右列名')
          result = await runDatabaseTask(task, () => DbHost.compare({ left, right, keyColumns, defaultRule: modal.body.querySelector('[data-default-rule]').value, columnMappings: mappings.map((mapping) => ({ left: mapping.left, right: mapping.right, ...(mapping.rule ? { rule: mapping.rule } : {}) })), maxRows: Math.min(10000, Math.max(1, Number(modal.body.querySelector('[data-limit]').value) || 1000)) }))
        } else {
          const [l, r] = await runDatabaseTask(task, () => Promise.all([DbHost.schema.describe({ sessionKey: left.sessionKey, table: left.sql }), DbHost.schema.describe({ sessionKey: right.sessionKey, table: right.sql })])); result = { left: l, right: r, rows: structureDiff(l, r), comparedAt: Date.now(), partial: false, snapshot: 'independent-query-snapshots' }
        }
        summary.textContent = `${result.coverage ? `左侧 ${result.coverage.leftRows} 行 / 右侧 ${result.coverage.rightRows} 行 · ` : ''}${result.rows.length} 个对齐键 · ${result.rows.filter((row) => row.status !== 'equal').length} 项差异${result.partial ? ' · 仅比较已读取的部分数据，不能据此判断全部相同' : ''}${result.rows.some((row) => row.status === 'ambiguous') ? ' · 存在重复键，请更换键列' : ''}`
        modal.body.querySelector('.wb-compare-actions').hidden = false; render()
      } catch (error) { summary.textContent = error.message } finally { button.disabled = false; controls.forEach((control) => { control.disabled = control.dataset.wasDisabled === 'true' }) }
    }
    modal.body.querySelector('[data-diff-only]').onchange = render
    const jump = (direction) => { const rows = [...modal.body.querySelectorAll('[data-pane=left] tr[data-status]')].filter((row) => row.dataset.status !== 'equal'); if (!rows.length) return; differenceIndex = (differenceIndex + direction + rows.length) % rows.length; rows[differenceIndex].scrollIntoView({ block: 'center' }); rows.forEach((row, index) => row.classList.toggle('diff-current', index === differenceIndex)) }
    modal.body.querySelector('[data-prev]').onclick = () => jump(-1); modal.body.querySelector('[data-next]').onclick = () => jump(1)
    modal.body.querySelector('[data-export]').onclick = () => void saveTextFile(`database-${kind}-comparison.json`, JSON.stringify({ kind, ...result }, null, 2))
  }
}
