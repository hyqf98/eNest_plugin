import type { Client, ClientChannel, ConnectConfig } from 'ssh2'
import type { SshMonitorStatus, SshMonitorTarget, SshSystemSnapshot } from './contracts'
import { buildConnectConfig, loadSsh2, fingerprintOf, sshListSessions } from './sshSessionManager'
import { snapshotWith, systemSnapshot, releaseSystemState, type RemoteRunner } from './sshSystem'
import { listTrustedHosts, verifySshHost } from './sshTrust'
import { getPluginStorageValue, resolveSecret, pluginHost, acquirePluginActivity } from './hostBridge'
import { getRuntimeScope } from './runtimeScope'

/**
 * Background resource monitors for the server overview.
 *
 * A monitor authenticates and samples on one shared timer. It never opens a shell channel, never
 * joins the terminal session list and never prompts: profiles that need a person are left out by
 * the page, and anything that fails here backs off instead of retrying in a tight loop.
 */

interface Monitor {
  pluginId: string
  target: SshMonitorTarget
  /** Counter key handed to the sampler; prefixed so it can never collide with a terminal session id. */
  key: string
  client?: Client
  status: 'connecting' | 'live' | 'stale' | 'failed'
  error?: string
  sample?: SshSystemSnapshot
  sampledAt?: number
  attempts: number
  nextRetryAt?: number
  connecting?: Promise<void>
  sampling?: boolean
  releaseActivity?: () => void
  cancelHandshake?: () => void
  overview: boolean
  closed: boolean
}

interface WidgetLease {
  id: string
  profileId: string
  monitor?: Monitor
  sessionOnly?: boolean
  expiresAt: number
}

const monitors = new Map<string, Monitor>()
const widgetLeases = new Map<string, WidgetLease>()
const inFlight = new Set<string>()
let monitorSequence = 0
let timer: ReturnType<typeof setInterval> | undefined
let intervalMs = 5000
/** Serialises sampling so a large fleet never opens every exec channel in the same instant. */
const SAMPLE_CONCURRENCY = 4
const MAX_MONITORS = 64
const WIDGET_LEASE_MS = 150_000
const RETRY_STEPS_MS = [5_000, 15_000, 60_000, 300_000]
export const MONITOR_KEY_PREFIX = 'monitor:'

export function monitorKey(pluginId: string, profileId: string): string { return `${pluginId}\u0000${profileId}` }

function statusOf(monitor: Monitor): SshMonitorStatus {
  const status: SshMonitorStatus = { profileId: monitor.target.profileId, state: monitor.status, attempts: monitor.attempts }
  if (monitor.error) status.error = monitor.error
  if (monitor.sample) { status.sample = monitor.sample; status.sampledAt = monitor.sampledAt }
  if (monitor.nextRetryAt) status.nextRetryAt = monitor.nextRetryAt
  return status
}

function emit(monitor: Monitor): void {
  if (!monitor.overview) return
  pluginHost.sendEvent(monitor.pluginId, { type: 'ssh.monitor', profileId: monitor.target.profileId, status: statusOf(monitor) })
}

function owns(monitor: Monitor): boolean {
  const scope = getRuntimeScope(monitor.pluginId)
  return !monitor.closed && !!scope && scope.isCurrent()
}

function friendlyError(error: unknown): string {
  const text = String(error instanceof Error ? error.message : error)
  const low = text.toLowerCase()
  if (/指纹|fingerprint|尚未信任/.test(text)) return text
  if (/authentication|permission denied|publickey|password secret|required|private key|privatekey|ssh_auth_sock|agent|all configured/.test(low)) return '认证失败，请检查登录凭据'
  if (/timeout|timed out|超时/.test(low)) return '连接超时'
  if (/econnrefused|refused/.test(low)) return '连接被拒绝'
  if (/enotfound|getaddrinfo/.test(low)) return '域名解析失败'
  if (/ehostunreach|enetunreach|network is unreachable/.test(low)) return '网络不可达'
  return text.length > 120 ? text.slice(0, 120) : text
}

