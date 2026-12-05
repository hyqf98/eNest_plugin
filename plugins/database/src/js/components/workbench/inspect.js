/**
 * inspect.js — 结构与观测页面：资源中心（KPI / 表格 / 自动刷新）、结构页（对象列表 / 键扫描 / 定义 / 表设计）、数据与结构比较。
 * 所有函数接收 DatabaseWorkbench 实例 wb（原类方法体原样搬出，this → wb）。
 */

import { DbHost, saveTextFile } from '../../api.js'
import { state, getConnection } from '../../store.js'
import { structureDiff } from '../../comparison.js'
import { hasExtendedDetails, objectPolicy, readDatabaseObject, renderDatabaseObjectDetails } from '../../databaseObjectDetails.js'
import { openTableDesigner } from '../../tableDesigner.js'
import { activeWorkspaceTab, openWorkspaceTab } from '../../workspaceState.js'
import { runDatabaseTask } from '../../operationTask.js'
import { driverDescriptor } from '../../driverDirectory.js'
import { observeKpiHtml, inspectTableHtml } from './shared.js'
import { resourcesMarkup, observationMarkup, observeEmptyMarkup, objectStructureMarkup, structureMarkup, structureObjectsMarkup, keyScannerMarkup, scannedKeysMarkup, definitionLoadingMarkup, definitionConnectMarkup, extendedDefinitionMarkup, keyDefinitionMarkup, tableDefinitionMarkup, definitionTagsMarkup } from './inspection-markup.js'
import { comparisonSessionOptionsMarkup, comparisonMarkup, comparisonMappingsMarkup, comparisonSideMarkup } from './comparison-markup.js'

export function scheduleRefresh(wb) {
  clearTimeout(wb.refreshTimer)
  // 资源中心住在右工具窗口：窗口开着且可见时才自动刷新
  const body = document.getElementById('ide-right-body')
  const open = wb.ctx.isRightToolOpen?.('resources')
  if (open && !document.hidden && state.ui.resourceAutoRefresh) wb.refreshTimer = setTimeout(async () => { if (wb.ctx.isRightToolOpen?.('resources') && body?.isConnected) await wb.renderResources(body); wb.scheduleRefresh() }, 5000)
}

export async function renderResources(wb, host = wb.pageRoot) {
  wb.resourceKind = wb.resourceKind || 'client'
  const ticket = wb.resourceTicket = (wb.resourceTicket || 0) + 1
  const auto = !!state.ui.resourceAutoRefresh
  const connectionName = wb.ctx.connection()?.name
  host.innerHTML = resourcesMarkup({ auto, connectionName, resourceKind: wb.resourceKind })
  host.querySelector('[data-refresh]').onclick = () => void wb.renderResources(host)
  host.querySelectorAll('[data-kind]').forEach((button) => button.onclick = () => { wb.resourceKind = button.dataset.kind; void wb.renderResources(host) })
  try {
    const context = wb.ctx.contextForTab?.(activeWorkspaceTab()), requestKind = wb.resourceKind
    let sessionKey = context?.sessionKey
    if (requestKind !== 'client' && !sessionKey) { const target = host.querySelector('[data-inspection]'); target.innerHTML = wb.observeEmptyCard('尚未读取服务器指标', '', [{ label: '连接并读取', action: 'connect' }]); target.querySelector('[data-observe-connect]')?.addEventListener('click', async () => { try { await wb.ctx.ensureConnected(context); if (target.isConnected && ticket === wb.resourceTicket) await wb.renderResources(host) } catch (error) { wb.ctx.message(error.message, 'error') } }); return }
    const result = await DbHost.inspect({ sessionKey, kind: requestKind })
    if (ticket !== wb.resourceTicket || !host.isConnected) return
    const target = host.querySelector('[data-inspection]')
    target.innerHTML = result.state === 'available'
      ? observationMarkup({ result, sampledTime: new Date(result.sampledAt).toLocaleTimeString(), metricsHtml: observeKpiHtml(requestKind, result.columns, result.rows), rowsHtml: inspectTableHtml(result.columns, result.rows) })
      : wb.observeEmptyCard(result.state === 'permission-denied' ? '权限不足' : '当前指标不可用', result.reason || '当前驱动未提供此能力')
    target.querySelector('[data-export-inspection]')?.addEventListener('click', () => void saveTextFile(`database-${wb.resourceKind}.json`, JSON.stringify(result, null, 2)))
  } catch (error) { if (ticket === wb.resourceTicket && host.isConnected) host.querySelector('[data-inspection]').innerHTML = wb.observeEmptyCard('无法读取资源', error.message) }
}

