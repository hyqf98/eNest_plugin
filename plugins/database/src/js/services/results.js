/**
 * results.js — 结果 tab 的生命周期：把结果装进网格、补全列注释元数据、刷新只读/分页选项、失败执行后对账控制台事务态、
 * 打开对象数据（建立/复用对象会话并分页读取）、关闭工作区文档前的变更守卫。
 * UI 回调经 rt.ui 注入，本模块不 import app 层。
 */

import { rt } from '@db/runtime.js'
import { state, getResultState, createSession, setActiveSession, schedulePersistSessions, flushPendingPersist, uid } from '@db/store.js'
import { DbHost } from '@db/api.js'
import { getWorkspace, activeWorkspaceTab, objectTabId } from '@db/workspaceState.js'
import { runDatabaseTask } from '@db/operationTask.js'
import { objectPolicy } from '@db/databaseObjectDetails.js'
import { objectQuery } from '@db/queryTemplates.js'
import { captureCompletionMetadataRead, publishCompletionTable } from '@db/completion.js'
import { currentSession, currentEditor, currentConnection, currentResultState, contextForTab, contextValid, snapshotHasChanges, quickDesktopPreview, completionScopeFor } from './context.js'
import { closeConsole, ensureConsoleConnected } from './console-session.js'
import { invalidateConnectionCompletion } from './completion-context.js'

export function captureVisibleGrid() {
  // display:none collapses scroll offsets; keep the snapshot captured before hiding.
  if (rt.displayedResult && (rt.grid?.viewId !== 'table' || rt.grid?.el.viewport.getClientRects().length)) rt.displayedResult.gridSnapshot = rt.grid.captureState()
}

export function currentResultSelectionContext(scope = 'selected') {
  if (!rt.grid?.data) return null
  return rt.grid.getSelectionContext?.(scope) || null
}

function buildResultViewContext({ ed, tab, rs, conn }) {
  const descriptor = state.runtime.dialects.find((driver) => driver.id === conn?.driver)
  const activeTab = activeWorkspaceTab()
  const ownerTab = activeTab?.editorId === ed?.id ? activeTab : getWorkspace().tabs.find(item => item.editorId === ed?.id)
  return {
    surface: rt.workbench?.mode || 'shell',
    driver: conn?.driver || '',
    capabilities: descriptor?.capabilities || {},
    connectionId: conn?.id || '',
    sessionId: currentSession()?.id || '',
    editorId: ed?.id || '',
    tabId: ownerTab?.id || '',
    objectType: ownerTab?.objectType || '',
    resultId: tab?.id || '',
    tableRef: tab?.tableRef || rs?.tableRefOverride || tab?.result?.tableRef || null,
    sql: tab?.result?.sql || ''
  }
}

export async function closeWorkspaceDocument(tab) {
  const context = contextForTab(tab)
  if (state.runtime.activeQuery?.tabId === tab.id || state.runtime.activeQuery?.editorId === tab.editorId && tab.editorId) { rt.ui.showLocalToast('请先取消或等待此标签的任务完成', 'warn'); return false }
  captureVisibleGrid()
  const results = tab.editorId && state.results.get(tab.editorId)
  if (results?.tabs.some((result) => result.gridSnapshot && snapshotHasChanges(result.gridSnapshot))) { rt.ui.showLocalToast('请先提交或放弃此标签的数据变更', 'warn'); return false }
  if (context.session?.transactionActive && !getWorkspace().tabs.some((other) => other.id !== tab.id && other.consoleId === context.session.id)) { rt.ui.showLocalToast('此控制台仍有事务，请先提交或回滚', 'warn'); return false }
  try {
    await flushPendingPersist()
    if (context.session && !getWorkspace().tabs.some((other) => other.id !== tab.id && other.consoleId === context.session.id)) await closeConsole(context.session)
  } catch (error) { rt.ui.showLocalToast(error.message, 'error'); return false }
  if (tab.editorId) { rt.editor.releaseDocument(tab.editorId); state.results.delete(tab.editorId) }
  if (rt.displayedResult && results?.tabs.includes(rt.displayedResult)) { rt.displayedResult = null; rt.displayedResultData = null }
  return true
}

export function invalidateConsoleResults(session) {
  for (const doc of session.editors) {
    const results = state.results.get(doc.id)
    if (!results) continue
    if (results.tabs.includes(rt.displayedResult)) { rt.displayedResult = null; rt.displayedResultData = null }
    results.tabs = []; results.activeTab = 0; results.error = ''
  }
}

