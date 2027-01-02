/**
 * handlers.js — 菜单与用户操作入口：Tab 条 ⋯ 菜单、树节点/Tab 右键菜单、驱动市场/设置/扩展视图、
 * 查询文档的新建/打开/激活/历史回填与网格动作分发；对话框的内容和事件由 dialogs.js 管理。
 * 跨文件的 UI 回调经 rt.ui 注入（由 app/boot.js 启动时填充），避免模块间循环 import。
 */

import { rt } from '@db/runtime.js'
import { LIMITS } from '@db/constants.js'
import { state, createSession, createEditorTab, setActiveSession, schedulePersistSessions, activeEditor, getConnection } from '@db/store.js'
import { getWorkspace, activeWorkspaceTab, persistWorkspace } from '@db/workspaceState.js'
import { api, DbHost, clipboardWrite, sessionKeyOf } from '@db/api.js'
import { openCtxMenu } from '@db/ctxMenu.js'
import { objectPolicy } from '@db/databaseObjectDetails.js'
import { qualifiedName, objectQuery } from '@db/queryTemplates.js'
import { driverDescriptor, loadDriverPreferences, saveDriverPreferences } from '@db/driverDirectory.js'
import { hasDriverSettings, importLegacyRedisConnection, openDriverMarket, openDriverSettings, openDriverSettingsPage, openExtensionView, selectDriverSetting } from '@enest/workbench-market'
import { currentSession, currentEditor, currentConnection, quickDesktopPreview, menuItems, openCurrentQuery, gridAvailable, driverReadMessage } from '@db/services/context.js'
import { captureVisibleGrid, openTableData } from '@db/services/results.js'
import { execute, commitChanges } from '@db/services/execute.js'
import { newSession, saveSessionNow, refreshDriverDirectory, setDriverDirectory, updateDriverViews } from '@db/services/connections.js'
import { ensureConsoleConnected } from '@db/services/console-session.js'
import { driverLabel } from '@db/components/side-panel/treeModel.js'
import { openAssistantWithContext } from '@db/ai/launcher.mjs'

async function ensureObjectTaskContext(node, connection) {
  const origin = rt.workbench?.mode === 'quick' ? 'quick' : 'shell'
  const matchesOrigin = (item) => (item.origin || 'shell') === origin
  let session = state.sessions.find((item) => item.connectionId === connection.id && matchesOrigin(item) && state.runtime.consoleSessionKeys.has(item.id))
    || state.sessions.find((item) => item.connectionId === connection.id && matchesOrigin(item))
  if (!session) {
    session = createSession({
      connectionId: connection.id,
      database: node.database || connection.database,
      schema: node.schema || connection.schema,
    })
    if (!session) throw new Error('控制台数量已达上限，请关闭不再使用的控制台')
    session.origin = origin
  }
  setActiveSession(session.id)
  state.selectedConnectionId = connection.id
  const editor = session.editors.find((item) => item.id === session.activeEditorId) || session.editors[0]
  const sessionKey = await ensureConsoleConnected({ session, connection })
  return {
    session,
    editor,
    connection,
    sessionKey,
    generation: rt.consoleGenerations.get(session.id) || 0,
    surface: session.origin === 'quick' ? 'quick' : rt.workbench?.mode || 'shell',
  }
}

