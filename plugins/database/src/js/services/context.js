/**
 * context.js — 工作台编排的「当前上下文」读取与小工具函数（原 main.js 顶层的纯/近纯函数）。
 * 读取 rt（runtime.js）与 store 的 state 推导当前会话/编辑器/连接/方言/结果状态与执行上下文；
 * 不碰 DOM，被 services 其余模块与 app 层共用。
 */

import { rt } from '@db/runtime.js'
import { state, activeSession, activeEditor, getConnection, getResultState } from '@db/store.js'
import { sessionKeyOf, toConnectionInput } from '@db/api.js'
import { activeWorkspaceTab, getWorkspace } from '@db/workspaceState.js'
import { completionDialect } from '@db/sql-intelligence/runtime/consoleLifecycle.js'
import { completionConsoleLifecycle } from './completion-context.js'

/** A completion request belongs to its document and console, never the selected tree row. */
export function completionScopeFor(session = currentSession(), connection = getConnection(session?.connectionId), overrides = {}) {
  const context = rt.completionContexts.get(session?.id)
  const sessionKey = state.runtime.consoleSessionKeys.get(session?.id) || ''
  return {
    connection,
    connectionId: connection?.id || '',
    consoleId: session?.id || '',
    sessionKey,
    dialect: completionDialect(connection),
    database: session?.database ?? connection?.database,
    schema: session?.schema ?? connection?.schema,
    connected: !!sessionKey && !completionConsoleLifecycle.isClosing(session?.id) && !(rt.workbench?.mode === 'quick' && session?.origin !== 'quick'),
    contextKnown: context?.contextKnown !== false,
    contextRevision: context?.sessionContextRevision || 0,
    sessionContextRevision: context?.sessionContextRevision || 0,
    configRevision: rt.connectionConfigRevisions.get(connection?.id) || 0,
    generation: rt.consoleGenerations.get(session?.id) || 0,
    documentId: session?.activeEditorId || '',
    surface: session?.origin === 'quick' ? 'quick' : rt.workbench?.mode || 'shell',
    usageBoost: state.completionUsage,
    autoAliasAfterTable: state.ui.autoAliasAfterTable !== false,
    ...overrides
  }
}

export function completionScopeFromSessionKey(sessionKey) {
  const session = state.sessions.find(item => state.runtime.consoleSessionKeys.get(item.id) === sessionKey)
  return session ? completionScopeFor(session) : { sessionKey, connected: false, contextKnown: false }
}

export function contextForTab(tab = activeWorkspaceTab()) {
  const session = tab?.consoleId ? state.sessions.find((item) => item.id === tab.consoleId) : tab ? null : currentSession()
  const doc = session?.editors.find((item) => item.id === (tab?.editorId || session.activeEditorId))
  const connection = getConnection(tab?.connectionId || session?.connectionId || state.selectedConnectionId)
  return { tabId: tab?.id, session, editor: doc, connection, sessionKey: state.runtime.consoleSessionKeys.get(session?.id) || '', surface: rt.workbench?.mode || 'shell', generation: rt.consoleGenerations.get(session?.id) || 0 }
}

export function operationContext() {
  const context = contextForTab()
  const resultState = context.editor ? getResultState(context.editor.id) : null
  return { ...context, resultState, resultTab: resultState?.tabs?.[resultState.activeTab] }
}

export function contextValid(context) { return state.sessions.includes(context.session) && (rt.consoleGenerations.get(context.session?.id) || 0) === context.generation && (!context.tabId || getWorkspace().tabs.some((tab) => tab.id === context.tabId)) }

export function snapshotHasChanges(snapshot) {
  const rows = snapshot.rowState instanceof Map ? snapshot.rowState : new Map(Object.entries(snapshot.rowState || {}).map(([key, value]) => [Number(key), value]))
  return [...rows.values()].some(row => row.status && row.status !== 'clean') || (snapshot.insertedRows || []).some(row => !rows.get(row._idx)?.committedInsert)
}

export function consoleHasLocalChanges(session) {
  return session?.editors.some(doc => state.results.get(doc.id)?.tabs.some(result => result.gridSnapshot && snapshotHasChanges(result.gridSnapshot)))
}

export function detectTableRef(sql, session, conn) {
  const bare = String(sql || '').replace(/--[^\n]*/g, '')
  const m = bare.match(/\bfrom\s+(`?[\w$]+`?(?:\s*\.\s*`?[\w$]+`?)?)/i)
  if (!m) return null
  const parts = m[1].replace(/`/g, '').split('.')
  if (parts.length === 3) return { database: parts[0], schema: parts[1], table: parts[2] }
  if (parts.length === 2) return { schema: parts[0], table: parts[1] }
  return {
    database: session?.database || conn?.database,
    schema: session?.schema,
    table: parts[0]
  }
}

export function currentSession() {
  return activeSession()
}

export function currentEditor() {
  return activeEditor()
}

export function currentConnection() {
  const s = currentSession()
  return s ? getConnection(s.connectionId) : getConnection(state.selectedConnectionId)
}

export function currentSessionKey() {
  const conn = currentConnection()
  if (!conn) return ''
  return (
    state.runtime.consoleSessionKeys.get(currentSession()?.id) ||
    `${sessionKeyOf(conn.id, currentSession()?.database || conn.database)}::console:${currentSession()?.id || 'preview'}`
  )
}

export function currentConnected() { return state.runtime.consoleSessionKeys.has(currentSession()?.id) }

export function quickDesktopPreview() { return rt.workbench?.mode === 'quick' && currentSession()?.origin !== 'quick' }

export function consoleConnectionInput(conn, session, database) {
  const input = toConnectionInput(conn, { database })
  if (session?.origin === 'quick') { input.readOnly = true; input.options.readOnly = true }
  return input
}

export function currentDialect() {
  return currentConnection() ? completionDialect(currentConnection()) : 'sql'
}

export function currentResultState() {
  const ed = currentEditor()
  return ed ? getResultState(ed.id) : null
}

export function menuItems(pairs) {
  const out = []
  for (const it of pairs) {
    if (!it || (Array.isArray(it) && !it[0])) continue
    if (it === 'sep') {
      if (!out.length || out[out.length - 1] === 'sep') continue
      out.push(it)
      continue
    }
    out.push(it)
  }
  while (out.length && out[out.length - 1] === 'sep') out.pop()
  return out
}

export function gridAvailable(action) {
  const tab = activeWorkspaceTab()
  if (!['query', 'object'].includes(tab?.kind) || !['query', 'object'].includes(rt.workbench?.page) || !rt.grid?.data) return false
  if (['selectAll', 'exportSelected'].includes(action)) return action === 'selectAll' || rt.grid.selectedRows.size > 0
  if (rt.grid.readOnly || !rt.grid.editable || state.runtime.executing) return false
  if (action === 'commit') return currentConnected() && rt.grid.hasPendingChanges()
  if (['duplicateRow', 'deleteRows', 'revertRows', 'editRows'].includes(action)) return rt.grid.selectedRows.size > 0 || !!rt.grid.cellSel
  return true
}

export function driverReadMessage(denied) {
  return denied ? '本机后端尚未运行。请重新打开插件后重试；开发环境需先构建插件后端。' : '请重新读取驱动目录；若仍失败，请检查工作台是否需要更新。'
}

export function openCurrentQuery() { const session = currentSession(), doc = currentEditor(); if (session && doc) rt.workbench?.openQuery(session, doc) }
