/**
 * pages.js — 工作台页面内容：对象条、欢迎页、文档与历史、右工具窗口入口、切换数据库、查询模板。
 * 所有函数接收 DatabaseWorkbench 实例 wb（原类方法体原样搬出，this → wb）。
 */

import { createDialog } from '@enest/plugin-kit/workbench'
import { DbHost } from '../../api.js'
import { state, getConnection } from '../../store.js'
import { activeWorkspaceTab, persistWorkspace } from '../../workspaceState.js'
import { queryTemplates } from '../../queryTemplates.js'
import { objectPolicy } from '../../databaseObjectDetails.js'
import { driverUsesSqlCompletion } from '../../driverDirectory.js'
import { driverLabel } from '../side-panel/treeModel.js'
import { objectBarMarkup, objectStateMarkup, quickSessionMarkup, welcomeMarkup, libraryMarkup, libraryRowsMarkup, databaseLoadingMarkup, databaseOptionsMarkup, queryTemplatesMarkup } from './pages-markup.js'

/** 对象 Tab 顶部一行：桌面展示数据 / 结构分段，快捷窗只允许独立会话刷新数据。
    挂在 .ide-editor-area 顶部、独立于 query-surface 和 page-host，所以数据/结构两个子视图下都可见。
    事务控件已迁到状态栏。 */
export function renderObjectBar(wb) {
  const area = wb.root.querySelector('.ide-editor-area')
  let bar = area.querySelector(':scope > .wb-object-bar')
  if (!bar) { bar = document.createElement('div'); bar.className = 'wb-object-bar'; area.prepend(bar) }
  const conn = wb.ctx.connection(), tab = activeWorkspaceTab()
  area.querySelectorAll(':scope > .wb-object-state').forEach((el) => el.remove())
  if (tab?.kind === 'object') {
    const policy = objectPolicy(tab.objectType)
    const results = state.results.get(tab.editorId), hasData = !!results?.tabs?.[results.activeTab || 0]?.result
    bar.hidden = false
    const quick = wb.mode === 'quick'
    const preview = quick && wb.ctx.session()?.origin !== 'quick'
    bar.innerHTML = objectBarMarkup({ tab, connectionName: conn?.name, loading: results?.loading, browse: policy.browse && !preview, quick })
    if (!policy.browse) return
    // 数据视图且尚无结果：对象条下方给一张空态卡（有结果时数据在底部工具窗口里）
    if (tab.view !== 'structure' && !hasData) { const empty = document.createElement('div'); empty.className = 'wb-object-state pk-empty-state'; empty.setAttribute('role', 'status'); const error = results?.error?.message || results?.error; empty.innerHTML = objectStateMarkup({ loading: results?.loading, error }); bar.after(empty) }
    bar.querySelectorAll('[data-object-view]').forEach((button) => button.onclick = () => { tab.view = button.dataset.objectView; void persistWorkspace(); wb.page = tab.view === 'structure' ? 'structure' : 'object'; wb.render() })
    bar.querySelector('[data-object-refresh]')?.addEventListener('click', () => void wb.ctx.browse({ name: tab.objectName, type: tab.objectType, origin: tab.origin, database: tab.database, schema: tab.schema }, conn, 'data', true))
    return
  }
  if (wb.mode === 'quick' && wb.ctx.session() && wb.ctx.session().origin !== 'quick') {
    // 「桌面继续」已由 Tab 条右侧的 openShell 钮承担，这里只留提示和「新建快捷查询」
    bar.hidden = false
    bar.innerHTML = quickSessionMarkup()
    bar.onclick = (event) => { if (event.target.closest('[data-action]')?.dataset.action === 'newQuick') void wb.ctx.newQuick() }
    return
  }
  bar.hidden = true; bar.innerHTML = ''
}

/** 欢迎页：无 Tab 时占满编辑区。最近连接 + 新建查询 / 新建连接 + 快捷键提示 */
export function renderEmpty(wb) {
  const hasConnections = state.connections.length > 0
  wb.emptyHasConnections = hasConnections
  const title = hasConnections ? '数据库工作台' : '暂无数据库连接'
  const description = hasConnections ? '从最近连接开始，或新建一个查询。' : '添加数据库后，可以在这里运行查询和查看结果。'
  const recent = [...state.connections].sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || (b.lastUsedAt || 0) - (a.lastUsedAt || 0) || (a.name || '').localeCompare(b.name || '')).slice(0, 6)
  wb.pageRoot.innerHTML = welcomeMarkup({ hasConnections, title, description, recent: recent.map(conn => ({ ...conn, driverLabel: driverLabel(conn.driver) })), mode: wb.mode })
  const create = wb.pageRoot.querySelector('[data-empty-new]')
  if (create) create.onclick = () => wb.newConnection()
  const query = wb.pageRoot.querySelector('[data-empty-query]')
  if (query) query.onclick = () => void wb.ctx.newQuery()
  const library = wb.pageRoot.querySelector('[data-empty-library]')
  if (library) library.onclick = () => wb.ctx.openRightTool?.('library')
  wb.pageRoot.querySelectorAll('[data-recent-connection]').forEach((button) => button.onclick = () => void wb.ctx.connectFromTree?.(button.dataset.recentConnection))
}

