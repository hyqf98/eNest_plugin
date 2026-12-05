/**
 * sessionCore — SSH 会话核心状态：会话表、代次守卫、ownedStep、断开清理与列表查询
 */
import { createHash } from 'node:crypto'
import type { Client, ClientChannel, SFTPWrapper } from 'ssh2'
import type { SshMetricsSample, SshSessionInfo } from './contracts'
import { pluginHost, logWarn } from './hostBridge'
import { releaseSystemState } from './systemState'
import type { PluginRuntimeScope } from './runtimeScope'
import type { TerminalTarget } from './shellStartup'

export interface SshSession {
  target?: TerminalTarget
  scope: PluginRuntimeScope
  controller: AbortController
  releaseScopeActivity: () => void
  detachScope?: () => void
  onScopeAbort?: () => void
  disposed?: boolean
  jumpClient?: Client
  jumpClients?: Client[]
  sftpOpening?: Promise<SFTPWrapper>
  releaseActivity?: () => void
  cleanup?: Set<() => void>
  sessionId: string
  pluginId: string
  profileId?: string
  host: string
  port: number
  username: string
  status: 'connecting' | 'connected' | 'disconnected' | 'exited'
  fingerprint?: string
  serverIdent?: string
  connectedAt?: number
  cols: number
  rows: number
  client: Client
  shell?: ClientChannel
  sftp?: SFTPWrapper
  metricsTimer?: NodeJS.Timeout
  metricsIntervalMs: number
  lastSample?: SshMetricsSample
  /** 远程路径补全缓存：前缀 → 结果，3s TTL */
  pathCache: Map<string, { ts: number; items: string[] }>
}

export const sessions = new Map<string, SshSession>()
let sessionSeq = 0

type PluginEventPayload = { type: string; [key: string]: unknown }

let sshModule: Promise<typeof import('ssh2')> | undefined
export function loadSshModule(): Promise<typeof import('ssh2')> {
  if (!sshModule) sshModule = import('ssh2').catch(error => { sshModule = undefined; throw error })
  return sshModule
}

/** Load ssh2 lazily so a plugin that never connects does not pay for the module. */
export function loadSsh2(): Promise<typeof import('ssh2')> { return loadSshModule() }

/** 向插件 webContents 推送事件（Host 公开访问器，无反射）；找不到视图时静默丢弃 */
export function emitToPlugin(pluginId: string, payload: PluginEventPayload): void {
  if ('sessionId' in payload && typeof payload.sessionId === 'string') {
    const session = sessions.get(payload.sessionId)
    if (!session || session.pluginId !== pluginId || !isSessionCurrent(session)) return
  }
  pluginHost.sendEvent(pluginId, payload)
}

export function isSessionCurrent(session: SshSession): boolean {
  return !session.disposed && !session.controller.signal.aborted && !session.scope.signal.aborted &&
    session.scope.isCurrent() && sessions.get(session.sessionId) === session
}

export function assertSessionCurrent(session: SshSession): void {
  if (!isSessionCurrent(session)) throw new Error('SSH session is closing')
}

/** Reserve ownership before asynchronous connection/channel creation starts. */
export function ownedStep<T>(session: SshSession, operation: (resolve: (value: T) => void, reject: (error: Error) => void) => void, timeoutMs = 20_000): Promise<T> {
  assertSessionCurrent(session)
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const finish = (error?: Error, value?: T): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      session.controller.signal.removeEventListener('abort', aborted)
      if (error) reject(error); else resolve(value as T)
    }
    const aborted = () => finish(new Error('SSH session is closing'))
    const timer = setTimeout(() => {
      finish(new Error('SSH operation timed out'))
      sshDisconnect(session.pluginId, session.sessionId)
    }, Math.max(100, Math.min(120_000, timeoutMs)))
    session.controller.signal.addEventListener('abort', aborted, { once: true })
    try { operation(value => isSessionCurrent(session) ? finish(undefined, value) : aborted(), error => finish(error)) }
    catch (error) { finish(error as Error) }
  })
}

function nextSessionId(): string {
  sessionSeq += 1
  return `ssh_${Date.now().toString(36)}_${sessionSeq}`
}

export function fingerprintOf(key: Buffer): string {
  try {
    return 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '')
  } catch {
    return ''
  }
}

