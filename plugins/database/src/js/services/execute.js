/**
 * execute.js — 查询执行与事务：执行选区/当前/整篇（含危险语句与生产环境确认）、取消、批量提交行变更、
 * 开始/提交/回滚事务；执行结果写回 store 的 ResultState 与查询历史。
 * UI 回调（toast / 确认框 / 渲染）经 rt.ui 注入，本模块不 import app 层。
 */

import { rt } from '@db/runtime.js'
import { state, getConnection, getResultState, pushHistory, uid } from '@db/store.js'
import { DbHost, toast, hostLag } from '@db/api.js'
import { isReadQuery } from '@db/comparison.js'
import { planSqlScript, maskSql } from '@db/executionParser.js'
import { detectDangerousSql } from '@db/tokenizer.js'
import { driverUsesSqlSyntax } from '@db/driverDirectory.js'
import { recordCompletionExecution } from '@db/completion.js'
import { activeWorkspaceTab } from '@db/workspaceState.js'
import { currentSession, currentEditor, currentConnection, operationContext, contextValid, consoleHasLocalChanges, quickDesktopPreview, completionScopeFor, detectTableRef } from './context.js'
import { reconcileFailedExecution, captureVisibleGrid, refreshResultSurface, invalidateConsoleResults, hydrateResultMetadata } from './results.js'
import { ensureConsoleConnected } from './console-session.js'

export async function recordExecutionForCompletion(context, sql, success, sessionKey) {
  const scope = completionScopeFor(context.session, context.connection, { documentId: context.editor?.id || context.session?.activeEditorId, sessionKey, connected: !!sessionKey, surface: context.surface || context.session?.origin || 'shell', generation: context.generation })
  if (!driverUsesSqlSyntax(scope.dialect)) return
  try {
    const result = await recordCompletionExecution(scope, { sql, success })
    if (contextValid(context) && result) rt.completionContexts.set(context.session.id, {
      contextKnown: result.contextKnown !== false,
      sessionContextRevision: result.sessionContextRevision ?? scope.sessionContextRevision
    })
  } catch { /* Completion learning cannot change the outcome of a database execution. */ }
}

export async function transaction(operation, sourceSession = currentSession()) {
  if (state.runtime.executing) throw new Error('请等待当前任务完成')
  const context = { session: sourceSession, connection: getConnection(sourceSession?.connectionId), generation: rt.consoleGenerations.get(sourceSession?.id) || 0 }
  if (!context.session || context.connection?.readOnly || context.session.origin === 'quick') throw new Error('此控制台不可执行事务')
  const sessionKey = state.runtime.consoleSessionKeys.get(sourceSession.id)
  if (!sessionKey) throw new Error('请先连接此控制台')
  captureVisibleGrid()
  if (operation === 'rollback' && consoleHasLocalChanges(sourceSession)) throw new Error('此控制台还有本地待提交变更，请先写入事务或放弃本地变更，再回滚')
  state.runtime.executing = true; state.runtime.activeQuery = { sessionKey, consoleId: sourceSession.id, editorId: sourceSession.activeEditorId, kind: 'transaction' }; rt.ui.renderToolbar()
  refreshResultSurface()
  try {
    const result = await DbHost.transaction({ sessionKey, operation })
    if (contextValid(context)) {
      await recordExecutionForCompletion(context, operation.toUpperCase(), true, sessionKey)
      sourceSession.transactionActive = result.active ?? operation === 'begin'
      if (operation !== 'begin') rt.transactionWrites.delete(sourceSession.id)
      if (operation === 'rollback') {
        // Values observed inside a rolled-back transaction are stale, including other query tabs.
        invalidateConsoleResults(sourceSession)
        if (currentSession()?.id === sourceSession.id) { rt.ui.renderResultTabs(); rt.ui.renderRightPanel() }
      }
    }
    return result
  }
  catch (error) { await recordExecutionForCompletion(context, operation.toUpperCase(), false, sessionKey); throw error }
  finally { state.runtime.executing = false; state.runtime.activeQuery = null; refreshResultSurface(); rt.workbench?.update(); rt.ui.renderToolbar() }
}

