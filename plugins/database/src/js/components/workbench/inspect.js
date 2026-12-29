import { showLoading } from '@db/loading.js'
/**
 * inspect.js — 结构与观测页面：资源中心（KPI / 表格 / 自动刷新）、结构页（对象列表 / 键扫描 / 定义 / 表设计）、数据与结构比较。
 * 所有函数接收 DatabaseWorkbench 实例 wb（原类方法体原样搬出，this → wb）。
 */

import { DbHost, saveTextFile, clipboardWrite } from '../../api.js'
import { openCtxMenu } from '../../ctxMenu.js'
import { rt } from '../../runtime.js'
import { qualifiedName, objectQuery } from '../../queryTemplates.js'
import { INSPECT_TABS } from '../../constants.js'
import { state, getConnection, setUiPref } from '../../store.js'
import { hasExtendedDetails, objectPolicy, readDatabaseObject, renderDatabaseObjectDetails, serializeMetadata } from '../../databaseObjectDetails.js'
import { activeWorkspaceTab } from '../../workspaceState.js'
import { driverDescriptor } from '../../driverDirectory.js'
import { openTableDesignTask } from './task-pages.js'
import { openAssistantWithContext } from '../../ai/launcher.mjs'
import { inspectTableHtml } from './shared.js'
import { perfPanelMarkup, seriesFor, recordSample, bindRangeCursor } from '../perf-panel/perf-panel.js'
import { resourcesMarkup, observationMarkup, observeEmptyMarkup, objectStructureMarkup, structureMarkup, structureObjectsMarkup, keyScannerMarkup, scannedKeysMarkup, definitionLoadingMarkup, definitionConnectMarkup, extendedDefinitionMarkup, keyDefinitionMarkup, tableDefinitionMarkup, definitionTagsMarkup } from './inspection-markup.js'

export { openComparison, renderComparison } from './comparison-page.js'

/** 资源中心（右侧性能浮层）的采样节奏：面板开着且没切到后台时每 5 秒读一次 */
export function scheduleRefresh(wb) {
  clearTimeout(wb.refreshTimer)
  const panelOpen = isPerfPanelOpen()
  if (panelOpen && !document.hidden && state.ui.resourceAutoRefresh) wb.refreshTimer = setTimeout(async () => {
    if (isPerfPanelOpen()) await renderPerfPanel(wb)
    wb.scheduleRefresh()
  }, 5000)
}

function isPerfPanelOpen() { return !!state.ui.rightOpen && rt.rightMode === 'resources' }

/** 当前性能浮层应该跟着哪个连接：活动 Tab 的连接 > 当前控制台的连接 > 左侧选中的连接 */
export function perfTarget(wb) {
  const tab = activeWorkspaceTab()
  const context = wb.ctx.contextForTab?.(tab)
  const connection = context?.connection || wb.ctx.connection() || getConnection(state.selectedConnectionId)
  return { tab, context, connection, sessionKey: context?.sessionKey || '' }
}

/**
 * 右侧性能浮层的唯一渲染入口：面板已关就不画。
 * 一屏组合：6 个分类一次全部采样（同一会话一次只接一个操作，所以串行发），每个分类一个分区。
 * 每次结果都记进采样历史，再由历史画折线卡；换连接会自动落到那条连接自己的历史上。
 */
export const PERF_KINDS = Object.keys(INSPECT_TABS)

