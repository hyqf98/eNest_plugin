/**
 * 媒体回环服务：把原视频、缩略图、波形图经 127.0.0.1 提供给页面。
 *
 * 页面受安全策略限制不能直接读本地文件，也拿不到绝对路径。这里用不透明的 mediaId 换内容：
 * mediaId 是后端签发的随机串，只在本进程有效，页面无法用它访问当前素材之外的文件。
 *
 * 路由：
 *   /m/<mediaId>             视频原文件，支持 Range（拖动进度条）
 *   /t/<mediaId>/<秒数>       这一秒那一格的缩略图（JPEG），按需生成并缓存
 *   /w/<mediaId>             整段波形图（PNG）；没有音轨时是 1×1 透明图
 */

import { randomUUID } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { onShutdown, requestHost } from './runtime.ts'
import { makeThumbCell } from './visuals.ts'

const MIME: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg',
}

export interface MediaEntry {
  /** 原视频绝对路径 */
  path: string
  /** 缩略图缓存目录 */
  cacheDir: string
  /** 波形图绝对路径；没有音轨或还没生成时为空 */
  waveform: string
  /** 取消信号：素材关闭后，正在生成的缩略图随之取消 */
  signal: AbortSignal
}

/** mediaId → 素材；同一时间只有一个素材，表很小 */
const media = new Map<string, MediaEntry>()

let server: Server | null = null
let origin = ''
let endpointToken = ''

export function mediaOrigin(): string {
  return origin
}

/** 登记一个素材并签发 mediaId */
export function registerMedia(path: string, cacheDir: string, signal: AbortSignal): string {
  const id = randomUUID()
  media.set(id, { path, cacheDir, waveform: '', signal })
  return id
}

export function setWaveform(mediaId: string, file: string): void {
  const entry = media.get(mediaId)
  if (entry) entry.waveform = file
}

export function forgetMedia(mediaId: string): void {
  media.delete(mediaId)
}

export function urlFor(kind: 'm' | 't' | 'w', mediaId: string, second?: number): string | null {
  if (!origin) return null
  const suffix = second === undefined ? '' : `/${second.toFixed(3)}`
  return `${origin}/${kind}/${mediaId}${suffix}`
}

/** 启动回环服务并向宿主登记端点；返回 origin */
export async function startMediaServer(): Promise<string> {
  if (server && origin) return origin
  const next = createServer((req, res) => { void handle(req, res) })
  try {
    await new Promise<void>((resolve, reject) => {
      next.once('error', reject)
      next.listen(0, '127.0.0.1', () => { next.removeListener('error', reject); resolve() })
    })
  } catch (error) {
    // 监听失败时预览和缩略图全都加载不出来，用户只看到空白的画面区；留一条持久日志便于定位
    next.close()
    void requestHost('log.write', {
      level: 'warn', source: 'media-server',
      message: `媒体回环服务监听失败：${error instanceof Error ? error.message : String(error)}`,
    }, 5_000).catch(() => undefined)
    throw error
  }
  server = next
  origin = `http://127.0.0.1:${(next.address() as AddressInfo).port}`
  endpointToken = `video-editor-${randomUUID()}`
  try {
    await requestHost('endpoint.allow', { token: endpointToken, url: origin, kind: 'subFrame', pid: process.pid })
  } catch (error) {
    await stopMediaServer()
    throw new Error(`媒体回环端点注册失败：${error instanceof Error ? error.message : String(error)}`)
  }
  return origin
}

export async function stopMediaServer(): Promise<void> {
  if (endpointToken) {
    await requestHost('endpoint.revoke', { token: endpointToken }, 5_000).catch(() => undefined)
    endpointToken = ''
  }
  const current = server
  server = null
  origin = ''
  media.clear()
  if (current) await new Promise<void>(resolve => current.close(() => resolve()))
}

onShutdown(() => stopMediaServer())

/* ---------------- 请求处理 ---------------- */

interface LooseRequest {
  method?: string
  url?: string
  headers: Record<string, string | string[] | undefined>
}

