/**
 * boot.js — 工作台启动与壳子编排：重新绑定 DOM、创建编辑器/网格/导航面板/状态栏/工作台并注入回调、注册设置与 MCP、
 * 绑定全局事件（进入/关闭/页面隐藏/AI 事件）、把所有 UI 回调注入 rt.ui，最后渲染首帧。
 * 本文件是 main.js 之外唯一知道全部编排函数的地方；其余模块之间只通过 rt / rt.ui 互通。
 */

import { rt, DOM_SELECTORS } from '@db/runtime.js'
import { wireUi } from './wire.js'
import { state, loadAll, flushPendingPersist, createEditorTab, updateSessionEditorSql, schedulePersistSessions, setUiPref, getConnection } from '@db/store.js'
import { api, applyShellTheme, registerPluginSettings, DbHost, setTitle, toConnectionInput, acceptDatabaseFileHandle, clipboardWrite } from '@db/api.js'
import { bindDockResize } from '@enest/plugin-kit/workbench'
import { openCtxMenu } from '@db/ctxMenu.js'
import { bindIconTips } from '@db/tips.js'
import { createStatusBar } from '@db/statusBar.js'
import { initAiLauncher, openAssistantWithContext } from '@db/ai/launcher.mjs'
import { SqlEditor } from '@db/components/editor/index.js'
import { ResultGrid } from '@db/components/result-grid/index.js'
import { SidePanel } from '@db/components/side-panel/index.js'
import { DatabaseWorkbench } from '@db/components/workbench/index.js'
import { initWorkspace, activeWorkspaceTab } from '@db/workspaceState.js'
import { initShellController } from '@db/redesign/shell.js'
import { configureCompletionRuntime, disposeCompletionRuntime } from '@db/completion.js'
import { createCatalogReader } from '@db/sql-intelligence/metadata/CatalogReader.js'
import { databaseIndexedView, databaseLaunchIndex, savedConnectionId } from '@db/launch-index.js'
import { registerDatabaseMcp } from '@db/mcp.mjs'
import { exportConnections, exportSessions, exportHistory, exportResult } from '@db/importExport.js'
import { completionScopeFor, completionScopeFromSessionKey, contextForTab, contextValid, currentSession, currentEditor, currentConnection, currentSessionKey, currentConnected, currentDialect, currentResultState, gridAvailable, openCurrentQuery } from '@db/services/context.js'
import { captureVisibleGrid, closeWorkspaceDocument, refreshResultSurface, fetchTablePage, openTableData } from '@db/services/results.js'
import { transaction, execute, canCancelQuery, cancelQuery, commitChanges } from '@db/services/execute.js'
import { loadDialects, refreshDriverDirectory, selectSession, newSession, onSessionAction, onConnectionAction, saveSessionNow, switchDatabase, historyAction, toggleConnect } from '@db/services/connections.js'
import { ensureConsoleConnected } from '@db/services/console-session.js'
import { invalidateConnectionCompletion } from '@db/services/completion-context.js'

/** Rebind after React commits the shell; selectors have a single owner in runtime.js. */
export function refreshDom() {
  for (const [key, selector] of Object.entries(DOM_SELECTORS)) rt.dom[key] = document.querySelector(selector)
  return rt.dom
}

export function bindChrome() {
  // 顶部“更多操作”已收进各页与右键菜单；绑定入口保留为空实现，避免旧调用方报错。
}

