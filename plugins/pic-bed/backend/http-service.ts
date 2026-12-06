/**
 * 上传服务：兼容 PicList Server 的本机 HTTP 接口，让 Typora、Obsidian 等按 PicGo/PicList
 * 配置的外部软件直接把图片传进来。
 *
 * 端点（与 PicList 一致，已在 PicList 源码 src/main/server/routerManager.ts 核对）：
 *  - POST /upload   multipart 文件（可多个），或 JSON { list: [] }；返回 { success, result: [url], fullResult: [...] }
 *  - POST /delete   JSON { list: [fullResult] }
 *  - GET  /heartbeat → { success: true, result: 'alive' }
 *
 * 与 PicList 的两处有意不同：
 *  - /delete 也校验 key（PicList 这个路由不校验）；
 *  - 不发 CORS *（本服务只给本机软件调用，不需要浏览器跨域访问）。
 *
 * 鉴权：默认只监听 127.0.0.1，回环请求免鉴权；监听非回环地址时必须配置密钥，非回环请求带 ?key=。
 * 空 list（让 PicList 上传剪贴板）在这里没有对应的宿主能力（服务模式读不了剪贴板），返回明确错误。
 */

import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { currentScope, reportServiceError, reportServiceReady, requestHost, postEvent, onShutdown } from './runtime.ts'
import { listBeds, getSettings } from './store.ts'
import { removeItems, runUpload } from './upload.ts'
import type { GalleryItem } from '../src/shared/contracts.ts'

const MAX_BODY = 32 * 1024 * 1024
const MAX_FILES = 16

interface ParsedMultipart { fields: Record<string, string>; files: Array<{ fieldName: string; fileName: string; mime: string; bytes: Uint8Array }> }

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store' })
  res.end(text)
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const part = chunk as Buffer
    total += part.length
    if (total > MAX_BODY) throw new Error('请求体过大')
    chunks.push(part)
  }
  return Buffer.concat(chunks)
}

/**
 * 解析 multipart/form-data。自己写而不引依赖：只需要「多个文件 + 少量文本字段」这一种形态。
 * 二进制边界匹配用 Buffer.indexOf，不把正文转成字符串（会破坏图片字节）。
 */
export function parseMultipart(body: Buffer, contentType: string): ParsedMultipart {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType)
  const boundary = (match?.[1] ?? match?.[2] ?? '').trim()
  if (!boundary) throw new Error('multipart 请求缺少 boundary')
  const delimiter = Buffer.from(`--${boundary}`)
  const result: ParsedMultipart = { fields: {}, files: [] }
  let cursor = body.indexOf(delimiter)
  while (cursor !== -1) {
    const start = cursor + delimiter.length
    // 结束边界后面是 "--"
    if (body.slice(start, start + 2).toString() === '--') break
    const headEnd = body.indexOf('\r\n\r\n', start)
    if (headEnd === -1) break
    const head = body.subarray(start, headEnd).toString('utf-8')
    const next = body.indexOf(delimiter, headEnd + 4)
    if (next === -1) break
    // 每段正文后面跟 \r\n，再接下一个边界
    const content = body.subarray(headEnd + 4, next - 2)
    const nameMatch = /name="([^"]*)"/i.exec(head)
    const fileMatch = /filename="([^"]*)"/i.exec(head)
    const typeMatch = /content-type:\s*([^\r\n]+)/i.exec(head)
    const name = nameMatch?.[1] ?? ''
    if (fileMatch) {
      result.files.push({ fieldName: name, fileName: fileMatch[1], mime: (typeMatch?.[1] ?? 'application/octet-stream').trim(), bytes: new Uint8Array(content) })
    } else {
      result.fields[name] = content.toString('utf-8')
    }
    cursor = next
  }
  return result
}

function isLoopback(remoteAddress: string | undefined): boolean {
  const address = remoteAddress ?? ''
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

function keyMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided), b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** 上传一个文件到指定图床（或默认图床），返回给调用方的 fullResult 条目 */
async function uploadOne(file: ParsedMultipart['files'][number], bedId: string): Promise<{ url: string; full: Record<string, unknown> }> {
  const item: GalleryItem = await runUpload({
    bedId, bytesBase64: Buffer.from(file.bytes).toString('base64'),
    fileName: file.fileName || 'clipboard.png', mime: file.mime || 'image/png'
  })
  return { url: item.url, full: toFullResult(item) }
}

/**
 * 转成 PicList 的 fullResult 形状：外部软件（以及 PicList 兼容的删除调用）靠它定位记录。
 * 这里用记录 id 而不是 PicList 的加密字段——删除时按 id 在自己的相册里查。
 */
function toFullResult(item: GalleryItem): Record<string, unknown> {
  return { id: item.id, fileName: item.fileName, imgUrl: item.url, type: 'picbed', width: item.width, height: item.height }
}

async function resolveBedId(picbed: string, configName: string): Promise<string> {
  const beds = await listBeds()
  if (!beds.length) throw new Error('还没有配置图床')
  if (picbed) {
    // picbed 参数是图床类型；同一类型有多份时用 configName 匹配图床名称
    const candidates = beds.filter(bed => bed.kind === picbed)
    const hit = configName ? candidates.find(bed => bed.name === configName) : candidates[0]
    if (hit) return hit.id
  }
  const settings = await getSettings()
  return settings.defaultBedId || beds[0].id
}

