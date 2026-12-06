/**
 * Imgur 图床。协议已在上传器源码核对（PicList-Core src/plugins/uploader/imgur.ts）：
 *  - POST https://api.imgur.com/3/image，multipart；
 *  - 账户模式（username + accessToken）用 `Bearer <accessToken>`，匿名模式只用 `Client-ID <clientId>`；
 *  - 字段 type=base64，可选 album（按标题查相册 id）；
 *  - 响应 data.link 为图片地址，data.deletehash 用于删除。
 * 删除（已在 PicList 的删除实现核对）：账户模式 DELETE /3/account/{user}/image/{hash}，匿名 DELETE /3/image/{hash}。
 */

import { multipart, requestJson } from '../http.ts'
import { ProviderError, type PicBedProvider } from './types.ts'
import type { ByteSource, UploadContext } from './types.ts'

const API = 'https://api.imgur.com/3'
/** 匿名上传单文件 10 MiB 以下；统一在本地先拦一道 */
const MAX_BYTES = 10 * 1024 * 1024

async function base64Of(source: ByteSource): Promise<string> {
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
  return Buffer.from(bytes).toString('base64')
}

/** 账户模式下按标题查相册 id；查不到返回空串（图片直接传到账户根下） */
async function findAlbum(ctx: UploadContext, authorization: string): Promise<string> {
  const album = ctx.config('album').trim()
  const username = ctx.config('username').trim()
  if (!album || !username) return ''
  for (let page = 0; page < 10; page++) {
    const result = await requestJson({ method: 'GET', url: `${API}/account/${encodeURIComponent(username)}/albums/${page}`, headers: { authorization } })
    const data = (result.data ?? {}) as Record<string, unknown>
    const list = Array.isArray(data.data) ? data.data as Array<Record<string, unknown>> : []
    if (!list.length) break
    const hit = list.find(item => item.title === album)
    if (hit) return String(hit.id ?? '')
  }
  return ''
}

export const imgur: PicBedProvider = {
  kind: 'imgur',
  label: 'Imgur',
  summary: '国外公共图床；可用 Client-ID 匿名上传，或用账户令牌传到自己的相册',
  canDelete: true,
  fields: [
    { key: 'clientId', label: 'Client-ID', type: 'secret', required: true, hint: '在 imgur.com 注册应用获得' },
    { key: 'username', label: '用户名（可选）', type: 'text', hint: '填写后可上传到自己的账户' },
    { key: 'accessToken', label: '访问令牌（可选）', type: 'secret', hint: '账户模式的 Bearer 令牌；与用户名一起填写' },
    { key: 'album', label: '相册标题（可选）', type: 'text' }
  ],
  validate(config, secretKeys) {
    if (!secretKeys.includes('clientId')) return '请填写 Client-ID'
    const account = !!config.username?.trim()
    if (account && !secretKeys.includes('accessToken')) return '账户模式需要同时填写访问令牌'
    return null
  },

  async upload(ctx, source) {
    const size = await source.size()
    if (size > MAX_BYTES) throw new ProviderError(`Imgur 单文件上限 10 MiB（当前 ${Math.round(size / 1048576)} MiB）`)
    const username = ctx.config('username').trim()
    const account = !!username && !!ctx.secret('accessToken')
    const authorization = account ? `Bearer ${ctx.secret('accessToken')}` : `Client-ID ${ctx.secret('clientId')}`
    const encoded = await base64Of(source)
    const encoder = new TextEncoder()
    ctx.progress(30)
    const albumId = account ? await findAlbum(ctx, authorization) : ''
    const form = multipart([
      { name: 'type', value: 'base64' },
      { name: 'name', value: ctx.fileName },
      { name: 'description', value: 'Uploaded with eNest' },
      ...(albumId ? [{ name: 'album', value: albumId }] : [])
    ], { field: 'image', fileName: ctx.fileName, mime: 'application/octet-stream', bytes: encoder.encode(encoded) })
    ctx.progress(60)
    const result = await requestJson({ method: 'POST', url: `${API}/image`, timeoutMs: 90_000,
      headers: { authorization, 'content-type': form.contentType }, body: form.body })
    const data = (result.data ?? {}) as Record<string, unknown>
    const payload = (data.data ?? {}) as Record<string, unknown>
    if (!data.success || result.status !== 200) {
      throw new ProviderError(`Imgur 上传失败：${String(data.error ?? `HTTP ${result.status}`)}`, result.status)
    }
    return { url: String(payload.link ?? ''), remote: { hash: String(payload.deletehash ?? ''), account, username } }
  },

  async remove(ctx, remote) {
    const hash = String(remote.hash ?? '')
    if (!hash) throw new ProviderError('这条记录缺少 deletehash，无法删除云端文件')
    const account = remote.account === true
    const authorization = account ? `Bearer ${ctx.secret('accessToken')}` : `Client-ID ${ctx.secret('clientId')}`
    const url = account && remote.username
      ? `${API}/account/${encodeURIComponent(String(remote.username))}/image/${encodeURIComponent(hash)}`
      : `${API}/image/${encodeURIComponent(hash)}`
    const result = await requestJson({ method: 'DELETE', url, headers: { authorization } })
    const data = (result.data ?? {}) as Record<string, unknown>
    if (result.status !== 200 || data.success === false) {
      throw new ProviderError(`Imgur 删除失败：${String(data.error ?? `HTTP ${result.status}`)}`, result.status)
    }
  }
}