export async function renderPerfPanel(wb, { reuse = false } = {}) {
  if (!isPerfPanelOpen()) return
  const host = document.getElementById('ide-right-body')
  if (!host) return
  const { tab, context, connection, sessionKey } = perfTarget(wb)
  const previous = wb.perfSource
  const sameSource = previous && previous.connectionId === connection?.id && previous.tabId === tab?.id
    && previous.sessionKey === sessionKey && host.querySelector('[data-perf-panel]')
  // 表格选中、工具栏更新也会触发工作台重绘。只有切换来源或定时采样才读取数据库。
  if (reuse && sameSource) return
  const ticket = wb.resourceTicket = (wb.resourceTicket || 0) + 1
  wb.perfSource = { connectionId: connection?.id, tabId: tab?.id, sessionKey }
  const current = () => ticket === wb.resourceTicket && host.isConnected && isPerfPanelOpen()
  const paint = (extra = {}) => {
    if (!current()) return
    const scroll = sameSource ? host.scrollTop : 0
    const expanded = new Set(Array.from(host.querySelectorAll('.perf-detail[open]'), el => el.closest('[data-perf-kind]').dataset.perfKind))
    const focused = host.contains(document.activeElement) ? document.activeElement : null
    const focusedKind = focused?.closest('[data-perf-kind]')?.dataset.perfKind
    host.innerHTML = perfPanelMarkup({ connectionName: connection?.name, chart: wb.perfChart, auto: !!state.ui.resourceAutoRefresh, ...extra })
    bindPerfPanel(wb, host, { context })
    bindRangeCursor(host)
    for (const section of host.querySelectorAll('[data-perf-kind]')) {
      const detail = section.querySelector('.perf-detail')
      if (!detail) continue
      detail.open = expanded.has(section.dataset.perfKind)
      if (section.dataset.perfKind === focusedKind) detail.querySelector('summary')?.focus({ preventScroll: true })
    }
    if (focused?.matches('[data-perf-auto]')) host.querySelector('[data-perf-auto]')?.focus({ preventScroll: true })
    if (focused?.matches('[data-perf-close]')) host.querySelector('[data-perf-close]')?.focus({ preventScroll: true })
    if (focused?.matches('[data-perf-mode]')) host.querySelector('[data-perf-mode][aria-pressed=true]')?.focus({ preventScroll: true })
    host.scrollTop = scroll
  }
  const snapshot = () => PERF_KINDS.map((kind) => {
    const series = sessionKey ? seriesFor(connection?.id, kind) : null
    return { kind, series: series?.samples.length ? series : null, state: series?.samples.length ? 'available' : sessionKey ? 'loading' : 'idle' }
  })
  // 先用已有历史把画面撑起来（不闪空态），再去取新采样
  if (!sameSource) paint({ sections: snapshot(), canConnect: !!context?.session && !!context?.connection })
  if (!sessionKey) return
  try {
    const results = await serializeMetadata(sessionKey, async () => {
      const out = new Map()
      for (const kind of PERF_KINDS) {
        if (!current()) break
        try { out.set(kind, await DbHost.inspect({ sessionKey, kind })) }
        catch (error) { out.set(kind, { state: 'error', reason: error.message, columns: [], rows: [] }) }
      }
      return out
    })
    if (!current()) return
    const sections = PERF_KINDS.map((kind) => {
      const result = results.get(kind)
      const previous = seriesFor(connection?.id, kind)
      if (result?.state !== 'available') return { kind, series: previous.samples.length ? previous : null, state: result?.state || 'error', reason: result?.reason }
      const series = recordSample(connection?.id, kind, result.columns, result.rows)
      return { kind, series, state: 'available', tableHtml: inspectTableHtml(result.columns, result.rows) }
    })
    paint({ sections, canConnect: false })
  } catch (error) {
    if (ticket === wb.resourceTicket && host.isConnected) paint({ sections: snapshot().map((s) => ({ ...s, state: 'error', reason: error.message, series: null })), canConnect: false })
  }
}

function bindPerfPanel(wb, host, { context }) {
  const modes = host.querySelectorAll('[data-perf-mode]')
  for (const button of modes) button.addEventListener('click', () => {
    wb.perfChart = button.dataset.perfMode
    host.querySelector('[data-perf-panel]').dataset.chart = wb.perfChart
    for (const item of modes) item.setAttribute('aria-pressed', String(item === button))
  })
  host.querySelector('[data-perf-close]')?.addEventListener('click', () => rt.ui.closeRightTool?.())
  host.querySelector('[data-perf-auto]')?.addEventListener('change', (event) => { setUiPref('resourceAutoRefresh', event.target.checked); wb.scheduleRefresh() })
  host.querySelectorAll('[data-observe-connect]').forEach((button) => button.addEventListener('click', async () => {
    if (!context?.session || !context?.connection) { wb.navigate('connections'); return }
    try { await wb.ctx.ensureConnected(context); await renderPerfPanel(wb) } catch (error) { wb.ctx.message(error.message, 'error') }
  }))
}

