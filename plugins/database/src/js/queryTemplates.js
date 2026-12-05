/**
 * queryTemplates.js — 按驱动生成 SQL 模板：限定名引用、SELECT / COUNT 语句、过程调用模板。
 */
import { driverDescriptor, driverUsesSqlSyntax } from './driverDirectory.js'

export function qualifiedName(driver, { database, schema, table }) {
  const editor = driverDescriptor(driver)?.editor, quote = ['`', '"', '['].includes(editor?.quote) ? editor.quote : '"'
  const close = quote === '[' ? ']' : quote
  const wrap = value => quote + String(value).replaceAll(close, close + close) + close
  const parts = editor?.qualifier === 'database' ? [database, table] : [schema, table]
  return parts.filter(Boolean).map(wrap).join('.')
}
export function objectQuery(driver, table, count = false) {
  const descriptor = driverDescriptor(driver)
  const template = descriptor?.objectQuery?.[count ? 'count' : 'select']
  if (typeof template === 'string') return template.replaceAll('{{object}}', () => JSON.stringify(String(table.table)))
  if (!driverUsesSqlSyntax(driver)) return ''
  const name = qualifiedName(driver, table)
  if (count) return `SELECT COUNT(*) AS count FROM ${name};`
  return descriptor?.editor?.pagination === 'top' ? `SELECT TOP (200) * FROM ${name};` : descriptor?.editor?.pagination === 'fetch' ? `SELECT * FROM ${name} FETCH FIRST 200 ROWS ONLY;` : `SELECT * FROM ${name} LIMIT 200;`
}
export function queryTemplates(driver, connection = {}) {
  const descriptor = driverDescriptor(driver)
  if (Array.isArray(descriptor?.queryTemplates)) return descriptor.queryTemplates
  if (!driverUsesSqlSyntax(driver)) return []
  return [{ label: '查询表数据', text: objectQuery(driver, { table: 'table_name', database: connection.database }) }, { label: '分组统计', text: 'SELECT category, COUNT(*) AS total\nFROM table_name\nGROUP BY category\nORDER BY total DESC;' }, { label: '关联查询', text: 'SELECT a.id, b.name\nFROM table_a AS a\nLEFT JOIN table_b AS b ON b.id = a.related_id\nWHERE a.id = 1;' }]
}
