/**
 * 后端运行时骨架：与宿主 utilityProcess 的消息通道、控制请求、关闭流程。
 * 与其他官方插件的后端骨架同构，用不到的部分（事件推送、进程跟踪）已去掉。
 */

export interface BackendContext {
  protocolVersion: number
  pluginId: string
  appDataPath: string
  packagePath: string
  appExecPath: string
  pageOrigin: string | null
  /** 宿主为本插件分配的持久化扩展目录；旧宿主没有这个字段 */
  extensionRoot?: string
}

export interface ParentPort {
  on(event: 'message', listener: (message: { data: unknown }) => void): void
  postMessage(message: unknown): void
}

export interface RuntimeScope {
  pluginId: string
  generation: number
  wcId: number
  context: BackendContext
  isCurrent(): boolean
  readonly closing: boolean
}

interface HostResponseMessage {
  type: 'host.response'
  id: number
  ok: boolean
  data?: unknown
  error?: string
}

interface PendingHost {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

let portRef: ParentPort | undefined
let owner: string | undefined
let generation = 0
let wcId = 0
let contextRef: BackendContext | undefined
let closing = false
let hostRequestId = 0
const pendingHost = new Map<number, PendingHost>()

export function parentPort(): ParentPort {
  const port = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort
  if (!port) throw new Error('This entry requires the eNest utility process')
  portRef = port
  return port
}

export function initializeRuntime(message: Record<string, unknown>): void {
  if (owner) {
    if (message.pluginId !== owner) throw new Error('backend init owner mismatch')
    return
  }
  if (typeof message.pluginId !== 'string' || !message.pluginId) throw new Error('backend init is missing pluginId')
  if (!Number.isSafeInteger(message.generation) || !Number.isSafeInteger(message.wcId)) throw new Error('backend init is missing generation')
  const context = message.context
  if (!context || typeof context !== 'object') throw new Error('backend context is missing')
  const record = context as Record<string, unknown>
  if (record.protocolVersion !== 1) throw new Error('unsupported backend protocol version')
  for (const key of ['appDataPath', 'packagePath', 'appExecPath'] as const) {
    if (typeof record[key] !== 'string' || !record[key]) throw new Error(`backend context is missing ${key}`)
  }
  owner = message.pluginId
  generation = message.generation as number
  wcId = message.wcId as number
  contextRef = {
    protocolVersion: 1,
    pluginId: owner,
    appDataPath: record.appDataPath as string,
    packagePath: record.packagePath as string,
    appExecPath: record.appExecPath as string,
    pageOrigin: typeof record.pageOrigin === 'string' ? record.pageOrigin : null,
    extensionRoot: typeof record.extensionRoot === 'string' ? record.extensionRoot : undefined,
  }
}

export function currentScope(): RuntimeScope {
  if (!owner || !contextRef) throw new Error('backend is not initialized')
  const scopeOwner = owner
  const scopeGeneration = generation
  const scopeContext = contextRef
  return {
    pluginId: scopeOwner,
    generation: scopeGeneration,
    wcId,
    context: scopeContext,
    isCurrent: () => owner === scopeOwner && generation === scopeGeneration && !closing,
    get closing() { return closing },
  }
}

export function isClosing(): boolean {
  return closing
}

export function beginShutdown(): void {
  closing = true
  const pendingList = [...pendingHost.values()]
  pendingHost.clear()
  for (const pending of pendingList) {
    clearTimeout(pending.timer)
    pending.reject(new Error('backend is closing'))
  }
}

export function requestHost<T = unknown>(method: string, params: unknown, timeoutMs = 15_000): Promise<T> {
  const port = portRef ?? parentPort()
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

const CONFIRM_TIMEOUT_MS = 300_000

/** 宿主原生确认框。用户可能离开一会儿，所以等 5 分钟。返回 false 表示用户点了取消。 */
export async function confirmWithUser(title: string, message: string, detail = ''): Promise<boolean> {
  try {
    return await requestHost<boolean>('dialog.confirm', {
      title: title.slice(0, 160),
      message: message.slice(0, 512),
      detail: detail.slice(0, 1000),
    }, CONFIRM_TIMEOUT_MS)
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    // 用户点「取消」时宿主回复 operation cancelled，不算失败
    if (/operation cancelled/i.test(text)) return false
    throw error
  }
}