/** Tab 条 ⋯：次要操作（执行 / 连接 / 事务 / 工具窗口已归位到主操作钮、状态栏、右竖条） */
export function openChromeMenu(ev) {
  if (!['query', 'object'].includes(activeWorkspaceTab()?.kind)) {
    openCtxMenu(ev, [['console', '查询控制台'], ['new-connection', '新建连接'], ['driver-market', '驱动市场'], ['new-query', '新建查询'], 'sep', ['ai', 'AI 助手'], ['resources', '资源中心'], ['library', '文档与历史'], ['changes', '待提交变更'], ['ddl', 'DDL 预览'], ['docs', '代码提示'], 'sep', ['settings', '设置与快捷键']], (action) => {
      if (action === 'new-connection') void rt.ui.openConnectionForm()
      else if (action === 'driver-market') void showDriverMarket()
      else if (action === 'new-query') void newQueryDocument()
      else if (action === 'resources') void rt.workbench.navigate('resources')
      else if (action === 'library') void rt.workbench.navigate('history')
      else if (action === 'ai') void rt.workbench.navigate('assistant')
      else if (['changes', 'ddl', 'docs'].includes(action)) rt.ui.openRightTool(action)
      else void rt.workbench.navigate(action)
    })
    return
  }
  const conn = currentConnection()
  const descriptor = driverDescriptor(conn?.driver)
  const dirty = !!(rt.grid && rt.grid.pendingChanges().length)
  const items = menuItems([
    ['save', '保存会话'],
    ['format', '注释'],
    ['complete', '代码提示'],
    'sep',
    ['ai', 'AI 助手'],
    ['resources', '资源中心'],
    ['changes', dirty ? `待提交变更（${rt.grid.pendingChanges().length}）` : '待提交变更'],
    ['ddl', 'DDL 预览'],
    ['docs', '代码提示'],
    'sep',
    hasDriverSettings(descriptor) ? ['driver-settings', `${descriptor.label} 驱动设置`] : null,
    ...(descriptor?.views || []).filter(view => view.type === 'view').map(view => [`driver-view:${view.id}`, view.title]),
    ['import', '导入表格'],
    ['export', '导出结果'],
    dirty && conn && !conn.readOnly ? ['commit', '提交变更'] : null,
    dirty ? ['revert', '放弃变更'] : null,
    'sep',
    !currentSession() ? ['new-session', '新建会话'] : null,
    ['explain', '执行计划']
  ])
  openCtxMenu(ev, items, (k) => {
    if (k === 'new-session') void newSession()
    else if (k === 'resources') void rt.workbench.navigate('resources')
    else if (k === 'ai') void rt.workbench.navigate('assistant')
    else if (['changes', 'ddl', 'docs'].includes(k)) rt.ui.openRightTool(k)
    else if (k === 'driver-settings') void showDriverSettings(conn?.driver)
    else if (k.startsWith('driver-view:')) void showDriverView(k.slice('driver-view:'.length))
    else if (k === 'save') void saveSessionNow()
    else if (k === 'explain') void execute({ mode: 'current', explain: true })
    else if (k === 'format') rt.editor?.toggleComment()
    else if (k === 'complete') rt.editor?.triggerCompletion(true)
    else if (k === 'import') rt.ui.openImportWizard()
    else if (k === 'export') rt.ui.openExportMenu()
    else if (k === 'commit') void commitChanges()
    else if (k === 'revert') {
      rt.grid.revertAll()
      rt.ui.syncDockFromGrid()
      rt.ui.renderRightPanel()
    }
  })
}