export async function execute({ mode = 'current', explain = false } = {}) {
  const workspaceTab = activeWorkspaceTab()
  if (workspaceTab?.kind !== 'query' || workspaceTab.editorId !== currentEditor()?.id) return
  if (state.runtime.executing) return
  const conn = currentConnection()
  const ed = currentEditor()
  const s = currentSession()
  if (!conn || !ed) {
    toast('请先选择连接与编辑器', 'warn')
    return
  }
  if (quickDesktopPreview()) { rt.ui.showLocalToast('此桌面控制台请在桌面继续，或新建独立快捷查询', 'warn'); return }
  captureVisibleGrid()
  if (rt.displayedResult && rt.grid.hasPendingChanges()) { rt.ui.showLocalToast('请先提交或放弃当前结果的数据变更', 'warn'); return }
  const context = operationContext()
  ed.sql = rt.editor.getValue()
  const stmt = rt.editor.getSelectionOrStatement(mode)
  if (stmt.unsupportedReason) { rt.ui.showLocalToast(stmt.unsupportedReason, 'warn'); return }
  const sql = (stmt.sql || '').trim()
  if (!sql) {
    rt.ui.showLocalToast('没有可执行的查询', 'warn')
    return
  }
  const nativeQuery = !driverUsesSqlSyntax(conn.driver)
  const executionPlan = nativeQuery ? [] : planSqlScript(sql, conn.driver)
  const transactionStatements = executionPlan.filter(unit => unit.kind !== 'definition' && unit.kind !== 'directive').map(unit => maskSql(unit.sql, conn.driver).trim())
  const rollsBack = transactionStatements.some(statement => /^(ROLLBACK|ABORT)\b/i.test(statement))
  const fullRollback = transactionStatements.some(statement => /^(ROLLBACK|ABORT)\b/i.test(statement) && !/^ROLLBACK(?:\s+WORK)?\s+TO\b/i.test(statement))
  if (rollsBack && consoleHasLocalChanges(s)) { rt.ui.showLocalToast('此控制台还有本地待提交变更，请先写入事务或放弃本地变更，再回滚', 'warn'); return }

  if (!DbHost.supportsWorkbench() && (rt.workbench?.mode === 'quick' || s.origin === 'quick') && !nativeQuery && !isReadQuery(sql)) {
    rt.ui.showLocalToast('Quick 仅执行单条只读查询；请在完整工作台继续', 'warn')
    return
  }

  const danger = detectDangerousSql(sql)
  const quickReadOnly = rt.workbench?.mode === 'quick' || s.origin === 'quick'
  if (!quickReadOnly && danger && danger.level === 'danger') {
    if (!await rt.ui.requestDialog({ title: '确认危险操作', message: `检测到${danger.reason}，确认执行？`, preview: sql, confirm: '执行' })) return
  }
  const isWrite = /\b(insert|update|delete|drop|alter|truncate|create|replace|merge|upsert|call|exec|execute|do|declare|begin|start|commit|rollback|grant|revoke|set)\b/i.test(nativeQuery ? sql : maskSql(sql, conn.driver))
  const needConfirm =
    !quickReadOnly && isWrite && (conn.env === 'prod' || conn.env === 'production' || conn.options?.requireConfirm === true)
  if (needConfirm) {
    if (!await rt.ui.requestDialog({ title: '生产环境写操作', message: '确认在生产数据库执行以下语句？', preview: sql, confirm: '执行' })) return
  }

  if (state.runtime.executing) return
  const executionId = uid('execution')
  state.runtime.activeQuery = { sessionKey: '', executionId, editorId: ed.id, consoleId: s.id, tabId: context.tabId, kind: 'query', invalidatesResults: rollsBack }
  state.runtime.executing = true
  rt.ui.renderToolbar()
  document.dispatchEvent(new Event('database-task-changed'))
  const rs = getResultState(ed.id)
  const started = Date.now()
  let sessionKey = ''
  try {
    sessionKey = await ensureConsoleConnected(context)
    if (!contextValid(context)) throw new Error('查询上下文已失效')
    state.runtime.activeQuery.sessionKey = sessionKey
    rt.ui.renderPrimaryAction()
    document.dispatchEvent(new Event('database-task-changed'))
    const req = {
      sessionKey,
      executionId,
      sql,
      maxRows: quickReadOnly ? 200 : state.ui.maxRows || 1000,
      surface: quickReadOnly ? 'quick' : context.surface,
      confirmed: needConfirm || isWrite,
      database: s?.database || conn.database,
      schema: s?.schema || conn.schema
    }
    const raw = explain ? await DbHost.explain(req) : await DbHost.execute(req)
    if (!contextValid(context)) return
    await recordExecutionForCompletion(context, explain ? `EXPLAIN ${sql}` : sql, true, sessionKey)
    const list = Array.isArray(raw) ? raw : [raw]
    const transactionState = list.at(-1)?.transactionActive
    if (transactionState !== undefined) s.transactionActive = !!transactionState
    if (!s.transactionActive || fullRollback) rt.transactionWrites.delete(s.id)
    else if (rollsBack && rt.transactionWrites.has(s.id)) rt.transactionWrites.set(s.id, -1)
    if (rollsBack) invalidateConsoleResults(s)
    rs.tabs = list.map((r, i) => ({
      id: uid('result'),
      label: explain ? `执行计划 ${i + 1}` : `结果 ${i + 1}`,
      result: r,
      tableRef: r?.tableRef || detectTableRef(sql, s, conn)
    }))
    rs.activeTab = 0
    rs.bottomView = 'results'
    rs.error = ''
    for (const tab of rs.tabs) void hydrateResultMetadata(context, tab)
    ed.lastRun = {
      sql,
      durationMs: list[0]?.durationMs ?? Date.now() - started,
      rowCount: list[0]?.rowCount ?? list[0]?.rows?.length ?? 0,
      ts: Date.now(),
      truncated: list[0]?.truncated
    }
    pushHistory({
      connectionId: conn.id,
      sql,
      durationMs: ed.lastRun.durationMs,
      rowCount: ed.lastRun.rowCount,
      sessionName: s?.name
    })
    rt.ui.showLocalToast(`完成 · ${ed.lastRun.rowCount} 行 · ${ed.lastRun.durationMs} ms`, 'success')
  } catch (e) {
    await recordExecutionForCompletion(context, explain ? `EXPLAIN ${sql}` : sql, false, sessionKey)
    await reconcileFailedExecution(context, { sessionKey, rollsBack, changesTransaction: !quickReadOnly && transactionStatements.some(statement => /^(BEGIN|START\s+TRANSACTION|COMMIT|END|ROLLBACK|ABORT)\b/i.test(statement)) })
    const msg = String(e.message || e)
    rs.tabs = [
      {
        label: '错误',
        result: {
          columns: [{ name: 'error' }],
          rows: [[msg]],
          rowCount: 0,
          durationMs: Date.now() - started
        }
      }
    ]
    rs.activeTab = 0; rs.bottomView = 'results'
    rs.error = msg
    pushHistory({
      connectionId: conn.id,
      sql,
      durationMs: Date.now() - started,
      rowCount: 0,
      error: msg,
      sessionName: s?.name
    })
    rt.ui.showLocalToast(hostLag(e) ? '功能未就绪' : msg.slice(0, 160), hostLag(e) ? 'warn' : 'error')
  } finally {
    state.runtime.executing = false
    state.runtime.activeQuery = null
    document.dispatchEvent(new Event('database-task-changed'))
    rs.revealOnActivate = state.ui.bottomHidden && !!rs.tabs.length
    rt.ui.renderToolbar()
    if (currentEditor()?.id === ed.id) { rt.ui.renderResultTabs(); rt.ui.syncDockFromGrid(); rt.ui.renderRightPanel() }
    rt.ui.renderEditorTabs()
  }
}