export async function reconcileFailedExecution(context, { sessionKey, rollsBack, changesTransaction }) {
  if (!sessionKey || !contextValid(context)) return
  if (rollsBack) invalidateConsoleResults(context.session)
  try {
    const sessions = await DbHost.listSessions()
    if (!Array.isArray(sessions)) throw new Error('无法读取控制台状态')
    if (!contextValid(context)) return
    const live = sessions.find(session => session.sessionKey === sessionKey)
    context.session.transactionActive = !!live?.transactionActive
    if (!live?.transactionActive) rt.transactionWrites.delete(context.session.id)
    else if (rollsBack && rt.transactionWrites.has(context.session.id)) rt.transactionWrites.set(context.session.id, -1)
    if (!live) {
      state.runtime.consoleSessionKeys.delete(context.session.id)
      if (state.runtime.sessionKeys.get(context.connection.id) === sessionKey) state.runtime.sessionKeys.delete(context.connection.id)
      rt.consoleGenerations.set(context.session.id, context.generation + 1)
      rt.completionContexts.delete(context.session.id)
      invalidateConnectionCompletion(context.connection.id, '查询会话已断开', false)
    }
  } catch {
    // An older/unavailable host cannot prove a failed multi-statement batch did not begin a transaction.
    if (contextValid(context) && changesTransaction) { context.session.transactionActive = true; rt.transactionWrites.set(context.session.id, -2) }
  }
}

export function loadResultIntoGrid() {
  const ed = currentEditor(), rs = ed ? getResultState(ed.id) : null
  const tab = rs?.tabs?.[rs.activeTab], conn = currentConnection()
  const descriptor = state.runtime.dialects.find((driver) => driver.id === conn?.driver)
  const capability = descriptor?.capabilities?.edit || descriptor?.capabilities?.crud
  const viewContext = buildResultViewContext({ ed, tab, rs, conn })
  const options = {
    readOnly: rt.workbench?.mode === 'quick' || currentSession()?.origin === 'quick' || !!conn?.readOnly || !!tab?.result?.readOnly || ['applyChanges', 'browse', 'transaction'].includes(state.runtime.activeQuery?.kind) && state.runtime.activeQuery?.editorId === ed?.id,
    serverPage: quickDesktopPreview() ? undefined : tab?.browse?.request,
    pageSize: ed?.gridState?.pageSize,
    viewContext
  }
  if (rt.displayedResult !== tab || rt.displayedResultData !== tab?.result) {
    captureVisibleGrid()
    if (tab?.gridSnapshot && tab.gridSnapshot.data === tab.result) rt.grid.restoreState(tab.gridSnapshot, { viewContext })
    else rt.grid.setResult({ ...options, result: tab?.result || null, tableRef: tab?.tableRef || rs?.tableRefOverride || null, driverUpdatable: capability ? capability.state === 'available' : !/influx|tdengine|redis/.test(conn?.driver || '') })
    rt.displayedResult = tab || null; rt.displayedResultData = tab?.result || null
  }
  rt.grid.setDialect?.(conn?.driver || 'sql')
  rt.grid.setViewOptions(options)
  rt.ui.renderServerPager(tab); rt.ui.renderQuickResultBar(tab)
}

/** Descriptions use the navigation's read-only session, never the transaction console. */
export async function hydrateResultMetadata(context, tab) {
  const result = tab?.result, tableRef = tab?.tableRef || result?.tableRef
  if (!result?.columns?.length || !tableRef?.table || !context.connection || !context.editor) return
  if (rt.completionContexts.get(context.session?.id)?.contextKnown === false) return
  try {
    const scope = completionScopeFor(context.session, context.connection, { documentId: context.editor.id, surface: context.surface })
    if (!scope.connected) return
    const ticket = await captureCompletionMetadataRead(scope)
    if (!contextValid(context) || !completionScopeFor(context.session, context.connection).connected) return
    const detail = await rt.side.describeForResult(context.connection, tableRef, context.surface)
    if (!contextValid(context) || tab.result !== result || !state.results.get(context.editor.id)?.tabs.includes(tab)) return
    const ownerTab = getWorkspace().tabs.find(item => item.id === context.tabId)
    const published = await publishCompletionTable(
      completionScopeFor(context.session, context.connection, { documentId: context.editor.id, surface: context.surface }),
      { ...tableRef, name: tableRef.table, type: ownerTab?.objectType || 'table' },
      detail,
      ticket
    )
    if (!published || !contextValid(context) || tab.result !== result || !state.results.get(context.editor.id)?.tabs.includes(tab)) return
    const metadata = new Map((detail?.columns || []).map(column => [column.name, column]))
    const columns = result.columns.map(column => {
      const field = metadata.get(column.name)
      if (!field) return column
      // Descriptions enrich labels only; row identity/editability remains host-owned.
      return { ...column, comment: column.comment || field.comment || '', dataType: field.dataType || field.type || column.dataType }
    })
    result.columns = columns
    if (tab.gridSnapshot) tab.gridSnapshot.columns = columns
    if (rt.displayedResult === tab && rt.displayedResultData === result) rt.grid.updateColumnMetadata?.(columns)
  } catch { /* Metadata permissions and stale requests never replace the query result. */ }
}

