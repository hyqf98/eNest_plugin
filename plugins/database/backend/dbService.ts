import type { HostDbImportPreviewInput as DbImportPreviewInput, HostDbImportRunInput as DbImportRunInput } from '@backend/hostDbConfig'
import type { HostDbConnectionConfig as DbConnectionConfig } from '@backend/hostDbConfig'
/**
 * dbService — utility process only; no Electron main APIs.
 * 数据库会话 / 查询 / 补全 / applyChanges / 导入插件服务。
 * 业务配置保存在插件 KV；插件 facade 通过宿主通用能力解析选中文件与私有密钥。
 * Only facade-validated input reaches the drivers; the shell has no database dispatcher.
 */
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import type {
  BatchResult,
  CompletionCatalog,
  CompletionResponse,
  DbApplyChangesInput,
  DbCompletionInput,
  DbDriverId,
  DbExecuteInput,
  DbImportPreviewResult,
  DbImportRunResult,
  DbSchemaTreeInput,
  DbSessionInfo,
  DbTestResult,
  QueryResult,
  RowChange,
  SchemaObject,
  TableDetail
} from '@backend/contracts/ssh-db'
import { acquireDriver, driverDescriptors } from '@backend/driverRuntime'
import {
  buildCompletion,
  getCatalog,
  invalidateCatalog,
  isDdlSql,
  isWriteSql,
  setCatalog
} from '@backend/completion'
import { isReadQuery, normalizeLimit, ResultBudget } from '@backend/queryPolicy'
import { planSqlScript } from '@backend/sqlScript'
import type { SqlScriptUnit } from '@backend/sqlScript'
import { transactionCommand, validateExecutionPlan } from '@backend/executionPolicy'
import type { DbKeyScanInput, DbKeyScanResult, DbObjectDetail, DbObjectScope } from '@backend/contracts/db-workbench'
const logInfo = (_source: string, _message: string): void => {}
const logWarn = (_source: string, _message: string): void => {}
import type { DbDriver, DriverHandle } from '@backend/drivers'

export interface DbSession {
  sessionKey: string
  pluginId: string
  driverId: DbDriverId
  driver: DbDriver
  driverCompletion: boolean
  releaseDriver(): void
  handle: DriverHandle
  config: DbConnectionConfig
  readOnly: boolean
  openedAt: number
  busyOperation?: string
  /** 进行中的查询（cancel 用） */
  running: Map<string, { aborted: boolean; controller: AbortController; finished: Promise<void>; finish: () => void }>
}

const sessions = new Map<string, DbSession>()
let sessionSeq = 0
const opening = new Map<string, symbol>()
let stopped = false

async function inSession<T>(session: DbSession, operation: string, work: () => Promise<T>): Promise<T> {
  if (session.running.size || session.busyOperation) throw new Error(`This console is busy with ${session.busyOperation || 'a query'}; wait or open another console`)
  session.busyOperation = operation
  try { return await work() } finally { session.busyOperation = undefined }
}

function makeSessionKey(pluginId: string, driver: DbDriverId, hint?: string): string {
  sessionSeq += 1
  return `${pluginId}:${driver}:${hint ?? sessionSeq}:${Date.now().toString(36)}`
}

export function requireSession(pluginId: string, sessionKey: string): DbSession {
  const s = sessions.get(sessionKey)
  if (!s || s.handle.closed) throw new Error(`db session not found or closed: ${sessionKey}; reconnect`)
  if (s.pluginId !== pluginId) throw new Error('session does not belong to this plugin')
  return s
}

export async function dbTest(pluginId: string, config: DbConnectionConfig): Promise<DbTestResult> {
  const lease = await acquireDriver(config.driver)
  try { return await lease.provider.test(config, config.ephemeralSecret, lease.processRuntime) }
  finally { lease.release() }
}

