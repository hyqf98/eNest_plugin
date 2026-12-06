/**
 * 自定义 Web 上传：不写代码，用声明式字段描述「把文件 POST 到哪个接口、从响应哪里取 URL」。
 * 字段参照 PicList 的 advancedplist：
 *  - endpoint、method（POST/PUT）、field（文件字段名）、headers（JSON）、body（JSON，附加表单字段）、
 *  - resPath（点路径，默认 data.url）、prefix（拼在返回值前面，留空则直接用返回的 URL）。
 * 仅支持 multipart/form-data；URL 提取只按点路径取字符串，不做正则或 HTML 解析。
 */

import { http, multipart, pickPath } from '../http.ts'
import { ProviderError, type PicBedProvider } from './types.ts'
import type { ByteSource } from './types.ts'

/** 需要先收齐正文：multipart 必须在发送前知道总长度 */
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

function parseRecord(text: string, label: string): Record<string, string> {
  const trimmed = text.trim()
  if (!trimmed) return {}
  let parsed: unknown
  try { parsed = JSON.parse(trimmed) } catch { throw new ProviderError(`${label} 不是合法的 JSON`) }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ProviderError(`${label} 必须是 JSON 对象`)
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) result[key] = typeof value === 'string' ? value : JSON.stringify(value)
  return result
}

export const custom: PicBedProvider = {
  kind: 'custom',
  label: '自定义接口',
  summary: '把文件上传到你自己的接口，按点路径从响应里取图片地址',
  canDelete: false,
  fields: [
    { key: 'endpoint', label: '接口地址', type: 'text', required: true, placeholder: 'https://example.com/api/upload' },
    { key: 'method', label: '请求方法', type: 'select', options: [{ value: 'POST', label: 'POST' }, { value: 'PUT', label: 'PUT' }] },
    { key: 'field', label: '文件字段名', type: 'text', placeholder: 'file' },
    { key: 'headers', label: '附加请求头（JSON）', type: 'text', placeholder: '{"Authorization": "Bearer xxx"}' },
    { key: 'body', label: '附加表单字段（JSON）', type: 'text', placeholder: '{"album": "default"}' },
    { key: 'resPath', label: '地址字段路径', type: 'text', placeholder: 'data.url', hint: '按点路径从响应 JSON 里取图片地址' },
    { key: 'prefix', label: '地址前缀', type: 'text', placeholder: 'https://cdn.example.com/', hint: '接口只返回文件名时，用它拼出完整地址' }
  ],
  validate(config) {
    if (!config.endpoint?.trim()) return '请填写接口地址'
    if (!/^https?:\/\//i.test(config.endpoint.trim())) return '接口地址需要以 http:// 或 https:// 开头'
    if (config.headers?.trim()) { try { parseRecord(config.headers, '附加请求头') } catch (error) { return (error as Error).message } }
    if (config.body?.trim()) { try { parseRecord(config.body, '附加表单字段') } catch (error) { return (error as Error).message } }
    return null
  },

  async upload(ctx, source) {
    const method = ctx.config('method').trim().toUpperCase() === 'PUT' ? 'PUT' : 'POST'
    const bytes = await collect(source)
    ctx.progress(30)
    const fields = Object.entries(parseRecord(ctx.config('body'), '附加表单字段')).map(([name, value]) => ({ name, value }))
    const form = multipart(fields, { field: ctx.config('field').trim() || 'file', fileName: ctx.fileName, mime: source.mime || 'application/octet-stream', bytes })
    const response = await http.request({
      method, url: ctx.config('endpoint').trim(), timeoutMs: 90_000,
      headers: { ...parseRecord(ctx.config('headers'), '附加请求头'), 'content-type': form.contentType },
      body: form.body
    })
    ctx.progress(90)
    let data: unknown = null
    const text = new TextDecoder('utf-8').decode(response.body).trim()
    if (text) { try { data = JSON.parse(text) } catch { data = text } }
    if (response.status < 200 || response.status >= 300) {
      const message = typeof data === 'object' && data ? String((data as Record<string, unknown>).message ?? (data as Record<string, unknown>).error ?? '') : ''
      throw new ProviderError(`接口返回 HTTP ${response.status}${message ? `：${message}` : ''}`, response.status)
    }
    const path = ctx.config('resPath').trim() || 'data.url'
    const picked = pickPath(data, path)
    if (!picked) throw new ProviderError(`响应里找不到 ${path}，请检查「地址字段路径」`)
    const prefix = ctx.config('prefix').trim()
    return { url: prefix ? `${prefix.replace(/\/+$/, '')}/${picked.replace(/^\/+/, '')}` : picked, remote: {} }
  }
}
