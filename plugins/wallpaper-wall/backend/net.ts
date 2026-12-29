import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { Agent, ProxyAgent, request, type Dispatcher } from 'undici'
import { isClosing, onShutdown, requestHost } from '@backend/runtime'

const USER_AGENT = 'wallpaper-wall/0.0.1 (eNest)'
const DEFAULT_TIMEOUT_MS = 15_000
const MAX_REDIRECTS = 5
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308])

export class RateLimitError extends Error {
  readonly retryAfterMs: number

  constructor(message: string, retryAfterMs = 1_000) {
    super(message)
    this.name = 'RateLimitError'
    this.retryAfterMs = retryAfterMs
  }
}

const agents = new Map<string, Dispatcher>()

// 大图、下载和视频流需要独立的分段及取消控制。每次请求和重定向都按宿主当前规则选路，
// 只复用同一路由的连接池，避免启动时的环境变量覆盖后来修改的系统代理和直连例外。
async function getProxyDispatcher(url: string): Promise<Dispatcher> {
  const { proxy } = await requestHost<{ proxy: string }>('network.resolveProxy', { url }, 5_000)
  if (isClosing()) throw new Error('backend is closing')
  const route = proxy.split(';', 1)[0].trim()
  const existing = agents.get(route)
  if (existing) return existing
  let agent: Dispatcher
  if (route === 'DIRECT') {
    agent = new Agent()
  } else {
    const match = /^(PROXY|HTTPS|SOCKS5)\s+(\[[^\]]+\]|[^\s:/]+):(\d+)$/.exec(route)
    if (!match) throw new Error('当前系统代理类型不支持媒体传输')
    const scheme = match[1] === 'PROXY' ? 'http' : match[1].toLowerCase()
    agent = new ProxyAgent(scheme + '://' + match[2] + ':' + match[3])
  }
  agents.set(route, agent)
  if (agents.size > 8) {
    const oldest = agents.keys().next().value!
    void agents.get(oldest)?.close().catch(() => {})
    agents.delete(oldest)
  }
  return agent
}

onShutdown(async () => {
  await Promise.allSettled([...agents.values()].map(agent => agent.destroy()))
  agents.clear()
})

export interface HttpOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'
  headers?: Record<string, string>
  body?: string | Buffer
  timeoutMs?: number
  maxBytes?: number
  signal?: AbortSignal
  userAgent?: string
}

export interface HttpResponse {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: Buffer
  url: string
}

// 宿主调用和自定义来源可能不支持主动取消。停止等待旧回执，同时保留对其错误的处理。
export function untilAborted<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    void operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
  })
}

// 整条跳转链共享同一截止时间，解析代理也计入，避免单张图耗尽插件调用时限。
export async function openMediaStream(url: string, options: HttpOptions = {}) {
  const signal = combineSignal(options.signal, options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  const headers = normalizeHeaders(options.headers)
  if (!headers['user-agent']) headers['user-agent'] = options.userAgent || USER_AGENT
  if (!headers.accept) headers.accept = '*/*'
  let currentUrl = url
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    signal.throwIfAborted()
    const response = await request(currentUrl, {
      method: options.method ?? 'GET',
      headers,
      body: options.body,
      dispatcher: await untilAborted(getProxyDispatcher(currentUrl), signal),
      signal,
    })
    if (!REDIRECT_STATUS.has(response.statusCode)) return { response, url: currentUrl, signal }
    await response.body.dump({ signal, limit: 64 * 1024 })
    const location = headerValue(response.headers, 'location')
    if (!location) throw new Error('重定向响应缺少 Location')
    const nextUrl = new URL(location, currentUrl)
    if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') throw new Error('重定向协议不受支持')
    if (nextUrl.origin !== new URL(currentUrl).origin) {
      delete headers.authorization
      delete headers['proxy-authorization']
      delete headers['x-api-key']
      delete headers['client-id']
      delete headers.cookie
    }
    currentUrl = nextUrl.toString()
  }
  throw new Error('重定向次数过多')
}