export async function dbOpen(
  pluginId: string,
  input: { config: DbConnectionConfig; sessionKey?: string } | DbConnectionConfig
): Promise<DbSessionInfo> {
  const config =
    input && typeof input === 'object' && 'config' in input && (input as { config?: DbConnectionConfig }).config
      ? (input as { config: DbConnectionConfig; sessionKey?: string }).config
      : (input as DbConnectionConfig)
  const sessionKey =
    input && typeof input === 'object' && 'sessionKey' in input
      ? (input as { sessionKey?: string }).sessionKey
      : undefined
  if (!config?.driver) throw new Error('driver required')
  const password = config.ephemeralSecret
  if (stopped) throw new Error('database service is closing')
  const key = sessionKey || makeSessionKey(pluginId, config.driver)
  const epoch = Symbol(key)
  opening.set(key, epoch)
  let lease: Awaited<ReturnType<typeof acquireDriver>> | undefined
  try {
    lease = await acquireDriver(config.driver)
    if (stopped || opening.get(key) !== epoch) throw new Error('database opening cancelled')
    const previous = sessions.get(key)
    if (previous) await closeSession(previous)
    const driver = lease.provider
    const readOnly = normalizeReadOnly(config)
    const handle = await driver.open({ ...config, options: { ...(config.options ?? {}), readOnly } }, password, lease.processRuntime)
    if (stopped || opening.get(key) !== epoch) { await driver.close(handle); throw new Error('database opening cancelled') }
    handle.controller = new AbortController()
    handle.readOnly = readOnly
    const session: DbSession = {
      sessionKey: key, pluginId, driverId: config.driver, driver, driverCompletion: lease.completion, releaseDriver: lease.release,
      handle, config, readOnly, openedAt: Date.now(), running: new Map()
    }
    sessions.set(key, session)
    lease = undefined
    logInfo('db', `session opened ${key} driver=${config.driver}`)
    return toSessionInfo(session)
  } finally {
    if (opening.get(key) === epoch) opening.delete(key)
    lease?.release()
  }
}

function toSessionInfo(s: DbSession): DbSessionInfo {
  return {
    sessionKey: s.sessionKey,
    driver: s.driverId,
    host: s.config.host,
    database: s.config.database,
    filePath: s.config.filePath,
    readOnly: s.readOnly,
    openedAt: s.openedAt,
    transactionActive: !!s.handle.runtime?.transaction
  }
}

async function closeSession(s: DbSession): Promise<void> {
  if (sessions.get(s.sessionKey) === s) sessions.delete(s.sessionKey)
  s.handle.controller?.abort(new Error('database session closed'))
  for (const active of s.running.values()) { active.aborted = true; active.controller.abort(new Error('database session closed')) }
  invalidateCatalog(s.sessionKey)
  try { await s.driver.close(s.handle) }
  finally { s.releaseDriver() }
}
export async function dbClose(pluginId: string, sessionKey: string): Promise<boolean> {
  const s = sessions.get(sessionKey)
  if (s && s.pluginId !== pluginId) throw new Error('session does not belong to this plugin')
  opening.delete(sessionKey)
  if (s) await closeSession(s)
  return true
}

function normalizeReadOnly(config: DbConnectionConfig): boolean {
  return (
    config.options?.readOnly === true ||
    (config as { readOnly?: boolean }).readOnly === true
  )
}

/** prod / requireConfirm 连接上的写操作必须 confirmed:true */
function assertWriteConfirmed(s: DbSession, confirmed?: boolean, action = 'write'): void {
  const env = String((s.config as { env?: string }).env || s.config.options?.env || '').toLowerCase()
  const need =
    s.config.options?.requireConfirm === true ||
    env === 'prod' ||
    env === 'production' ||
    env === '生产'
  if (need && confirmed !== true) {
    throw new Error(`${action} requires confirmed=true on prod/protected connection`)
  }
}

export async function dbListSessions(pluginId: string): Promise<DbSessionInfo[]> {
  const owned = [...sessions.values()].filter(session => session.pluginId === pluginId)
  await Promise.allSettled(owned.filter(session => session.handle.closed && !session.running.size && !session.busyOperation).map(closeSession))
  return owned.filter(session => sessions.get(session.sessionKey) === session && !session.handle.closed).map(toSessionInfo)
}

export async function dbTransaction(pluginId: string, input: { sessionKey: string; operation: 'begin' | 'commit' | 'rollback' }): Promise<{ active: boolean }> {
  const s = requireSession(pluginId, input.sessionKey), driver = s.driver
  if (!['begin','commit','rollback'].includes(input.operation)) throw new Error('Invalid transaction operation')
  if (!driver.transaction) throw new Error('Transactions are not supported by this driver')
  if (s.running.size || s.busyOperation) throw new Error('Wait for the active query before changing transaction state')
  return inSession(s, 'transaction control', async () => { await driver.transaction!(s.handle, input.operation); return { active: !!s.handle.runtime?.transaction } })
}

