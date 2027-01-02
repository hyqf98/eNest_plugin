/**
 * connections.js — 连接与控制台会话：连接操作（连接/断开/收藏/编辑/复制/测试/只读/导出/删除）、会话操作、
 * 新建会话、关闭/建立控制台连接、切换数据库、测试连接、读取驱动目录、保存会话、历史回填。
 * UI 回调（对话框/菜单/渲染）经 rt.ui 注入，本模块不 import app 层。
 */

import { rt } from '@db/runtime.js'
import { state, getConnection, saveConnection, removeConnection, duplicateConnection, createSession, setActiveSession, renameSession, togglePinSession, duplicateSession, deleteSession, saveSessionsImmediate, schedulePersistSessions } from '@db/store.js'
import { api, DbHost, Vault, hostLag, toConnectionInput, clipboardWrite } from '@db/api.js'
import { getWorkspace, removeWorkspaceTab } from '@db/workspaceState.js'
import { exportConnections, exportSessions, exportHistory } from '@db/importExport.js'
import { replaceDriverDirectory, refreshDriverPreferences, driverDescriptor } from '@db/driverDirectory.js'
import { replaceRegisteredDialects } from '@db/sql-intelligence/dialects/registry.js'
import { currentSession, currentEditor, currentConnection, currentDialect, driverReadMessage, openCurrentQuery } from './context.js'
import { captureVisibleGrid } from './results.js'
import { closeConsole, ensureConsoleConnected } from './console-session.js'
import { invalidateConnectionCompletion } from './completion-context.js'

export function setDriverDirectory(dialects, failure) {
  state.runtime.dialects = dialects
  state.runtime.driverError = failure
  replaceDriverDirectory(dialects)
  replaceRegisteredDialects(dialects)
}

export async function loadDialects() {
  const revision = ++rt.driverLoadRevision
  let dialects = []
  let failure = ''
  try {
    const list = await DbHost.dialectsList()
    if (!Array.isArray(list) || list.some(driver => typeof driver?.id !== 'string' || !driver.id || typeof driver.language !== 'string' || (driver.editor && typeof driver.editor !== 'object'))) throw new Error('无效的驱动目录')
    dialects = list
  } catch (error) {
    failure = driverReadMessage(['PERM', 'permission-denied', 'interaction-required'].includes(error?.code) || /permission denied/i.test(error?.message))
  }
  if (revision !== rt.driverLoadRevision) return false
  setDriverDirectory(dialects, failure)
  try { await refreshDriverPreferences(api?.storage) }
  catch (error) { if (revision === rt.driverLoadRevision) rt.ui.showLocalToast(error, 'warn', '读取驱动设置失败，请重试。') }
  return revision === rt.driverLoadRevision
}

export async function refreshDriverDirectory() {
  if (!await loadDialects()) return false
  updateDriverViews()
  return true
}

export function updateDriverViews() {
  for (const connection of state.connections) invalidateConnectionCompletion(connection.id, '驱动目录已更新')
  rt.editor?.setDialect(currentDialect())
  rt.ui.renderAll()
}

export function selectSession(id) {
  captureVisibleGrid()
  setActiveSession(id)
  const s = currentSession()
  if (s) state.selectedConnectionId = s.connectionId
  if (s && state.runtime.consoleSessionKeys.has(s.id)) state.runtime.sessionKeys.set(s.connectionId, state.runtime.consoleSessionKeys.get(s.id))
  openCurrentQuery()
  rt.ui.renderAll()
}

export async function newSession(connectionId) {
  captureVisibleGrid()
  if (!state.connections.length) {
    await rt.ui.openConnectionForm()
    return
  }
  const connId = connectionId || state.selectedConnectionId || state.connections[0].id
  const s = createSession({ connectionId: connId })
  if (!s) return
  s.origin = rt.workbench?.mode || 'shell'
  schedulePersistSessions()
  state.selectedConnectionId = connId
  openCurrentQuery()
  rt.ui.renderAll()
  return s
}

export async function onSessionAction(id, act) {
  if (act === 'open') {
    selectSession(id)
    return
  }
  if (act === 'rename') {
    const s = state.sessions.find((x) => x.id === id)
    const name = await rt.ui.requestDialog({ title: '会话名称', value: s?.name || '' })
    if (name) {
      renameSession(id, name)
      rt.ui.renderAll()
    }
  } else if (act === 'pin') {
    togglePinSession(id)
    rt.side.render()
  } else if (act === 'dup') {
    captureVisibleGrid(); duplicateSession(id)
    openCurrentQuery(); rt.ui.renderAll()
  } else if (act === 'export') {
    const s = state.sessions.find((x) => x.id === id)
    if (s) await exportSessions([s])
  } else if (act === 'del') {
    if (await rt.ui.requestDialog({ title: '删除控制台会话', message: '删除此会话及其查询文档？', confirm: '删除' })) {
      try { await closeConsole(state.sessions.find((session) => session.id === id)) } catch (error) { rt.ui.showLocalToast(error, 'warn', '控制台关闭失败，请重试。'); return }
      for (const tab of [...getWorkspace().tabs]) if (tab.consoleId === id) { rt.editor.releaseDocument(tab.editorId); state.results.delete(tab.editorId); removeWorkspaceTab(tab.id) }
      deleteSession(id)
      rt.workbench.activateTab(getWorkspace().activeTabId); rt.ui.renderAll()
    }
  }
}