export async function httpRequest(url: string, options: HttpOptions = {}): Promise<HttpResponse> {
  const { response, url: finalUrl, signal } = await openMediaStream(url, options)
  if (response.statusCode === 429) {
    await response.body.dump({ signal, limit: 64 * 1024 })
    throw rateLimitError(response.headers)
  }
  const body = await readBody(response.body, options.maxBytes ?? 8 * 1024 * 1024)
  return { status: response.statusCode, headers: response.headers, body, url: finalUrl }
}

function rateLimitError(headers: HttpResponse['headers']) {
  const seconds = Number(headerValue(headers, 'retry-after'))
  return new RateLimitError('请求过于频繁，请稍后再试', Number.isFinite(seconds) ? Math.max(500, seconds * 1000) : 5_000)
}

// 宿主 fetch 发出后会独立执行到完成。切源时只等待仍有效的请求，给其他宿主调用留出并发余量。
const catalogRequests = new Set<Promise<void>>()
const MAX_CATALOG_REQUESTS = 4

// 小型壁纸目录直接走宿主网络栈，复用系统证书、代理自动配置及连接。
export async function fetchCatalogJson<T>(url: string, signal: AbortSignal, maxBytes = 4 * 1024 * 1024): Promise<T> {
  const params = { url, maxBytes, timeoutMs: DEFAULT_TIMEOUT_MS, headers: { accept: 'application/json' } }
  async function read() {
    while (catalogRequests.size >= MAX_CATALOG_REQUESTS) {
      await untilAborted(Promise.race(catalogRequests), signal)
    }
    signal.throwIfAborted()
    const request = requestHost<{ status: number; headers: Record<string, string>; bodyBase64: string }>(
      'network.fetch', params, DEFAULT_TIMEOUT_MS + 2_000,
    )
    const done = request.then(() => {}, () => {})
    catalogRequests.add(done)
    void done.then(() => catalogRequests.delete(done))
    return untilAborted(request, signal)
  }
  const response = await read().catch(error => {
    signal.throwIfAborted()
    // 仅对读目录时的瞬时断连补一次请求。证书、鉴权、限流等错误交给页面处理。
    if (!/ERR_(CONNECTION_RESET|CONNECTION_CLOSED|NETWORK_CHANGED|EMPTY_RESPONSE)|ECONNRESET|socket disconnected/i.test(String(error))) throw error
    return read()
  })
  signal.throwIfAborted()
  if (response.status === 429) throw rateLimitError(response.headers)
  return parseJson<T>({ status: response.status, body: Buffer.from(response.bodyBase64, 'base64') })
}

export async function fetchJson<T>(url: string, options: HttpOptions = {}): Promise<T> {
  const response = await httpRequest(url, { ...options, headers: { ...options.headers, accept: 'application/json' } })
  return parseJson<T>(response)
}

