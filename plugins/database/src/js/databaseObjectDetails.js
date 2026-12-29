/**
 * databaseObjectDetails.js — 数据库对象元数据：类型标签与策略（可浏览 / 可设计 / 特殊定义）、分组、读取表 / 过程 / 触发器等详情并渲染。
 */
import { DbHost, toConnectionInput } from './api.js'
import { driverDescriptor } from './driverDirectory.js'

const labels = { table: '表', view: '视图', materialized_view: '物化视图', procedure: '存储过程', function: '函数', trigger: '触发器', event: '事件', collection: '集合', measurement: '时序数据', supertable: '超级表', key: '键', other: '对象' }
const special = new Set(['procedure', 'function', 'trigger', 'event'])
const queues = new Map()
let metadataId = 0

export function objectPolicy(value = 'other') {
  const type = String(value).toLowerCase().replaceAll(' ', '_')
  return { type, label: labels[type] || '对象', browse: !special.has(type) && type !== 'group' && type !== 'notice', design: type === 'table', special: special.has(type), template: ['procedure', 'function'].includes(type) }
}

/** One native database session accepts one operation at a time. */
export function serializeMetadata(sessionKey, operation) {
  const previous = queues.get(sessionKey) || Promise.resolve()
  const result = previous.catch(() => {}).then(operation)
  const settled = result.then(() => {}, () => {})
  queues.set(sessionKey, settled)
  settled.then(() => { if (queues.get(sessionKey) === settled) queues.delete(sessionKey) })
  return result
}

export function hasExtendedDetails(driver, type) {
  const types = driverDescriptor(driver)?.objectDetails?.types
  return Array.isArray(types) && types.includes(type)
}

/** Group already discovered relations; special groups load only when expanded. */
export function groupDatabaseObjects(driver, nodes, scope = {}) {
  const types = driverDescriptor(driver)?.objectDetails?.groups
  if (!Array.isArray(types) || !types.length) return nodes
  const grouped = [...new Set(['table', 'view', ...types])]
  const groups = grouped.map(type => {
    const children = nodes.filter(node => node.type === type)
    const preload = ['table', 'view'].includes(type)
    return { name: labels[type] || type, type: 'group', groupType: type, ...scope, defaultExpanded: preload && children.length > 0, ...(preload || children.length ? { children } : {}) }
  })
  return [...groups, ...nodes.filter(node => !grouped.includes(node.type))]
}

const objectName = object => String(object.name || object.objectName || object.table || '')
const permissionReason = error => /denied|privilege|permission|access|not authorized/i.test(error?.message || '') ? `权限不足：${error.message}` : String(error?.message || error)

export async function listDatabaseObjects({ driver, sessionKey, database, schema, type }) {
  const groups = driverDescriptor(driver)?.objectDetails?.groups
  if (!Array.isArray(groups) || !groups.includes(type)) throw new Error('当前驱动不支持此类对象的独立目录。')
  return DbHost.workbench('objects.list', { sessionKey, database, schema, type })
}

/** A detail request never borrows a SQL console, including on the Quick surface. */
export async function readDatabaseObject(connection, object, { surface = 'shell', isCurrent = () => true } = {}) {
  const policy = objectPolicy(object.type), base = { type: policy.type, label: policy.label, name: objectName(object), parameters: [], columns: [], properties: [], definition: '' }
  const extended = hasExtendedDetails(connection?.driver, policy.type)
  if (policy.special && !extended) return { ...base, state: 'unsupported', reason: '当前驱动未提供此类对象的元数据。' }
  if (!base.name || !connection) return { ...base, state: 'unavailable', reason: '对象或连接已不存在，请从连接树重新打开。' }
  const config = toConnectionInput(connection, { database: object.database || connection.database, readOnly: true, createIfMissing: false })
  config.options = { ...config.options, schema: object.schema, readOnly: true, createIfMissing: false }
  let sessionKey
  try {
    if (!isCurrent()) throw new Error('对象读取上下文已改变')
    const preferred = `db-nav:object:${Date.now().toString(36)}:${++metadataId}:${surface}`
    const opened = await DbHost.open({ config, sessionKey: preferred }); sessionKey = opened?.sessionKey || opened?.key || preferred
    if (!isCurrent()) throw new Error('对象读取上下文已改变')
    const detail = await serializeMetadata(sessionKey, async () => {
      if (!isCurrent()) throw new Error('对象读取上下文已改变')
      const req = { sessionKey, database: object.database || connection.database, schema: object.schema, table: base.name }
      if (extended) return DbHost.workbench('objects.describe', { sessionKey, database: req.database, schema: req.schema, name: base.name, type: policy.type })
      const value = await DbHost.schema.describe(req)
      let definition = value.ddl || '', reason = ''
      try { if (!definition) { const ddl = await DbHost.schema.ddl(req); definition = typeof ddl === 'string' ? ddl : ddl?.ddl || '' } } catch (error) { reason = `定义未读取：${permissionReason(error)}` }
      return { state: 'available', describe: value, columns: value.columns || [], properties: [['对象类型', policy.label], ['数据访问', policy.type === 'view' || policy.type === 'materialized_view' ? '只读浏览' : '按连接权限']], definition, definitionLabel: '定义（服务器原文）', reason }
    })
    if (!isCurrent()) throw new Error('对象读取上下文已改变')
    return { ...base, ...detail }
  } catch (error) { return { ...base, state: /denied|privilege|permission/i.test(error.message) ? 'permission-denied' : 'error', reason: permissionReason(error) } }
  finally { if (sessionKey) await DbHost.close(sessionKey).catch(() => {}) }
}

const escape = value => String(value ?? '—').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
function detailTable(headings, rows, empty) {
  return rows.length ? `<div class="wb-table-wrap"><table class="wb-table"><thead><tr>${headings.map(label => `<th>${escape(label)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(value => `<td>${escape(value)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : `<p class="muted">${escape(empty)}</p>`
}
export function renderDatabaseObjectDetails(detail) {
  if (detail.state !== 'available') return `<div class="pk-empty-state is-compact"><strong>${detail.state === 'permission-denied' ? '没有查看权限' : detail.state === 'unsupported' ? '暂不支持此对象' : '无法读取对象'}</strong><p>${escape(detail.reason)}</p></div>`
  return `<section class="wb-object-details"><h3>属性</h3>${detailTable(['属性', '值'], detail.properties || [], '服务器没有返回属性。')}${['procedure', 'function'].includes(detail.type) ? `<h3>参数${detail.parametersKnown === false ? '（未完整读取）' : ''}</h3>${detailTable(['顺序', '名称', '方向', '类型'], (detail.parameters || []).map(parameter => [parameter.position, parameter.name, parameter.mode, parameter.dataType]), detail.parametersKnown === false ? '无法确认参数，请先检查权限。' : '无参数。')}` : ''}${detail.columns?.length ? `<h3>字段</h3>${detailTable(['名称', '类型', '可空', '备注'], detail.columns.map(column => [column.name, column.dataType || column.type, column.nullable === undefined ? '未知' : column.nullable ? '是' : '否', column.comment || '']), '')}` : ''}<h3>${escape(detail.definitionLabel || '定义')}</h3>${detail.definition ? `<pre class="wb-object-definition" tabindex="0" aria-label="${escape(detail.label)}定义"><code>${escape(detail.definition)}</code></pre>` : '<p class="wb-object-reason">定义不可见。</p>'}${detail.reason ? `<p class="muted wb-object-reason">${escape(detail.reason).replaceAll('\n', '<br>')}</p>` : ''}</section>`
}