export function bindResizers() {
  const workspace = rt.dom.bottom?.closest('.ide-workspace')
  const applyBottomSize = (size, persist = true) => {
    const available = Math.max(220, (workspace?.clientHeight || 600) - 8)
    const bounded = Math.round(Math.max(120, Math.min(available * 0.78, size)))
    rt.dom.bottom.style.height = `${bounded}px`
    if (persist) { setUiPref('bottomHeight', bounded); setUiPref('bottomRatio', bounded / available) }
    applyBottomVisibilityAfterResize()
    return bounded
  }
  const applyBottomVisibilityAfterResize = () => {
    rt.editor?.instance?.layout?.()
    rt.ui.syncDockFromGrid?.()
  }
  // 底部工具窗口高度：拖分隔条改 #ide-bottom 的高度（它包着 results）
  bindDockResize(rt.dom.resizerBottom, rt.dom.bottom, { axis: 'y', min: 120, max: 650, invert: true, onChange: (v) => { setUiPref('bottomHeight', v); const available = Math.max(220, (workspace?.clientHeight || 600) - 8); setUiPref('bottomRatio', v / available) } })
  rt.dom.resizerBottom?.addEventListener('keydown', (event) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    event.preventDefault(); event.stopImmediatePropagation()
    const available = Math.max(220, (workspace?.clientHeight || 600) - 8)
    const current = rt.dom.bottom.getBoundingClientRect().height
    const step = Math.max(12, Math.round(available * 0.03))
    applyBottomSize(event.key === 'Home' ? available * 0.25 : event.key === 'End' ? available * 0.72 : current + (event.key === 'ArrowUp' ? step : -step))
  }, true)
  rt.dom.resizerBottom?.addEventListener('dblclick', () => applyBottomSize(Math.max(220, (workspace?.clientHeight || 600) - 8) * 0.44))
  bindDockResize(rt.dom.resizerRight, rt.dom.rightPanel, { min: 220, max: 600, invert: true, onChange: (v) => setUiPref('rightWidth', v) })
}