/** 文档与历史：住在右工具窗口里，子标签 文档 | 历史 */
export function renderLibrary(wb, kind, host = wb.pageRoot) {
  const sub = kind === 'documents' ? 'documents' : 'history'
  wb.librarySub = sub
  const documents = state.sessions.flatMap((session) => (session.editors || []).map((editor) => ({ id: editor.id, session, title: editor.title || '未命名查询', sql: editor.sql || editor.content || '', connectionId: session.connectionId })))
  const history = state.queryHistory.map((item) => ({ ...item, title: item.sql?.split('\n')[0] || '查询', date: item.ts || item.createdAt }))
  const items = sub === 'documents' ? documents : history
  const labels = sub === 'documents'
    ? { name: '查询文档', search: '搜索文档或连接' }
    : { name: '查询历史', search: '搜索查询或连接' }
  const sections = [['documents', '文档', documents.length], ['history', '历史', history.length]]
  host.innerHTML = libraryMarkup({ sections, sub, labels })
  const switchTab = (next) => {
    if (sub === next) return
    wb.renderLibrary(next, host)
    host.querySelector('[aria-selected=true][data-library-tab]')?.focus({ preventScroll: true })
  }
  host.querySelectorAll('[data-library-tab]').forEach((button) => button.onclick = () => switchTab(button.dataset.libraryTab))
  host.querySelector('.wb-library-tabs').onkeydown = (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    switchTab(event.key === 'Home' ? 'documents' : event.key === 'End' ? 'history' : sub === 'documents' ? 'history' : 'documents')
  }
  const results = host.querySelector('.wb-library')
  const render = (query = '') => {
    const filtered = items.filter((item) => `${item.title} ${item.sql} ${getConnection(item.connectionId)?.name || ''}`.toLowerCase().includes(query.toLowerCase()))
    results.innerHTML = libraryRowsMarkup({ filtered: filtered.map(item => ({ ...item, connectionName: getConnection(item.connectionId)?.name || '连接已删除', dateLabel: item.date ? new Date(item.date).toLocaleString() : '' })), hasItems: !!items.length, labels })
    results.querySelectorAll('[data-open-document]').forEach((button) => button.onclick = async () => {
      const item = items.find((entry) => entry.id === button.dataset.openDocument)
      if (sub === 'documents') await wb.ctx.openDocument?.(item.session.id, item.id)
      else await wb.ctx.historyAction?.(item.id, 'insert')
    })
  }
  render(); host.querySelector('.wb-search').oninput = (event) => render(event.target.value.trim())
}

/** 右工具窗口的内容入口：library（文档与历史）/ resources（资源中心） */
export function renderRightTool(wb, tool, body) {
  if (tool === 'library') { wb.renderLibrary(wb.librarySub || 'documents', body); return }
  if (tool === 'resources') { wb.renderResources(body); return }
}

export async function chooseDatabase(wb) {
  const sourceSession = wb.ctx.session(), sourceKey = wb.ctx.sessionKey()
  const modal = createDialog({ title: '切换数据库', content: databaseLoadingMarkup() })
  try {
    const databases = await DbHost.schema.databases({ sessionKey: sourceKey })
    modal.body.innerHTML = databaseOptionsMarkup(databases)
    modal.body.querySelectorAll('[data-db]').forEach((button) => button.onclick = async () => { try { await wb.ctx.switchDatabase(button.dataset.db, sourceSession); modal.close(); wb.update() } catch (error) { wb.ctx.message(error.message, 'error') } })
  } catch (error) { modal.body.textContent = error.message }
}

export function openTemplates(wb) {
  const connection = wb.ctx.connection(); if (!connection) return wb.ctx.message('请先选择数据库连接', 'warn')
  if (driverUsesSqlCompletion(connection.driver)) return wb.ctx.editor().showTemplates()
  const templates = queryTemplates(connection.driver, connection)
  const modal = createDialog({ title: `${connection.driver} 查询模板`, content: queryTemplatesMarkup(templates) })
  modal.body.querySelectorAll('[data-template]').forEach((button) => button.onclick = async () => { await wb.ctx.newQuery(); wb.ctx.editor().setValue(templates[Number(button.dataset.template)].text); modal.close(); wb.navigate('query') })
}
