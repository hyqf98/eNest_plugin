/**
 * WebDAV 图床：PUT 到服务器路径，删除用 DELETE。
 * 协议要点（参照 PicList 的实现）：
 *  - 先对存放路径逐级 MKCOL 建目录（已存在返回 405，按成功处理）；
 *  - PUT /{path}/{fileName}，正文流式发送；
 *  - 认证支持 Basic 与 Digest（Digest 用 RFC 7616 的 MD5 算法，应对 401 挑战）。
 */

import { hex } from '../sign.ts'
import { http } from '../http.ts'
import { ProviderError, type PicBedProvider } from './types.ts'
import type { RemoveContext, UploadContext } from './types.ts'

interface DigestChallenge {
  realm: string
  nonce: string
  qop?: string
  opaque?: string
  algorithm: string
}

function parseChallenge(header: string): DigestChallenge | null {
  const attrs: Record<string, string> = {}
  for (const match of header.matchAll(/(\w+)\s*=\s*(?:"([^"]*)"|([^\s,]+))/g)) attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? ''
  if (!attrs.realm || !attrs.nonce) return null
  return { realm: attrs.realm, nonce: attrs.nonce, qop: attrs.qop, opaque: attrs.opaque, algorithm: (attrs.algorithm ?? 'MD5').toUpperCase() }
}

// Digest 认证用 MD5（RFC 7616）；sign.ts 的 hex() 直接给出十六进制串
const md5 = (text: string): string => hex('md5', new TextEncoder().encode(text))

function digestAuthorization(challenge: DigestChallenge, method: string, uri: string, username: string, password: string): string {
  const ha1 = md5(`${username}:${challenge.realm}:${password}`)
  const ha2 = md5(`${method}:${uri}`)
  const cnonce = Math.random().toString(36).slice(2, 10)
  const nc = '00000001'
  const qop = challenge.qop?.includes('auth') ? 'auth' : undefined
  const response = qop ? md5(`${ha1}:${challenge.nonce}:${nc}:${cnonce}:${qop}:${ha2}`) : md5(`${ha1}:${challenge.nonce}:${ha2}`)
  const parts = [
    `username="${username}"`, `realm="${challenge.realm}"`, `nonce="${challenge.nonce}"`, `uri="${uri}"`,
    `response="${response}"`, `algorithm=${challenge.algorithm}`, `qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`,
    ...(challenge.opaque ? [`opaque="${challenge.opaque}"`] : [])
  ]
  return `Digest ${parts.filter(part => !part.endsWith('=undefined')).join(', ')}`
}

export const webdav: PicBedProvider = {
  kind: 'webdav',
  label: 'WebDAV',
  summary: '支持 WebDAV 协议的网盘或自建服务（坚果云、Nextcloud、AList 等）',
  canDelete: true,
  fields: [
    { key: 'host', label: '服务器地址', type: 'text', required: true, placeholder: 'https://dav.example.com/dav', hint: '含协议的完整地址' },
    { key: 'username', label: '用户名', type: 'text', required: true },
    { key: 'password', label: '密码 / 应用密码', type: 'secret', required: true, hint: '坚果云等请使用应用密码而不是登录密码' },
    { key: 'path', label: '存放路径', type: 'text', placeholder: 'images', hint: '服务器上相对于根的目录，可留空' },
    { key: 'customUrl', label: '访问域名', type: 'text', placeholder: 'https://img.example.com', hint: '填写后用它拼接图片链接；留空时无法从浏览器直接访问私有文件' }
  ],
  validate(config, secretKeys) {
    if (!config.host?.trim()) return '请填写服务器地址'
    if (!/^https?:\/\//i.test(config.host.trim())) return '服务器地址需要以 http:// 或 https:// 开头'
    if (!config.username?.trim()) return '请填写用户名'
    if (!secretKeys.includes('password')) return '请填写密码'
    return null
  },

  async upload(ctx, source) {
    const base = ctx.config('host').trim().replace(/\/+$/, '')
    const directory = ctx.config('path').trim().replace(/^\/+|\/+$/g, '')
    // 逐级建目录：WebDAV 没有 mkdir -p，只能一层一层 MKCOL
    let created = ''
    for (const segment of directory ? directory.split('/') : []) {
      if (!segment) continue
      created += '/' + segment.split('/').map(encodeURIComponent).join('/')
      await ensureDirectory(ctx, `${base}${created}`)
    }
    ctx.progress(20)
    const target = `${base}${created}/${encodeURIComponent(ctx.fileName)}`
    const size = await source.size()
    const response = await sendWithAuth(ctx, 'PUT', target, { stream: { read: () => source.read(), size }, timeoutMs: 120_000, headers: { 'content-type': source.mime || 'application/octet-stream' } })
    if (response.status < 200 || response.status >= 300) {
      throw new ProviderError(`WebDAV 上传失败：HTTP ${response.status}`, response.status)
    }
    const customUrl = ctx.config('customUrl').trim().replace(/\/+$/, '')
    const url = customUrl ? `${customUrl}${created}/${encodeURIComponent(ctx.fileName)}` : target
    return { url, remote: { path: `${created}/${ctx.fileName}`, fileName: ctx.fileName } }
  },

  async remove(ctx, remote) {
    const path = String(remote.path ?? '')
    if (!path) throw new ProviderError('这条记录缺少远端路径，无法删除云端文件')
    const base = ctx.config('host').trim().replace(/\/+$/, '')
    const target = `${base}${path.split('/').map(encodeURIComponent).join('/')}`
    const response = await sendWithAuth(ctx, 'DELETE', target, {})
    // 404 说明云端已经没有这个文件：删除的目的已达到
    if (response.status !== 404 && (response.status < 200 || response.status >= 300)) {
      throw new ProviderError(`WebDAV 删除失败：HTTP ${response.status}`, response.status)
    }
  }
}

async function ensureDirectory(ctx: UploadContext, url: string): Promise<void> {
  const response = await sendWithAuth(ctx, 'MKCOL', url, {})
  // 405 = 已存在；301/302 部分服务对已存在目录也返回这类状态
  if (response.status >= 200 && response.status < 300 || response.status === 405 || response.status === 301 || response.status === 302) return
  throw new ProviderError(`WebDAV 创建目录失败：HTTP ${response.status}`, response.status)
}

type Method = 'PUT' | 'DELETE' | 'MKCOL'

/**
 * 带 Basic / Digest 认证的请求：先按 Basic 发，收到 401 的 Digest 挑战后重算再发。
 * 流式正文不能重发，所以对 PUT 先用无正文请求探测认证方式，再带正文发一次。
 */
async function sendWithAuth(ctx: UploadContext | RemoveContext, method: Method, url: string, input: { stream?: { read: () => Promise<Uint8Array>; size: number }; timeoutMs?: number; headers?: Record<string, string> }) {
  const username = ctx.config('username'), password = ctx.secret('password')
  const uri = new URL(url).pathname
  const baseHeaders = { ...(input.headers ?? {}) }
  let authType: 'basic' | 'digest' = 'basic'
  let challenge: DigestChallenge | null = null
  // 探测：发一个空正文请求看服务端要哪种认证
  const probe = await http.request({ method: 'GET', url: method === 'MKCOL' ? url : url.replace(/\/[^/]*$/, ''), headers: { ...baseHeaders, authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` }, timeoutMs: 15_000 })
  if (probe.status === 401) {
    const header = probe.headers['www-authenticate'] ?? ''
    if (/^\s*digest/i.test(header)) {
      const parsed = parseChallenge(header)
      if (!parsed) throw new ProviderError('WebDAV 服务端返回了无法解析的 Digest 认证挑战')
      authType = 'digest'; challenge = parsed
    }
  }
  const authorization = authType === 'digest' && challenge ? digestAuthorization(challenge, method, uri, username, password) : `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`
  return http.request({ method, url, headers: { ...baseHeaders, authorization }, timeoutMs: input.timeoutMs, stream: input.stream })
}
