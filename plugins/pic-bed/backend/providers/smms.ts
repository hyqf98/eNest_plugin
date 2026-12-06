/**
 * SM.MS（现已更名 S.EE，沿用 smms 标识）。
 * 端点基址与删除接口已在 PicList 的删除实现里核对（src/main/apis/delete/smms.ts）：
 *  - 基址 https://s.ee/api/v1，认证是裸 token（不带 Bearer）；
 *  - 删除 GET /file/delete/{hash}。
 * 上传 POST /file/upload（multipart，字段 smfile）；响应 { code, data: { url, hash } }。
 */

import { multipart, requestJson } from '../http.ts'
import { ProviderError, type PicBedProvider } from './types.ts'

const API = 'https://s.ee/api/v1'
/** SM.MS 免费账户单文件 5 MiB；超过直接在本地拒绝，省一次注定失败的上传 */
const MAX_BYTES = 5 * 1024 * 1024

export const smms: PicBedProvider = {
  kind: 'smms',
  label: 'SM.MS',
  summary: '免费的公共图床，注册后用 API Token 即可上传',
  canDelete: true,
  fields: [
    { key: 'token', label: 'API Token', type: 'secret', required: true, hint: '在 sm.ms 的 Dashboard → API Token 中生成' }
  ],
  validate(_config, secretKeys) {
    if (!secretKeys.includes('token')) return '请填写 API Token'
    return null
  },

  async upload(ctx, source) {
    const size = await source.size()
    if (size > MAX_BYTES) throw new ProviderError(`SM.MS 单文件上限 5 MiB（当前 ${Math.round(size / 1048576)} MiB）`)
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
    ctx.progress(30)
    const form = multipart([{ name: 'ssl', value: 'true' }], { field: 'smfile', fileName: ctx.fileName, mime: source.mime, bytes })
    const result = await requestJson({
      method: 'POST', url: `${API}/file/upload`, timeoutMs: 90_000,
      headers: { authorization: ctx.secret('token'), 'content-type': form.contentType },
      body: form.body
    })
    ctx.progress(90)
    const data = (result.data ?? {}) as Record<string, unknown>
    const payload = (data.data ?? {}) as Record<string, unknown>
    const url = typeof payload.url === 'string' ? payload.url : typeof payload.url === 'object' && payload.url !== null ? String((payload.url as Record<string, unknown>).url ?? '') : ''
    // code 为 200 或 success 为真都算成功；SM.MS 两种形状都返回过
    const ok = result.status === 200 && (data.code === 'success' || data.code === 200 || data.success === true) && !!url
    if (!ok) {
      const message = String(data.message ?? payload.error ?? `HTTP ${result.status}`)
      // 重复上传同一张图时 SM.MS 返回 image_upload_repeated，带原地址：视为成功
      const repeated = String(data.code) === 'image_upload_repeated'
      if (repeated && typeof data.images === 'string') {
        return { url: data.images, remote: { hash: String(data.hash ?? '') } }
      }
      throw new ProviderError(`SM.MS 上传失败：${message}`, result.status)
    }
    return { url, remote: { hash: String(payload.hash ?? data.hash ?? '') } }
  },

  async remove(ctx, remote) {
    const hash = String(remote.hash ?? '')
    if (!hash) throw new ProviderError('这条记录缺少 hash，无法删除云端文件')
    const result = await requestJson({
      method: 'GET', url: `${API}/file/delete/${encodeURIComponent(hash)}`,
      headers: { authorization: ctx.secret('token') }
    })
    const data = (result.data ?? {}) as Record<string, unknown>
    if (result.status !== 200 || (data.success === false)) {
      throw new ProviderError(`SM.MS 删除失败：${String(data.message ?? `HTTP ${result.status}`)}`, result.status)
    }
  }
}