export function canCancelQuery() {
  const task = state.runtime.activeQuery
  return task?.kind === 'query' && !!task.sessionKey && task.tabId === activeWorkspaceTab()?.id && !quickDesktopPreview()
}

export async function cancelQuery() {
  try {
    if (!canCancelQuery()) return
    await DbHost.cancel(state.runtime.activeQuery)
    rt.ui.showLocalToast('已请求取消', 'info')
  } catch (e) {
    rt.ui.showLocalToast(hostLag(e) ? '功能未就绪' : String(e.message || e), 'warn')
  }
}

export async function commitChanges() {
  if (state.runtime.executing) return rt.ui.showLocalToast('请等待当前任务完成', 'warn')
  rt.grid.captureState()
  const context = operationContext(), conn = context.connection, resultTab = context.resultTab
  const changes = rt.grid.toRowChanges()
  if (!changes.length || !resultTab) return toast('无待提交变更', 'info')
  if (conn?.readOnly || context.surface === 'quick' || context.session?.origin === 'quick') return toast('连接只读，无法提交', 'error')
  const preview = rt.grid.sqlPreview(changes)
  const withinTransaction = !!context.session?.transactionActive
  if (!await rt.ui.confirmBatchChanges(context, changes, preview)) return
  if (state.runtime.executing || !contextValid(context)) return rt.ui.showLocalToast('目标控制台已变化，请重新提交', 'warn')
  captureVisibleGrid()
  state.runtime.executing = true
  state.runtime.activeQuery = { sessionKey: context.sessionKey, consoleId: context.session.id, editorId: context.editor.id, tabId: context.tabId, kind: 'applyChanges' }
  if (rt.displayedResult === resultTab) rt.grid.setViewOptions({ readOnly: true })
  rt.ui.renderToolbar()
  try {
    const res = await DbHost.applyChanges({ sessionKey: context.sessionKey, changes, mode: 'stop-on-error', confirmed: true })
    if (!contextValid(context)) return
    captureVisibleGrid()
    const out = rt.grid.applyBatchResultToState(resultTab.gridSnapshot, res, changes)
    resultTab.gridSnapshot = out.snapshot
    if (rt.displayedResult === resultTab) rt.grid.restoreState(out.snapshot)
    const affected = res?.results?.filter((entry) => entry.ok).length ?? 0
    if (withinTransaction && affected) { const staged = rt.transactionWrites.get(context.session.id) || 0; rt.transactionWrites.set(context.session.id, staged < 0 ? -1 : staged + affected) }
    const transactional = state.runtime.dialects.find(driver => driver.id === conn.driver)?.capabilities?.transaction?.state === 'available'
    const label = withinTransaction ? `已写入当前事务：${affected} 项，尚未提交` : transactional ? `事务批量提交完成：${affected} 项` : `批量提交完成：${affected} 项`
    toast(out.anyFail ? transactional ? '批次已回滚，失败及未执行的修改保留在表格中' : '部分操作失败，失败及未执行的修改保留在表格中' : label, out.anyFail ? 'warn' : 'success')
  } catch (error) { toast(hostLag(error) ? '功能未就绪' : error.message, 'error') }
  finally { state.runtime.executing = false; state.runtime.activeQuery = null; refreshResultSurface(); rt.ui.renderToolbar(); rt.ui.syncDockFromGrid(); rt.ui.renderRightPanel() }
}
