/**
 * 后端运行时骨架：与宿主 utilityProcess 的消息通道、控制请求、关闭流程。
 * 同一入口有两种运行模式，由 init 消息区分：
 *  - 实例后端（缺省）：服务于一个页面实例，可用文件句柄、选择器与确认框；
 *  - 常驻服务（mode: 'service'）：没有页面，只能用 storage / secret / endpoint / log / 代理解析。
 * 蓝本：plugins/game-box/backend/runtime.ts
 */

export interface BackendContext {
  protocolVersion: number
  appDataPath: string
  packagePath: string
  appExecPath: string
  pageOrigin: string | null
  /** 'service' 表示这次进程是清单声明的常驻服务 */
  mode?: 'service'
}

export interface ServiceDeclaration {
  name: string
  setting: string
  defaultPort?: number
  loopbackOnly?: boolean
}

interface HostResponseMessage {
  type: 'host.response'
  id: number
  ok: boolean
  data?: unknown
  error?: string
}

interface InitMessage {
  type: 'init'
  pluginId?: unknown
  generation?: unknown
  wcId?: unknown
  context?: unknown
  service?: unknown
}

interface ParentPort {
  on(event: 'message', listener: (message: { data: unknown }) => void): void
  postMessage(message: unknown): void
}

interface PendingHost {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

let portRef: ParentPort | undefined
let owner: string | undefined
let generation = 0
let contextRef: BackendContext | undefined
let serviceRef: ServiceDeclaration | undefined
let closing = false
let hostRequestId = 0
const pendingHost = new Map<number, PendingHost>()
const shutdownHandlers = new Set<() => void | Promise<void>>()
let shutdownPromise: Promise<void> | undefined

/** 常驻服务模式能用的宿主控制：没有页面实例，句柄、选择器、确认框与活动租约都不可用。 */
const SERVICE_HOST_METHODS = new Set(['storage.get', 'storage.set', 'storage.keys', 'storage.remove', 'secret.resolve', 'endpoint.allow', 'endpoint.revoke', 'log.write', 'network.resolveProxy'])

export function parentPort(): ParentPort {
  const port = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort
  if (!port) throw new Error('This entry requires the eNest utility process')
  portRef = port
  return port
}

export function initializeRuntime(message: InitMessage): void {
  if (owner) {
    if (message.pluginId !== owner) throw new Error('backend init owner mismatch')
    return
  }
  if (typeof message.pluginId !== 'string' || !message.pluginId) throw new Error('backend init is missing pluginId')
  if (!Number.isSafeInteger(message.generation) || !Number.isSafeInteger(message.wcId)) throw new Error('backend init is missing generation')
  const context = message.context
  if (!context || typeof context !== 'object') throw new Error('backend init is missing context')
  const record = context as Record<string, unknown>
  if (record.protocolVersion !== 1) throw new Error('unsupported backend protocol version')
  for (const key of ['appDataPath', 'packagePath', 'appExecPath'] as const) {
    if (typeof record[key] !== 'string' || !record[key]) throw new Error(`backend context is missing ${key}`)
  }
  owner = message.pluginId
  generation = message.generation as number
  contextRef = {
    protocolVersion: 1,
    appDataPath: record.appDataPath as string,
    packagePath: record.packagePath as string,
    appExecPath: record.appExecPath as string,
    pageOrigin: typeof record.pageOrigin === 'string' ? record.pageOrigin : null,
    ...(record.mode === 'service' ? { mode: 'service' as const } : {})
  }
  if (record.mode === 'service') {
    const service = message.service as Record<string, unknown> | undefined
    if (!service || typeof service.name !== 'string' || typeof service.setting !== 'string') throw new Error('service init is missing its declaration')
    serviceRef = {
      name: service.name, setting: service.setting,
      ...(typeof service.defaultPort === 'number' ? { defaultPort: service.defaultPort } : {}),
      ...(typeof service.loopbackOnly === 'boolean' ? { loopbackOnly: service.loopbackOnly } : {})
    }
  }
}

export interface RuntimeScope {
  pluginId: string
  generation: number
  context: BackendContext
  /** 是否为常驻服务进程 */
  isService: boolean
  /** 清单声明的服务信息；非服务模式为 undefined */
  service: ServiceDeclaration | undefined
}

export function currentScope(): RuntimeScope {
  if (!owner || !contextRef) throw new Error('backend is not initialized')
  return {
    pluginId: owner,
    generation,
    context: contextRef,
    isService: contextRef.mode === 'service',
    service: serviceRef
  }
}

export function isClosing(): boolean {
  return closing
}

export function postMessage(message: unknown): void {
  const port = portRef ?? parentPort()
  port.postMessage(message)
}

/** 主动给页面推事件；服务模式下同样使用（宿主按 pluginId 转发给本插件页面）。关闭期间丢弃。 */
export function postEvent(event: string, data: unknown): void {
  if (closing) return
  postMessage({ event, data })
}

/** 服务进程专用：向宿主上报监听成功（地址必须是纯 http origin）。 */
export function reportServiceReady(address: string): void {
  postMessage({ type: 'service.ready', data: address })
}

/** 服务进程专用：上报启动失败原因，页面据此显示「启动失败」。 */
export function reportServiceError(reason: string): void {
  postMessage({ type: 'service.error', data: reason.slice(0, 512) })
}

export function onShutdown(handler: () => void | Promise<void>): () => void {
  shutdownHandlers.add(handler)
  return () => { shutdownHandlers.delete(handler) }
}

const ALLOWED_WHILE_CLOSING = new Set(['storage.get', 'storage.set', 'storage.remove', 'activity.release', 'endpoint.revoke', 'log.write'])

export function allowedWhileClosing(method: string): boolean {
  return ALLOWED_WHILE_CLOSING.has(method)
}

export function requestHost<T = unknown>(method: string, params: unknown, timeoutMs = 15_000): Promise<T> {
  const port = portRef ?? parentPort()
  if (closing && !allowedWhileClosing(method)) return Promise.reject(new Error('backend is closing'))
  if (contextRef?.mode === 'service' && !SERVICE_HOST_METHODS.has(method)) return Promise.reject(new Error('capability requires a page instance'))
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 250 || timeoutMs > 120_000) {
    return Promise.reject(new Error('invalid host request timeout'))
  }
  const id = ++hostRequestId
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingHost.delete(id)
      reject(new Error(`host request timed out: ${method}`))
    }, timeoutMs)
    pendingHost.set(id, { resolve: value => resolve(value as T), reject, timer })
    port.postMessage({ type: 'host.request', id, method, params })
  })
}