export async function treeContext(node, conn, ev) {
  const table = node.name || node.label
  const policy = objectPolicy(node.type)
  const isObject = ['table', 'view', 'materialized_view', 'measurement', 'collection', 'supertable', 'key', 'other'].includes(policy.type)
  const designCapability = state.runtime.dialects.find((driver) => driver.id === conn?.driver)?.capabilities?.tableDesign
  const designAvailable = !!policy.design && designCapability?.state === 'available' && conn
  const items = isObject
    ? [
        ['data', '打开数据', { icon: 'table' }],
        ['structure', '查看结构', { icon: 'layers' }],
        designAvailable ? ['design', '设计表', { icon: 'edit' }] : null,
        ['select', '生成读取语句', { icon: 'documents' }],
        ['count', '生成计数语句', { icon: 'documents' }],
        conn && !conn.readOnly ? ['import', '导入到此对象', { icon: 'documents' }] : null,
        ['sync', '同步此表到其他库', { icon: 'swap' }],
        ['compare', '比较对象数据', { icon: 'compare' }],
        'sep',
        ['ai-compose', '发送对象到助手', { icon: 'sparkles' }],
        ['ai-explain', '让助手分析对象', { icon: 'sparkles' }],
        'sep',
        ['copy', '复制名称', { icon: 'copy' }],
        ['copy-qualified', '复制完整名称', { icon: 'copy' }],
        ['ddl', '查看 DDL', { icon: 'documents' }],
        ['refresh', '刷新', { icon: 'refresh' }],
        ...(!conn?.readOnly ? ['sep', ['drop', '删除对象', { icon: 'trash', danger: true }]] : [])
      ].filter((item) => item !== null)
    : policy.special ? [
        ['ddl', `查看${policy.label}定义`, { icon: 'documents' }],
        ['copy', '复制名称', { icon: 'copy' }],
        ['copy-qualified', '复制完整名称', { icon: 'copy' }],
        'sep', ['refresh', '刷新', { icon: 'refresh' }]
      ] : [
        ['refresh', '刷新', { icon: 'refresh' }],
        ['copy', '复制名称', { icon: 'copy' }],
        // 库、模式这类容器节点也能删：单独走一条，避免和表视图的 DROP 混在一起
        ...(node.type === 'database' && !conn?.readOnly ? ['sep', ['drop', '删除数据库', { icon: 'trash', danger: true }]] : [])
      ]
  openCtxMenu(ev, items, async (k) => {
    if (k === 'data') await openTableData(node, conn)
    else if (k === 'structure') await openTableData(node, conn, 'structure')
    else if (k === 'design') {
      const context = await ensureObjectTaskContext(node, conn)
      const target = { database: node.database || context.session.database || conn.database, schema: node.schema || context.session.schema, table }
      const detail = await rt.side.describeForResult(conn, target, rt.workbench?.mode || 'shell')
      rt.workbench.createTableDesigner(table, detail, context)
    } else if (k === 'import') {
      const context = await ensureObjectTaskContext(node, conn)
      rt.workbench.openImportTask({ ...context, resultTab: { tableRef: { database: node.database || context.session.database, schema: node.schema || context.session.schema, table } } })
    } else if (k === 'sync') {
      rt.workbench.openSync({ connectionId: conn.id, table })
    } else if (k === 'compare') {
      await openTableData(node, conn)
      rt.workbench.openComparison()
    } else if (k === 'ai-compose' || k === 'ai-explain') {
      const target = { name: table, type: policy.type, database: node.database || conn.database, schema: node.schema || conn.schema }
      const detail = await rt.side.describeForResult(conn, target, rt.workbench?.mode || 'shell')
      await openAssistantWithContext({
        kind: 'object',
        connectionId: conn.id,
        prompt: k === 'ai-explain' ? `请分析 ${table} 的结构、键和可能的使用注意事项。` : `我选中了对象 ${table}，请结合它回答。`,
        payload: {
          object: target,
          columns: detail?.columns || [],
          indexes: detail?.indexes || [],
          relations: detail?.foreignKeys || detail?.relations || [],
        },
      }, { mode: k === 'ai-explain' ? 'send' : 'compose' })
    }
    else if (k === 'select' || k === 'count') {
      captureVisibleGrid()
      const session = createSession({ connectionId: conn.id, database: node.database || conn.database, schema: node.schema })
      if (!session) return
      session.origin = node.origin || rt.workbench.mode
      const ed = activeEditor(); ed.sql = objectQuery(conn.driver, { database: node.database || conn.database, schema: node.schema, table }, k === 'count')
      schedulePersistSessions(); openCurrentQuery(); rt.ui.renderAll()
    } else if (k === 'copy') {
      await clipboardWrite(table)
      rt.ui.showLocalToast('已复制名称', 'success')
    } else if (k === 'copy-qualified') {
      await clipboardWrite(qualifiedName(conn.driver, { database: node.database || conn.database, schema: node.schema, table }))
      rt.ui.showLocalToast('已复制完整名称', 'success')
    } else if (k === 'drop') {
      await dropDatabaseObject(node, conn)
    } else if (k === 'ddl') {
      // IDEA 语义：查看 DDL 直接在右工具窗口里显示（按需读取），不开结构页
      await rt.ui.openDdlTool(node, conn)
    } else if (k === 'refresh') await rt.side.refreshTree(conn)
  })
}

