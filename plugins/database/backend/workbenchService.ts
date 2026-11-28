import { randomUUID } from 'node:crypto'
import type { DbInspection, DbInspectionKind, DbWorkbenchRequest } from '@backend/contracts/db-workbench'
import type { QueryResult, TableRef } from '@backend/contracts/ssh-db'
import { driverDescriptors } from '@backend/driverRuntime'
import { dbOpen, dbClose, dbExecute, dbCancel, dbTransaction, dbTest, dbScanKeys, dbObjectsList, dbObjectDetails, dbSchemaDescribe, requireSession } from '@backend/dbService'
import { isReadQuery, normalizeLimit, splitSql } from '@backend/queryPolicy'
import { compareResults } from '@backend/compare'

async function inspect(pluginId: string, sessionKey: string, kind: DbInspectionKind): Promise<DbInspection> {
  if (!['client','sessions','resources','locks','queries','jobs'].includes(kind)) throw new Error('Unknown inspection kind')
  const session = requireSession(pluginId, sessionKey), driver = session.driver
  const base = { kind, source: kind === 'client' ? 'enest-client' as const : 'database-server' as const, sampledAt: Date.now() }
  if (kind === 'client') {
    const runtime = session.handle.runtime || {}
    const counters = Object.entries(runtime).filter(([key, value]) => ['created','activeCount','total','active','waiting','transaction','backendPid'].includes(key) && ['number','boolean'].includes(typeof value))
    return { ...base, state: 'available', columns: [{ name: 'metric' }, { name: 'value' }], rows: [['transport', driver.capabilities.fileBased ? 'local file handle' : driver.clientTransport || 'client connection'], ['active queries', session.running.size], ...counters], note: 'Only eNest client connections are shown. These are not all database-server sessions; cumulative created connections are not current pool size.' }
  }
  try {
    if (session.running.size || session.busyOperation || session.handle.runtime?.transaction) return { ...base, state: 'not-configured', columns: [], rows: [], reason: 'This console is busy or holds a transaction. Open a dedicated monitoring console.' }
    const result = await driver.inspect?.(session.handle, kind, AbortSignal.any([session.handle.controller!.signal, AbortSignal.timeout(5000)]))
    if (!result) return { ...base, state: 'unsupported', columns: [], rows: [], reason: 'The driver does not implement this inspection.' }
    return { ...base, state: 'available', columns: result.columns, rows: result.rows, note: kind === 'queries' ? 'Server-provided data: cumulative query digests and local eNest history are distinct; unavailable collectors are not enabled automatically.' : undefined }
  } catch (error) {
    const reason = (error as Error).message
    return { ...base, state: /permission|denied|privilege|authorized/i.test(reason) ? 'permission-denied' : /exist|unknown table|undefined|not found/i.test(reason) ? 'not-configured' : 'error', columns: [], rows: [], reason }
  }
}

export async function browse(pluginId: string, input: { sessionKey: string; table: TableRef; maxRows?: number; surface?: 'quick' | 'shell' }): Promise<QueryResult> {
  const session = requireSession(pluginId, input.sessionKey), driver = session.driver, max = normalizeLimit(input.maxRows, input.surface === 'quick')
  const table = input.table
  if (!table?.table) throw new Error('Object name required')
  if (!driver.browseQuery) throw new Error('This driver does not provide object browsing')
  const browseSql = await driver.browseQuery(session.handle, table, max)
  const result = await dbExecute(pluginId, { sessionKey: input.sessionKey, sql: browseSql, maxRows: max, surface: input.surface })
  if (driver.capabilities.updatableResult) {
    const detail = await driver.describeTable(session.handle, table, table.table)
    const keyColumns = detail.primaryKey || detail.columns.filter(column => column.primaryKey || column.pk).map(column => column.name)
    const indices = keyColumns.map(name => result.columns.findIndex(column => column.name === name))
    if (keyColumns.length && indices.every(index => index >= 0)) {
      result.rowIdentity = { keyColumns, keys: result.rows.map(row => indices.map(index => row[index])) }
      for (const column of result.columns) column.primaryKey = keyColumns.includes(column.name)
    }
  }
  result.editable = !session.readOnly && !!result.rowIdentity && driver.capabilities.updatableResult
  return result
}

