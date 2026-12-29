import { createReadStream } from 'node:fs'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { stat } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { extname } from 'node:path'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { pipeline } from 'node:stream/promises'
import { openMediaStream, untilAborted } from '@backend/net'
import { isClosing, onShutdown, requestHost } from '@backend/runtime'

interface VideoSource {
  filePath?: string
  url?: string
  headers?: Record<string, string>
}

interface MediaServer {
  server: Server
  origin: string
  token: string
}

const sessions = new Map<string, VideoSource & { createdAt: number; controller: AbortController }>()
let proxy: { ready: Promise<MediaServer>; controller: AbortController } | undefined
let stopping: Promise<void> | undefined

export async function createVideoSession(input: VideoSource): Promise<{ url: string; token: string; poster?: string }> {
  if (isClosing() || stopping) throw new Error('媒体代理正在关闭')
  // 同时打开的预览共用一次监听和宿主授权，旧实例的回执不能生成新会话。
  if (!proxy) {
    const controller = new AbortController()
    proxy = { controller, ready: startMediaServer(controller.signal) }
  }
  const current = proxy
  const { origin } = await current.ready
  current.controller.signal.throwIfAborted()
  if (isClosing()) throw new Error('媒体代理正在关闭')
  const createdAt = Date.now()
  for (const [key, session] of sessions) {
    if (createdAt - session.createdAt > 60 * 60 * 1000) releaseVideoSession(key)
  }
  const token = randomBytes(18).toString('base64url')
  sessions.set(token, { ...input, createdAt, controller: new AbortController() })
  return { url: origin + '/v/' + token, token }
}

export function releaseVideoSession(token: string): void {
  const session = sessions.get(token)
  sessions.delete(token)
  session?.controller.abort()
}

export function stopMediaProxy(): Promise<void> {
  if (stopping) return stopping
  const current = proxy
  if (!current) return Promise.resolve()
  proxy = undefined
  current.controller.abort()
  for (const token of sessions.keys()) releaseVideoSession(token)
  // 启动失败或中断由启动方回收；成功的监听由这里关闭。
  stopping = current.ready.then(closeMediaServer, () => {}).finally(() => { stopping = undefined })
  return stopping
}

async function closeMediaServer({ server, token }: Pick<MediaServer, 'server' | 'token'>): Promise<void> {
  const closed = new Promise<void>(resolve => server.close(() => resolve()))
  server.closeAllConnections()
  await Promise.all([closed, requestHost('endpoint.revoke', { token }, 5_000).catch(() => {})])
}

async function startMediaServer(signal: AbortSignal): Promise<MediaServer> {
  const server = createServer((req, res) => { void handleRequest(req, res) })
  const token = randomBytes(18).toString('hex')
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    signal.throwIfAborted()
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    await untilAborted(requestHost('endpoint.allow', { token, url: origin, kind: 'subFrame', pid: process.pid }), signal)
    return { server, origin, token }
  } catch (error) {
    await closeMediaServer({ server, token })
    if (proxy?.controller.signal === signal) proxy = undefined
    throw new Error('媒体回环端点注册失败：' + (error instanceof Error ? error.message : String(error)))
  }
}

async function handleRequest(req: import('node:http').IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders())
    res.end()
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, corsHeaders())
    res.end('method not allowed')
    return
  }
  const match = /^\/v\/([A-Za-z0-9_-]+)$/.exec(req.url?.split('?', 1)[0] ?? '')
  if (!match) {
    res.writeHead(404, corsHeaders())
    res.end('not found')
    return
  }
  const session = sessions.get(match[1] ?? '')
  if (!session) {
    res.writeHead(404, corsHeaders())
    res.end('session expired')
    return
  }
  // 浏览器拖动进度条只终止这次分段请求；关闭详情则终止该会话的全部读取。
  const client = new AbortController()
  const disconnected = () => client.abort()
  res.once('close', disconnected)
  const signal = AbortSignal.any([client.signal, session.controller.signal])
  const range = req.headers.range
  const headOnly = req.method === 'HEAD'
  try {
    if (session.filePath) await serveFile(session.filePath, range, headOnly, res, signal)
    else if (session.url) await proxyRemote(session.url, session.headers, range, headOnly, res, signal)
    else {
      res.writeHead(404, corsHeaders())
      res.end('no source')
    }
  } catch (error) {
    if (res.destroyed) return
    if (res.headersSent || signal.aborted) res.destroy()
    else {
      res.writeHead(502, corsHeaders())
      res.end(error instanceof Error ? error.message : 'media error')
    }
  } finally {
    res.off('close', disconnected)
  }
}

