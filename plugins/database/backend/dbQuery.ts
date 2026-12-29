/**
 * dbQuery.ts — 数据库查询执行：test/open/close、execute/explain、cancel、事务与补全入口
 */
import type { HostDbConnectionConfig as DbConnectionConfig } from '@backend/hostDbConfig'
import type { CompletionCatalog, CompletionResponse, DbCompletionInput, DbExecuteInput, DbSessionInfo, DbTestResult, QueryResult } from '@backend/contracts/ssh-db'
import { acquireDriver } from '@backend/driverRuntime'
import { buildCompletion, getCatalog, invalidateCatalog, setCatalog } from '@backend/completion'
import { isReadQuery, normalizeLimit, ResultBudget } from '@backend/queryPolicy'
import { planSqlScript } from '@backend/sqlScript'
import type { SqlScriptUnit } from '@backend/sqlScript'
import { transactionCommand, validateExecutionPlan } from '@backend/executionPolicy'
import type { DbDriverId } from '@backend/contracts/ssh-db'
import { hasForegroundWork, inSession, makeSessionKey, nextSessionSeq, requireSession, sessions, toSessionInfo, closeSession, normalizeReadOnly, assertWriteConfirmed, opening, logInfo, logWarn, waitForInspection, type DbSession } from './dbSessionCore'

let stopped = false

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

export async function dbClose(pluginId: string, sessionKey: string): Promise<boolean> {
  const s = sessions.get(sessionKey)
  if (s && s.pluginId !== pluginId) throw new Error('session does not belong to this plugin')
  opening.delete(sessionKey)
  if (s) await closeSession(s)
  return true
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
  if (hasForegroundWork(s)) throw new Error('Wait for the active query before changing transaction state')
  return inSession(s, 'transaction control', async () => { await driver.transaction!(s.handle, input.operation); return { active: !!s.handle.runtime?.transaction } })
}

export async function dbExecute(pluginId: string, input: DbExecuteInput, purpose: 'query' | 'explain' = 'query'): Promise<QueryResult> {
  const s = requireSession(pluginId, input.sessionKey), driver = s.driver
  const sql = String(input.sql ?? '')
  if (!sql.trim()) throw new Error('Query text is required')
  if (hasForegroundWork(s)) throw new Error('This console already has an active query; use another console for concurrent work')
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
  const runId = input.executionId || `run_${nextSessionSeq()}`
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(runId)) throw new Error('Invalid executionId')
  const controller = new AbortController()
  let finish!: () => void
  const finished = new Promise<void>(resolve => { finish = resolve })
  const active = { aborted: false, controller, finished, finish }
  s.running.set(runId, active)
  const timeout = setTimeout(() => controller.abort(new Error('Query timed out')), Math.max(100, Math.min(600000, input.timeoutMs || 30000)))
  const results: QueryResult[] = []
  try {
    // 先登记执行标识，再等前一次监控读取释放句柄。等待时仍能取消，下一轮采样也会主动跳过。
    if (s.inspection) await waitForInspection(s, controller.signal)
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

export async function dbCancel(pluginId: string, input: string | { sessionKey?: string; executionId?: string }): Promise<boolean> {
  const key = typeof input === 'string' ? input : String(input.sessionKey || '')
  const s = sessions.get(key)
  if (!s) return true
  if (s.pluginId !== pluginId) throw new Error('session does not belong to this plugin')
  if (!s.running.size && s.busyCancel) {
    s.busyCancel.cancel()
    await s.busyCancel.finished
    return true
  }
  const executionId = typeof input === 'string' ? undefined : input.executionId
  const running = [...s.running.entries()].filter(([id]) => !executionId || executionId === id)
  if (!running.length) { if (s.busyOperation && !s.inspection) await dbClose(pluginId, key); return true }
  for (const [, run] of running) { run.aborted = true; run.controller.abort(new Error('database query cancelled')) }
  const driver = s.driver
  if (!s.inspection && !driver.cancel && !driver.isStructuredRead) { await dbClose(pluginId, key); return true }
  await Promise.all(running.map(([, run]) => run.finished))
  return true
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

/** 插件关闭时清理其 DB 会话 */
export async function releaseDbSessions(pluginId: string): Promise<void> {
  stopped = true
  opening.clear()
  await Promise.allSettled([...sessions.values()].filter(s => s.pluginId === pluginId).map(s => dbClose(pluginId, s.sessionKey)))
}
