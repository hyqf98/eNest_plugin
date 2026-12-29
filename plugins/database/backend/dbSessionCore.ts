/**
 * dbSessionCore.ts — 数据库会话核心：会话表、占用守卫、归属校验与写确认策略
 */
import type { HostDbConnectionConfig as DbConnectionConfig } from '@backend/hostDbConfig'
import type { DbDriverId, DbSessionInfo } from '@backend/contracts/ssh-db'
import { invalidateCatalog } from '@backend/completion'
import type { DbDriver, DriverHandle } from '@backend/drivers'
import { revokeTableDesignPreviews } from '@backend/tableDesignPreviews'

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
  /** 正在使用同一驱动句柄的监控读取。前台操作等它释放，不继承监控错误。 */
  inspection?: Promise<void>
  /** 可在当前批次边界停止的耗时任务（例如导入），不会关闭整个会话。 */
  busyCancel?: { cancel(): void; finished: Promise<void> }
  /** 进行中的查询（cancel 用） */
  running: Map<string, { aborted: boolean; controller: AbortController; finished: Promise<void>; finish: () => void }>
}

export const sessions = new Map<string, DbSession>()
export const opening = new Map<string, symbol>()

export function hasForegroundWork(session: DbSession): boolean {
  return session.running.size > 0 || !!(session.busyOperation && !session.inspection)
}

export async function waitForInspection(session: DbSession, signal?: AbortSignal): Promise<void> {
  const pending = session.inspection
  if (!pending) return
  if (signal) {
    // 等待期间只取消排队的查询。中断采样会使部分驱动关闭整个工作连接。
    signal.throwIfAborted()
    let wake!: () => void
    const cancelled = new Promise<void>(resolve => { wake = resolve })
    signal.addEventListener('abort', wake, { once: true })
    try { await Promise.race([pending, cancelled]) }
    finally { signal.removeEventListener('abort', wake) }
    signal.throwIfAborted()
  } else await pending
  if (sessions.get(session.sessionKey) !== session || session.handle.closed) throw new Error('database session closed; reconnect')
}

export async function inSession<T>(session: DbSession, operation: string, work: () => Promise<T>): Promise<T> {
  if (session.inspection) await waitForInspection(session)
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
  revokeTableDesignPreviews(s.sessionKey)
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

/**
 * 日志出口：由 index.ts 在拿到宿主端口后注入 log.write 的实现。
 * 之前这里是两个空函数，会话打开与补全加载失败的记录全被丢掉；
 * 改成可注入，既不引入对 index 的循环依赖，也让这两个调用点真的能落盘。
 */
type LogFn = (source: string, message: string) => void
let logSink: { info: LogFn; warn: LogFn } | null = null
/** 注入日志实现；宿主未就绪时保持空实现，日志失败不得影响业务。 */
export function setLogSink(sink: { info: LogFn; warn: LogFn }): void { logSink = sink }

const logInfo: LogFn = (source, message) => {
  try { logSink?.info(source, message) } catch { /* 日志失败不影响业务 */ }
}
const logWarn: LogFn = (source, message) => {
  try { logSink?.warn(source, message) } catch { /* 日志失败不影响业务 */ }
}

export { logInfo, logWarn }