export function refreshResultSurface() {
  const rs = currentResultState(), tab = rs?.tabs?.[rs.activeTab]
  const ed = currentEditor(), conn = currentConnection()
  const viewContext = buildResultViewContext({ ed, tab, rs, conn })
  // Change presentation without reloading results or dropping uncommitted cell edits.
  rt.grid.setViewOptions({
    readOnly: rt.workbench?.mode === 'quick' || currentSession()?.origin === 'quick' || !!currentConnection()?.readOnly || !!tab?.result?.readOnly || ['applyChanges', 'browse', 'transaction'].includes(state.runtime.activeQuery?.kind) && state.runtime.activeQuery?.editorId === currentEditor()?.id,
    serverPage: quickDesktopPreview() ? undefined : tab?.browse?.request,
    pageSize: currentEditor()?.gridState?.pageSize,
    viewContext
  })
  rt.ui.renderServerPager(tab); rt.ui.renderQuickResultBar(tab)
}

export async function fetchTablePage(tab, changes = {}) {
  if (!tab?.browse || tab.browse.loading) return false
  if (tab.browse.consoleId && tab.browse.generation !== (rt.consoleGenerations.get(tab.browse.consoleId) || 0)) { rt.ui.showLocalToast('此结果连接已断开，请重新打开对象', 'warn'); return false }
  if (quickDesktopPreview()) { rt.ui.showLocalToast('此桌面控制台请在桌面继续，或新建独立快捷查询', 'warn'); return false }
  captureVisibleGrid()
  if (tab.gridSnapshot && snapshotHasChanges(tab.gridSnapshot)) { rt.ui.showLocalToast('请先提交或放弃当前页的数据变更，再进行服务器分页、排序或筛选', 'warn'); return false }
  const ownerTab = getWorkspace().tabs.find((workspaceTab) => workspaceTab.editorId && state.results.get(workspaceTab.editorId)?.tabs.includes(tab))
  const sourceSession = state.sessions.find((session) => session.id === tab.browse.consoleId)
  const request = { ...tab.browse.request, ...changes }, { sessionKey } = tab.browse
  const surface = rt.workbench?.mode === 'quick' ? 'quick' : tab.browse.surface || 'shell'
  if (surface === 'quick' && sourceSession?.origin !== 'quick') { rt.ui.showLocalToast('请在桌面继续读取此控制台', 'warn'); return false }
  if (surface === 'quick') request.limit = Math.min(200, request.limit)
  tab.browse.loading = true
  try {
    const result = await runDatabaseTask({ kind: 'browse', sessionKey, consoleId: tab.browse.consoleId, editorId: ownerTab?.editorId, tabId: ownerTab?.id }, () => DbHost.workbench('table.page', { sessionKey, ...request, surface }))
    if (tab.browse.consoleId && tab.browse.generation !== (rt.consoleGenerations.get(tab.browse.consoleId) || 0)) return false
    if (['view', 'materialized_view'].includes(ownerTab?.objectType)) result.readOnly = true
    tab.result = result; delete tab.gridSnapshot; tab.browse.request = { ...request, offset: result.page?.offset ?? request.offset, limit: result.page?.limit ?? request.limit }
    void hydrateResultMetadata(contextForTab(ownerTab), tab)
    if (currentResultState()?.tabs?.[currentResultState().activeTab] === tab) loadResultIntoGrid()
    return true
  } catch (error) { rt.ui.showLocalToast(error.message, 'error'); return false } finally { tab.browse.loading = false }
}