export function editorTabContext(editorId, ev, consoleId) {
  const sess = consoleId ? state.sessions.find((item) => item.id === consoleId) : currentSession()
  if (!sess) return
  openCtxMenu(
    ev,
    [
      ['close-others', '关闭其它'],
      ['rename', '重命名'],
      ['dup', '复制 Tab'],
      'sep',
      ['close', '关闭', { danger: true }]
    ],
    async (k) => {
      if (k === 'close-others') {
        for (const tab of [...getWorkspace().tabs]) if (tab.consoleId === sess.id && tab.editorId !== editorId) await rt.workbench.closeTab(tab.id)
      } else if (k === 'rename') {
        const ed = sess.editors.find((x) => x.id === editorId)
        const name = await rt.ui.requestDialog({ title: '查询文档名称', value: ed?.title || '' })
        if (name && ed) {
          ed.title = name.trim() || ed.title
          ed.dirty = true; schedulePersistSessions()
          rt.ui.renderEditorTabs(); persistWorkspace()
        }
      } else if (k === 'dup') {
        const ed = sess.editors.find((x) => x.id === editorId)
        if (ed) { captureVisibleGrid(); setActiveSession(sess.id); createEditorTab(sess, `${ed.title.replace(/\.sql$/i, '')}-副本.sql`, ed.sql); openCurrentQuery() }
        rt.ui.renderAll()
      } else if (k === 'close') {
        const tab = getWorkspace().tabs.find((item) => item.editorId === editorId)
        if (tab) await rt.workbench.closeTab(tab.id)
      }
    }
  )
}

export function insertHistory(id) {
  const h = state.queryHistory.find((x) => x.id === id)
  const ed = currentEditor()
  if (!h || !ed) return
  if (!rt.editor) return
  rt.editor.insertText(h.sql)
  rt.ui.showLocalToast('已插入历史 SQL')
}

export function gridAction(action) {
  if (!gridAvailable(action)) return false
  if (action === 'commit') return commitChanges()
  if (action === 'exportSelected') return rt.ui.openExportMenu('selected')
  const method = { selectAll: 'selectAllVisible', insertRow: 'insertRow', duplicateRow: 'duplicateSelectedRows', deleteRows: 'markDeleteSelected', revertRows: 'revertSelectedRows', editRows: 'openBulkEdit', paste: 'openPasteDialog' }[action]
  if (!method || typeof rt.grid[method] !== 'function') return false
  rt.grid[method](); rt.ui.syncDockFromGrid(); rt.ui.renderRightPanel(); return true
}

export async function newQueryDocument() {
  if (!state.connections.length && rt.workbench?.mode === 'quick') {
    return rt.workbench.openShellAnd(null, newQueryDocument)
  }
  captureVisibleGrid()
  const session = currentSession()
  if (session && !quickDesktopPreview()) {
    if (!createEditorTab(session)) return
  } else if (!state.connections.length && rt.workbench?.mode === 'shell') {
    // 无连接时也允许从工作入口写离线草稿，执行前仍需选择并验证真实连接。
    if (!createSession({ name: '离线查询' })) return
  } else {
    await newSession(currentConnection()?.id)
    return
  }
  openCurrentQuery()
  rt.ui.renderAll()
}

export function openDocument(sessionId, editorId) {
  captureVisibleGrid()
  const session = state.sessions.find((item) => item.id === sessionId)
  const document = session?.editors.find((item) => item.id === editorId)
  if (!document) return
  setActiveSession(session.id); session.activeEditorId = document.id
  rt.workbench.openQuery(session, document); rt.ui.renderAll()
}

/**
 * 打开方式：把 .sql / .csv 文件读成文本放进一个 SQL 标签。
 * 文件内容必须经宿主签发的只读句柄读取（路径字符串不能当授权）；超出编辑器上限的部分由 createEditorTab 截断。
 */
