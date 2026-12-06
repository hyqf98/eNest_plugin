/**
 * GitHub 图床：用 Contents API 把图片提交到仓库。
 * 端点与字段参照 PicList 的实现（已在 PicList 源码核对）：
 *  - 上传 PUT /repos/{owner}/{repo}/contents/{path}，正文 base64；
 *  - 422 表示文件已存在：比对 blob sha，相同则复用（幂等），不同则报冲突；
 *  - 删除 DELETE 同一路径，必须带文件 blob 的 sha。
 */

import { base64, gitBlobSha } from '../sign.ts'
import { requestJson } from '../http.ts'
import { ProviderError, type PicBedProvider } from './types.ts'
import type { ByteSource, UploadContext } from './types.ts'

const API = 'https://api.github.com'

async function collect(source: ByteSource): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const chunk = await source.read()
    if (!chunk.length) break
    chunks.push(chunk); total += chunk.length
  }
  const all = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.length }
  return all
}

function repoParts(repo: string): { owner: string; name: string } {
  const [owner, name] = repo.trim().replace(/\.git$/,'').split('/')
  if (!owner || !name) throw new ProviderError('GitHub 仓库格式应为「用户名/仓库名」')
  return { owner, name }
}

export const github: PicBedProvider = {
  kind: 'github',
  label: 'GitHub',
  summary: '把图片提交到 GitHub 仓库，适合与 jsDelivr 等加速域名搭配',
  canDelete: true,
  fields: [
    { key: 'repo', label: '仓库', type: 'text', placeholder: 'username/images', required: true },
    { key: 'token', label: '访问令牌', type: 'secret', placeholder: 'fine-grained PAT（Contents 读写）', required: true, hint: '需要该仓库 Contents 的读写权限' },
    { key: 'branch', label: '分支', type: 'text', placeholder: 'main' },
    { key: 'path', label: '存放路径', type: 'text', placeholder: 'img', hint: '仓库内的目录，可留空' },
    { key: 'customUrl', label: '自定义域名 / 加速地址', type: 'text', placeholder: 'https://cdn.example.com/username/repo/main', hint: '填写后用它拼接图片链接，例如 jsDelivr' }
  ],
  validate(config, secretKeys) {
    if (!config.repo?.trim()) return '请填写仓库'
    try { repoParts(config.repo) } catch (error) { return (error as Error).message }
    if (!secretKeys.includes('token')) return '请填写访问令牌'
    return null
  },

  async upload(ctx, source) {
    const { owner, name } = repoParts(ctx.config('repo'))
    const token = ctx.secret('token')
    const branch = ctx.config('branch').trim() || 'main'
    const directory = ctx.config('path').trim().replace(/^\/+|\/+$/g, '')
    const key = directory ? `${directory}/${ctx.fileName}` : ctx.fileName
    const bytes = await collect(source)
    ctx.progress(30)
    const sha = gitBlobSha(bytes)
    const url = `${API}/repos/${owner}/${name}/contents/${key.split('/').map(encodeURIComponent).join('/')}`
    const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' }
    const result = await requestJson({ method: 'PUT', url, headers,
      body: new TextEncoder().encode(JSON.stringify({ message: `upload ${ctx.fileName}`, branch, content: base64(bytes) })) })
    ctx.progress(80)
    const data = (result.data ?? {}) as Record<string, unknown>
    if (result.status === 422) {
      // 已存在：内容相同则视为成功（重复上传同一张图不应报错）
      const existing = await requestJson({ method: 'GET', url: `${url}?ref=${encodeURIComponent(branch)}`, headers })
      const existingSha = String(((existing.data as Record<string, unknown>)?.sha) ?? '')
      if (existingSha === sha) {
        return { url: publicUrl(ctx, owner, name, branch, key), remote: { owner, name, branch, key, sha } }
      }
      throw new ProviderError('同名文件已存在且内容不同，请修改文件名或存放路径')
    }
    if (result.status < 200 || result.status >= 300) {
      const message = String(data.message ?? `HTTP ${result.status}`)
      throw new ProviderError(`GitHub 上传失败：${message}`, result.status)
    }
    const content = (data.content ?? {}) as Record<string, unknown>
    return {
      url: publicUrl(ctx, owner, name, branch, key),
      remote: { owner, name, branch, key, sha: String(content.sha ?? sha) }
    }
  },

  async remove(ctx, remote) {
    const owner = String(remote.owner ?? ''), name = String(remote.name ?? '')
    const key = String(remote.key ?? ''), sha = String(remote.sha ?? ''), branch = String(remote.branch ?? 'main')
    if (!owner || !name || !key || !sha) throw new ProviderError('这条记录缺少删除所需的信息，无法删除云端文件')
    const result = await requestJson({ method: 'DELETE', url: `${API}/repos/${owner}/${name}/contents/${key.split('/').map(encodeURIComponent).join('/')}`,
      headers: { authorization: `Bearer ${ctx.secret('token')}`, accept: 'application/vnd.github+json' },
      body: new TextEncoder().encode(JSON.stringify({ message: `delete ${key}`, branch, sha })) })
    if (result.status < 200 || result.status >= 300) {
      throw new ProviderError(`GitHub 删除失败：${String((result.data as Record<string, unknown>)?.message ?? `HTTP ${result.status}`)}`, result.status)
    }
  }
}

function publicUrl(ctx: UploadContext, owner: string, name: string, branch: string, key: string): string {
  const custom = ctx.config('customUrl').trim().replace(/\/+$/, '')
  if (custom) return `${custom}/${key}`
  return `https://raw.githubusercontent.com/${owner}/${name}/${branch}/${key.split('/').map(encodeURIComponent).join('/')}`
}