export async function dbExecute(pluginId: string, input: DbExecuteInput, purpose: 'query' | 'explain' = 'query'): Promise<QueryResult> {
  const s = requireSession(pluginId, input.sessionKey), driver = s.driver
  const sql = String(input.sql ?? '')
  if (!sql.trim()) throw new Error('Query text is required')
  if (s.running.size || s.busyOperation) throw new Error('This console already has an active query; use another console for concurrent work')
  if (input.surface === 'quick' && s.handle.runtime?.transaction) throw new Error('Quick needs a separate console while a desktop transaction is active')
  if (input.surface === 'quick' && (!s.readOnly || !driver.isolatedReadOnly)) throw new Error('Quick requires an independent read-only console supported by this driver; reopen with options.readOnly=true or continue in the desktop workspace')
  const structuredRead = driver.isStructuredRead?.(sql)
  const dialect = driver.dialect
  const plan: SqlScriptUnit[] = structuredRead === undefined ? planSqlScript(sql, dialect) : [{ sql, start: 0, end: sql.length, contentEnd: sql.length, line: 1, endLine: 1, kind: 'statement', delimiter: ';' }]
  if (structuredRead === undefined) validateExecutionPlan(plan, dialect, !!s.handle.runtime?.transaction, !!driver.transaction)
  const statements = plan.filter(unit => unit.kind !== 'directive')
  if (!statements.length) throw new Error('Query text contains no executable SQL')
  const read = structuredRead ?? isReadQuery(sql, dialect)
  if (purpose === 'explain' && (!driver.explain || !read || statements.length !== 1)) throw new Error(!driver.explain ? 'Execution plan unavailable for this driver' : 'Execution plan accepts exactly one read query')
  if ((s.readOnly || input.surface === 'quick') && !read) throw new Error('Read-only/Quick console rejects writes; continue in the desktop workspace')
  if (!read) assertWriteConfirmed(s, input.confirmed, 'database write')
  if (input.surface === 'quick' && statements.length !== 1) throw new Error('Quick accepts one read-only statement at a time')
  if (input.params && statements.length !== 1) throw new Error('Parameters require one statement per execution')
  const runId = input.executionId || `run_${++sessionSeq}`
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(runId)) throw new Error('Invalid executionId')
  const controller = new AbortController()
  let finish!: () => void
  const finished = new Promise<void>(resolve => { finish = resolve })
  const active = { aborted: false, controller, finished, finish }
  s.running.set(runId, active)
  const timeout = setTimeout(() => controller.abort(new Error('Query timed out')), Math.max(100, Math.min(600000, input.timeoutMs || 30000)))
  const results: QueryResult[] = []
  try {
    const budget = new ResultBudget()
    for (const [index, unit] of statements.entries()) {
      controller.signal.throwIfAborted()
      try {
        if (structuredRead === undefined) validateExecutionPlan([unit], dialect, !!s.handle.runtime?.transaction, !!driver.transaction)
        const control = purpose === 'query' && structuredRead === undefined ? transactionCommand(unit, dialect) : undefined
        const options = { maxRows: normalizeLimit(input.maxRows, input.surface === 'quick'), timeoutMs: input.timeoutMs, params: input.params, signal: controller.signal, executionId: runId }
        let result: QueryResult
        if (purpose === 'explain') result = await driver.explain!(s.handle, unit.sql, options)
        else if (control) {
          await driver.transaction!(s.handle, control, controller.signal)
          result = { columns: [], rows: [], rowCount: 0, durationMs: 0, sql: unit.sql }
        } else result = await driver.execute(s.handle, unit.sql, options)
        if (sessions.get(s.sessionKey) !== s || active.aborted || controller.signal.aborted) throw new Error('database query cancelled')
        // A procedure/batch may return multiple recordsets. Keep their independent schemas
        // and the single originating execution id instead of nesting/mixing their rows.
        for (const recordset of result.results || [result]) {
          recordset.executionId = runId; recordset.transactionActive = !!s.handle.runtime?.transaction
          for (const row of recordset.rows) budget.add(row)
          results.push(recordset)
        }
        if (!read) invalidateCatalog(s.sessionKey)
      } catch (error) {
        if (controller.signal.aborted) throw error
        throw new Error(`SQL unit ${index + 1} (lines ${unit.line}–${unit.endLine}): ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const first = results[0] || { columns: [], rows: [], rowCount: 0, durationMs: 0 }
    return { ...first, executionId: runId, transactionActive: !!s.handle.runtime?.transaction, ...(results.length > 1 ? { results } : {}) }
  } catch (error) { if (controller.signal.aborted) throw new Error(active.aborted ? 'database query cancelled' : 'database query timed out'); throw error }
  finally { clearTimeout(timeout); s.running.delete(runId); finish() }
}

export async function dbExplain(pluginId: string, input: { sessionKey: string; sql: string }): Promise<QueryResult> {
  return dbExecute(pluginId, input, 'explain')
}

export async function dbScanKeys(pluginId: string, input: DbKeyScanInput): Promise<DbKeyScanResult> {
  const session = requireSession(pluginId, input.sessionKey), driver = session.driver
  if (!driver.scanKeys) throw new Error('This driver does not provide key scanning')
  for (const value of [input.cursor, input.match]) if (value !== undefined && (typeof value !== 'string' || value.length > 1024)) throw new Error('Invalid key scan cursor or pattern')
  return inSession(session, 'key scanning', () => driver.scanKeys!(session.handle, { cursor: input.cursor, match: input.match, count: normalizeLimit(input.count, true) },
    AbortSignal.any([session.handle.controller!.signal, AbortSignal.timeout(5000)])))
}

export async function dbObjectsList(pluginId: string, input: DbObjectScope & { sessionKey: string }): Promise<SchemaObject[]> {
  const session = requireSession(pluginId, input.sessionKey), driver = session.driver
  if (!driver.listObjects) throw new Error('This driver does not provide a named object catalog')
  return inSession(session, 'object catalog', () => driver.listObjects!(session.handle, input, AbortSignal.any([session.handle.controller!.signal, AbortSignal.timeout(8000)])))
}

export async function dbObjectDetails(pluginId: string, input: DbObjectScope & { sessionKey: string; name: string }): Promise<DbObjectDetail> {
  const session = requireSession(pluginId, input.sessionKey), driver = session.driver
  if (!driver.describeObject) throw new Error('This driver does not provide extended object metadata')
  if (typeof input.name !== 'string' || !input.name || input.name.length > 256 || input.name.includes('\0')) throw new Error('Invalid object name')
  return inSession(session, 'extended object metadata', () => driver.describeObject!(session.handle, input, AbortSignal.any([session.handle.controller!.signal, AbortSignal.timeout(8000)])))
}

export async function dbCancel(pluginId: string, input: string | { sessionKey?: string; executionId?: string }): Promise<boolean> {
  const key = typeof input === 'string' ? input : String(input.sessionKey || '')
  const s = sessions.get(key)
  if (!s) return true
  if (s.pluginId !== pluginId) throw new Error('session does not belong to this plugin')
  const executionId = typeof input === 'string' ? undefined : input.executionId
  const running = [...s.running.entries()].filter(([id]) => !executionId || executionId === id)
  if (!running.length) { if (s.busyOperation) await dbClose(pluginId, key); return true }
  for (const [, run] of running) { run.aborted = true; run.controller.abort(new Error('database query cancelled')) }
  const driver = s.driver
  if (!driver.cancel && !driver.isStructuredRead) { await dbClose(pluginId, key); return true }
  await Promise.all(running.map(([, run]) => run.finished))
  return true
}

export async function dbApplyChanges(pluginId: string, input: DbApplyChangesInput): Promise<BatchResult> {
  const s = requireSession(pluginId, input.sessionKey)
  const driver = s.driver
  if (!driver.applyBatch) throw new Error(`driver ${s.driverId} does not support applyChanges`)
  if (s.readOnly) throw new Error('read-only connection rejects applyChanges')
  assertWriteConfirmed(s, input.confirmed, 'applyChanges')
  const mode = input.mode === 'continue' ? 'continue' : 'stop-on-error'
  return inSession(s, 'row changes', () => driver.applyBatch!(s.handle, (input.changes ?? []) as RowChange[], mode))
}

async function schemaTree(
  pluginId: string,
  input: DbSchemaTreeInput & { node?: { type?: string; database?: string; schema?: string; table?: string } }
): Promise<SchemaObject[]> {
  const s = requireSession(pluginId, input.sessionKey)
  const driver = s.driver
  // 兼容插件传 node.type 作为 parent
  const parent =
    input.parent ??
    (input.node?.type === 'root' || !input.node?.type
      ? 'root'
      : ['table','view','collection','key','measurement','supertable'].includes(input.node.type)
        ? 'table'
        : input.node.type)
  const scope = {
    database: input.database ?? input.node?.database ?? s.config.database,
    schema: input.schema ?? input.node?.schema ?? s.config.options?.schema
  }
  const filter = input.filter?.toLowerCase()

  if (!parent || parent === 'root') {
    // 连接层：库列表 +（无 schemas 的驱动直接表）
    const databases = await driver.listDatabases(s.handle)
    if (!driver.capabilities.schemas && databases.length <= 1) {
      const tables = await driver.listTables(s.handle, scope)
      const filtered = filter ? tables.filter((t) => t.name.toLowerCase().includes(filter)) : tables
      return [
        {
          name: databases[0] ?? scope.database ?? 'main',
          type: 'database',
          children: filtered
        }
      ]
    }
    return databases
      .filter((d) => !filter || d.toLowerCase().includes(filter))
      .map((d) => ({ name: d, type: 'database' as const, database: d }))
  }

  if (parent === 'database') {
    if (driver.capabilities.schemas) {
      const schemas = await driver.listSchemas(s.handle, scope.database)
      return schemas
        .filter((sc) => !filter || sc.toLowerCase().includes(filter))
        .map((sc) => ({ name: sc, type: 'schema' as const, schema: sc, database: scope.database }))
    }
    const tables = await driver.listTables(s.handle, scope)
    const filtered = filter ? tables.filter((t) => t.name.toLowerCase().includes(filter)) : tables
    return filtered
  }

  if (parent === 'schema') {
    const tables = await driver.listTables(s.handle, scope)
    const filtered = filter ? tables.filter((t) => t.name.toLowerCase().includes(filter)) : tables
    return filtered
  }

  const tableName = input.table ?? input.node?.table
  if (['table','view','collection','key','measurement','supertable'].includes(parent) && tableName) {
    const detail = await driver.describeTable(s.handle, scope, tableName)
    return detail.columns
      .filter((c) => !filter || c.name.toLowerCase().includes(filter))
      .map((c) => ({
        name: c.name,
        type: 'column' as const,
        schema: scope.schema,
        database: scope.database,
        column: c
      }))
  }

  return []
}

export async function dbSchemaTree(pluginId: string, input: DbSchemaTreeInput): Promise<SchemaObject[]> {
  return inSession(requireSession(pluginId, input.sessionKey), 'schema discovery', () => schemaTree(pluginId, input))
}

export async function dbSchemaDescribe(
  pluginId: string,
  input: { sessionKey: string; database?: string; schema?: string; table: string }
): Promise<TableDetail> {
  const s = requireSession(pluginId, input.sessionKey)
  const driver = s.driver
  return inSession(s, 'object metadata', () => driver.describeTable(s.handle, { database: input.database, schema: input.schema }, input.table))
}

export async function dbSchemaDdl(
  pluginId: string,
  input: { sessionKey: string; database?: string; schema?: string; table: string }
): Promise<string> {
  const s = requireSession(pluginId, input.sessionKey)
  const driver = s.driver
  if (!driver.getDdl) throw new Error(`driver ${s.driverId} does not support ddl`)
  return inSession(s, 'DDL inspection', () => driver.getDdl!(s.handle, { database: input.database, schema: input.schema }, input.table))
}

export async function dbCompletion(
  pluginId: string,
  input: DbCompletionInput
): Promise<CompletionResponse> {
  const s = requireSession(pluginId, input.sessionKey)
  const driver = s.driver
  const empty = () => { const cursor = input.cursor ?? input.sql.length; return { items: [], replace: { from: cursor, to: cursor } } }
  const complete = s.driverCompletion && typeof driver.complete === 'function' ? driver.complete.bind(driver) : undefined
  if (input.providerOnly && !complete) return empty()
  const database = input.database ?? s.config.database
  const schema = input.schema ?? s.config.options?.schema
  let catalog: CompletionCatalog | null = getCatalog(s.sessionKey, database, schema)
  if (!catalog && !s.running.size && !s.busyOperation) {
    try {
      catalog = await inSession(s, 'completion metadata', () => driver.completionCatalog(s.handle, { database, schema }))
      if (sessions.get(s.sessionKey) !== s) throw new Error('database session closed')
      setCatalog(s.sessionKey, database, schema, catalog)
    } catch (err) {
      logWarn('db', `completion catalog load failed: ${(err as Error).message}`)
      catalog = null
    }
  }
  return complete?.(input, catalog) || (input.providerOnly ? empty() : buildCompletion({ input, dialect: driver.dialect, catalog }))
}

export const dbDialectsList = driverDescriptors

export async function dbReleaseView(viewToken: string): Promise<void> {
  await Promise.allSettled([...sessions.values()].map(session => session.driver.releaseView?.(session.handle, viewToken)))
}

export async function dbInvokeView(pluginId: string, request: {
  sessionKey: string; driverId: string; viewId: string; viewToken: string; operation: string; input: unknown;
  authorize(write: boolean): Promise<void>;
}): Promise<unknown> {
  const session = requireSession(pluginId, request.sessionKey)
  if (session.driverId !== request.driverId || !session.driver.invokeView) throw new Error('数据库会话与页面扩展不匹配')
  const write = session.driver.isViewWrite?.(request.viewId, request.operation)
  if (typeof write !== 'boolean') throw new Error('扩展页面未声明此操作')
  if (write && session.readOnly) throw new Error('只读连接不允许此操作')
  await request.authorize(write)
  if (requireSession(pluginId, request.sessionKey) !== session) throw new Error('数据库会话已更新，请重开页面')
  return inSession(session, 'driver view', () => session.driver.invokeView!(session.handle, request.viewId, request.operation, request.input,
    AbortSignal.any([session.handle.controller!.signal, AbortSignal.timeout(10_000)]), request.viewToken))
}

// —— CSV 导入（Spec DB-G P0 最小）——

const MAX_IMPORT_BYTES = 64 * 1024 * 1024
const MAX_CSV_ROW_BYTES = 1024 * 1024

/** CSV is parsed in the utility process, one logical row at a time. */
async function* csvRows(input: { csvText?: string; filePath?: string; options?: { delimiter?: string } }): AsyncGenerator<string[]> {
  const delimiter = input.options?.delimiter || ','
  if (delimiter.length !== 1) throw new Error('CSV delimiter must be one character')
  let source: AsyncIterable<string>
  let file: ReturnType<typeof createReadStream> | undefined
  if (input.csvText !== undefined) {
    if (Buffer.byteLength(input.csvText) > MAX_IMPORT_BYTES) throw new Error('CSV input exceeds 64 MiB')
    source = (async function* () { yield input.csvText! })()
  } else if (input.filePath) {
    const path = resolve(input.filePath)
    if ((await stat(path)).size > MAX_IMPORT_BYTES) throw new Error('CSV input exceeds 64 MiB')
    file = createReadStream(path, { encoding: 'utf8' })
    source = file as AsyncIterable<string>
  } else throw new Error('csvText or filePath required')
  let cell = '', row: string[] = [], quoted = false, quotePending = false, skipLf = false, bytes = 0, rowBytes = 0
  try {
    for await (const chunk of source) {
      bytes += Buffer.byteLength(chunk)
      if (bytes > MAX_IMPORT_BYTES) throw new Error('CSV input exceeds 64 MiB')
      for (const ch of chunk) {
        rowBytes += Buffer.byteLength(ch)
        if (rowBytes > MAX_CSV_ROW_BYTES) throw new Error('CSV row exceeds 1 MiB')
        if (skipLf) { skipLf = false; if (ch === '\n') continue }
        if (quotePending) {
          quotePending = false
          if (ch === '"') { cell += '"'; continue }
          quoted = false
        }
        if (quoted) { if (ch === '"') quotePending = true; else cell += ch; continue }
        if (ch === '"' && cell.length === 0) { quoted = true; continue }
        if (ch === delimiter) { row.push(cell); cell = ''; continue }
        if (ch === '\n' || ch === '\r') {
          if (row.length || cell.length) { row.push(cell); yield row }
          cell = ''; row = []; rowBytes = 0; skipLf = ch === '\r'; continue
        }
        cell += ch
      }
    }
    if (quoted && !quotePending) throw new Error('CSV contains an unterminated quoted field')
    if (row.length || cell.length) { row.push(cell); yield row }
  } finally { file?.destroy() }
}

export async function dbImportPreview(pluginId: string, input: DbImportPreviewInput): Promise<DbImportPreviewResult> {
  const s = requireSession(pluginId, input.sessionKey), driver = s.driver
  if (!driver.capabilities.import || !driver.importPreview) throw new Error('Import preview is unavailable for this driver')
  const sampleN = Math.max(1, Math.min(100, input.options?.sampleRows || 20))
  let columns: string[] = [], count = 0
  const sampleRows: string[][] = []
  for await (const row of csvRows(input)) {
    if (sessions.get(s.sessionKey) !== s) throw new Error('database import cancelled')
    if (!columns.length) {
      columns = input.options?.hasHeader === false ? row.map((_, i) => `col_${i + 1}`) : row
      if (input.options?.hasHeader !== false) continue
    }
    count++
    if (count % 250 === 0) await new Promise<void>(resolve => setImmediate(resolve))
    if (sampleRows.length < sampleN) sampleRows.push(row)
  }
  const targetCols = input.options?.columns ?? columns
  return { columns, sampleRows, totalRowsEstimate: count,
    mappedColumns: columns.map((c, i) => ({ source: c, target: targetCols[i] ?? c })),
    sqlPreview: sampleRows.slice(0, 3).map(row => driver.importPreview!(s.handle, { type: 'insert', table: input.table, values: Object.fromEntries(targetCols.map((name, i) => [name, row[i]])) })) }
}

async function importRun(pluginId: string, input: DbImportRunInput): Promise<DbImportRunResult> {
  const s = requireSession(pluginId, input.sessionKey), driver = s.driver
  if (s.readOnly) throw new Error('Read-only connection rejects import')
  if (!driver.capabilities.import || !driver.applyBatch) throw new Error('Import unavailable for this driver')
  if (input.options?.conflict && input.options.conflict !== 'insert') throw new Error('Only insert conflict policy is currently supported')
  assertWriteConfirmed(s, input.confirmed, 'import')
  const started = Date.now(); let columns: string[] = [], target: string[] = [], inserted = 0, failed = 0
  const errors: string[] = [], batch: RowChange[] = []
  const flush = async () => {
    if (!batch.length) return
    const result = await driver.applyBatch!(s.handle, batch.splice(0), 'continue')
    for (const row of result.results) { if (row.ok) inserted++; else { failed++; if (errors.length < 20) errors.push(row.error || 'Insert failed') } }
  }
  for await (const row of csvRows(input)) {
    if (sessions.get(s.sessionKey) !== s || s.handle.closed) throw new Error('database import cancelled')
    if (!columns.length) { columns = input.options?.hasHeader === false ? row.map((_, i) => `col_${i + 1}`) : row; target = input.options?.columns || columns; if (input.options?.hasHeader !== false) continue }
    if (row.length !== target.length) { failed++; if (errors.length < 20) errors.push('CSV column count does not match target'); continue }
    batch.push({ type: 'insert', table: input.table, values: Object.fromEntries(target.map((name, i) => [name, row[i] === '' ? null : row[i]])) })
    if (batch.length >= 200) await flush()
  }
  await flush()
  return { ok: failed === 0, inserted, failed, errors: errors.length ? errors : undefined, durationMs: Date.now() - started }
}

export async function dbImportRun(pluginId: string, input: DbImportRunInput): Promise<DbImportRunResult> {
  return inSession(requireSession(pluginId, input.sessionKey), 'CSV import', () => importRun(pluginId, input))
}

/** 插件关闭时清理其 DB 会话 */
export async function releaseDbSessions(pluginId: string): Promise<void> {
  stopped = true
  opening.clear()
  await Promise.allSettled([...sessions.values()].filter(s => s.pluginId === pluginId).map(s => dbClose(pluginId, s.sessionKey)))
}