export async function openSqlFile(handle) {
  let text
  try {
    text = await api.localFiles.read({ handleId: handle.id, encoding: 'text' })
  } catch (error) {
    rt.ui.showLocalToast(error, 'error', '无法读取文件，请重新选择。')
    return
  }
  // 新建控制台时 createSession 自带一个空白标签，直接复用它，避免多出一个空标签
  let session = currentSession(), document = null
  if (session) {
    document = session.editors.find((item) => !item.dirty && !item.sql.trim())
    document = document || createEditorTab(session, handle.name)
  } else {
    session = createSession()
    document = session && (session.editors[0] || createEditorTab(session, handle.name))
  }
  if (!session || !document) return
  document.title = handle.name || document.title
  document.sql = String(text ?? '').slice(0, LIMITS.sqlBytes)
  document.cursor = { line: 0, ch: 0 }
  schedulePersistSessions()
  openDocument(session.id, document.id)
}

export function activateTabContext(tab) {
  captureVisibleGrid()
  if (tab?.consoleId) {
    const session = state.sessions.find((item) => item.id === tab.consoleId)
    if (session) {
      if (state.activeSessionId !== session.id) setActiveSession(session.id)
      state.selectedConnectionId = session.connectionId
      if (tab.editorId) session.activeEditorId = tab.editorId
    }
  }
  rt.ui.renderEditorValue(); rt.ui.renderResultTabs(); rt.ui.renderToolbar(); rt.ui.renderRightPanel(); rt.side?.render()
}

export async function showDriverMarket(onClose) {
  try {
    await rt.workbench.openShellAnd(null, async () => {
      const market = await openDriverMarket({ target: 'database', call: extensionCall, hasSettings: id => hasDriverSettings(driverDescriptor(id)), onSettings: showDriverSettings, onReadStatus: syncDriverReadStatus, onChange: async () => {
        if (await refreshDriverDirectory()) rt.workbench.renderDriverSettings()
      } })
      if (onClose) market.dialog.addEventListener('close', () => { void onClose().catch(error => rt.ui.showLocalToast(error, 'warn', '驱动市场关闭后未能刷新，请重试。')) }, { once: true })
    })
  } catch (error) { rt.ui.showLocalToast(error, 'warn', '无法打开驱动市场，请重试。') }
}

export async function offerDriverMarket(driver, onClose) {
  const detail = driver ? `驱动 ${driverLabel(driver)} 尚未安装、启用或授权。现有连接与查询草稿不会被删除。` : (state.runtime.driverError || '还没有可用的数据库驱动。')
  if (await rt.ui.requestDialog({ title: '需要数据库驱动', message: `${detail} 要打开驱动市场吗？`, confirm: '打开驱动市场' })) await showDriverMarket(onClose)
}

export async function showDriverSettings(id, viewId) {
  const driver = driverDescriptor(id)
  if (!hasDriverSettings(driver)) return
  const fields = driver.settings || []
  const isCurrent = () => driverDescriptor(id) === driver
  const assertCurrent = () => { if (!isCurrent()) throw new Error('驱动目录已改变，请重新打开设置') }
  const load = () => loadDriverPreferences(api?.storage, driver)
  const save = next => saveDriverPreferences(api?.storage, driver, next)
  try {
    await rt.workbench.openShellAnd(null, async () => {
      assertCurrent()
      const entry = await selectDriverSetting(driver, viewId)
      if (!entry) return
      assertCurrent()
      const { view } = entry
      if (view) await openDriverSettingsPage({ call: extensionCall, extensionId: id, view, fields, load, save, isCurrent })
      else await openDriverSettings({ title: `${driver.label} 驱动设置`, fields, values: await load(), onSave: save })
    })
  } catch (error) { rt.ui.showLocalToast(error, 'warn', '无法打开驱动设置，请重试。') }
}