export function observeEmptyCard(wb, title, desc, actions = []) {
  return observeEmptyMarkup(title, desc, actions)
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
  const designCapability = state.runtime.dialects.find((driver) => driver.id === wb.ctx.connection()?.driver)?.capabilities?.tableDesign
  const create = wb.pageRoot.querySelector('[data-create-table]'); create.disabled = designCapability?.state !== 'available'; create.title = designCapability?.reason || (create.disabled ? '当前驱动不支持结构设计' : '预览并执行建表 DDL')
  create.onclick = () => wb.createTableDesigner()
  if (driverDescriptor(wb.ctx.connection()?.driver)?.capabilities?.keyScan?.state === 'available') return wb.renderScannableKeys()
  try {
    const list = await DbHost.schema.tables({ sessionKey: wb.ctx.sessionKey(), database: wb.ctx.session()?.database || wb.ctx.connection()?.database, schema: wb.ctx.session()?.schema })
    if (wb.page !== 'structure') return
    const objects = Array.isArray(list) ? list : list.nodes || []
    wb.pageRoot.querySelector('[data-objects]').innerHTML = structureObjectsMarkup(objects)
    wb.pageRoot.querySelector('[data-objects] input').oninput = (event) => wb.pageRoot.querySelectorAll('[data-object]').forEach((button) => button.hidden = !button.dataset.object.toLowerCase().includes(event.target.value.toLowerCase()))
    wb.pageRoot.querySelectorAll('[data-object]').forEach((button) => button.onclick = () => void wb.showDefinition(button.dataset.object))
  } catch (error) { if (wb.page === 'structure') wb.pageRoot.querySelector('[data-objects]').textContent = error.message }
}

export async function renderScannableKeys(wb) {
  const target = wb.pageRoot.querySelector('[data-objects]'); let cursor, keys = new Set()
  target.innerHTML = keyScannerMarkup()
  const scan = async (restart) => {
    const status = target.querySelector('[data-scan-status]'); if (restart) { cursor = undefined; keys = new Set() }; status.textContent = '扫描中…'
    try { const result = await DbHost.workbench('keys.scan', { sessionKey: wb.ctx.sessionKey(), cursor, match: target.querySelector('[data-pattern]').value || '*', count: 200 }); if (!target.isConnected) return; cursor = result.cursor; result.keys.forEach((key) => keys.add(key)); target.querySelector('.wb-object-list').innerHTML = scannedKeysMarkup(keys); target.querySelectorAll('[data-object]').forEach((button) => button.onclick = () => void wb.showDefinition(button.dataset.object)); target.querySelector('[data-scan-more]').hidden = !result.hasMore; status.textContent = `已扫描 ${keys.size} 个键${result.hasMore ? ' · 仍有后续游标' : ' · 本轮完成'}` } catch (error) { status.textContent = error.message }
  }
  target.querySelector('[data-scan]').onclick = () => void scan(true); target.querySelector('[data-scan-more]').onclick = () => void scan(false); await scan(true)
}