/** 连接 / 库 / Tab 变了：清掉旧请求的票据，按新连接立刻重画一次（历史按连接分开存，不用清） */
export function refreshPerfPanel(wb) {
  void renderPerfPanel(wb, { reuse: true })
}

export function observeEmptyCard(wb, title, desc, actions = []) {
  return observeEmptyMarkup(title, desc, actions)
}

function bindObjectButtons(wb, container) {
  container.querySelectorAll('[data-object]').forEach((button) => {
    const openMenu = (event) => {
      event.preventDefault(); event.stopPropagation()
      const source = event.currentTarget
      const rect = source.getBoundingClientRect()
      const menuEvent = event.type === 'keydown'
        ? { target: source, clientX: rect.left + 20, clientY: rect.top + Math.min(28, rect.height) }
        : event
      const name = source.dataset.object
      openCtxMenu(menuEvent, [['open', '查看结构'], ['ai', '发送对象到助手']], async (action) => {
        if (action === 'open') {
          await wb.showDefinition(name)
          return
        }
        const connection = wb.ctx.connection()
        if (!connection) throw new Error('请先选择数据库连接')
        const target = { name, type: 'table', database: wb.ctx.session()?.database, schema: wb.ctx.session()?.schema }
        const detail = await rt.side.describeForResult(connection, target, wb.mode || 'shell')
        await openAssistantWithContext({
          kind: 'object', connectionId: connection.id, prompt: `请分析对象 ${name} 的结构。`,
          payload: { object: target, columns: detail?.columns || [], indexes: detail?.indexes || [], relations: detail?.foreignKeys || detail?.relations || [] },
        }, { mode: 'compose' })
      })
    }
    button.onclick = () => void wb.showDefinition(button.dataset.object)
    button.oncontextmenu = openMenu
    button.onkeydown = (event) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) openMenu(event)
    }
  })
}

export async function renderStructure(wb) {
  const tab = activeWorkspaceTab()
  if (tab?.kind === 'object') {
    // 对象身份 / 数据·结构分段已由独立的 .wb-object-bar 承担，这里只放「设计新表」+ 定义区
    const policy = objectPolicy(tab.objectType)
    wb.pageRoot.innerHTML = objectStructureMarkup(policy)
    const create = wb.pageRoot.querySelector('[data-create-table]')
    if (create) { const capability = state.runtime.dialects.find((driver) => driver.id === getConnection(tab.connectionId)?.driver)?.capabilities?.tableDesign; create.disabled = capability?.state !== 'available'; create.title = capability?.reason || '预览并执行建表 DDL'; create.onclick = () => wb.createTableDesigner() }
    return wb.showDefinition(tab.objectName)
  }
  wb.pageRoot.innerHTML = structureMarkup()
  const pageRoot = wb.pageRoot
  const tabId = activeWorkspaceTab()?.id
  const designCapability = state.runtime.dialects.find((driver) => driver.id === wb.ctx.connection()?.driver)?.capabilities?.tableDesign
  const designAvailable = designCapability?.state === 'available'
  wb.pageRoot.oncontextmenu = (event) => {
    if (event.target.closest('[data-definition]')) return
    event.preventDefault()
    openCtxMenu(event, [
      ...(designAvailable ? [['design-new', '设计新表']] : []),
      ['refresh-objects', '刷新对象列表'],
    ], async (action) => {
      if (action === 'design-new') wb.createTableDesigner()
      else await wb.renderStructure()
    })
  }
  if (driverDescriptor(wb.ctx.connection()?.driver)?.capabilities?.keyScan?.state === 'available') return wb.renderScannableKeys()
  try {
    const list = await DbHost.schema.tables({ sessionKey: wb.ctx.sessionKey(), database: wb.ctx.session()?.database || wb.ctx.connection()?.database, schema: wb.ctx.session()?.schema })
    if (wb.page !== 'structure' || wb.pageRoot !== pageRoot || !pageRoot.isConnected || activeWorkspaceTab()?.id !== tabId) return
    const objects = Array.isArray(list) ? list : list.nodes || []
    const objectsHost = pageRoot.querySelector('[data-objects]')
    objectsHost.innerHTML = structureObjectsMarkup(objects)
    objectsHost.querySelector('input').oninput = (event) => objectsHost.querySelectorAll('[data-object]').forEach((button) => button.hidden = !button.dataset.object.toLowerCase().includes(event.target.value.toLowerCase()))
    bindObjectButtons(wb, objectsHost)
  } catch (error) { if (wb.page === 'structure' && pageRoot.isConnected) pageRoot.querySelector('[data-objects]').textContent = error.message }
}

