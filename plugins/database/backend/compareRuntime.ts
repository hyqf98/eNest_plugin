import type { DbCompareInput, DbCompareResult, DbCompareStructureInput, DbCompareStructureResult } from '@backend/contracts/db-workbench'
import type { QueryResult } from '@backend/contracts/ssh-db'
import { compareResults } from '@backend/compare'
import { dbCancel, dbClose, dbExecute, dbOpen, dbSchemaDescribe, requireSession } from '@backend/dbService'
import { isReadQuery, normalizeLimit, splitSql } from '@backend/queryPolicy'

interface ComparisonRun {
  pluginId: string
  cancelled: boolean
  sessions: Set<string>
}

const activeRuns = new Map<string, ComparisonRun>()
const pendingCancels = new Map<string, number>()
const RUN_ID = /^[a-zA-Z0-9_-]{1,128}$/
const PENDING_CANCEL_TTL_MS = 30_000

function runKey(pluginId: string, comparisonId: string): string {
  return `${pluginId}:${comparisonId}`
}

function prunePendingCancels(now = Date.now()): void {
  for (const [key, expiresAt] of pendingCancels) {
    if (expiresAt <= now) pendingCancels.delete(key)
  }
}

function assertRunnable(run: ComparisonRun): void {
  if (run.cancelled) throw new Error('database comparison cancelled')
}

export async function dbCompare(pluginId: string, input: DbCompareInput): Promise<DbCompareResult> {
  const comparisonId = typeof input.comparisonId === 'string' ? input.comparisonId.trim() : ''
  if (comparisonId && !RUN_ID.test(comparisonId)) throw new Error('Invalid comparisonId')
  const key = comparisonId ? runKey(pluginId, comparisonId) : ''
  prunePendingCancels()
  if (key && pendingCancels.delete(key)) throw new Error('database comparison cancelled')
  if (key && activeRuns.has(key)) throw new Error('A comparison with this comparisonId is already running')

  const run: ComparisonRun = { pluginId, cancelled: false, sessions: new Set() }
  if (key) activeRuns.set(key, run)

  const readSide = async (side: { sessionKey: string; sql: string }): Promise<QueryResult> => {
    const original = requireSession(pluginId, side.sessionKey)
    assertRunnable(run)
    if (!original.driver.isolatedReadOnly) throw new Error('This driver cannot open an isolated read-only comparison connection')
    if (original.driver.canCloneReadOnly?.(original.handle) === false) throw new Error('The database cannot be compared through an independent connection; choose a persistent database first')
    if (!original.driver.isStructuredRead && splitSql(side.sql, original.driver.dialect).length !== 1) throw new Error('Compare one read-only statement per side')
    if (!(original.driver.isStructuredRead?.(side.sql) ?? isReadQuery(side.sql, original.driver.dialect))) throw new Error('Data comparison only accepts read queries')
    const clone = await dbOpen(pluginId, {
      config: {
        ...original.config,
        readOnly: true,
        ephemeralSecret: original.handle.password || original.config.ephemeralSecret,
        options: { ...original.config.options, readOnly: true }
      }
    })
    run.sessions.add(clone.sessionKey)
    try {
      assertRunnable(run)
      const result = await dbExecute(pluginId, { sessionKey: clone.sessionKey, sql: side.sql, maxRows: normalizeLimit(input.maxRows) })
      assertRunnable(run)
      return result
    } catch (error) {
      if (run.cancelled) throw new Error('database comparison cancelled')
      throw error
    } finally {
      run.sessions.delete(clone.sessionKey)
      await dbClose(pluginId, clone.sessionKey).catch(() => undefined)
    }
  }

  try {
    const sides = await Promise.allSettled([readSide(input.left), readSide(input.right)])
    assertRunnable(run)
    const failed = sides.find((side): side is PromiseRejectedResult => side.status === 'rejected')
    if (failed) throw failed.reason
    return compareResults(
      (sides[0] as PromiseFulfilledResult<QueryResult>).value,
      (sides[1] as PromiseFulfilledResult<QueryResult>).value,
      input
    )
  } finally {
    if (key) activeRuns.delete(key)
  }
}

export async function dbCompareStructure(pluginId: string, input: DbCompareStructureInput): Promise<DbCompareStructureResult> {
  const comparisonId = typeof input.comparisonId === 'string' ? input.comparisonId.trim() : ''
  if (comparisonId && !RUN_ID.test(comparisonId)) throw new Error('Invalid comparisonId')
  const key = comparisonId ? runKey(pluginId, comparisonId) : ''
  prunePendingCancels()
  if (key && pendingCancels.delete(key)) throw new Error('database comparison cancelled')
  if (key && activeRuns.has(key)) throw new Error('A comparison with this comparisonId is already running')

  const run: ComparisonRun = { pluginId, cancelled: false, sessions: new Set() }
  if (key) activeRuns.set(key, run)

  const readSide = async (side: { sessionKey: string; table: string }): Promise<unknown> => {
    const original = requireSession(pluginId, side.sessionKey)
    assertRunnable(run)
    const cloneable = !!original.driver.isolatedReadOnly && original.driver.canCloneReadOnly?.(original.handle) !== false
    if (!cloneable) {
      const detail = await dbSchemaDescribe(pluginId, { sessionKey: side.sessionKey, table: side.table })
      assertRunnable(run)
      return detail
    }
    const clone = await dbOpen(pluginId, {
      config: {
        ...original.config,
        readOnly: true,
        ephemeralSecret: original.handle.password || original.config.ephemeralSecret,
        options: { ...original.config.options, readOnly: true }
      }
    })
    run.sessions.add(clone.sessionKey)
    try {
      assertRunnable(run)
      const detail = await dbSchemaDescribe(pluginId, { sessionKey: clone.sessionKey, table: side.table })
      assertRunnable(run)
      return detail
    } catch (error) {
      if (run.cancelled) throw new Error('database comparison cancelled')
      throw error
    } finally {
      run.sessions.delete(clone.sessionKey)
      await dbClose(pluginId, clone.sessionKey).catch(() => undefined)
    }
  }

  try {
    const sides = await Promise.allSettled([readSide(input.left), readSide(input.right)])
    assertRunnable(run)
    const failed = sides.find((side): side is PromiseRejectedResult => side.status === 'rejected')
    if (failed) throw failed.reason
    return {
      left: (sides[0] as PromiseFulfilledResult<unknown>).value,
      right: (sides[1] as PromiseFulfilledResult<unknown>).value,
      snapshot: 'independent-query-snapshots',
      comparedAt: Date.now()
    }
  } finally {
    if (key) activeRuns.delete(key)
  }
}

export async function cancelComparison(pluginId: string, comparisonId: string): Promise<boolean> {
  if (!RUN_ID.test(comparisonId)) return false
  const key = runKey(pluginId, comparisonId)
  prunePendingCancels()
  const run = activeRuns.get(key)
  if (!run) {
    pendingCancels.set(key, Date.now() + PENDING_CANCEL_TTL_MS)
    return true
  }
  run.cancelled = true
  await Promise.allSettled([...run.sessions].map((sessionKey) => dbCancel(pluginId, { sessionKey })))
  return true
}