export async function showDefinition(wb, table) {
  const ticket = wb.definitionTicket = (wb.definitionTicket || 0) + 1
  const target = wb.pageRoot.querySelector('[data-definition]'); target.innerHTML = definitionLoadingMarkup()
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
    if (detail.comment) { const note = document.createElement('p'); note.className = 'muted'; note.textContent = detail.comment; target.prepend(note) }
    if (detail.metadata?.tags) { const tags = document.createElement('section'); tags.innerHTML = definitionTagsMarkup(detail.metadata.tags); target.prepend(tags) }
    target.querySelector('[data-browse]').onclick = () => wb.ctx.browse({ name: table, type: objectTab?.objectType || 'table', origin: objectTab?.origin, database: req.database, schema: req.schema }, connection)
    const design = target.querySelector('[data-design]'); design.hidden = !policy.design; design.disabled = !policy.design || state.runtime.dialects.find((driver) => driver.id === connection?.driver)?.capabilities?.tableDesign?.state !== 'available'; design.onclick = () => wb.createTableDesigner(table, detail, context)
    const ddl = target.querySelector('[data-ddl]'); ddl.disabled = !metadata.definition; ddl.title = metadata.definition ? '打开为查询文档，确认后手动执行' : metadata.reason || '当前驱动没有返回对象定义'
    ddl.onclick = async () => { try { await wb.ctx.openSqlDocument(context, metadata.definition, `${table}.ddl.sql`) } catch (error) { wb.ctx.message(error.message, 'error') } }
  } catch (error) { if (target.isConnected && ticket === wb.definitionTicket) target.textContent = error.message }
}

export function createTableDesigner(wb, table, detail, capturedContext) {
  if (wb.mode === 'quick') return wb.openShellAnd('structure', () => wb.createTableDesigner(table, detail, capturedContext))
  const context = capturedContext || wb.ctx.contextForTab?.(activeWorkspaceTab()) || { sessionKey: wb.ctx.sessionKey(), session: wb.ctx.session(), connection: wb.ctx.connection() }; const tabId = activeWorkspaceTab()?.id
  return openTableDesigner({ sessionKey: context.sessionKey, taskContext: { consoleId: context.session?.id, editorId: context.editor?.id, tabId: context.tabId }, isCurrent: () => wb.ctx.contextValid(context), table: { database: context.session?.database || context.connection?.database, schema: context.session?.schema, table }, detail, readOnly: context.connection?.readOnly || context.session?.origin === 'quick', onApplied: () => { if (activeWorkspaceTab()?.id === tabId && wb.page === 'structure') return table ? wb.showDefinition(table) : wb.renderStructure() } })
}

export function openComparison(wb) {
  if (wb.mode === 'quick') return wb.openShellAnd('compare')
  wb.ctx.beforeNavigate?.()
  openWorkspaceTab({ kind: 'compare', title: '比较' }, { activate: true }); wb.page = 'compare'; wb.render(); wb.navigation.close(false)
}

export function renderComparison(wb) {
  const sourceTabId = activeWorkspaceTab()?.id
  const sessions = state.sessions.filter((session) => state.runtime.consoleSessionKeys.has(session.id))
  const options = comparisonSessionOptionsMarkup(sessions.map(session => ({ ...session, connectionName: getConnection(session.connectionId)?.name || '连接已删除' })), wb.ctx.session()?.id)
  const sql = wb.ctx.editor().getValue()
  const modal = { body: wb.pageRoot }; modal.body.innerHTML = comparisonMarkup({ options, sql, hasSessions: !!sessions.length })
  const mappings = []
  const renderMappings = () => { modal.body.querySelector('[data-mappings]').innerHTML = comparisonMappingsMarkup(mappings); modal.body.querySelectorAll('[data-mapping]').forEach((input) => input.oninput = () => mappings[input.dataset.mapping][input.dataset.prop] = input.value.trim()); modal.body.querySelectorAll('[data-remove-mapping]').forEach((button) => button.onclick = () => { mappings.splice(Number(button.dataset.removeMapping), 1); renderMappings() }) }
  modal.body.querySelector('[data-add-mapping]').onclick = () => { mappings.push({ left: '', right: '', rule: '' }); renderMappings() }
  let result = null, kind = 'data', differenceIndex = -1
  const render = () => {
    if (!result) return
    const rows = result.rows.filter((row) => !modal.body.querySelector('[data-diff-only]').checked || row.status !== 'equal')
    const projected = (side) => kind === 'data' && result.columnMappings?.length ? result.columnMappings.map((mapping) => result[side].columns.find((column) => column.name === mapping[side])).filter(Boolean) : result[side].columns || []
    const columns = projected('left'), rightColumns = projected('right')
    modal.body.querySelector('.wb-compare-results').innerHTML = comparisonSideMarkup({ side: 'left', cols: columns, kind, rows, sourceColumns: result.left.columns }) + comparisonSideMarkup({ side: 'right', cols: rightColumns, kind, rows, sourceColumns: result.right.columns })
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