export async function dbWorkbenchService(pluginId: string, request: DbWorkbenchRequest): Promise<unknown> {
  switch (request.action) {
    case 'drivers.list': return driverDescriptors()
    case 'test': return dbTest(pluginId, request.input)
    case 'browse': return browse(pluginId, request.input)
    case 'keys.scan': case 'redis.scan': return dbScanKeys(pluginId, request.input)
    case 'objects.list': return dbObjectsList(pluginId, request.input)
    case 'objects.describe': return dbObjectDetails(pluginId, request.input)
    case 'table.page': {
      const session = requireSession(pluginId, request.input.sessionKey), driver = session.driver
      if (!driver.tablePage) throw new Error('This driver does not provide table paging')
      if (session.running.size) throw new Error('Wait for the active query before browsing a table')
      const detail = await dbSchemaDescribe(pluginId, { sessionKey: request.input.sessionKey, ...request.input.table })
      const primaryKey = detail.primaryKey || detail.columns.filter(column => column.primaryKey || column.pk).map(column => column.name)
      const query = driver.tablePage(session.handle, { ...request.input, limit: normalizeLimit(request.input.limit, request.input.surface === 'quick') }, detail.columns.map(column => column.name), primaryKey)
      const result = await dbExecute(pluginId, { sessionKey: request.input.sessionKey, sql: query.sql, params: query.params, maxRows: query.limit, surface: request.input.surface })
      const indices = primaryKey.map(name => result.columns.findIndex(column => column.name === name))
      if (primaryKey.length && indices.every(index => index >= 0) && driver.capabilities.updatableResult) result.rowIdentity = { keyColumns: primaryKey, keys: result.rows.map(row => indices.map(index => row[index])) }
      return { ...result, editable: !session.readOnly && !!result.rowIdentity && driver.capabilities.updatableResult, page: { offset: query.offset, limit: query.limit, hasMore: !!result.truncated, stableOrder: query.stableOrder } }
    }
    case 'table.design.preview': {
      const session = requireSession(pluginId, request.input.sessionKey)
      if (!session.driver.tableDesign) throw new Error('This driver does not provide a table designer')
      return session.driver.tableDesign(session.handle, request.input.design)
    }
    case 'table.design.apply': {
      const session = requireSession(pluginId, request.input.sessionKey)
      if (session.readOnly) throw new Error('Read-only connections cannot change table design')
      if (!session.driver.tableDesign) throw new Error('This driver does not provide a table designer')
      if (session.handle.runtime?.transaction) throw new Error('Finish the current transaction before applying table design')
      if (request.input.confirmed !== true) throw new Error('Review the generated SQL and confirm before applying table design')
      const preview = session.driver.tableDesign(session.handle, request.input.design), started = Date.now(), executionId = randomUUID()
      const result = await dbExecute(pluginId, { sessionKey: request.input.sessionKey, sql: preview.sql, confirmed: true, executionId })
      return { executionId, results: result.results || [result], durationMs: Date.now() - started, state: 'completed', transactionActive: result.transactionActive }
    }
    case 'execute': {
      const started = Date.now(), executionId = request.input.executionId || randomUUID()
      const result = await dbExecute(pluginId, { ...request.input, executionId })
      return { executionId, results: result.results || [result], durationMs: Date.now() - started, state: 'completed', transactionActive: result.transactionActive }
    }
    case 'cancel': return dbCancel(pluginId, request.input)
    case 'transaction': return dbTransaction(pluginId, request.input)
    case 'inspect': return inspect(pluginId, request.input.sessionKey, request.input.kind)
    case 'compare': {
      const readSide = async (side: { sessionKey: string; sql: string }) => {
        const original = requireSession(pluginId, side.sessionKey)
        if (!original.driver.isolatedReadOnly) throw new Error('This driver cannot open an isolated read-only comparison connection')
        if (original.driver.canCloneReadOnly?.(original.handle) === false) throw new Error('The database cannot be compared through an independent connection; choose a persistent database first')
        if (!original.driver.isStructuredRead && splitSql(side.sql, original.driver.dialect).length !== 1) throw new Error('Compare one read-only statement per side')
        if (!(original.driver.isStructuredRead?.(side.sql) ?? isReadQuery(side.sql, original.driver.dialect))) throw new Error('Data comparison only accepts read queries')
        const clone = await dbOpen(pluginId, { config: { ...original.config, readOnly: true, ephemeralSecret: original.handle.password || original.config.ephemeralSecret, options: { ...original.config.options, readOnly: true } } })
        try { return await dbExecute(pluginId, { sessionKey: clone.sessionKey, sql: side.sql, maxRows: normalizeLimit(request.input.maxRows) }) }
        finally { await dbClose(pluginId, clone.sessionKey) }
      }
      const sides = await Promise.allSettled([readSide(request.input.left), readSide(request.input.right)])
      const failed = sides.find(side => side.status === 'rejected'); if (failed?.status === 'rejected') throw failed.reason
      return compareResults((sides[0] as PromiseFulfilledResult<QueryResult>).value, (sides[1] as PromiseFulfilledResult<QueryResult>).value, request.input)
    }
    default: throw new Error('Unknown database workbench action')
  }
}
