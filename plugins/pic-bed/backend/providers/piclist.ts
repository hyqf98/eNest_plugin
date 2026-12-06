/**
 * PicList 转发：把上传交给本机已运行的 PicList（或另一个兼容其 Server 接口的程序）。
 * 走 PicList Server 的接口（已在 PicList 源码 src/main/server/routerManager.ts 核对）：
 *  - POST {server}/upload，multipart，可带 ?picbed= 与 &configName= 指定用哪个图床配置；
 *  - 响应 { success, result: [url], fullResult: [...] }；
 *  - 删除 POST {server}/delete，正文 { list: [fullResult] }——删除必须带上传时返回的整条 fullResult。
 * 本机回环地址的请求由 PicList 自动注入 key，免鉴权；非本机地址需要 ?key=。
 */

import { http, multipart } from '../http.ts'
import { ProviderError, type PicBedProvider } from './types.ts'
import type { ByteSource, RemoveContext, UploadContext } from './types.ts'

async function collect(source: ByteSource): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const chunk = await source.read()
    if (!chunk.length) break
    chunks.push(chunk); total += chunk.length
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  return bytes
}

function serverBase(ctx: UploadContext | RemoveContext): string {
  const raw = ctx.config('server').trim() || 'http://127.0.0.1:36677'
  return /^https?:\/\//i.test(raw) ? raw.replace(/\/+$/, '') : `http://${raw.replace(/\/+$/, '')}`
}

/** 回环地址免鉴权；其它主机必须带 key（key 是凭据，放在保险库里） */
function withKey(ctx: UploadContext | RemoveContext, url: string): string {
  const key = ctx.secret('key')
  if (!key) return url
  const parsed = new URL(url)
  const loopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]'
  if (!loopback) parsed.searchParams.set('key', key)
  return parsed.href
}

/** 从 fullResult 里取出这条记录，删除时原样带回 */
function fullResultOf(result: unknown): Record<string, unknown> {
  const data = (result ?? {}) as Record<string, unknown>
  const list = Array.isArray(data.fullResult) ? data.fullResult as unknown[] : []
  const first = list[0]
  return first && typeof first === 'object' ? first as Record<string, unknown> : {}
}

export const piclist: PicBedProvider = {
  kind: 'piclist',
  label: 'PicList',
  summary: '转发给本机正在运行的 PicList，用它已配置好的图床',
  canDelete: true,
  fields: [
    { key: 'server', label: '服务地址', type: 'text', placeholder: 'http://127.0.0.1:36677', hint: 'PicList 设置里的 Upload Server 地址' },
    { key: 'picbed', label: '图床标识（可选）', type: 'text', placeholder: 'smms', hint: '对应 PicList 里的图床类型；留空用它当前默认的' },
    { key: 'configName', label: '配置名称（可选）', type: 'text', hint: '同一图床有多份配置时指定用哪一份' },
    { key: 'key', label: '访问密钥（可选）', type: 'secret', hint: '仅当服务地址不是本机时需要' }
  ],
  validate(config) {
    if (config.server?.trim() && !/^https?:\/\/|^[\w.-]+:\d+$|^\w[\w.-]*$/i.test(config.server.trim())) return '服务地址格式不正确'
    return null
  },

  async upload(ctx, source) {
    const bytes = await collect(source)
    ctx.progress(20)
    const form = multipart([], { field: 'list', fileName: ctx.fileName, mime: source.mime || 'application/octet-stream', bytes })
    const query = new URLSearchParams()
    if (ctx.config('picbed').trim()) query.set('picbed', ctx.config('picbed').trim())
    if (ctx.config('configName').trim()) query.set('configName', ctx.config('configName').trim())
    const base = serverBase(ctx)
    const url = withKey(ctx, `${base}/upload${query.toString() ? `?${query}` : ''}`)
    const response = await http.request({ method: 'POST', url, headers: { 'content-type': form.contentType }, body: form.body, timeoutMs: 120_000 })
    let data: Record<string, unknown> = {}
    try { data = JSON.parse(new TextDecoder('utf-8').decode(response.body)) as Record<string, unknown> } catch { /* 下面按失败处理 */ }
    const results = Array.isArray(data.result) ? data.result as unknown[] : []
    const firstUrl = typeof results[0] === 'string' ? results[0] : ''
    if (!data.success || !firstUrl) {
      throw new ProviderError(`PicList 上传失败：${String(data.message ?? `HTTP ${response.status}`)}（详情见 PicList 日志）`, response.status)
    }
    return { url: firstUrl, remote: { fullResult: fullResultOf(data) } }
  },

  async remove(ctx, remote) {
    // 删除接口要的是上传时返回的整条 fullResult（PicList 用其中的加密字段定位记录）；没有它就只能删本地记录
    const record = remote.fullResult
    if (!record || typeof record !== 'object') throw new ProviderError('这条记录缺少 PicList 返回的完整结果，无法删除云端文件')
    const base = serverBase(ctx)
    const response = await http.request({
      method: 'POST', url: withKey(ctx, `${base}/delete`),
      headers: { 'content-type': 'application/json' },
      body: new TextEncoder().encode(JSON.stringify({ list: [record] })), timeoutMs: 60_000
    })
    let data: Record<string, unknown> = {}
    try { data = JSON.parse(new TextDecoder('utf-8').decode(response.body)) as Record<string, unknown> } catch { /* 下面按失败处理 */ }
    if (!data.success) throw new ProviderError(`PicList 删除失败：${String(data.message ?? `HTTP ${response.status}`)}`, response.status)
  }
}