export async function openTableData(node, conn, view = 'data', forceRefresh = false) {
  if (!conn) return
  const policy = objectPolicy(node.type)
  if (!policy.browse) view = 'structure'
  captureVisibleGrid()
  const table = node.name || node.label, origin = node.origin || rt.workbench?.mode || 'shell'
  if (rt.workbench?.mode === 'quick' && origin !== 'quick') { rt.ui.showLocalToast('请在桌面继续读取此控制台', 'warn'); return }
  const tableRef = { database: node.database || conn.database || '', schema: node.schema || '', table }
  const id = objectTabId(conn.id, tableRef.database, tableRef.schema, node.type || 'table', table, origin)
  let tab = getWorkspace().tabs.find((item) => item.id === id)
  let session = tab && state.sessions.find((item) => item.id === tab.consoleId)
  if (!session) {
    session = state.sessions.find((item) => item.objectContext === id)
    if (!session) { session = createSession({ connectionId: conn.id, database: tableRef.database, schema: tableRef.schema, name: `${table} · 数据` }); if (!session) return; session.objectContext = id; session.origin = origin }
  }
  const doc = session.editors.find((item) => item.id === (tab?.editorId || session.activeEditorId)) || session.editors[0]
  setActiveSession(session.id); session.activeEditorId = doc.id
  doc.title = table; schedulePersistSessions()
  rt.workbench.openObject({ ...node, database: tableRef.database, schema: tableRef.schema }, conn, session, doc, view)
  rt.ui.renderAll()
  if (view === 'structure') return
  const rs = getResultState(doc.id)
  const previous = rs.tabs[rs.activeTab]
  const stale = previous?.browse && previous.browse.generation !== (rt.consoleGenerations.get(session.id) || 0)
  if (rs.tabs.length && !forceRefresh && !stale) return
  if (previous?.gridSnapshot && snapshotHasChanges(previous.gridSnapshot)) { rt.ui.showLocalToast('请先提交或放弃数据变更，再重新读取', 'warn'); return }
  if (rs.loading) return
  const context = { tabId: id, session, editor: doc, connection: conn, surface: origin, generation: rt.consoleGenerations.get(session.id) || 0 }
  rs.loading = true
  try {
    let sessionKey
    const request = { table: tableRef, offset: 0, limit: 200, filters: [], order: [] }
    const paged = state.runtime.dialects.find((driver) => driver.id === conn.driver)?.capabilities?.tablePage?.state === 'available'
    const result = await runDatabaseTask({ kind: 'browse', consoleId: session.id, editorId: doc.id, tabId: id }, async () => {
      sessionKey = await ensureConsoleConnected(context)
      if (!contextValid(context)) throw new Error('对象连接上下文已失效')
      state.runtime.activeQuery.sessionKey = sessionKey
      if (DbHost.supportsWorkbench()) return paged ? DbHost.workbench('table.page', { sessionKey, ...request, surface: origin }) : DbHost.browse({ sessionKey, table: tableRef, maxRows: origin === 'quick' ? 200 : state.ui.maxRows || 1000, surface: origin })
      const values = await DbHost.execute({ sessionKey, sql: objectQuery(conn.driver, tableRef), maxRows: 200, database: tableRef.database, schema: tableRef.schema })
      return Array.isArray(values) ? values[0] : values
    })
    if (!contextValid(context)) return
    if (['view', 'materialized_view'].includes(policy.type)) result.readOnly = true
    doc.sql = result.sql || objectQuery(conn.driver, tableRef)
    rs.tabs = [{ id: uid('result'), label: table, result, tableRef, browse: paged ? { sessionKey, request, consoleId: session.id, generation: context.generation, surface: origin } : null }]
    rs.activeTab = 0; rs.bottomView = 'results'; rs.tableRefOverride = tableRef; rs.error = ''; schedulePersistSessions()
    void hydrateResultMetadata(context, rs.tabs[0])
  } catch (error) {
    rs.error = error.message
    // 失败也要立刻重绘：否则界面停在「尚未读取数据」，看不出是出错了
    rt.ui.showLocalToast(error.message, 'error')
    if (currentEditor()?.id === doc.id) rt.ui.renderAll()
    else rt.workbench.update()
  }
  finally { rs.loading = false; if (currentEditor()?.id === doc.id) rt.ui.renderAll(); else rt.workbench.update() }
}