export function toInfo(s: SshSession): SshSessionInfo {
  return {
    target: s.target,
    sessionId: s.sessionId,
    profileId: s.profileId,
    host: s.host,
    port: s.port,
    username: s.username,
    status: s.status,
    fingerprint: s.fingerprint,
    serverIdent: s.serverIdent,
    connectedAt: s.connectedAt,
    cols: s.cols,
    rows: s.rows
  }
}

export function requireSession(sessionId: string | undefined | null): SshSession {
  const id = String(sessionId ?? '')
  const s = sessions.get(id)
  if (!s) throw new Error(`ssh session not found: ${id}`)
  assertSessionCurrent(s)
  return s
}

/** Owned context for internal SSH adapters only; never exposed through the bridge. */
export function requireOwnedSshSession(pluginId: string, sessionId: string): SshSession {
  const session = requireSession(sessionId)
  if (session.pluginId !== pluginId) throw new Error('session does not belong to this plugin')
  return session
}

export function sshAttach(pluginId: string, sessionId: string): boolean {
  const shell = requireOwnedSshSession(pluginId, sessionId).shell
  shell?.resume(); shell?.stderr.resume()
  return true
}

export function sshWrite(pluginId: string, sessionId: string, data: string): boolean {
  const s = requireSession(sessionId)
  if (s.pluginId !== pluginId) throw new Error('session does not belong to this plugin')
  if (!s.shell) throw new Error('shell channel not ready')
  s.shell.write(String(data ?? ''))
  return true
}

export function sshResize(
  pluginId: string,
  sessionId: string,
  cols: number,
  rows: number
): boolean {
  const s = requireSession(sessionId)
  if (s.pluginId !== pluginId) throw new Error('session does not belong to this plugin')
  const c = Math.max(1, Math.min(500, Math.round(Number(cols) || s.cols)))
  const r = Math.max(1, Math.min(300, Math.round(Number(rows) || s.rows)))
  s.cols = c
  s.rows = r
  s.shell?.setWindow(r, c, 0, 0)
  return true
}

export function stopMetrics(sessionId: string): void {
  const s = sessions.get(sessionId)
  if (!s?.metricsTimer) return
  clearInterval(s.metricsTimer)
  s.metricsTimer = undefined
}

export function sshDisconnect(pluginId: string, sessionId: string): boolean {
  const s = sessions.get(sessionId)
  if (!s) return true
  if (s.pluginId !== pluginId) throw new Error('session does not belong to this plugin')
  if (s.disposed) return true
  s.disposed = true
  stopMetrics(sessionId)
  s.controller.abort(new Error('SSH session closed'))
  if (s.onScopeAbort) s.scope.signal.removeEventListener('abort', s.onScopeAbort)
  s.detachScope?.()
  s.releaseScopeActivity()
  s.releaseActivity?.()
  // Each resource must close even when an independent cleanup fails.
  for (const close of s.cleanup ?? []) { try { close() } catch (error) { logWarn('ssh', `cleanup failed ${sessionId}: ${String(error)}`) } }
  s.cleanup?.clear()
  try {
    s.shell?.destroy()
  } catch {
    /* ignore */
  }
  try {
    s.sftp?.end()
  } catch {
    /* ignore */
  }
  try {
    s.client.destroy()
  } catch {
    /* ignore */
  }
  for (const jump of [...(s.jumpClients || (s.jumpClient ? [s.jumpClient] : []))].reverse()) {
    try {
      jump.destroy()
    } catch {
      /* ignore */
    }
  }
  s.status = 'disconnected'
  s.pathCache.clear()
  releaseSystemState(sessionId)
  sessions.delete(sessionId)
  return true
}

export function sshListSessions(pluginId: string): SshSessionInfo[] {
  return [...sessions.values()]
    .filter((s) => s.pluginId === pluginId)
    .map(toInfo)
}

/** 插件关闭时清理其全部 SSH 会话（PluginHost 交接用） */
export function releaseSshSessions(pluginId: string, generation?: number): void {
  for (const s of [...sessions.values()]) if (s.pluginId === pluginId && (generation === undefined || s.scope.owner.generation === generation)) sshDisconnect(pluginId, s.sessionId)
}

export { nextSessionId }