export async function showDriverView(viewId) {
  const connection = currentConnection(), session = currentSession(), descriptor = driverDescriptor(connection?.driver)
  const view = descriptor?.views?.find(item => item.id === viewId && item.type === 'view')
  if (!view || !session) return
  try {
    await rt.workbench.openShellAnd(null, async () => {
      if (currentSession() !== session || getConnection(connection.id) !== connection) throw new Error('控制台上下文已改变，请重试')
      const sessionKey = await ensureConsoleConnected({ session, connection })
      await openExtensionView({ call: extensionCall, extensionId: descriptor.id, viewId, title: view.title, invoke: (operation, input, { token, signal }) => {
        if (signal.aborted || state.runtime.consoleSessionKeys.get(session.id) !== sessionKey) throw new Error('数据库会话已断开，请重新打开页面')
        return DbHost.workbench('driver.view', { sessionKey, viewToken: token, operation, input })
      } })
    })
  } catch (error) { rt.ui.showLocalToast(error, 'warn', '无法打开驱动页面，请重试。') }
}

export function extensionCall(method, args, options) {
  if (typeof api?.backend?.call !== 'function') throw new Error('当前宿主不支持驱动扩展')
  return api.backend.call(method, args, options)
}

export async function syncDriverReadStatus(issue) {
  if (issue) {
    ++rt.driverLoadRevision
    const failure = driverReadMessage(issue.denied)
    if (state.runtime.driverError === failure && !state.runtime.dialects.length) return
    setDriverDirectory([], failure)
    updateDriverViews()
  } else if (!state.runtime.driverError || !await refreshDriverDirectory()) return
  rt.workbench.renderDriverSettings()
}

export async function importRedisConnection() {
  try {
    const record = await importLegacyRedisConnection()
    if (record) await rt.ui.openConnectionForm(null, record)
  } catch (error) { rt.ui.showLocalToast(error, 'warn', '导入连接失败，请重新选择文件。') }
}

/**
 * 删除数据库对象：表 / 视图 / 库都走这里。
 *
 * 删除不可撤销，所以先弹确认框写清对象全名；只读连接直接拒绝。
 * 库用 DROP DATABASE，表和视图用各自的关键字，其余类型不提供删除。
 */
export async function dropDatabaseObject(node, conn) {
  if (!conn || !node) return
  if (conn.readOnly) { rt.ui.showLocalToast('只读连接不能删除对象', 'warn'); return }
  const type = String(node.type || '').toLowerCase()
  const isDatabase = type === 'database'
  const keyword = isDatabase ? 'DATABASE'
    : type === 'view' || type === 'materialized_view' ? 'VIEW'
      : ['table', 'collection', 'measurement', 'supertable'].includes(type) ? 'TABLE' : ''
  if (!keyword) { rt.ui.showLocalToast('这种对象不支持删除', 'warn'); return }
  const name = isDatabase
    ? qualifiedName(conn.driver, { database: node.name, table: '' }).replace(/\.$/, '')
    : qualifiedName(conn.driver, { database: node.database || conn.database, schema: node.schema, table: node.name })
  const label = isDatabase ? '数据库' : keyword === 'VIEW' ? '视图' : '表'
  const confirmed = await rt.ui.requestDialog({
    title: `删除${label} ${node.name}？`,
    message: `将执行 DROP ${keyword}，数据无法恢复。${isDatabase ? '库里的所有表会一起删除。' : ''}`,
    confirm: `删除${label}`,
  })
  if (!confirmed) return
  // 直接按目标库构造会话键：删除是一次性操作，不需要在侧栏留下一个空控制台
  const sessionKey = sessionKeyOf(conn.id, isDatabase ? undefined : node.database || conn.database)
  try {
    await DbHost.execute({ sessionKey, sql: `DROP ${keyword} ${name}` })
    rt.ui.showLocalToast(`已删除${label} ${node.name}`, 'success')
    await rt.side.refreshTree(conn)
  } catch (error) {
    rt.ui.showLocalToast(error?.message || String(error), 'error')
  }
}