function parseJson<T>(response: Pick<HttpResponse, 'status' | 'body'>): T {
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`HTTP ${response.status}: ${response.body.toString('utf8').slice(0, 300)}`)
  }
  try {
    return JSON.parse(response.body.toString('utf8')) as T
  } catch (error) {
    throw new Error(`JSON 解析失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

export async function fetchText(url: string, options: HttpOptions = {}): Promise<string> {
  const response = await httpRequest(url, options)
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`HTTP ${response.status}: ${response.body.toString('utf8').slice(0, 300)}`)
  }
  return response.body.toString('utf8')
}

export async function fetchBuffer(url: string, options: HttpOptions = {}): Promise<{ buffer: Buffer; contentType: string; status: number }> {
  const response = await httpRequest(url, options)
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`HTTP ${response.status}: ${response.body.toString('utf8').slice(0, 300)}`)
  }
  return { buffer: response.body, contentType: headerValue(response.headers, 'content-type') || '', status: response.status }
}

export interface DownloadToFileOptions extends HttpOptions {
  targetPath: string
  onProgress?: (receivedBytes: number, totalBytes: number | undefined) => void
  maxBytes?: number
}

export interface DownloadToFileResult {
  bytes: number
  sha256: string
  contentType: string
  url: string
}

export async function downloadToFile(url: string, options: DownloadToFileOptions): Promise<DownloadToFileResult> {
  const maxBytes = options.maxBytes ?? 256 * 1024 * 1024
  const target = options.targetPath
  await mkdir(dirname(target), { recursive: true })
  const { response, url: finalUrl, signal } = await openMediaStream(url, {
    ...options, timeoutMs: options.timeoutMs ?? 120_000,
  })
  if (response.statusCode < 200 || response.statusCode >= 300) {
    const detail = await readBody(response.body, 64 * 1024)
    throw new Error('HTTP ' + response.statusCode + ': ' + detail.toString('utf8').slice(0, 300))
  }
  const total = Number(headerValue(response.headers, 'content-length')) || undefined
  if (total && total > maxBytes) {
    await response.body.dump({ limit: 1, signal })
    throw new Error('文件过大：' + total + ' 字节')
  }
  const temp = target + '.' + randomUUID() + '.part'
  const hash = createHash('sha256')
  let received = 0
  const progress = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      received += chunk.length
      if (received > maxBytes) return done(new Error('文件超过 ' + maxBytes + ' 字节上限'))
      hash.update(chunk)
      options.onProgress?.(received, total)
      done(null, chunk)
    },
  })
  // 取消、断连或写盘失败时一起关闭响应流和文件，完整写入后再替换目标。
  try {
    await pipeline(response.body, progress, createWriteStream(temp, { flags: 'wx' }), { signal })
    signal.throwIfAborted()
    await rename(temp, target)
    return {
      bytes: received,
      sha256: hash.digest('hex'),
      contentType: headerValue(response.headers, 'content-type') || '',
      url: finalUrl,
    }
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {})
    throw error
  }
}

export function dataUrl(buffer: Buffer, mime: string): string {
  return `data:${mime || 'application/octet-stream'};base64,${buffer.toString('base64')}`
}

export function normalizeHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const result: Record<string, string> = {}
  if (!headers) return result
  for (const [key, value] of Object.entries(headers)) {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(key) || typeof value !== 'string' || value.length > 2048) continue
    result[key.toLowerCase()] = value
  }
  return result
}

export function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string | undefined {
  const value = headers[name.toLowerCase()]
  if (Array.isArray(value)) return value[0]
  return value
}

async function readBody(body: AsyncIterable<Uint8Array>, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of body) {
    const buffer = Buffer.from(chunk)
    size += buffer.length
    if (size > maxBytes) throw new Error(`响应超过 ${maxBytes} 字节上限`)
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

export class RateLimiter {
  private readonly limit: number
  private readonly intervalMs: number
  private timestamps: number[] = []

  constructor(limit: number, intervalMs: number) {
    this.limit = Math.max(1, limit)
    this.intervalMs = Math.max(1, intervalMs)
  }

  async wait(signal?: AbortSignal): Promise<void> {
    for (;;) {
      signal?.throwIfAborted()
      const now = Date.now()
      this.timestamps = this.timestamps.filter(time => now - time < this.intervalMs)
      if (this.timestamps.length < this.limit) {
        this.timestamps.push(now)
        return
      }
      const waitMs = this.intervalMs - (now - (this.timestamps[0] ?? now)) + 10
      await delay(waitMs, undefined, { signal })
    }
  }
}

export class TtlCache<T> {
  private readonly values = new Map<string, { value: T; expiresAt: number }>()
  private readonly maxEntries: number

  constructor(maxEntries = 200, private readonly ttlMs = 24 * 60 * 60 * 1000) {
    this.maxEntries = Math.max(1, maxEntries)
  }

  get(key: string): T | undefined {
    const entry = this.values.get(key)
    if (!entry) return undefined
    if (Date.now() > entry.expiresAt) {
      this.values.delete(key)
      return undefined
    }
    this.values.delete(key)
    this.values.set(key, entry)
    return entry.value
  }

  set(key: string, value: T): void {
    this.values.delete(key)
    this.values.set(key, { value, expiresAt: Date.now() + this.ttlMs })
    while (this.values.size > this.maxEntries) {
      const oldest = this.values.keys().next().value
      if (typeof oldest !== 'string') break
      this.values.delete(oldest)
    }
  }

  clear(): void {
    this.values.clear()
  }
}

function combineSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(Math.max(250, timeoutMs))
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}