const BASE_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'range',
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
}

function send(res: ServerResponse, status: number, headers: Record<string, string>, body?: Buffer | string): void {
  res.writeHead(status, { ...BASE_HEADERS, ...headers })
  res.end(body)
}

/** 解析单段 Range: bytes=a-b / a- / -n；不合法或多段返回 null（按整文件处理） */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return null
  const [, rawStart, rawEnd] = match
  if (rawStart === '' && rawEnd === '') return null
  let start: number
  let end: number
  if (rawStart === '') {
    const suffix = Number(rawEnd)
    if (!Number.isFinite(suffix) || suffix <= 0) return null
    start = Math.max(size - suffix, 0)
    end = size - 1
  } else {
    start = Number(rawStart)
    end = rawEnd === '' ? size - 1 : Math.min(Number(rawEnd), size - 1)
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return null
  return { start, end }
}

function streamFile(res: ServerResponse, absolute: string, mime: string, rangeHeader: string | undefined, headOnly: boolean): void {
  const size = statSync(absolute).size
  const common: Record<string, string> = { 'content-type': mime, 'accept-ranges': 'bytes' }
  const range = parseRange(rangeHeader, size)
  if (range) {
    res.writeHead(206, { ...BASE_HEADERS, ...common, 'content-range': `bytes ${range.start}-${range.end}/${size}`, 'content-length': String(range.end - range.start + 1) })
    if (headOnly) { res.end(); return }
    createReadStream(absolute, { start: range.start, end: range.end }).on('error', () => res.destroy()).pipe(res)
    return
  }
  res.writeHead(200, { ...BASE_HEADERS, ...common, 'content-length': String(size) })
  if (headOnly) { res.end(); return }
  createReadStream(absolute).on('error', () => res.destroy()).pipe(res)
}

async function handle(req: LooseRequest, res: ServerResponse): Promise<void> {
  const method = (req.method ?? 'GET').toUpperCase()
  if (method === 'OPTIONS') { send(res, 204, {}); return }
  if (method !== 'GET' && method !== 'HEAD') { send(res, 405, {}, 'method not allowed'); return }
  const path = (req.url ?? '/').split('?')[0]
  const headOnly = method === 'HEAD'
  // 先匹配缩略图路由（多一段秒数），再匹配视频和波形
  const thumb = /^\/t\/([0-9a-f-]{36})\/(\d+(?:\.\d+)?)$/.exec(path)
  const mediaMatch = thumb ? null : /^\/(m|w)\/([0-9a-f-]{36})$/.exec(path)
  if (!thumb && !mediaMatch) { send(res, 404, {}, 'not found'); return }
  const kind = thumb ? 't' : mediaMatch![1]
  const entry = media.get(thumb ? thumb[1] : mediaMatch![2])
  if (!entry) { send(res, 404, {}, 'not found'); return }
  try {
    if (thumb) {
      const file = await makeThumbCell(entry.path, Number(thumb[2]), entry.cacheDir, entry.signal)
      streamFile(res, file, 'image/jpeg', undefined, headOnly)
      return
    }
    if (kind === 'w') {
      // 还没生成或没有音轨：返回 1×1 透明图，页面的 <img> 不会显示破图
      if (!entry.waveform) { send(res, 200, { 'content-type': 'image/png', 'content-length': String(PIXEL.length) }, headOnly ? undefined : PIXEL); return }
      streamFile(res, entry.waveform, 'image/png', undefined, headOnly)
      return
    }
    const ext = entry.path.split('.').pop()?.toLowerCase() ?? ''
    const rangeHeader = req.headers.range
    streamFile(res, entry.path, MIME[ext] ?? 'application/octet-stream', Array.isArray(rangeHeader) ? rangeHeader[0] : rangeHeader, headOnly)
  } catch {
    // 素材失效、文件被删、权限不足、生成被取消等一律 404，不泄露路径信息
    if (!res.headersSent) send(res, 404, {}, 'not found')
    else res.destroy()
  }
}

/** 1×1 透明 PNG */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
