/**
 * 统一的 HTTP 请求入口：超时、UA、流式正文与响应体上限。
 * 用 Node 原生 fetch（Electron 的 utilityProcess 自带）；代理由宿主注入的 NODE_USE_ENV_PROXY 处理。
 */

import { Readable } from 'node:stream'
import { once } from 'node:events'
import { ProviderError, type Http, type HttpRequest, type HttpResponse } from './providers/types.ts'

/** 图床与 CDN 大多对没有浏览器 UA 的请求返回 403 */
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 PicBed/0.0.1'
const DEFAULT_TIMEOUT = 60_000
const DEFAULT_MAX_RESPONSE = 4 * 1024 * 1024
const MAX_RESPONSE = 32 * 1024 * 1024

/**
 * 把分块读取器包装成 fetch 可用的流式正文（带确定的长度，避免 chunked 编码破坏签名）。
 * 后端 tsconfig 不含 DOM 类型，这里用 Node 自己的 Readable转成 Web Stream。
 */
function toStreamBody(stream: NonNullable<HttpRequest['stream']>): Readable {
  const readable = new Readable({ read() {} })
  void (async () => {
    try {
      for (;;) {
        const chunk = await stream.read()
        if (!chunk.length) break
        if (!readable.push(chunk)) await once(readable, 'drain')
      }
      readable.push(null)
    } catch (error) { readable.destroy(error as Error) }
  })()
  return readable
}

export const http: Http = {
  async request(input: HttpRequest): Promise<HttpResponse> {
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT
    const maxBytes = Math.min(MAX_RESPONSE, input.maxBytes ?? DEFAULT_MAX_RESPONSE)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('请求超时')), timeoutMs)
    const headers: Record<string, string> = { 'user-agent': USER_AGENT, accept: '*/*', ...(input.headers ?? {}) }
    let body: RequestInit["body"] | undefined
    let declaredLength: number | undefined
    if (input.body) {
      body = input.body
      declaredLength = input.body.length
    } else if (input.stream) {
      body = toStreamBody(input.stream)
      declaredLength = input.stream.size
    }
    // 有确定长度时显式给 content-length：S3、WebDAV 等按长度签名或校验
    if (declaredLength !== undefined && !('content-length' in headers) && input.method !== 'GET' && input.method !== 'HEAD') {
      headers['content-length'] = String(declaredLength)
    }
    try {
      const response = await fetch(input.url, { method: input.method, headers, body, signal: controller.signal, redirect: 'follow' })
      const responseHeaders: Record<string, string> = {}
      response.headers.forEach((value, key) => { responseHeaders[key] = value })
      const declared = Number(responseHeaders['content-length'] ?? '0')
      if (declared > maxBytes) {
        await response.body?.cancel()
        throw new ProviderError(`响应体过大（${Math.round(declared / 1048576)} MiB）`)
      }
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (bytes.length > maxBytes) throw new ProviderError('响应体过大')
      return { status: response.status, headers: responseHeaders, body: bytes }
    } catch (error) {
      if (error instanceof ProviderError) throw error
      const name = (error as Error)?.name
      if (name === 'AbortError' || controller.signal.aborted) throw new ProviderError('请求超时或已取消')
      // fetch 的网络错误带 cause；只把简短原因给用户，不泄露内部堆栈
      const cause = (error as { cause?: { code?: string; message?: string } })?.cause
      throw new ProviderError(`网络请求失败：${cause?.code ?? cause?.message ?? (error as Error).message ?? '未知错误'}`)
    } finally {
      clearTimeout(timer)
    }
  }
}

/** 读 JSON 响应；非 2xx 时带上服务端返回的简短信息 */
export async function requestJson(input: HttpRequest): Promise<{ status: number; headers: Record<string, string>; data: unknown }> {
  const response = await http.request(input)
  let data: unknown = null
  const text = new TextDecoder('utf-8').decode(response.body).trim()
  if (text) {
    try { data = JSON.parse(text) } catch { data = text }
  }
  return { status: response.status, headers: response.headers, data }
}

/** 从嵌套对象按点路径取字符串；custom 图床用它从响应里提取 URL */
export function pickPath(source: unknown, path: string): string {
  let node: unknown = source
  for (const segment of path.split('.')) {
    if (node === null || node === undefined) return ''
    if (typeof node !== 'object') return ''
    node = (node as Record<string, unknown>)[segment]
  }
  return typeof node === 'string' ? node : node === undefined || node === null ? '' : String(node)
}

/** 从图片字节头读宽高；读不出返回 null。支持 PNG/JPEG/GIF/WebP/BMP。 */
export function readImageSize(bytes: Uint8Array): { width: number; height: number; mime: string } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    return { width: view.getUint32(16), height: view.getUint32(20), mime: 'image/png' }
  }
  if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true), mime: 'image/gif' }
  }
  if (bytes.length >= 30 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return { width: Math.abs(view.getInt32(18, true)), height: Math.abs(view.getInt32(22, true)), mime: 'image/bmp' }
  }
  if (bytes.length >= 30 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    // VP8 / VP8L / VP8X
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15])
    if (chunk === 'VP8 ') return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff, mime: 'image/webp' }
    if (chunk === 'VP8L') {
      const bits = bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24)
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, mime: 'image/webp' }
    }
    if (chunk === 'VP8X') return { width: 1 + (bytes[24] | (bytes[25] << 8)), height: 1 + (bytes[26] | (bytes[27] << 8)), mime: 'image/webp' }
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    // 逐段扫描到 SOFn
    let offset = 2
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) { offset++; continue }
      const marker = bytes[offset + 1]
      if (marker === 0xff) { offset++; continue }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue }
      if (marker === 0xd9 || marker === 0xda) break
      const length = view.getUint16(offset + 2)
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (isSof) return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7), mime: 'image/jpeg' }
      offset += 2 + length
    }
  }
  return null
}

/** 按 MIME 生成 multipart/form-data 的正文（一次性组装；单文件上限由调用方控制） */
export function multipart(fields: Array<{ name: string; value: string }>, file: { field: string; fileName: string; mime: string; bytes: Uint8Array }): { body: Uint8Array; contentType: string } {
  const boundary = '----PicBed' + Math.random().toString(36).slice(2)
  const parts: Uint8Array[] = []
  const encoder = new TextEncoder()
  for (const field of fields) {
    parts.push(encoder.encode(`--${boundary}\r\ncontent-disposition: form-data; name="${field.name}"\r\n\r\n${field.value}\r\n`))
  }
  parts.push(encoder.encode(`--${boundary}\r\ncontent-disposition: form-data; name="${file.field}"; filename="${file.fileName.replace(/["\r\n]/g, '_')}"\r\ncontent-type: ${file.mime}\r\n\r\n`))
  parts.push(file.bytes)
  parts.push(encoder.encode(`\r\n--${boundary}--\r\n`))
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const body = new Uint8Array(total)
  let offset = 0
  for (const part of parts) { body.set(part, offset); offset += part.length }
  return { body, contentType: `multipart/form-data; boundary=${boundary}` }
}