function dropClient(monitor: Monitor): void {
  const client = monitor.client
  monitor.client = undefined
  if (!client) return
  try { client.removeAllListeners(); client.end() } catch { /* already closed */ }
}

function markStale(monitor: Monitor, message: string): void {
  monitor.client = undefined
  monitor.status = monitor.sample ? 'stale' : 'failed'
  monitor.error = message
  monitor.releaseActivity?.(); monitor.releaseActivity = undefined
  releaseSystemState(monitor.key)
  emit(monitor)
}

/** Resolves once the client is ready; rejects with the handshake error. The close handler outlives it. */
function handshake(client: Client, cfg: ConnectConfig, monitor: Monitor): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let trustError: Error | undefined
    const finish = (error?: Error) => { monitor.cancelHandshake = undefined; clearTimeout(limit); client.removeListener('ready', onReady); client.removeListener('error', onError); client.removeListener('close', onClose); error ? reject(error) : resolve() }
    const onReady = () => finish()
    const onError = (error: Error) => finish(trustError || error)
    const onClose = () => finish(trustError || new Error(monitor.error || '连接被服务器关闭'))
    const limit = setTimeout(() => { finish(new Error('连接超时')); try { client.destroy() } catch { /* gone */ } }, cfg.readyTimeout || 20_000)
    monitor.cancelHandshake = () => { finish(new Error('监控已取消')); try { client.destroy() } catch { /* gone */ } }
    const verifier = cfg as ConnectConfig & { hostVerifier?: unknown }
    verifier.hostVerifier = (key: Buffer, callback: (valid: boolean) => void) => {
      if (!owns(monitor)) { callback(false); return }
      const strict = widgetLeases.get(monitor.pluginId)?.monitor === monitor
      void verifySshHost(monitor.pluginId, monitor.target.host, monitor.target.port || 22, fingerprintOf(key), strict ? 'strict' : monitor.target.fingerprintPolicy).then(
        () => callback(owns(monitor)),
        error => { trustError = error as Error; callback(false) }
      )
    }
    client.once('ready', onReady).once('error', onError).once('close', onClose)
    try { client.connect(cfg) } catch (error) { finish(error as Error) }
  })
}

async function connect(monitor: Monitor): Promise<void> {
  if (monitor.client) return
  if (monitor.connecting) return monitor.connecting
  const { pluginId, target } = monitor
  monitor.connecting = (async () => {
    const scope = getRuntimeScope(pluginId)
    if (!scope || !scope.isCurrent()) throw new Error('插件运行时已关闭')
    // The vault secret is resolved here and handed over once; it is never stored on the monitor.
    const secret = target.secretRef ? await resolveSecret(pluginId, target.secretRef) : null
    if (!owns(monitor)) throw new Error('监控已取消')
    const cfg = await buildConnectConfig({ ...target, ...(secret ? { ephemeralSecret: secret } : {}) }, pluginId)
    if (!owns(monitor)) throw new Error('监控已取消')
    const { Client } = await loadSsh2()
    if (!owns(monitor)) throw new Error('监控已取消')
    const client = new Client()
    client.on('error', () => { /* the close handler owns the recovery path */ })
    client.on('close', () => { if (monitor.client === client && owns(monitor)) { markStale(monitor, '连接已断开，等待重连'); void cycle(monitor) } })
    await handshake(client, cfg, monitor)
    if (!owns(monitor)) { client.removeAllListeners(); client.destroy(); throw new Error('监控已取消') }
    monitor.client = client
    monitor.status = 'live'
    monitor.error = undefined
    monitor.releaseActivity?.()
    monitor.releaseActivity = acquirePluginActivity(pluginId, 'monitor', 'SSH 资源监控')
  })()
  try { await monitor.connecting } finally { monitor.connecting = undefined }
}

