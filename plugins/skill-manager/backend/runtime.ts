/**
 * 后端运行时骨架：与宿主 utilityProcess 的消息通道、控制请求、关闭流程。
 * 与其他官方插件的后端骨架同构，用不到的部分（事件推送、进程跟踪）已去掉。
 */

export interface BackendContext {
  protocolVersion: number
  pluginId: string
  appDataPath: string
  pluginDataPath?: string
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
    pluginDataPath: typeof record.pluginDataPath === 'string' ? record.pluginDataPath : undefined,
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

/* ---------------- 宿主标准能力：存储、网络、日志 ---------------- */
/* 全部走 requestHost 白名单里的方法，后端不自己开文件存设置、不直接 fetch。 */

const STORAGE_KEY_MAX = 256

/** 读宿主统一的插件 KV。没有这个键时返回 null。 */
export async function storageGet<T = unknown>(key: string): Promise<T | null> {
  const value = await requestHost<T>('storage.get', { key: storageKey(key) })
  return value === undefined ? null : value
}

/** 写宿主统一的插件 KV。值必须是能 JSON 序列化的，undefined 按 null 存。 */
export async function storageSet(key: string, value: unknown): Promise<void> {
  let safe: unknown
  try {
    safe = JSON.parse(JSON.stringify(value === undefined ? null : value))
  } catch {
    throw new Error('storage value is not JSON serializable')
  }
  await requestHost('storage.set', { key: storageKey(key), value: safe })
}

function storageKey(key: string): string {
  if (typeof key !== 'string' || !key || key.length > STORAGE_KEY_MAX || key.includes('\0')) throw new Error('Invalid storage key')
  return key
}

export interface HostFetchResponse {
  status: number
  headers: Record<string, string>
  /** 正文按 base64 编码返回，用 hostFetchText 解码 */
  bodyBase64: string
  size: number
}

/** 经宿主发网络请求，沿用用户的代理配置。后端不得直接 fetch 绕过代理。
 *  单次响应有大小上限，大文件下载走 network.open/read/close 流式接口。 */
export async function hostFetch(url: string, init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number; maxBytes?: number } = {}): Promise<HostFetchResponse> {
  const timeoutMs = init.timeoutMs ?? 20_000
  return requestHost<HostFetchResponse>('network.fetch', { url, ...init, timeoutMs }, timeoutMs + 5_000)
}

/** 发请求并按 UTF-8 解码正文。接口类调用都用这个。 */
export async function hostFetchText(url: string, init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number } = {}): Promise<{ status: number; headers: Record<string, string>; text: string }> {
  const res = await hostFetch(url, init)
  return { status: res.status, headers: res.headers, text: Buffer.from(res.bodyBase64 ?? '', 'base64').toString('utf8') }
}

/** 宿主每次最多给这么多字节，官方契约写死的上限 */
const STREAM_CHUNK_BYTES = 256 * 1024

/**
 * 下载一个大文件，走宿主的流式接口（打开、分段读、关闭）。
 * network.fetch 一次最多回 4 MiB，仓库压缩包常有几十上百 MiB，只能走这里。
 * 流的上限由 maxBytes 定（宿主允许到 2 GiB）；不管成败都会把流关掉，不占宿主的并发名额。
 */
export async function hostDownload(url: string, { timeoutMs = 60_000, maxBytes }: { timeoutMs?: number; maxBytes: number }): Promise<{ status: number; headers: Record<string, string>; declaredSize?: number; bytes: Uint8Array }> {
  const opened = await requestHost<{ streamId: string; status: number; headers: Record<string, string>; declaredSize?: number }>('network.open', { url, timeoutMs, maxBytes }, timeoutMs + 5_000)
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    if (opened.status < 200 || opened.status >= 300) return { status: opened.status, headers: opened.headers, declaredSize: opened.declaredSize, bytes: new Uint8Array(0) }
    for (;;) {
      const part = await requestHost<{ bytes: Uint8Array | number[]; bytesRead: number; done: boolean }>('network.read', { streamId: opened.streamId, maxBytes: STREAM_CHUNK_BYTES }, timeoutMs + 5_000)
      // 宿主经结构化克隆发来，正常就是 Uint8Array。万一被序列化成了普通对象或数组，按值恢复；
      // 不能用 Uint8Array.from(普通对象)，那样会得到空数组，数据明明到了却当成空的
      const raw = part.bytes
      const piece = raw instanceof Uint8Array ? raw
        : Array.isArray(raw) ? Uint8Array.from(raw)
        : raw && typeof raw === 'object' ? Uint8Array.from(Object.values(raw)) : new Uint8Array(0)
      if (piece.byteLength) {
        chunks.push(piece); total += piece.byteLength
        // 自己也守着上限，不依赖宿主在哪一点报 response body too large：超了就停，finally 里关流
        if (total > maxBytes) throw new Error('response body too large')
      }
      if (part.done) break
    }
  } finally {
    await requestHost('network.close', { streamId: opened.streamId }, 10_000).catch(() => undefined)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  return { status: opened.status, headers: opened.headers, declaredSize: opened.declaredSize, bytes }
}

/** 写运行日志。日志失败不得影响业务。 */
export async function logMessage(level: 'info' | 'warn' | 'error', source: string, message: string): Promise<void> {
  try {
    await requestHost('log.write', { level, source: source.slice(0, 64), message: message.slice(0, 16_384) }, 5_000)
  } catch {
    // 日志失败不得影响业务。
  }
}

/** 经宿主密钥库取密钥。页面只传引用名，明文不出宿主、不进日志、不进存储。引用为空或解析不到返回 null。 */
export async function resolveSecret(ref: string): Promise<string | null> {
  if (!ref) return null
  const value = await requestHost<string | null>('secret.resolve', { ref }, 10_000)
  return typeof value === 'string' && value ? value : null
}
