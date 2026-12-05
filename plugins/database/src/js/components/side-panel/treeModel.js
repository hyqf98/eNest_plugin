/**
 * treeModel.js — 连接导航树的纯数据函数：节点键编码、驱动标签、宿主返回 → 树节点的归一化、HTML 转义
 * 无 DOM、无副作用；index / render / loaders 共用，避免三者互相 import。
 */
import { svg } from '../../icons.js'
import { TAB_KIND_ICON } from '../../constants.js'
import { groupDatabaseObjects } from '../../databaseObjectDetails.js'
import { driverDescriptor } from '../../driverDirectory.js'

/** 会话行图标：按 Tab kind 取，缺省回落到文档图标 */
export const navIconSafe = (kind) => svg(TAB_KIND_ICON[kind] || 'documents')
export const part = (value) => encodeURIComponent(String(value ?? ''))
export const rootKey = (id) => `conn:${part(id)}`

export function driverMeta(driver) {
  const key = String(driver || '').toLowerCase()
  return { label: driverDescriptor(key)?.label || key || '数据库', cls: `d-${key.replace(/[^a-z0-9]/g, '')}` }
}
export function driverLabel(driver) { return driverMeta(driver).label }

export function normalizeTreeNodes(response, conn, parent) {
  let list = Array.isArray(response) ? response : response?.nodes || response?.children || response?.items || response?.tables || []
  if (!Array.isArray(list)) list = []
  if (['database', 'schema'].includes(parent.type)) list = groupDatabaseObjects(conn.driver, list, { database: parent.database, schema: parent.schema })
  return list.map((input) => {
    const type = String(input.type || input.kind || 'other').toLowerCase().replaceAll(' ', '_'), label = String(input.name || input.label || input.table || '')
    const database = input.database ?? (type === 'database' ? label : parent.database ?? conn.database)
    const schema = input.schema ?? (type === 'schema' ? label : parent.schema ?? conn.schema)
    const column = input.column || input
    const node = {
      key: `${parent.key}/${part(type)}:${part(label)}`, connectionId: conn.id, label, name: label, type, database, schema,
      detail: type === 'group' ? Array.isArray(input.children) ? `${input.children.length}` : '按需读取' : input.comment || input.detail || [column.dataType || (type === 'column' ? column.type : ''), column.primaryKey || column.pk ? 'PK' : ''].filter(Boolean).join(' · '),
      data: input, expandable: input.expandable !== false && !['column', 'error', 'key', 'notice', 'procedure', 'function', 'trigger', 'event'].includes(type)
    }
    if (Array.isArray(input.children)) node.children = normalizeTreeNodes(input.children, conn, node)
    return node
  })
}

export { esc } from './templates.js'