function runner(monitor: Monitor): RemoteRunner {
  return (command, timeoutMs = 12_000) => new Promise<string>((resolve, reject) => {
    const client = monitor.client
    if (!client) return reject(new Error('连接已断开'))
    let settled = false, stdout = '', stderr = '', bytes = 0
    let channel: ClientChannel | undefined
    const finish = (error?: Error) => { if (settled) return; settled = true; clearTimeout(limit); if (error) { try { channel?.destroy() } catch { /* gone */ } reject(error) } else resolve(stdout) }
    const limit = setTimeout(() => finish(new Error('采样超时')), timeoutMs)
    try {
      client.exec(command, (error, stream) => {
        if (error) return finish(error as Error)
        channel = stream
        stream.on('data', (data: Buffer) => { bytes += data.length; if (bytes > 1024 * 1024) return finish(new Error('采样输出过大')); stdout += data.toString('utf8') })
        stream.stderr?.on('data', (data: Buffer) => { stderr += data.toString('utf8') })
        stream.once('error', (err: Error) => finish(err))
        stream.once('close', (code: number) => finish(code !== 0 && !stdout.trim() ? new Error((stderr.trim() || `远程命令失败 (${code})`).slice(0, 200)) : undefined))
      })
    } catch (error) { finish(error as Error) }
  })
}

async function sample(monitor: Monitor): Promise<void> {
  if (monitor.sampling) return
  monitor.sampling = true
  try {
    const value = await snapshotWith(monitor.key, runner(monitor))
    if (!owns(monitor)) return
    monitor.sample = value
    monitor.sampledAt = value.ts || Date.now()
    monitor.status = 'live'
    monitor.error = undefined
    monitor.attempts = 0
    monitor.nextRetryAt = undefined
    emit(monitor)
  } catch (error) {
    if (!owns(monitor)) return
    // A failed read keeps the last reading on screen and marks it stale rather than wiping the row.
    monitor.status = monitor.sample ? 'stale' : 'failed'
    monitor.error = friendlyError(error)
    monitor.attempts++
    monitor.nextRetryAt = Date.now() + RETRY_STEPS_MS[Math.min(monitor.attempts - 1, RETRY_STEPS_MS.length - 1)]
    emit(monitor)
  } finally { monitor.sampling = false; if (!owns(monitor)) releaseSystemState(monitor.key) }
}

/** Connect if needed, then sample once. Never throws: every failure becomes a status with backoff. */
async function cycle(monitor: Monitor): Promise<void> {
  if (!owns(monitor) || inFlight.has(monitor.key)) return
  inFlight.add(monitor.key)
  try {
    if (monitor.nextRetryAt && Date.now() < monitor.nextRetryAt) return
    if (!monitor.client) {
      if (monitor.status !== 'connecting') { monitor.status = 'connecting'; emit(monitor) }
      try { await connect(monitor) }
      catch (error) {
        dropClient(monitor)
        if (!owns(monitor)) return
        monitor.status = monitor.sample ? 'stale' : 'failed'
        monitor.error = friendlyError(error)
        monitor.attempts++
        monitor.nextRetryAt = Date.now() + RETRY_STEPS_MS[Math.min(monitor.attempts - 1, RETRY_STEPS_MS.length - 1)]
        emit(monitor)
        return
      }
    }
    await sample(monitor)
  } finally { inFlight.delete(monitor.key) }
}

function restartTimer(): void {
  if (timer) clearInterval(timer)
  timer = monitors.size ? setInterval(() => void runRound(), intervalMs) : undefined
  if (timer) timer.unref?.()
}

async function runRound(): Promise<void> {
  const now = Date.now()
  for (const [pluginId, lease] of widgetLeases) if (lease.expiresAt < now) releaseResourceWidgetMonitor(pluginId, lease.id)
  const due = [...monitors.values()].filter(monitor => owns(monitor) && !(monitor.nextRetryAt && now < monitor.nextRetryAt))
  let cursor = 0
  const worker = async () => { while (cursor < due.length) await cycle(due[cursor++]) }
  await Promise.all(Array.from({ length: Math.min(SAMPLE_CONCURRENCY, due.length) }, worker))
}