export async function onConnectionAction(id, act) {
  captureVisibleGrid()
  state.selectedConnectionId = id
  if (act === 'connect' || act === 'open') {
    const origin = rt.workbench?.mode || 'shell'
    let s = state.sessions.find((x) => x.connectionId === id && !x.objectContext && (x.origin || 'shell') === origin)
    if (!s) { s = createSession({ connectionId: id }); if (!s) return; s.origin = origin; schedulePersistSessions() }
    else setActiveSession(s.id)
    openCurrentQuery()
    rt.ui.renderAll()
    await toggleConnect(true, s)
  } else if (['structure', 'new-table', 'import', 'compare'].includes(act)) {
    let session = state.sessions.find((item) => item.connectionId === id && !item.objectContext && (item.origin || 'shell') === (rt.workbench?.mode || 'shell'))
    if (!session) {
      session = createSession({ connectionId: id }); if (!session) return
      session.origin = rt.workbench?.mode || 'shell'; schedulePersistSessions()
    }
    setActiveSession(session.id)
    const connection = getConnection(id)
    try {
      const sessionKey = await ensureConsoleConnected({ session, connection })
      const context = {
        session, connection, sessionKey,
        editor: session.editors.find((item) => item.id === session.activeEditorId) || session.editors[0],
        generation: rt.consoleGenerations.get(session.id) || 0,
        surface: rt.workbench?.mode || 'shell'
      }
      if (act === 'structure') await rt.workbench?.navigate('structure')
      else if (act === 'new-table') await rt.workbench?.createTableDesigner(undefined, undefined, context)
      else if (act === 'import') await rt.workbench?.openImportTask(context)
      else await rt.workbench?.openComparison()
    } catch (error) {
      rt.ui.showLocalToast(error, 'warn', '操作失败，请检查连接后重试。')
    }
  } else if (act === 'disconnect') {
    try { const sessions = state.sessions.filter((item) => item.connectionId === id); if (sessions.some((session) => session.transactionActive)) throw new Error('此连接仍有事务，请先提交或回滚'); if (sessions.some((session) => state.runtime.activeQuery?.consoleId === session.id || state.runtime.activeQuery?.consoleIds?.includes(session.id))) throw new Error('此连接仍有任务，请先取消或等待完成'); for (const session of sessions) await closeConsole(session); invalidateConnectionCompletion(id, '连接已断开'); await rt.side?.invalidateConnection?.(id); rt.ui.renderAll() } catch (error) { rt.ui.showLocalToast(error, 'warn', '断开连接失败，请重试。') }
  } else if (act === 'favorite') {
    const conn = getConnection(id); if (conn) { await saveConnection({ ...conn, favorite: !conn.favorite }); rt.side.render() }
  } else if (act === 'edit') {
    await rt.ui.openConnectionForm(getConnection(id))
  } else if (act === 'dup' || act === 'copy') {
    try { await duplicateConnection(id) } catch { return }
    rt.side.render()
    rt.ui.showLocalToast('已复制连接配置', 'success')
  } else if (act === 'test') {
    await testConnectionById(id)
  } else if (act === 'readonly') {
    const c = getConnection(id)
    if (!c) return
    try { await saveConnection({ ...c, readOnly: !c.readOnly }) } catch { return }
    rt.connectionConfigRevisions.set(id, (rt.connectionConfigRevisions.get(id) || 0) + 1)
    invalidateConnectionCompletion(id, '连接配置已改变', false)
    rt.side.render()
    rt.ui.renderToolbar()
    rt.ui.showLocalToast(c.readOnly ? '已取消只读' : '已设为只读', 'success')
  } else if (act === 'export') {
    const c = getConnection(id)
    if (c) await exportConnections([c])
  } else if (act === 'del') {
    if (await rt.ui.requestDialog({ title: '删除连接', message: '删除连接配置及保存的凭据？数据库内容不会删除。', confirm: '删除' })) {
      const conn = getConnection(id)
      try { const sessions = state.sessions.filter((session) => session.connectionId === id); if (sessions.some((session) => session.transactionActive)) throw new Error('此连接仍有事务，请先提交或回滚'); for (const session of sessions) await closeConsole(session) } catch (error) { rt.ui.showLocalToast(error, 'warn', '无法关闭连接，请稍后重试。'); rt.ui.renderAll(); return }
      await rt.side?.invalidateConnection?.(id)
      invalidateConnectionCompletion(id, '连接已删除', false)
      rt.connectionConfigRevisions.delete(id)
      for (const tab of [...getWorkspace().tabs]) if (tab.connectionId === id) { if (tab.editorId) { rt.editor.releaseDocument(tab.editorId); state.results.delete(tab.editorId) }; removeWorkspaceTab(tab.id) }
      try { await removeConnection(id) } catch { rt.ui.renderAll(); return }
      if (conn?.secretRef) {
        try {
          await Vault.remove(conn.secretRef)
        } catch {
          /* host lag */
        }
      }
      await rt.workbench.activateTab(getWorkspace().activeTabId); rt.workbench.render(); rt.ui.renderAll()
    }
  }
}

