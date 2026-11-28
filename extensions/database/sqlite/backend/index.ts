import { mkdirSync, existsSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'
import type { DbDriver, DriverHandle } from '@backend/drivers'
import { adapterBase } from '@backend/adapterUtils'
import { normalizeLimit, quoteIdentifier } from '@backend/queryPolicy'
import { attachRowEditing } from '@backend/rowChanges'
import { attachTableOperations } from '@backend/tableOperations'
import { SqliteConnection } from './connection'

function sqliteAdapter(): DbDriver {
  const driver = adapterBase('sqlite', 'SQLite', 'sqlite')
  driver.capabilities = { ...driver.capabilities, explain: true, fileBased: true, ddl: true, updatableResult: true, import: true }
  driver.open = async (config, _password, runtime) => {
    const path = config.filePath || config.sqlitePath
    if (!path) throw new Error('SQLite filePath is required')
    if (!runtime || !isAbsolute(runtime.appExecPath)) throw new Error('SQLite requires a host-managed subprocess runtime')
    if (path !== ':memory:' && !config.createIfMissing && !existsSync(path)) throw new Error('SQLite file does not exist; enable createIfMissing to create it')
    if (config.createIfMissing && !config.options?.readOnly) mkdirSync(dirname(path), { recursive: true })
    const raw = new SqliteConnection(path, !!config.options?.readOnly, runtime)
    try { await raw.ready } catch (error) { await raw.close(); throw error }
    const handle: DriverHandle = { id: 'sqlite', raw, config, database: 'main', readOnly: !!config.options?.readOnly, runtime: { transaction: false } }
    void raw.exited.then(() => { handle.closed = true })
    return handle
  }
  driver.close = async h => { await (h.raw as SqliteConnection).close(); h.closed = true }
  driver.cancel = async h => { await driver.close(h); return true }
  driver.execute = async (h, sql, opts) => {
    opts?.signal?.throwIfAborted()
    const abort = () => { void driver.cancel!(h) }
    opts?.signal?.addEventListener('abort', abort, { once: true })
    try { return await (h.raw as SqliteConnection).execute(sql, opts?.params, normalizeLimit(opts?.maxRows)) }
    finally { opts?.signal?.removeEventListener('abort', abort) }
  }
  driver.transaction = async (h, operation, signal) => {
    if ((operation === 'begin') === !!h.runtime?.transaction) throw new Error('Invalid transaction state')
    await driver.execute(h, operation.toUpperCase(), { signal }); h.runtime!.transaction = operation === 'begin'
  }
  driver.explain = (h, sql, options) => driver.execute(h, `EXPLAIN QUERY PLAN ${sql}`, options)
  driver.listDatabases = async () => ['main']
  driver.listTables = async h => {
    const result = await driver.execute(h, "SELECT name, type FROM sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%'", { maxRows: 10000 })
    return result.rows.map(row => ({ name: String(row[0]), type: row[1] === 'view' ? 'view' : 'table', database: 'main' }))
  }
  driver.describeTable = async (h, _scope, table) => {
    const result = await driver.execute(h, `PRAGMA table_info(${quoteIdentifier(table)})`)
    const columns = result.rows.map(row => ({ name: String(row[1]), dataType: String(row[2]), nullable: row[3] === '0', default: row[4], defaultValue: row[4], primaryKey: Number(row[5]) > 0 }))
    const indexList = await driver.execute(h, `PRAGMA index_list(${quoteIdentifier(table)})`)
    const indexes: NonNullable<import('@backend/contracts/ssh-db').TableDetail['indexes']> = []
    for (const row of indexList.rows) { const name = String(row[1]); const info = await driver.execute(h, `PRAGMA index_info(${quoteIdentifier(name)})`); indexes.push({ name, unique: Number(row[2]) === 1, columns: info.rows.map(item => String(item[2])) }) }
    const references = await driver.execute(h, `PRAGMA foreign_key_list(${quoteIdentifier(table)})`), foreignKeys = new Map<string, NonNullable<import('@backend/contracts/ssh-db').TableDetail['foreignKeys']>[number]>()
    for (const row of references.rows) { const name = `fk_${row[0]}`, fk = foreignKeys.get(name) || { name, columns: [], referencedTable: String(row[2]), referencedColumns: [] }; fk.columns.push(String(row[3])); fk.referencedColumns.push(String(row[4])); foreignKeys.set(name, fk) }
    return { table, columns, primaryKey: result.rows.filter(row => Number(row[5]) > 0).sort((a,b) => Number(a[5])-Number(b[5])).map(row => String(row[1])), indexes, foreignKeys: [...foreignKeys.values()] }
  }
  driver.completionCatalog = async h => {
    const tables = await driver.listTables(h, {}), result: import('@backend/contracts/ssh-db').CompletionCatalog = { dialect: 'sqlite', databases: ['main'], schemas: [], tables: [] }
    for (const table of tables.slice(0, 300)) { const detail = await driver.describeTable(h, {}, table.name); result.tables.push({ name: table.name, type: table.type, columns: detail.columns.map(column => ({ name: column.name, type: column.dataType, pk: column.primaryKey })), fks: detail.foreignKeys?.flatMap(fk => fk.columns.map((column, index) => ({ column, refTable: fk.referencedTable, refColumn: fk.referencedColumns[index] }))) }) }
    return result
  }
  driver.getDdl = async (h, _scope, table) => {
    const result = await driver.execute(h, 'SELECT sql FROM sqlite_schema WHERE name = ?', { params: [table] }); return String(result.rows[0]?.[0] || '')
  }
  return driver
}

const driver = sqliteAdapter()
driver.isolatedReadOnly = true
driver.canCloneReadOnly = handle => (handle.config.filePath || handle.config.sqlitePath) !== ':memory:'
attachRowEditing(driver, 'sqlite')
attachTableOperations(driver, 'sqlite')
const units: Record<string, string> = { page_count: 'pages', page_size: 'bytes/page', database_bytes: 'bytes', freelist_count: 'pages' }
driver.inspect = async (handle, kind, signal) => {
  if (kind !== 'resources') return undefined
  const result = await driver.execute(handle, 'SELECT page_count,page_size,page_count*page_size AS database_bytes,freelist_count FROM pragma_page_count(),pragma_page_size(),pragma_freelist_count()', { signal })
  return { ...result, columns: result.columns.map(column => ({ ...column, unit: units[column.name] })) }
}
export default driver