function normalizeTarget(raw: SshMonitorTarget): SshMonitorTarget | null {
  if (!raw || typeof raw !== 'object') return null
  if (typeof raw.profileId !== 'string' || !raw.profileId || raw.profileId.length > 160) return null
  if (typeof raw.host !== 'string' || !raw.host || raw.host.length > 255) return null
  if (typeof raw.username !== 'string' || !raw.username || raw.username.length > 64) return null
  const port = raw.port == null ? 22 : Number(raw.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  if (raw.secretRef != null && (typeof raw.secretRef !== 'string' || !raw.secretRef || raw.secretRef.length > 512)) return null
  if (raw.privateKeyHandleId != null && (typeof raw.privateKeyHandleId !== 'string' || !raw.privateKeyHandleId || raw.privateKeyHandleId.length > 512)) return null
  const stringField = (value: unknown, max: number): string | undefined => typeof value === 'string' && value && value.length <= max ? value : undefined
  const bounded = (value: unknown, min: number, max: number, fallback: number): number => { const n = Number(value); return Number.isFinite(n) && n >= min && n <= max ? n : fallback }
  const jumps = Array.isArray(raw.jumps)
    ? raw.jumps.slice(0, 8).flatMap(hop => hop && typeof hop.host === 'string' && hop.host && typeof hop.username === 'string' && hop.username ? [{
        host: hop.host.slice(0, 255), port: bounded(hop.port, 1, 65535, 22), username: hop.username.slice(0, 64),
        authType: hop.authType, privateKeyHandleId: stringField(hop.privateKeyHandleId, 512), secretRef: stringField(hop.secretRef, 512),
      }] : [])
    : []
  const proxy = raw.proxy && typeof raw.proxy === 'object' && typeof raw.proxy.host === 'string' && raw.proxy.host && (raw.proxy.type === 'http-connect' || raw.proxy.type === 'socks5')
    ? { type: raw.proxy.type, host: raw.proxy.host.slice(0, 255), port: bounded(raw.proxy.port, 1, 65535, 1080), username: stringField(raw.proxy.username, 64), secretRef: stringField(raw.proxy.secretRef, 512) }
    : undefined
  return {
    profileId: raw.profileId, host: raw.host, port, username: raw.username,
    authType: raw.authType && ['password', 'key', 'agent', 'keyboard-interactive'].includes(raw.authType) ? raw.authType : undefined,
    secretRef: stringField(raw.secretRef, 512), privateKeyHandleId: stringField(raw.privateKeyHandleId, 512),
    fingerprintPolicy: raw.fingerprintPolicy === 'accept-new' || raw.fingerprintPolicy === 'strict' ? raw.fingerprintPolicy : undefined,
    keepAliveSec: bounded(raw.keepAliveSec, 0, 600, 30), timeoutMs: bounded(raw.timeoutMs, 1000, 120000, 20000),
    ...(jumps.length ? { jumps } : {}), ...(proxy ? { proxy } : {}),
  }
}

function releaseMonitor(monitor: Monitor): void {
  monitor.closed = true
  monitor.cancelHandshake?.()
  monitor.releaseActivity?.()
  dropClient(monitor)
  releaseSystemState(monitor.key)
  const key = monitorKey(monitor.pluginId, monitor.target.profileId)
  if (monitors.get(key) === monitor) monitors.delete(key)
}

function createMonitor(pluginId: string, target: SshMonitorTarget, overview: boolean): Monitor {
  const monitor: Monitor = { pluginId, target, overview, key: `${MONITOR_KEY_PREFIX}${++monitorSequence}`, status: 'connecting', attempts: 0, closed: false }
  monitors.set(monitorKey(pluginId, target.profileId), monitor)
  return monitor
}

const widgetOwns = (monitor: Monitor): boolean => widgetLeases.get(monitor.pluginId)?.monitor === monitor
const configuration = (target: SshMonitorTarget): string => JSON.stringify({ ...target, fingerprintPolicy: undefined })

/** Reconciles the monitored set to `targets`: new ones start, missing ones are released, the rest keep their connection. */
export async function sshMonitorSync(pluginId: string, targets: SshMonitorTarget[]): Promise<SshMonitorStatus[]> {
  if (!Array.isArray(targets)) throw new Error('监控目标格式无效')
  if (targets.length > MAX_MONITORS) throw new Error(`一次最多监控 ${MAX_MONITORS} 台服务器`)
  const scope = getRuntimeScope(pluginId)
  if (!scope || !scope.isCurrent()) throw new Error('插件运行时已关闭')
  const wanted = new Map<string, SshMonitorTarget>()
  for (const raw of targets) {
    const target = normalizeTarget(raw)
    if (target) wanted.set(monitorKey(pluginId, target.profileId), target)
  }
  for (const [key, monitor] of monitors) {
    if (monitor.pluginId !== pluginId || wanted.has(key)) continue
    monitor.overview = false
    if (!widgetOwns(monitor) || wanted.size >= MAX_MONITORS) releaseMonitor(monitor)
  }
  for (const [key, target] of wanted) {
    const existing = monitors.get(key)
    if (existing) {
      // A changed secret or host must reconnect; an unchanged target keeps its live connection.
      if (JSON.stringify(existing.target) === JSON.stringify(target) || widgetOwns(existing) && configuration(existing.target) === configuration(target)) {
        existing.overview = true
        existing.target.fingerprintPolicy = target.fingerprintPolicy
        continue
      }
      releaseMonitor(existing)
    }
    createMonitor(pluginId, target, true)
  }
  restartTimer()
  void runRound()
  return sshMonitorList(pluginId)
}

export function sshMonitorList(pluginId: string): SshMonitorStatus[] {
  return [...monitors.values()].filter(monitor => monitor.pluginId === pluginId && monitor.overview).map(statusOf)
}

/** Clears backoff so the next round retries immediately; omit ids to refresh everything. */
export function sshMonitorRefresh(pluginId: string, profileIds?: string[]): SshMonitorStatus[] {
  const wanted = profileIds?.length ? new Set(profileIds) : undefined
  for (const monitor of monitors.values()) {
    if (monitor.pluginId !== pluginId || !monitor.overview || (wanted && !wanted.has(monitor.target.profileId))) continue
    monitor.attempts = 0
    monitor.nextRetryAt = undefined
  }
  void runRound()
  return sshMonitorList(pluginId)
}

export function sshMonitorStop(pluginId: string, profileIds?: string[]): boolean {
  const wanted = profileIds?.length ? new Set(profileIds) : undefined
  for (const monitor of monitors.values()) {
    if (monitor.pluginId !== pluginId || (wanted && !wanted.has(monitor.target.profileId))) continue
    monitor.overview = false
    if (!widgetOwns(monitor)) releaseMonitor(monitor)
  }
  restartTimer()
  return true
}

/** Page left or plugin closing: drop every monitor for this plugin without waiting on the network. */
export function releaseMonitors(pluginId: string): void {
  widgetLeases.delete(pluginId)
  for (const [key, monitor] of monitors) if (monitor.pluginId === pluginId) releaseMonitor(monitor)
  restartTimer()
}

/** 显式选择才申请本代次唯一的单机租约；后端自己核验私有资料及既有信任。 */
export async function acquireResourceWidgetMonitor(pluginId: string, id: string, profileId: string) {
  if (typeof id !== 'string' || !/^[\da-f-]{36}$/.test(id) || typeof profileId !== 'string' || !profileId || profileId.length > 160) throw new Error('小组件选择无效')
  const previous = widgetLeases.get(pluginId)
  if (previous) {
    if (previous.expiresAt >= Date.now()) throw new Error('已有服务器资源采集，请先释放旧选择')
    releaseResourceWidgetMonitor(pluginId, previous.id)
  }
  const scope = getRuntimeScope(pluginId)
  if (!scope?.isCurrent()) throw new Error('插件运行时已关闭')
  const lease: WidgetLease = { id, profileId, expiresAt: Date.now() + WIDGET_LEASE_MS }
  widgetLeases.set(pluginId, lease)
  const requireCurrent = () => { if (!scope.isCurrent() || widgetLeases.get(pluginId) !== lease) throw new Error('小组件选择已取消') }
  try {
    const profiles = await getPluginStorageValue(pluginId, 'ssh.profiles')
    requireCurrent()
    const profile = Array.isArray(profiles) ? profiles.find(item => item?.id === profileId) : undefined
    if (!profile) return { state: 'removed' }
    const session = widgetSession(pluginId, profileId)
    if (session) { lease.sessionOnly = true; return { state: 'session', sessionId: session.sessionId } }
    // 此背景连接不实现跳板或代理路由，绝不能忽略配置去直连目标。
    if (profile.jump?.host || profile.jumps?.length || profile.proxy?.host) return { state: 'route' }
    const authType = profile.authType ?? (profile.privateKeyHandleId || profile.privateKeyHint ? 'key' : 'password')
    if (authType !== 'password' && authType !== 'key' || authType === 'password' && !profile.secretRef || authType === 'key' && !profile.privateKeyHandleId) return { state: 'manual' }
    const target = normalizeTarget({ ...profile, profileId, authType, fingerprintPolicy: 'strict' })
    if (!target || authType === 'password' && !target.secretRef || authType === 'key' && !target.privateKeyHandleId) return { state: 'manual' }
    const trusted = await listTrustedHosts(pluginId)
    requireCurrent()
    if (!trusted.some(item => item.host === target.host && item.port === target.port && !!item.fingerprint)) return { state: 'manual' }
    const lateSession = widgetSession(pluginId, profileId)
    if (lateSession) { lease.sessionOnly = true; return { state: 'session', sessionId: lateSession.sessionId } }
    const monitor = monitors.get(monitorKey(pluginId, profileId))
    if (monitor && configuration(monitor.target) !== configuration(target)) return { state: 'changed' }
    if (!monitor && monitors.size >= MAX_MONITORS) return { state: 'limit' }
    lease.monitor = monitor ?? createMonitor(pluginId, target, false)
    restartTimer()
    void cycle(lease.monitor)
    return statusOf(lease.monitor)
  } finally {
    if (!lease.monitor && !lease.sessionOnly && widgetLeases.get(pluginId) === lease) widgetLeases.delete(pluginId)
  }
}

function widgetSession(pluginId: string, profileId: string) {
  return sshListSessions(pluginId).find(session => session.profileId === profileId && session.status === 'connected')
}

export function readResourceWidgetMonitor(pluginId: string, id: string) {
  const lease = widgetLeases.get(pluginId)
  if (lease?.id !== id) return { state: 'changed' }
  if (lease.expiresAt < Date.now()) { releaseResourceWidgetMonitor(pluginId, id); return { state: 'changed' } }
  lease.expiresAt = Date.now() + WIDGET_LEASE_MS
  const session = widgetSession(pluginId, lease.profileId)
  if (session) {
    const monitor = lease.monitor
    lease.monitor = undefined
    lease.sessionOnly = true
    if (monitor && !monitor.overview) { releaseMonitor(monitor); restartTimer() }
    return { state: 'session', sessionId: session.sessionId }
  }
  if (lease.sessionOnly) return { state: 'offline' }
  return lease.monitor && owns(lease.monitor) ? statusOf(lease.monitor) : { state: 'changed' }
}

export async function sampleResourceWidgetSession(pluginId: string, id: string, sessionId: string) {
  const lease = widgetLeases.get(pluginId)
  const current = () => widgetLeases.get(pluginId) === lease && !!lease && widgetSession(pluginId, lease.profileId)?.sessionId === sessionId
  if (lease?.id !== id || !current()) throw new Error('服务器会话已变化')
  const sample = await systemSnapshot(pluginId, sessionId)
  if (!current()) throw new Error('服务器会话已变化')
  return sample
}

export function releaseResourceWidgetMonitor(pluginId: string, id: string): boolean {
  const lease = widgetLeases.get(pluginId)
  if (!lease || lease.id !== id) return false
  widgetLeases.delete(pluginId)
  if (lease.monitor && !lease.monitor.overview) releaseMonitor(lease.monitor)
  restartTimer()
  return true
}

export function setMonitorInterval(ms: number): void {
  intervalMs = Math.max(2000, Math.min(60_000, Math.round(Number(ms) || 5000)))
  restartTimer()
}

/** Test seam: drops all state without emitting events. */
export function resetMonitorsForTests(): void { widgetLeases.clear(); for (const monitor of [...monitors.values()]) releaseMonitor(monitor); inFlight.clear() }