async function serveFile(filePath: string, range: string | undefined, headOnly: boolean, res: ServerResponse, signal: AbortSignal): Promise<void> {
  const info = await untilAborted(stat(filePath), signal).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  signal.throwIfAborted()
  if (!info) { res.writeHead(404, corsHeaders()); res.end('missing file'); return }
  const contentType = mediaType(filePath)
  const parsed = parseRange(range, info.size)
  if (parsed === 'invalid') { res.writeHead(416, { ...corsHeaders(), 'content-range': `bytes */${info.size}` }); res.end(); return }
  const start = parsed ? parsed.start : 0
  const end = parsed ? parsed.end : Math.max(0, info.size - 1)
  const length = parsed ? end - start + 1 : info.size
  const headers: Record<string, string | number> = {
    ...corsHeaders(),
    'content-type': contentType,
    'content-length': length,
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
  }
  if (parsed) headers['content-range'] = `bytes ${start}-${end}/${info.size}`
  res.writeHead(parsed ? 206 : 200, headers)
  if (headOnly || !length) { res.end(); return }
  await pipeline(createReadStream(filePath, { start, end }), res, { signal })
}

async function proxyRemote(target: string, headers: Record<string, string> | undefined, range: string | undefined, headOnly: boolean, res: ServerResponse, signal: AbortSignal): Promise<void> {
  const { response, signal: streamSignal } = await openMediaStream(target, {
    method: headOnly ? 'HEAD' : 'GET',
    headers: { ...headers, ...(range ? { range } : {}) },
    signal,
    timeoutMs: 120_000,
  })
  if (response.statusCode < 200 || response.statusCode >= 400 && response.statusCode !== 416) {
    await response.body.dump({ limit: 64 * 1024, signal: streamSignal }).catch(() => {})
    signal.throwIfAborted()
    res.writeHead(response.statusCode || 502, corsHeaders())
    res.end('upstream error')
    return
  }
  const out: Record<string, string | number> = corsHeaders()
  for (const key of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control'] as const) {
    const value = response.headers[key]
    if (typeof value === 'string') out[key] = value
  }
  if (!out['accept-ranges']) out['accept-ranges'] = 'bytes'
  res.writeHead(response.statusCode, out)
  if (headOnly) {
    await response.body.dump({ limit: 64 * 1024, signal: streamSignal })
    res.end()
    return
  }
  await pipeline(response.body, res, { signal: streamSignal })
}

function parseRange(value: string | undefined, size: number): { start: number; end: number } | 'invalid' | null {
  if (!value) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim())
  if (!match) return 'invalid'
  const startText = match[1] ?? ''
  const endText = match[2] ?? ''
  if (!startText && !endText) return 'invalid'
  let start = startText ? Number(startText) : 0
  let end = endText ? Number(endText) : size - 1
  if (!startText && endText) {
    const suffix = Number(endText)
    start = Math.max(0, size - suffix)
    end = size - 1
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) return 'invalid'
  end = Math.min(end, size - 1)
  return { start, end }
}

function mediaType(path: string): string {
  switch (extname(path).toLowerCase()) {
    case '.mp4': return 'video/mp4'
    case '.webm': return 'video/webm'
    case '.mov': return 'video/quicktime'
    case '.m4v': return 'video/mp4'
    case '.gif': return 'image/gif'
    case '.webp': return 'image/webp'
    case '.png': return 'image/png'
    case '.jpg':
    case '.jpeg': return 'image/jpeg'
    default: return 'application/octet-stream'
  }
}

function corsHeaders(): Record<string, string> {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'range',
    'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  }
}

onShutdown(() => stopMediaProxy())