async function handleUpload(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://pic-bed.local')
  const body = await readBody(req)
  const contentType = String(req.headers['content-type'] ?? '')
  let files: ParsedMultipart['files'] = []
  if (contentType.startsWith('multipart/form-data')) {
    files = parseMultipart(body, contentType).files
  } else if (contentType.includes('application/json')) {
    // PicList 的 JSON 形式：{ list: ['/绝对路径', 'https://...'] }；空 list 表示上传剪贴板。
    // 服务进程没有页面句柄，读不了任意本地路径；空 list 也没有剪贴板能力。
    let list: unknown = []
    try { list = (JSON.parse(body.toString('utf-8') || '{}') as { list?: unknown }).list ?? [] } catch { list = [] }
    if (Array.isArray(list) && !list.length) {
      send(res, 400, { success: false, message: '上传剪贴板图片请在图床管理插件里操作，或改用 multipart 直接发送文件' })
      return
    }
    send(res, 400, { success: false, message: '仅支持 multipart/form-data 上传文件；不接受本地路径列表' })
    return
  } else {
    send(res, 400, { success: false, message: 'Not sending data in JSON format' })
    return
  }
  if (!files.length || files.length > MAX_FILES) {
    send(res, 400, { success: false, message: files.length ? '一次最多上传 16 个文件' : '没有收到文件' })
    return
  }
  const bedId = await resolveBedId(url.searchParams.get('picbed') ?? '', url.searchParams.get('configName') ?? '')
  const results: string[] = [], full: Record<string, unknown>[] = []
  for (const file of files) {
    const one = await uploadOne(file, bedId)
    results.push(one.url); full.push(one.full)
  }
  postEvent('service.upload', { count: files.length, urls: results })
  send(res, 200, { success: true, result: results, fullResult: full })
}

async function handleDelete(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let payload: { list?: unknown } = {}
  try { payload = JSON.parse((await readBody(req)).toString('utf-8') || '{}') as { list?: unknown } } catch { payload = {} }
  const list = Array.isArray(payload.list) ? payload.list as Array<Record<string, unknown>> : []
  if (!list.length) { send(res, 400, { success: false, message: 'no file to delete' }); return }
  // 只删自己的相册记录（按 id）；云端文件是否一并删除跟随插件的设置
  const settings = await getSettings()
  const ids = list.map(entry => String(entry.id ?? '')).filter(Boolean)
  const outcome = await removeItems(ids, settings.deleteRemote)
  const successCount = outcome.removed.length, failCount = outcome.failed.length + (list.length - ids.length)
  send(res, 200, { success: successCount > 0, message: successCount ? `delete success: ${successCount}, fail: ${failCount}` : 'delete error. nothing was deleted' })
}

/* ---------------- 服务生命周期 ---------------- */

let server: Server | null = null
let listening = ''

function authorized(req: IncomingMessage, key: string): boolean {
  // 默认只监听回环：本机请求免鉴权。配置了密钥且请求来自非回环地址时必须带正确的 key。
  if (isLoopback(req.socket.remoteAddress)) return true
  if (!key) return false
  const provided = new URL(req.url ?? '/', 'http://pic-bed.local').searchParams.get('key') ?? ''
  return provided ? keyMatches(provided, key) : false
}

/** 启动服务。端口被占时不静默换端口（外部软件按固定端口配置），直接上报失败。 */
export async function startUploadService(): Promise<void> {
  const scope = currentScope()
  const declaration = scope.service
  const port = declaration?.defaultPort ?? 36677
  const host = declaration?.loopbackOnly === false ? '0.0.0.0' : '127.0.0.1'
  let key = ''
  try { key = String(await requestHost('storage.get', { key: 'serviceKey' }) ?? '') } catch { key = '' }
  if (host !== '127.0.0.1' && !key) {
    reportServiceError('监听非本机地址时必须先在插件设置里设置访问密钥')
    return
  }
  const next = createServer((req, res) => {
    void (async () => {
      if (!authorized(req, key)) { send(res, 403, { success: false, message: 'server key is uncorrect' }); return }
      const path = new URL(req.url ?? '/', 'http://pic-bed.local').pathname
      if (path === '/heartbeat') { send(res, 200, { success: true, result: 'alive' }); return }
      if (req.method === 'GET' && (path === '/' || path === '/upload')) {
        // 与 PicList 一致：GET 返回用法说明
        const text = '# 图床管理上传服务\n\n兼容 PicList Server：`POST /upload`（multipart 文件）、`POST /delete`、`GET /heartbeat`。\n'
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); res.end(text); return
      }
      if (req.method !== 'POST') { send(res, 405, { success: false }); return }
      try {
        if (path === '/upload') { await handleUpload(req, res); return }
        if (path === '/delete') { await handleDelete(req, res); return }
        send(res, 404, { success: false })
      } catch (error) {
        send(res, 200, { success: false, message: error instanceof Error ? error.message : 'upload error' })
      }
    })()
  })
  await new Promise<void>((resolve, reject) => {
    next.once('error', reject)
    next.listen(port, host, () => { next.removeListener('error', reject); resolve() })
  }).catch((error: NodeJS.ErrnoException) => {
    reportServiceError(error.code === 'EADDRINUSE' ? `端口 ${port} 已被占用，请关闭占用程序或修改端口` : `服务启动失败：${error.message}`)
    throw error
  })
  server = next
  listening = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`
  try { await requestHost('endpoint.allow', { token: 'pic-bed-upload', url: listening, kind: 'subFrame', pid: process.pid }) } catch { /* 登记失败只影响插件页面直连，不影响外部软件 */ }
  reportServiceReady(listening)
}

export async function stopUploadService(): Promise<void> {
  await requestHost('endpoint.revoke', { token: 'pic-bed-upload' }, 5_000).catch(() => undefined)
  const current = server
  server = null
  listening = ''
  if (current) await new Promise<void>(resolve => current.close(() => resolve()))
}

onShutdown(() => stopUploadService())

/** 页面查询服务是否在这个进程里监听（实例模式下恒为空：服务在另一个进程里） */
export function serviceAddress(): string {
  return listening
}