export async function testConnectionById(id) {
  const conn = getConnection(id)
  if (!conn) return
  if (!driverDescriptor(conn.driver)) return rt.ui.offerDriverMarket(conn.driver)
  try {
    const res = await DbHost.test(toConnectionInput(conn))
    if (res?.ok) rt.ui.showLocalToast(`连接成功 · ${res.message || ''} ${res.version || ''}`, 'success')
    else rt.ui.showLocalToast(res, 'error', '连接失败，请检查连接配置后重试。')
  } catch (e) {
    rt.ui.showLocalToast(hostLag(e) ? '功能未就绪' : e, 'warn', '连接失败，请检查连接配置后重试。')
  }
}

export async function saveSessionNow() {
  const s = currentSession()
  const ed = currentEditor()
  if (ed) {
    ed.dirty = false
    ed.sql = rt.editor.getValue()
    ed.cursor = rt.editor.getCursor()
  }
  if (s) s.updatedAt = Date.now()
  try { await saveSessionsImmediate() } catch (error) { if (ed) ed.dirty = true; rt.ui.renderEditorTabs(); rt.ui.showLocalToast(error, 'error', '保存会话失败，请重试。'); return }
  if (ed) ed.dirty = false
  rt.ui.renderEditorTabs()
  try {
    await api?.ui?.toast?.({ message: '控制台会话已保存', type: 'success' })
  } catch {
    rt.ui.showLocalToast('会话已保存', 'success')
  }
}

export async function toggleConnect(forceOpen, sourceSession = currentSession()) {
  if (!sourceSession) { if (!currentConnection()) return rt.ui.openConnectionForm(); sourceSession = await newSession(currentConnection().id); if (!sourceSession) return }
  const conn = getConnection(sourceSession.connectionId)
  try {
    if (state.runtime.consoleSessionKeys.has(sourceSession.id) && !forceOpen) { await closeConsole(sourceSession); rt.ui.showLocalToast('已断开此控制台') }
    else if (!state.runtime.consoleSessionKeys.has(sourceSession.id) && conn && !driverDescriptor(conn.driver)) await rt.ui.offerDriverMarket(conn.driver)
    else { await ensureConsoleConnected({ session: sourceSession, connection: conn }); rt.ui.showLocalToast('连接已打开', 'success') }
  } catch (error) { rt.ui.showLocalToast(error, 'error', '操作失败，请检查连接配置后重试。') }
  rt.ui.renderToolbar(); rt.side?.render()
}

export async function switchDatabase(database, sourceSession = currentSession()) {
  const connection = getConnection(sourceSession?.connectionId)
  if (!connection) return
  captureVisibleGrid()
  let session = state.sessions.find((item) => item.connectionId === connection.id && item.database === database && item.schema === sourceSession.schema && (item.origin || 'shell') === (sourceSession.origin || 'shell') && !item.objectContext)
  if (!session) { session = createSession({ connectionId: connection.id, database, schema: sourceSession.schema }); if (!session) return; session.origin = sourceSession.origin || 'shell' }
  setActiveSession(session.id); openCurrentQuery(); rt.ui.renderAll()
  await ensureConsoleConnected({ session, connection }); rt.ui.renderToolbar()
}

export async function historyAction(id, action) {
  const item = state.queryHistory.find((entry) => entry.id === id)
  if (!item) return
  if (action === 'copy') return clipboardWrite(item.sql)
  if (action === 'export') return exportHistory([item])
  if (!getConnection(item.connectionId)) return rt.ui.showLocalToast('原连接已删除，请先选择新的连接', 'warn')
  const session = await newSession(item.connectionId)
  if (!session) return
  currentEditor().sql = item.sql; schedulePersistSessions(); rt.ui.renderAll()
}
