import { adapterBase, tableResult } from '@backend/adapterUtils'
import { normalizeLimit, quoteIdentifier, sqlTokens, ResultBudget, wireValue } from '@backend/queryPolicy'

let handles = 0
const driver = adapterBase('tdengine', 'TDengine', 'tdengine', 6041)
driver.capabilities.timeSeries = true; driver.capabilities.ddl = true
driver.browseQuery = (handle, table, limit) => `SELECT * FROM ${[table.database || handle.database, table.table].filter((value): value is string => !!value).map(value => quoteIdentifier(value, 'tdengine')).join('.')} LIMIT ${limit + 1}`
driver.open = async (config, password) => {
  const td = await import('@tdengine/websocket')
  const uri = String(config.options?.uri || `${config.options?.ssl ? 'wss' : 'ws'}://${config.host || '127.0.0.1'}:${config.port ?? 6041}`)
  const conf = new td.WSConfig(uri); conf.setUser(config.username || 'root'); conf.setPwd(password || ''); conf.setTimeOut(30000); conf.setUserApp('eNest')
  if (config.database) conf.setDb(config.database)
  handles++
  let raw: import('@tdengine/websocket').WsSql
  try { raw = await td.sqlConnect(conf) } catch (error) { if (--handles === 0) await td.destroy(); throw error }
  return { id: 'tdengine', raw, config, password, database: config.database, readOnly: !!config.options?.readOnly, runtime: {} }
}
driver.close = async handle => {
  if (handle.closed) return
  handle.closed = true
  try { await (handle.raw as import('@tdengine/websocket').WsSql).close() }
  finally { if (--handles === 0) { const td = await import('@tdengine/websocket'); await td.destroy() } }
}
driver.cancel = async handle => { await driver.close(handle); return true }
driver.execute = async (handle, sql, opts) => {
  const started = Date.now(), max = normalizeLimit(opts?.maxRows), client = handle.raw as import('@tdengine/websocket').WsSql
  const abort = () => { void driver.cancel!(handle).catch(() => undefined) }
  opts?.signal?.throwIfAborted(); opts?.signal?.addEventListener('abort', abort, { once: true })
  try {
    if (!/^(SELECT|WITH|SHOW|DESCRIBE|EXPLAIN)\b/i.test(sqlTokens(sql).trim())) {
      const result = await client.exec(sql)
      return { ...tableResult(sql, started, result.getMeta()?.map(meta => meta.name) || [], result.getData() || [], max), affectedRows: result.getAffectRows() ?? undefined }
    }
    const cursor = await client.query(sql); const rows: unknown[][] = []; const budget = new ResultBudget()
    try {
      while (await cursor.next()) { const row = cursor.getData(); if (row) { const safe = row.map(wireValue); budget.add(safe); rows.push(safe) }; if (rows.length > max) break }
      return tableResult(sql, started, cursor.getMeta()?.map(meta => meta.name) || [], rows, max)
    } finally { await cursor.close() }
  } finally { opts?.signal?.removeEventListener('abort', abort) }
}
driver.listDatabases = async handle => (await driver.execute(handle, 'SHOW DATABASES')).rows.map(row => String(row[0]))
const databasePrefix = (database?: string) => database ? `${quoteIdentifier(database, 'tdengine')}.` : ''
driver.listTables = async (handle, scope) => {
  const database = scope.database ?? handle.database, prefix = databasePrefix(database)
  const [tables, stables] = await Promise.all([driver.execute(handle, `SHOW ${prefix}TABLES`), driver.execute(handle, `SHOW ${prefix}STABLES`)])
  return [...tables.rows.map(row => ({ name: String(row[0]), type: 'table' as const, database })), ...stables.rows.map(row => ({ name: String(row[0]), type: 'supertable' as const, database }))]
}
driver.describeTable = async (handle, scope, table) => {
  const columns = (await driver.execute(handle, `DESCRIBE ${databasePrefix(scope.database ?? handle.database)}${quoteIdentifier(table, 'tdengine')}`)).rows.map(row => ({ name: String(row[0]), dataType: String(row[1]), comment: String(row[3] || '') }))
  return { table, columns, metadata: { tags: columns.filter(column => column.comment.toUpperCase() === 'TAG').map(column => ({ name: column.name, dataType: column.dataType })) } }
}
driver.getDdl = async (handle, scope, table) => String((await driver.execute(handle, `SHOW CREATE TABLE ${databasePrefix(scope.database ?? handle.database)}${quoteIdentifier(table, 'tdengine')}`)).rows[0]?.[1] || '')
const inspections: Partial<Record<string, string>> = { sessions: 'SELECT * FROM performance_schema.perf_connections', queries: 'SELECT * FROM performance_schema.perf_queries', jobs: 'SELECT * FROM performance_schema.perf_trans' }
const units: Record<string, string> = { elapsed: 's', progress: 'ratio', read_rows: 'rows', rows: 'rows', memory_usage: 'bytes', memory_usage_bytes: 'bytes', temporary_storage_bytes: 'bytes' }
driver.inspect = async (handle, kind, signal) => {
  if (!inspections[kind]) return undefined
  const result = await driver.execute(handle, inspections[kind]!, { signal, maxRows: 200 })
  return { ...result, columns: result.columns.map(column => ({ ...column, unit: units[column.name] })) }
}
export default driver