export async function renderScannableKeys(wb) {
  const target = wb.pageRoot.querySelector('[data-objects]'); let cursor, keys = new Set()
  target.innerHTML = keyScannerMarkup()
  const scan = async (restart) => {
    const status = target.querySelector('[data-scan-status]'); if (restart) { cursor = undefined; keys = new Set() }; showLoading(status, '扫描中…')
    try { const result = await DbHost.workbench('keys.scan', { sessionKey: wb.ctx.sessionKey(), cursor, match: target.querySelector('[data-pattern]').value || '*', count: 200 }); if (!target.isConnected) return; cursor = result.cursor; result.keys.forEach((key) => keys.add(key)); target.querySelector('.wb-object-list').innerHTML = scannedKeysMarkup(keys); bindObjectButtons(wb, target); target.querySelector('[data-scan-more]').hidden = !result.hasMore; status.textContent = `已扫描 ${keys.size} 个键${result.hasMore ? ' · 仍有后续游标' : ' · 本轮完成'}` } catch (error) { status.textContent = error.message }
  }
  target.querySelector('[data-scan]').onclick = () => void scan(true); target.querySelector('[data-scan-more]').onclick = () => void scan(false); await scan(true)
}

export async function showDefinition(wb, table) {
  const ticket = wb.definitionTicket = (wb.definitionTicket || 0) + 1
  const target = wb.pageRoot.querySelector('[data-definition]'); target.innerHTML = definitionLoadingMarkup()
  target.__dbMenuAbort?.abort()
  const menuAbort = new AbortController()
  target.__dbMenuAbort = menuAbort
  const context = wb.ctx.contextForTab?.(activeWorkspaceTab()) || { sessionKey: wb.ctx.sessionKey(), session: wb.ctx.session(), connection: wb.ctx.connection() }
  const objectTab = activeWorkspaceTab()
  const req = { sessionKey: context.sessionKey, database: objectTab?.database || context.session?.database || context.connection?.database, schema: objectTab?.schema || context.session?.schema, table }
  const connection = context.connection
  try {
    if (!req.sessionKey) { target.innerHTML = definitionConnectMarkup(); target.querySelector('[data-read-definition]').onclick = async () => { try { await wb.ctx.ensureConnected(context); if (target.isConnected && ticket === wb.definitionTicket) await wb.showDefinition(table) } catch (error) { wb.ctx.message(error.message, 'error') } }; return }
    const isKeyStore = driverDescriptor(connection?.driver)?.capabilities?.keyScan?.state === 'available'
    const policy = objectPolicy(objectTab?.objectType || (isKeyStore ? 'key' : 'table'))
    if (policy.special || hasExtendedDetails(connection?.driver, policy.type)) {
      const object = { name: table, type: policy.type, database: req.database, schema: req.schema }
      const detail = await readDatabaseObject(connection, object, { surface: wb.mode, isCurrent: () => target.isConnected && ticket === wb.definitionTicket && wb.ctx.contextValid(context) })
      if (!target.isConnected || ticket !== wb.definitionTicket || !wb.ctx.contextValid(context)) return
      target.innerHTML = extendedDefinitionMarkup({ policy, table, detailsHtml: renderDatabaseObjectDetails(detail) })
      target.querySelector('[data-browse]')?.addEventListener('click', () => wb.ctx.browse(object, connection, 'data'))
      const definition = target.querySelector('[data-object-definition]'); definition.disabled = !detail.definition; definition.title = detail.definition ? '打开为查询文档，确认后手动执行' : detail.reason || '服务器未返回定义'; definition.onclick = () => wb.ctx.openSqlDocument(context, detail.definition, `${table}.definition.sql`)
      const invocation = target.querySelector('[data-invocation]')
      if (invocation) { invocation.disabled = detail.state !== 'available' || !detail.invocationTemplate; invocation.title = invocation.disabled ? '当前对象未提供可用的调用模板' : '生成带参数说明的注释模板，不自动执行'; invocation.onclick = () => wb.ctx.openSqlDocument(context, detail.invocationTemplate, `${table}.call.sql`) }
      target.querySelector('[data-refresh-definition]').onclick = () => void wb.showDefinition(table)
      return
    }
    const metadata = await readDatabaseObject(connection, { name: table, type: policy.type, database: req.database, schema: req.schema }, { surface: wb.mode, isCurrent: () => target.isConnected && ticket === wb.definitionTicket && wb.ctx.contextValid(context) })
    if (!target.isConnected || ticket !== wb.definitionTicket || !wb.ctx.contextValid(context)) return
    if (metadata.state !== 'available') { target.innerHTML = renderDatabaseObjectDetails(metadata); return }
    const detail = metadata.describe || { columns: metadata.columns || [] }
    if (isKeyStore && policy.type === 'key') {
      const metadata = detail.metadata || {}, ttl = metadata.ttlState === 'persistent' ? '永不过期' : metadata.ttlState === 'expired' ? '键已不存在' : metadata.ttlSeconds !== undefined ? `${metadata.ttlSeconds} 秒（本次采样）` : '未返回'
      target.innerHTML = keyDefinitionMarkup({ table, metadata, ttl })
      target.querySelector('[data-browse]').onclick = () => wb.ctx.browse({ name: table, type: objectTab?.objectType || 'key', origin: objectTab?.origin, database: req.database }, connection); target.querySelector('[data-key-refresh]').onclick = () => void wb.showDefinition(table); return
    }
    target.innerHTML = tableDefinitionMarkup(table, detail)
    if (detail.comment) { const note = document.createElement('p'); note.className = 'db-structure-note'; note.textContent = detail.comment; target.prepend(note) }
    if (detail.metadata?.tags) { const tags = document.createElement('section'); tags.innerHTML = definitionTagsMarkup(detail.metadata.tags); target.prepend(tags) }
    const openData = () => wb.ctx.browse({ name: table, type: objectTab?.objectType || 'table', origin: objectTab?.origin, database: req.database, schema: req.schema }, connection)
    const designCapability = state.runtime.dialects.find((driver) => driver.id === connection?.driver)?.capabilities?.tableDesign
    const designAvailable = !!policy.design && designCapability?.state === 'available'
    const copy = (text, message) => { void clipboardWrite(text).then(() => wb.ctx.message(message, 'success')) }
    const askAi = async (prompt, payload) => {
      if (!connection?.id) throw new Error('请先选择数据库连接')
      await openAssistantWithContext({ kind: 'object', connectionId: connection.id, prompt, payload }, { mode: 'compose' })
    }
    const objectPayload = {
      object: { name: table, type: objectTab?.objectType || policy.type, database: req.database, schema: req.schema },
      columns: detail.columns || [],
      indexes: detail.indexes || [],
      relations: detail.foreignKeys || [],
    }
    const stableMenuEvent = (event, source) => {
      if (event.type !== 'keydown') return event
      const rect = source.getBoundingClientRect()
      return { target: source, clientX: rect.left + 24, clientY: rect.top + Math.min(28, rect.height) }
    }
    const openObjectMenu = (event, source = target) => {
      event.preventDefault(); event.stopPropagation()
      openCtxMenu(stableMenuEvent(event, source), [
        ['browse', '打开数据'], ...(designAvailable ? [['design', '设计表']] : []), ['ddl', '查看 DDL'], 'sep',
        ['filter', '新建筛选查询'], ['copy', '复制完整名称'], ['ai', '发送到助手'], ['refresh', '重新读取'],
      ], async (action) => {
        if (action === 'browse') openData()
        else if (action === 'design') wb.createTableDesigner(table, detail, context)
        else if (action === 'ddl') { try { await wb.ctx.openSqlDocument(context, metadata.definition, `${table}.ddl.sql`) } catch (error) { wb.ctx.message(error.message, 'error') } }
        else if (action === 'filter') { try { await wb.ctx.openSqlDocument(context, objectQuery(connection?.driver, { database: req.database, schema: req.schema, table }, false), `${table}.query.sql`) } catch (error) { wb.ctx.message(error.message, 'error') } }
        else if (action === 'copy') copy(qualifiedName(connection?.driver, { database: req.database, schema: req.schema, table }), '已复制完整名称')
        else if (action === 'ai') await askAi(`请分析对象 ${table} 的结构、键和可能的使用注意事项。`, objectPayload)
        else if (action === 'refresh') void wb.showDefinition(table)
      })
    }
    const openFieldMenu = (event, fieldRow) => {
      event.preventDefault(); event.stopPropagation()
      const name = fieldRow.dataset.fieldName, type = fieldRow.dataset.fieldType
      const nullable = fieldRow.dataset.fieldNullable === 'true'
      const primary = fieldRow.dataset.fieldPrimary === 'true'
      openCtxMenu(stableMenuEvent(event, fieldRow), [
        ['copy-name', '复制字段名'], ['copy-definition', '复制列定义'], 'sep',
        ['filter', '用此字段新建查询'], ['completion', '补全建议'], 'sep',
        ['ai', '发送字段到助手'],
        ...(designAvailable ? [['design', '设计表']] : []),
      ], async (action) => {
        if (action === 'copy-name') copy(name, `已复制字段名 ${name}`)
        else if (action === 'copy-definition') copy(`${name} ${type}${primary ? ' PRIMARY KEY' : nullable ? '' : ' NOT NULL'}`, '已复制列定义')
        else if (action === 'filter') { try { await wb.ctx.openSqlDocument(context, `SELECT *\nFROM ${qualifiedName(connection?.driver, { database: req.database, schema: req.schema, table })}\nWHERE ${name} IS NOT NULL\nORDER BY ${name} DESC\nLIMIT 100;`, `筛选 ${name}.sql`) } catch (error) { wb.ctx.message(error.message, 'error') } }
        else if (action === 'completion') { rt.editor?.triggerCompletion?.(true) }
        else if (action === 'ai') await askAi(`请分析字段 ${table}.${name} 的类型、约束和使用注意事项。`, { ...objectPayload, columns: (detail.columns || []).filter((column) => column.name === name) })
        else if (action === 'design') wb.createTableDesigner(table, detail, context)
      })
    }
    const openIndexMenu = (event, indexRow) => {
      event.preventDefault(); event.stopPropagation()
      openCtxMenu(stableMenuEvent(event, indexRow), [['copy-index', '复制索引名'], ['copy-definition', '复制索引定义'], ['ai', '发送索引到助手']], async (action) => {
        if (action === 'copy-index') copy(indexRow.dataset.indexName, '已复制索引名')
        else if (action === 'ai') await askAi(`请分析索引 ${indexRow.dataset.indexName} 对查询性能和写入的影响。`, { ...objectPayload, columns: [], indexes: [detail.indexes?.[Number(indexRow.dataset.index)] || indexRow.dataset.indexDefinition] })
        else copy(indexRow.dataset.indexDefinition, '已复制索引定义')
      })
    }
    const openRelationMenu = (event, relationRow) => {
      event.preventDefault(); event.stopPropagation()
      const relation = relationRow.dataset.target
      openCtxMenu(stableMenuEvent(event, relationRow), [['open', '查看引用对象'], ['copy', '复制引用对象名'], ['copy-definition', '复制外键映射'], ['ai', '发送关系到助手']], async (action) => {
        if (action === 'open') await wb.showDefinition(relation)
        else if (action === 'copy') copy(relation, `已复制引用对象名 ${relation}`)
        else if (action === 'ai') await askAi(`请分析 ${table} 到 ${relation} 的外键关系。`, { ...objectPayload, columns: [], indexes: [], relations: [(detail.foreignKeys || [])[Number(relationRow.dataset.relation)] || relation] })
        else copy(`${relation}: ${relationRow.dataset.sourceColumns} → ${relationRow.dataset.targetColumns}`, '已复制外键映射')
      })
    }
    target.addEventListener('contextmenu', (event) => {
      const fieldRow = event.target.closest('.db-field-row')
      if (fieldRow) {
        openFieldMenu(event, fieldRow)
        return
      }
      const indexRow = event.target.closest('.db-index-row')
      if (indexRow) {
        openIndexMenu(event, indexRow)
        return
      }
      const relationRow = event.target.closest('.db-relation-row')
      if (relationRow) return openRelationMenu(event, relationRow)
      openObjectMenu(event)
    }, { signal: menuAbort.signal })
    target.addEventListener('keydown', (event) => {
      const row = event.target.closest('.db-field-row, .db-index-row, .db-relation-row')
      if (!(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10') || (event.key === 'Enter' && row))) return
      const fieldRow = event.target.closest('.db-field-row')
      if (fieldRow) return openFieldMenu(event, fieldRow)
      const indexRow = event.target.closest('.db-index-row')
      if (indexRow) return openIndexMenu(event, indexRow)
      const relationRow = event.target.closest('.db-relation-row')
      if (relationRow) return openRelationMenu(event, relationRow)
      openObjectMenu(event)
    }, { signal: menuAbort.signal })
  } catch (error) {
    if (!target.isConnected || ticket !== wb.definitionTicket) return
    const message = error?.message || String(error)
    target.innerHTML = `<div class="db-structure-failure"><strong>无法读取 ${escapeStructureText(table)} 的结构</strong><p>${escapeStructureText(message)}</p><div class="db-structure-failure-actions"><button type="button" class="btn primary sm" data-retry-definition>重试</button><button type="button" class="btn sm" data-copy-definition-error>复制错误</button>${connection?.id ? '<button type="button" class="btn sm" data-ask-definition-ai>发送到助手</button>' : ''}</div></div>`
    target.querySelector('[data-retry-definition]').onclick = () => void wb.showDefinition(table)
    target.querySelector('[data-copy-definition-error]').onclick = () => void clipboardWrite(message).then(() => wb.ctx.message('已复制错误', 'success'))
    target.querySelector('[data-ask-definition-ai]')?.addEventListener('click', () => void openAssistantWithContext({
      kind: 'error', connectionId: connection.id,
      prompt: `读取对象 ${table} 的结构失败，请分析原因并给出修复建议。`,
      payload: { object: table, error: message }
    }, { mode: 'compose' }).catch((cause) => wb.ctx.message(cause.message, 'error')))
  }
}

function escapeStructureText(value) {
  return String(value ?? '').replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]))
}

export function createTableDesigner(wb, table, detail, capturedContext) {
  if (wb.mode === 'quick') return wb.openShellAnd('structure', () => wb.createTableDesigner(table, detail, capturedContext))
  const context = capturedContext || wb.ctx.contextForTab?.(activeWorkspaceTab()) || { sessionKey: wb.ctx.sessionKey(), session: wb.ctx.session(), connection: wb.ctx.connection() }
  const target = { database: context.session?.database || context.connection?.database, schema: context.session?.schema, table }
  const readOnly = context.connection?.readOnly || context.session?.origin === 'quick'
  return openTableDesignTask(wb, { table: target, detail, context, readOnly })
}