export function receiveHostResponse(message: HostResponseMessage): void {
  const pending = pendingHost.get(message.id)
  if (!pending) return
  pendingHost.delete(message.id)
  clearTimeout(pending.timer)
  if (message.ok) pending.resolve(message.data)
  else pending.reject(new Error(message.error || 'host request failed'))
}

/** 申请活动租约（仅实例后端；服务模式不可用），返回释放函数 */
export async function acquireActivity(reason: string): Promise<() => Promise<void>> {
  const token = `pic-bed:${randomToken()}`
  await requestHost('activity.acquire', { token, reason: reason.slice(0, 160) })
  return async () => {
    try { await requestHost('activity.release', { token }, 5_000) } catch { /* 宿主关闭期间释放可能失败 */ }
  }
}

export async function storageGet<T = unknown>(key: string): Promise<T | null> {
  const value = await requestHost<T>('storage.get', { key })
  return value === undefined ? null : value
}

export async function storageSet(key: string, value: unknown): Promise<void> {
  let safe: unknown
  try { safe = JSON.parse(JSON.stringify(value === undefined ? null : value)) } catch { throw new Error('storage value is not JSON serializable') }
  await requestHost('storage.set', { key, value: safe })
}

export async function resolveSecret(ref: string): Promise<string | null> {
  if (!ref) return null
  return requestHost<string | null>('secret.resolve', { ref })
}

/**
 * 登记一个回环端点，让插件自己的页面能访问本进程提供的服务（页面 CSP 只放行宿主登记的端点）。
 * 服务模式与实例模式通用；返回撤销函数。
 */
export async function allowEndpoint(token: string, url: string): Promise<() => Promise<void>> {
  await requestHost('endpoint.allow', { token, url, kind: 'subFrame', pid: process.pid })
  return async () => { await requestHost('endpoint.revoke', { token }, 5_000).catch(() => undefined) }
}

export async function confirmWithUser(title: string, message: string, detail = ''): Promise<boolean> {
  return requestHost<boolean>('dialog.confirm', { title: title.slice(0, 160), message: message.slice(0, 512), detail: detail.slice(0, 1000) }, 120_000)
}

export async function logMessage(level: 'info' | 'warn', source: string, message: string): Promise<void> {
  try { await requestHost('log.write', { level, source: source.slice(0, 64), message: message.slice(0, 16_384) }, 5_000) } catch { /* 日志失败不影响业务 */ }
}

export function beginShutdown(): Promise<void> {
  if (shutdownPromise) return shutdownPromise
  closing = true
  shutdownPromise = (async () => {
    const results = await Promise.allSettled([...shutdownHandlers].map(handler => Promise.resolve().then(handler)))
    const failure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
    for (const pending of pendingHost.values()) { clearTimeout(pending.timer); pending.reject(new Error('backend shutdown')) }
    pendingHost.clear()
    postMessage({
      type: 'shutdown.complete', ok: !failure,
      ...(failure ? { error: String(failure.reason instanceof Error ? failure.reason.message : failure.reason).slice(0, 4096) } : {})
    })
    setTimeout(() => process.exit(0), 50).unref()
  })()
  return shutdownPromise
}

export function installSignalHandlers(): void {
  process.once('SIGTERM', () => { void beginShutdown() })
  process.once('SIGINT', () => { void beginShutdown() })
}

function randomToken(): string {
  return [...crypto.getRandomValues(new Uint8Array(8))].map(byte => byte.toString(16).padStart(2, '0')).join('')
}