export async function boot() {
  refreshDom()
  document.addEventListener('database-action-error', (event) => {
    rt.ui.showLocalToast?.(event.detail?.error ?? event.detail?.message, 'error', '操作失败，请重试。')
  })
  // 先把所有跨文件 UI 回调注入 rt.ui，再创建控件（控件回调里会直接引用 rt.ui.xxx）
  wireUi()
  bindIconTips()
  let schemaTaskConnectionId = null
  document.addEventListener('database-task-changed', () => {
    const task = state.runtime.activeQuery
    if (task?.kind === 'tableDesign') schemaTaskConnectionId = state.sessions.find(session => session.id === task.consoleId)?.connectionId
    else if (!task && schemaTaskConnectionId) {
      invalidateConnectionCompletion(schemaTaskConnectionId, '表结构设计已完成，请重新读取元数据')
      schemaTaskConnectionId = null
    }
    rt.ui.renderToolbar(); refreshResultSurface(); rt.ui.renderBottomHead?.()
  })
  await registerPluginSettings()
  await applyShellTheme()
  await configureCompletionRuntime({
    open: input => DbHost.open(input),
    close: sessionKey => DbHost.close(sessionKey),
    listTables: createCatalogReader(input => DbHost.schema.tables(input)),
    describeTable: input => DbHost.schema.describe(input),
    toConfig: toConnectionInput,
    getScope: completionScopeFromSessionKey,
    onUpdate: (snapshot, scope) => {
      if (!['loading', 'unloaded'].includes(snapshot.status) && snapshot.pendingColumns === 0 && scope.sessionKey && scope.sessionKey === state.runtime.consoleSessionKeys.get(currentSession()?.id)) rt.editor?.refreshCompletion?.(scope)
    }
  })
  try {
    await setTitle('数据库')
  } catch {
    /* ignore */
  }

  rt.editor = new SqlEditor(rt.dom.editorHost, {
    onChange: (sql, cursor) => {
      const ed = currentEditor()
      if (!ed) return
      updateSessionEditorSql(ed, sql, cursor)
      rt.ui.renderPrimaryAction()
      rt.ui.renderEditorTabs()
      rt.ui.syncDockFromGrid()
    },
    onExecute: (opts) => void execute(opts),
    onExecuteAll: () => void execute({ mode: 'all' }),
    onSave: () => void saveSessionNow(),
    getSessionKey: () => currentSessionKey(),
    getDialect: () => currentDialect(),
    getCompletionScope: () => completionScopeFor(),
    onAssistantContext: async (selection, choice) => {
      const connection = currentConnection()
      const connectionId = selection.connectionId || connection?.id
      if (!connectionId) throw new Error('请先连接数据库，再把 SQL 发送到助手')
      return openAssistantWithContext({
        kind: 'sql',
        connectionId,
        taskId: activeWorkspaceTab()?.id,
        editorId: selection.editorId,
        prompt: choice.prompt || `请查看这段来自 ${connection?.name || '当前连接'} 的 SQL。`,
        payload: {
          sql: selection.sql,
          dialect: selection.dialect,
          scope: selection.selection.text ? 'selection' : 'statement',
          range: selection.selection,
          database: selection.database,
          schema: selection.schema
        }
      }, { mode: choice.mode })
    }
  })

  rt.grid = new ResultGrid(rt.dom.results, {
    onCommit: () => void commitChanges(),
    onRevert: () => {
      rt.ui.syncDockFromGrid()
      rt.ui.renderRightPanel()
    },
    onExport: (scope = 'all') => rt.ui.openExportMenu(scope),
    onExportCsv: (scope = rt.grid.selectedRows.size ? 'selected' : 'all') => {
      const { cols, rows } = rt.grid.getExportData(scope)
      void exportResult('csv', cols, rows, rt.grid.tableRef, { ...state.ui, driver: currentConnection()?.driver })
    },
    onImport: () => rt.ui.openImportWizard(),
    isMutationLocked: () => !!state.runtime.executing && (['applyChanges', 'transaction'].includes(state.runtime.activeQuery?.kind) || state.runtime.activeQuery?.invalidatesResults) && state.runtime.activeQuery?.consoleId === currentSession()?.id,
    onServerFilter: (column, value) => { const tab = currentResultState()?.tabs?.[currentResultState().activeTab]; if (tab?.browse) void fetchTablePage(tab, { filters: [...(tab.browse.request.filters || []).filter(filter => filter.column !== column), { column, operator: value == null ? 'is-null' : 'eq', value }], offset: 0 }) },
    onGenerateSql: (kind) => rt.ui.showSqlPreview(kind),
    onSelectionChange: () => {
      rt.ui.syncDockFromGrid()
      rt.ui.renderRightPanel()
    },
    onRefresh: () => { const rs = currentResultState(), tab = rs?.tabs?.[rs.activeTab]; if (tab?.browse) void fetchTablePage(tab); else void execute({ mode: 'current' }) },
    onServerSort: (column, direction) => { const rs = currentResultState(), tab = rs?.tabs?.[rs.activeTab]; if (tab?.browse) void fetchTablePage(tab, { order: direction ? [{ column, direction }] : [], offset: 0 }) },
    onPageSizeChange: (size) => {
      // 每页行数持久化到当前编辑器 gridState（store 已预留字段）
      const ed = currentEditor()
      if (!ed) return
      ed.gridState = { ...(ed.gridState || {}), page: 0, pageSize: size }
      schedulePersistSessions()
    }
  })

  // 侧栏构造时即读取折叠偏好并渲染连接树，必须等本地档案恢复。
  await loadAll()
  rt.side = new SidePanel(rt.dom.side, {
    onNewConnection: () => rt.ui.openConnectionForm(),
    onRequestDialog: (options) => rt.ui.requestDialog(options),
    onRequestGroupDialog: (options) => rt.ui.requestGroupDialog(options),
    onConnectionsChanged: () => {
      if (['home', 'empty'].includes(rt.workbench?.page)) rt.workbench.renderEmpty()
    },
    onSelectSession: (id) => selectSession(id),
    onSessionAction: (id, act) => void onSessionAction(id, act),
    onSelectConnection: (id) => {
      state.selectedConnectionId = id
    },
    onConnectionAction: (id, act) => onConnectionAction(id, act),
    onOpenDriverMarket: () => void rt.ui.showDriverMarket(),
    onOpenDriverSettings: id => void rt.ui.showDriverSettings(id),
    onImportLegacyRedis: () => void rt.ui.importRedisConnection(),
    onExportConnections: (list) => void exportConnections(list),
    onExportSessions: (list) => void exportSessions(list),
    onExportHistory: (list) => void exportHistory(list),
    onHistoryInsert: (id) => rt.ui.insertHistory(id),
    onHistorySelect: (id) => {
      const h = state.queryHistory.find((x) => x.id === id)
      if (h) rt.ui.showLocalToast(h.error || h.sql.slice(0, 120))
    },
    onHistoryCopy: async (id) => {
      const h = state.queryHistory.find((x) => x.id === id)
      if (!h) return
      await clipboardWrite(h.sql)
      rt.ui.showLocalToast('已复制 SQL', 'success')
    },
    onExpandRequest: () => rt.ui.setSidebarCollapsed(false),
    onCollapseRequest: () => rt.ui.setSidebarCollapsed(true),
    // 左栏「会话」工具窗口：列出工作区 Tab，点击激活、右键沿用 Tab 菜单
    workspaceTabs: () => rt.workbench?.tabSummaries?.() || [],
    activeTabId: () => activeWorkspaceTab()?.id || null,
    onActivateTab: (id) => void rt.workbench?.activateTab(id),
    onTabContext: (tab, event) => { if (tab?.kind === 'query') rt.ui.editorTabContext(tab.editorId, event, tab.consoleId) },
    // 左栏「驱动」工具窗口：数据源与设置页一致（state.runtime.dialects），点一行打开该驱动设置
    driverList: () => (state.runtime.dialects || []).map((driver) => ({ id: driver.id, label: driver.label || driver.id, cls: String(driver.id).replace(/[^a-z0-9]/g, ''), detail: (driver.language || 'sql').toUpperCase() })),
    onOpenDriverRow: (id) => void rt.ui.showDriverSettings(id),
    onOpenTable: (node, conn) => openTableData(node, conn),
    onOpenObject: (node, conn, view) => openTableData(node, conn, view),
    onNavigate: (page) => rt.workbench?.navigate(page),
    onSettingsJump: (section, keyboard) => rt.workbench?.jumpToSettingsSection(section, { fromSidebar: true, keyboard }),
    onTreeContext: (node, conn, ev) => void rt.ui.treeContext(node, conn, ev),
    onMetadataInvalidate: invalidateConnectionCompletion
  })

  const origRender = SqlEditor.prototype._renderCompletion
  SqlEditor.prototype._renderCompletion = function (...args) {
    const ret = origRender.apply(this, args)
    try {
      const st = this.completionState
      const rs = currentResultState()
      if (st?.open && st.items?.[st.index] && rs) {
        rs.lastCompletion = st.items[st.index]
        if (state.ui.rightOpen && rt.rightMode === 'docs') rt.ui.renderRightPanel()
      }
    } catch {
      /* ignore */
    }
    return ret
  }

  // 状态栏与连接树共用刚恢复的会话和界面偏好。
  rt.statusBar = createStatusBar(rt.dom.statusbar, {
    openSettings: () => rt.workbench?.navigate('settings'),
    toggleRight: () => rt.ui.toggleRightPanel(),
    chooseDatabase: () => rt.workbench?.chooseDatabase(),
    openLimit: () => { rt.workbench?.navigate('settings'); requestAnimationFrame(() => rt.workbench?.jumpToSettingsSection('settings-editor', { fromSidebar: true })) },
    connectionMenu: (anchor) => {
      const conn = currentConnection()
      if (conn) rt.side?.connectionMenuAt(conn.id, anchor)
    },
    transactionMenu: (anchor) => {
      const session = currentSession(), conn = currentConnection()
      if (session && conn) rt.workbench?.openTransactionMenu(anchor, session, conn)
    },
    tasksMenu: (anchor) => {
      const task = state.runtime.activeQuery
      openCtxMenu(anchor, canCancelQuery() ? [['cancel', '取消当前查询']] : [['resources', '打开资源中心']], (k) => {
        if (k === 'cancel' && task === state.runtime.activeQuery) void cancelQuery()
        else if (k === 'resources') rt.ui.openRightTool('resources')
      })
    }
  })
  rt.ui.renderRightRail()
  // AI 面板的「隐藏」钮：关掉整个右工具窗口
  document.addEventListener('database-ai-hide', () => {
    state.ui.rightOpen = false
    setUiPref('rightOpen', false)
    rt.ui.renderRightPanel()
  })

  bindResizers()
  bindChrome()

  initAiLauncher({ onError: error => rt.ui.showLocalToast(error, 'warn', '助手加载失败，请重新打开。') })
  initWorkspace()
  await loadDialects()
  rt.workbench = new DatabaseWorkbench({
    editor: () => rt.editor, connection: currentConnection, session: currentSession, sessionKey: currentSessionKey,
    isConnected: currentConnected,
    execute, canCancelQuery, cancel: cancelQuery, save: saveSessionNow, export: rt.ui.openExportMenu, message: rt.ui.showLocalToast,
    newConnection: rt.ui.openConnectionForm, openDriverSettings: rt.ui.showDriverSettings, openDriverMarket: rt.ui.showDriverMarket,
    refreshDriverDirectory,
    onPageChange: (page) => { rt.side?.setPage(page); rt.ui.applyBottomVisibility(); rt.ui.renderPrimaryAction(); if (rt.shell?.onPageChanged) rt.shell.onPageChanged(page); else rt.shell?.update?.() },
    browse: (node, connection, view = 'data', forceRefresh = false) => openTableData(node, connection || currentConnection(), view, forceRefresh),
    surfaceChanged: refreshResultSurface,
    newQuery: rt.ui.newQueryDocument,
    activateTab: rt.ui.activateTabContext, closeTab: closeWorkspaceDocument, beforeNavigate: captureVisibleGrid,
    contextForTab, contextValid, ensureConnected: ensureConsoleConnected, transaction, openDocument: rt.ui.openDocument, sessionAction: onSessionAction, historyAction,
    queryContextMenu: (tab, event) => rt.ui.editorTabContext(tab.editorId, event, tab.consoleId),
    openSqlDocument: (context, sql, title) => {
      if (!contextValid(context)) return rt.ui.showLocalToast('来源控制台已关闭，请重新打开对象', 'warn')
      captureVisibleGrid()
      const document = createEditorTab(context.session, title, sql)
      if (document) rt.ui.openDocument(context.session.id, document.id)
    },
    transactionPending: session => rt.transactionWrites.get(session?.id) || 0,
    // 右工具窗口 / 欢迎页最近连接
    openRightTool: (tool, sub) => { if (sub) rt.workbench.librarySub = sub; rt.ui.openRightTool(tool) },
    isRightToolOpen: (tool) => !!state.ui.rightOpen && rt.rightMode === tool,
    connectFromTree: (id) => onConnectionAction(id, 'connect'),
    gridAction: rt.ui.gridAction, gridAvailable, gridFocused: () => !!document.activeElement?.closest?.('#results'),
    newQuick: async () => { await newSession(currentConnection()?.id); rt.workbench.navigate('query') },
    connect: () => toggleConnect(false),
    selectConnection: async (id) => { await onConnectionAction(id, 'connect'); if (!currentConnected()) throw new Error('连接未成功，请检查连接配置') },
    switchDatabase,
    resetLayout: () => {
      rt.ui.applySidebarCollapsed(!!state.ui.sidebarCollapsed)
      rt.dom.app?.style.setProperty('--side-w', state.ui.leftWidth + 'px')
      rt.dom.rightPanel.style.width = state.ui.rightWidth + 'px'
      const height = rt.dom.bottom.closest('.ide-workspace').clientHeight - 8
      rt.dom.bottom.style.height = (state.ui.bottomRatio ? Math.round(height * state.ui.bottomRatio) : state.ui.bottomHeight) + 'px'
      rt.ui.applyBottomVisibility()
      rt.ui.renderRightPanel()
    }
  })
  await rt.workbench.initialize()
  if (rt.workbench.mode === 'shell' && state.ui.rightOpen && ['ai', 'library'].includes(rt.rightMode)) {
    state.ui.rightOpen = false
    setUiPref('rightOpen', false)
  }
  rt.shell = initShellController()
  await registerPluginSettings()
  // loadAll 已完成、业务初始化后注册一次 MCP 工具面（MCP 冷启动页面隐藏，不能等 onEnter）
  void registerDatabaseMcp().catch(() => { /* 宿主不支持 MCP 或注册握手失败：静默降级为纯手操作 */ })

  rt.ui.applySidebarCollapsed(!!state.ui.sidebarCollapsed)
  rt.dom.rightPanel.style.width = `${state.ui.rightWidth || 280}px`
  if (state.ui.bottomRatio) {
    const workspace = rt.dom.bottom.closest('.ide-workspace')
    const available = Math.max(220, (workspace?.clientHeight || 600) - 8)
    rt.dom.bottom.style.height = `${Math.round(Math.max(120, Math.min(available * 0.78, available * state.ui.bottomRatio)))}px`
  } else if (state.ui.bottomHeight) rt.dom.bottom.style.height = `${state.ui.bottomHeight}px`
  // 侧栏宽度走 --side-w（网格列读它），不直接写 style.width，见 applySidebarCollapsed
  rt.dom.app?.style.setProperty('--side-w', `${state.ui.leftWidth || 236}px`)

  rt.ui.renderAll()
  rt.side.render()

  // AI 助手 → 工作台：SQL 回填 monaco 并聚焦（面板同时收起）
  document.addEventListener('database-ai-open-sql', (event) => {
    const sql = String(event.detail?.sql || '')
    if (!sql.trim()) return
    const session = currentSession()
    if (!session) { void newSession(); rt.ui.showLocalToast('请先创建控制台再打开 SQL', 'warn'); return }
    const document_ = currentEditor() || createEditorTab(session)
    if (!document_) return
    updateSessionEditorSql(document_, sql, { line: 1, ch: 0 })
    openCurrentQuery()
    rt.ui.renderAll()
    rt.editor?.focus()
  })
  // AI 助手 → 设置页：跳到 AI 助手区并滚动到位
  document.addEventListener('database-open-settings', () => {
    rt.workbench?.navigate('settings')
    requestAnimationFrame(() => {
      rt.workbench?.pageHost?.querySelector('#settings-ai')?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    })
  })

  api?.onEnter?.((event) => {
    if (event?.code === 'settings') rt.workbench.navigate('settings')
    // 打开方式：按文件类型分流。
    //  - .sql / .csv：读成文本放进当前控制台的 SQL 标签（不需要连接）；
    //  - .db / .sqlite 或 enest-db://：用宿主签发的只读句柄预填连接表单。
    if ((event?.code === 'open-file' || event?.code === 'open-url') && event?.payload?.handles?.length) {
      const handle = event.payload.handles[0]
      if (event.code === 'open-file' && /\.(sql|csv)$/i.test(handle.name || '')) {
        void rt.ui.openSqlFile(handle)
      } else {
        acceptDatabaseFileHandle(handle)
        const label = handle.displayPath || handle.name || 'SQLite 文件'
        void rt.ui.openConnectionForm(null, {
          name: handle.name || label, driver: 'sqlite', options: {},
          fileHandleId: handle.id, fileLabel: label, readOnly: true
        })
      }
    }
    rt.side?.render()
    rt.ui.renderAll()
  })
  databaseIndexedView.setEnterHandler(async event => {
    const payload = event.payload
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).length !== 1) throw new Error('连接入口只接受已保存的连接标识')
    const id = savedConnectionId(payload.connectionId)
    const saved = await databaseLaunchIndex.readRecords()
    if (!saved.some(connection => connection.id === id) || !getConnection(id)) {
      void databaseLaunchIndex.refresh().catch(() => {})
      throw new Error('连接已删除或不可用，请重新搜索')
    }
    await onConnectionAction(id, 'connect')
  })
  api?.onBeforeClose?.(async () => {
    const [persisted] = await Promise.allSettled([flushPendingPersist(), rt.side?.dispose?.(), disposeCompletionRuntime()])
    if (persisted.status === 'rejected') throw persisted.reason
  })
  window.addEventListener('pagehide', () => {
    try {
      void flushPendingPersist().catch(() => {})
      void disposeCompletionRuntime().catch(() => {})
    } catch {
      /* ignore */
    }
  })

  if (!api) rt.ui.showLocalToast('功能未就绪', 'warn')
  else if (!api.db && !api.vault) {
    state.runtime.hostLagNotified = true
    rt.ui.showLocalToast('功能未就绪', 'warn')
  }
  databaseIndexedView.ready()
  void databaseLaunchIndex.refresh().catch(() => {})
}
