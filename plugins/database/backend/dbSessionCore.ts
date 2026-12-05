/**
 * dbSessionCore.ts — 数据库会话核心：会话表、占用守卫、归属校验与写确认策略
 */
import type { HostDbConnectionConfig as DbConnectionConfig } from '@backend/hostDbConfig'
import type { DbDriverId, DbSessionInfo } from '@backend/contracts/ssh-db'
import { invalidateCatalog } from '@backend/completion'
import type { DbDriver, DriverHandle } from '@backend/drivers'

const logInfo = (_source: string, _message: string): void => {}
const logWarn = (_source: string, _message: string): void => {}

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

export const sessions = new Map<string, DbSession>()
export const opening = new Map<string, symbol>()

export async function inSession<T>(session: DbSession, operation: string, work: () => Promise<T>): Promise<T> {
  if (session.running.size || session.busyOperation) throw new Error(`This console is busy with ${session.busyOperation || 'a query'}; wait or open another console`)
  session.busyOperation = operation
  try { return await work() } finally { session.busyOperation = undefined }
}

export function nextSessionSeq(): number {
  sessionSeq += 1
  return sessionSeq
}

let sessionSeq = 0

export function makeSessionKey(pluginId: string, driver: DbDriverId, hint?: string): string {
  return `${pluginId}:${driver}:${hint ?? nextSessionSeq()}:${Date.now().toString(36)}`
}

export function requireSession(pluginId: string, sessionKey: string): DbSession {
  const s = sessions.get(sessionKey)
  if (!s || s.handle.closed) throw new Error(`db session not found or closed: ${sessionKey}; reconnect`)
  if (s.pluginId !== pluginId) throw new Error('session does not belong to this plugin')
  return s
}

export function toSessionInfo(s: DbSession): DbSessionInfo {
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

export async function closeSession(s: DbSession): Promise<void> {
  if (sessions.get(s.sessionKey) === s) sessions.delete(s.sessionKey)
  s.handle.controller?.abort(new Error('database session closed'))
  for (const active of s.running.values()) { active.aborted = true; active.controller.abort(new Error('database session closed')) }
  invalidateCatalog(s.sessionKey)
  try { await s.driver.close(s.handle) }
  finally { s.releaseDriver() }
}

export function normalizeReadOnly(config: DbConnectionConfig): boolean {
  return (
    config.options?.readOnly === true ||
    (config as { readOnly?: boolean }).readOnly === true
  )
}

/** prod / requireConfirm 连接上的写操作必须 confirmed:true */
export function assertWriteConfirmed(s: DbSession, confirmed?: boolean, action = 'write'): void {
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

export { logInfo, logWarn }
