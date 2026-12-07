/**
 * 相册图片的取回与预览：页面 CSP 禁止直接加载远端图床地址（img-src 只有 self/data/blob），
 * 所以缩略图字节由后端代取，再以页面能显示的形式交出去：
 *  - 小图（≤ 1 MiB）直接回 data URL；
 *  - 大图起一个 127.0.0.1 回环 HTTP 服务并经 endpoint.allow 登记，页面从那里加载。
 * 私有图床（WebDAV、S3 私有桶）的图片需要带凭据才能取，按图床类型补认证。
 */

import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Buffer } from 'node:buffer'
import { requestHost, resolveSecret, onShutdown, logMessage } from './runtime.ts'
import { listBeds } from './store.ts'
import { http } from './http.ts'
import { signS3Request } from './sign.ts'
import type { Bed, GalleryItem } from '../src/shared/contracts.ts'

const SMALL_IMAGE_LIMIT = 1024 * 1024
const MAX_IMAGE_BYTES = 24 * 1024 * 1024
const MAX_ENTRIES = 96

interface Entry { url: string; headers: Record<string, string>; mime: string }

let server: Server | null = null
let origin = ''
let endpointToken = ''
const entries = new Map<string, Entry>()

/**
 * 取私有图片需要的认证头。凭据按需从保险库解出，只发给图片地址所在的主机；
 * 公共图床（GitHub、SM.MS、Imgur、自定义接口）不需要凭据，直接取。
 */
async function accessHeadersFor(item: GalleryItem): Promise<Record<string, string>> {
  const bed: Bed | undefined = (await listBeds()).find(candidate => candidate.id === item.bedId)
  if (!bed) return {}
  const config = bed.config
  if (bed.kind === 's3' && !config.urlPrefix?.trim()) {
    // 私有桶直链：对图片地址本身做一次 SigV4 签名的 GET
    const token = bed.secrets.sessionToken ? await resolveSecret(bed.secrets.sessionToken) : null
    const { headers } = signS3Request({
      method: 'GET', url: item.url, region: config.region?.trim() || 'us-east-1', service: 's3',
      accessKeyId: (await resolveSecret(bed.secrets.accessKeyID)) ?? '',
      secretAccessKey: (await resolveSecret(bed.secrets.secretAccessKey)) ?? '',
      headers: {}, payload: new Uint8Array(0),
      ...(token ? { sessionToken: token } : {})
    })
    // fetch 自己设置 Host；把签名得到的其余头原样带上
    const result: Record<string, string> = {}
    for (const [name, value] of Object.entries(headers)) if (name !== 'host') result[name] = value
    return result
  }
  if (bed.kind === 'webdav') {
    // WebDAV 的图片地址就是服务器地址；用 Basic 认证（Digest 需要挑战往返，缩略图场景先不支持）
    const username = config.username ?? '', password = (await resolveSecret(bed.secrets.password)) ?? ''
    if (username && password) return { authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` }
  }
  return {}
}

/** 取回图片字节；非图片内容或超大响应按失败处理 */
async function fetchImage(url: string, headers: Record<string, string>): Promise<{ bytes: Uint8Array; mime: string }> {
  const response = await http.request({ method: 'GET', url, headers: { accept: 'image/avif,image/webp,image/*,*/*;q=0.8', ...headers }, maxBytes: MAX_IMAGE_BYTES, timeoutMs: 30_000 })
  if (response.status !== 200) throw new Error(`图片加载失败（HTTP ${response.status}）`)
  const mime = (response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
  if (!mime.startsWith('image/')) throw new Error('远端返回的不是图片')
  return { bytes: response.body, mime }
}

async function ensureServer(): Promise<string> {
  if (server && origin) return origin
  const next = createServer((req, res) => { void handle(req, res) })
  await new Promise<void>((resolve, reject) => {
    next.once('error', reject)
    next.listen(0, '127.0.0.1', () => { next.removeListener('error', reject); resolve() })
  })
  const port = (next.address() as AddressInfo).port
  origin = `http://127.0.0.1:${port}`
  server = next
  endpointToken = `pic-bed-thumb-${Date.now().toString(36)}`
  try {
    await requestHost('endpoint.allow', { token: endpointToken, url: origin, kind: 'subFrame', pid: process.pid })
  } catch (error) {
    await stopLoopback()
    throw new Error(`缩略图服务登记失败：${error instanceof Error ? error.message : String(error)}`)
  }
  return origin
}

export async function stopLoopback(): Promise<void> {
  if (endpointToken) {
    await requestHost('endpoint.revoke', { token: endpointToken }, 5_000).catch(() => undefined)
    endpointToken = ''
  }
  const current = server
  server = null
  origin = ''
  entries.clear()
  if (current) await new Promise<void>(resolve => current.close(() => resolve()))
}

onShutdown(() => { void stopLoopback() })

/** 只接受已登记的 id；不能借这个代理访问任意地址 */
function resolveTarget(pathname: string): Entry | null {
  const id = pathname.split('/').filter(Boolean)[0] ?? ''
  return entries.get(id) ?? null
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://pic-bed.local')
  const entry = resolveTarget(url.pathname)
  if (!entry) { res.writeHead(404); res.end('not found'); return }
  try {
    const image = await fetchImage(entry.url, entry.headers)
    res.writeHead(200, { 'content-type': image.mime, 'content-length': String(image.bytes.length), 'cache-control': 'no-store' })
    res.end(req.method === 'HEAD' ? undefined : Buffer.from(image.bytes))
  } catch (error) {
    // 图片显示不出来时这里只回一个 502，控制台与日志都没有线索；记一条便于排查哪张图回源失败。
    void logMessage('warn', 'thumb', `缩略图回源失败 ${entry.url}：${error instanceof Error ? error.message : String(error)}`)
    if (!res.headersSent) res.writeHead(502)
    res.end('image error')
  }
}

function registerEntry(entry: Entry): string {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  entries.set(id, entry)
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value
    if (!oldest) break
    entries.delete(oldest)
  }
  return id
}

/**
 * 取一条相册记录的图片供页面显示。返回 { kind: 'data', dataUrl } 或 { kind: 'proxy', url }。
 * 大图不在后端先取（避免一次把几 MiB 塞进 RPC 回包）：交给回环代理按需取。
 */
export async function galleryImage(item: GalleryItem): Promise<{ kind: 'data'; dataUrl: string; mime: string } | { kind: 'proxy'; url: string; mime: string }> {
  if (item.bytes > 0 && item.bytes <= SMALL_IMAGE_LIMIT) {
    const image = await fetchImage(item.url, await accessHeadersFor(item))
    const mime = image.mime || item.mime || 'image/jpeg'
    return { kind: 'data', dataUrl: `data:${mime};base64,${Buffer.from(image.bytes).toString('base64')}`, mime }
  }
  const base = await ensureServer()
  const proxyId = registerEntry({ url: item.url, headers: await accessHeadersFor(item), mime: item.mime || 'image/jpeg' })
  return { kind: 'proxy', url: `${base}/${proxyId}`, mime: item.mime || 'image/jpeg' }
}
