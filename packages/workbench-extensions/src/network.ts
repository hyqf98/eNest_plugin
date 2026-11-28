import { Agent, request } from 'node:https'
import { Readable } from 'node:stream'
import { MAX_INDEX_BYTES, parseJson, validateRegistry } from '#extension-contract'
import type { ExtensionAsset, ExtensionRegistry } from '#extension-contract'

export type ExtensionFetch = (url: string, signal: AbortSignal) => Promise<Response>
const cdnHosts = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'github-releases.githubusercontent.com'])
const redirectStatuses = new Set([301, 302, 303, 307, 308])

function headersFrom(input: Record<string, string | string[] | undefined>): Headers {
  const headers = new Headers()
  for (const [name, value] of Object.entries(input)) {
    for (const item of Array.isArray(value) ? value : value ? [value] : []) headers.append(name, item)
  }
  return headers
}

function resolvedProxy(result: unknown): string {
  const rule = String((result as { proxy?: unknown } | null)?.proxy ?? '').split(';')[0].trim()
  if (rule === 'DIRECT') return ''
  const match = /^(PROXY|HTTPS) (\[[a-f\d:]+\]|[a-z\d._-]+):(\d{1,5})$/i.exec(rule)
  if (!match || Number(match[3]) < 1 || Number(match[3]) > 65535) throw new Error('当前系统代理类型不支持下载驱动，可改用 HTTP 代理或手动导入 ZIP。')
  return `${match[1].toUpperCase() === 'HTTPS' ? 'https' : 'http'}://${match[2]}:${match[3]}`
}

export function createExtensionFetch(resolveProxy?: (url: string) => Promise<unknown>): ExtensionFetch {
  return async (url, signal) => {
    if (!resolveProxy) throw new Error('当前工作台无法解析安全的下载代理，请手动导入 ZIP。')
    const proxy = resolvedProxy(await resolveProxy(url))
    signal.throwIfAborted()
    return requestAsset(url, signal, proxy)
  }
}

function requestAsset(url: string, signal: AbortSignal, proxy: string): Promise<Response> {
  return new Promise((resolve, reject) => {
    const agent = new Agent({ keepAlive: false, ...{ proxyEnv: { HTTP_PROXY: proxy, HTTPS_PROXY: proxy, NO_PROXY: '' } } })
    const pending = request(url, { agent, signal, headers: { 'accept-encoding': 'identity', 'user-agent': 'eNest-workbench-extensions/1' } }, response => {
      response.once('close', () => agent.destroy())
      try {
        const status = response.statusCode ?? 500, headers = headersFrom(response.headers)
        const body = status === 200 ? Readable.toWeb(response, { strategy: { highWaterMark: 64 * 1024, size: (chunk: Buffer) => chunk.byteLength } }) : null
        if (!body) response.destroy()
        resolve(new Response(body as ConstructorParameters<typeof Response>[0], { status, headers }))
      } catch (error) { response.destroy(); reject(error) }
    })
    pending.once('error', error => { agent.destroy(); reject(error) })
    pending.end()
  })
}

async function download(initial: URL, kind: 'index' | 'asset', limit: number, signal: AbortSignal, fetch: ExtensionFetch): Promise<Buffer> {
  let url = initial
  const operation = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
  for (let hop = 0; hop <= 4; hop++) {
    operation.throwIfAborted()
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || url.href.length > 8192
      || (hop === 0 ? url.origin !== initial.origin || url.pathname !== initial.pathname : kind !== 'asset' || !cdnHosts.has(url.hostname))) throw new Error('Unsafe GitHub download URL or redirect')
    const response = await fetch(url.href, operation)
    if (response.redirected || (response.url && response.url !== url.href)) {
      await response.body?.cancel()
      throw new Error('GitHub transport followed an unchecked redirect')
    }
    if (redirectStatuses.has(response.status)) {
      await response.body?.cancel()
      const location = response.headers.get('location')
      if (!location) throw new Error('GitHub redirect has no target')
      url = new URL(location, url)
      continue
    }
    const length = response.headers.get('content-length')
    if (response.status !== 200 || !response.body || (length && (!/^\d+$/.test(length) || Number(length) > limit)) || ![null, 'identity'].includes(response.headers.get('content-encoding'))) {
      await response.body?.cancel()
      throw new Error(`GitHub ${kind} unavailable or outside size limit (${response.status})`)
    }
    const chunks: Uint8Array[] = [], reader = response.body.getReader()
    let size = 0
    try {
      for (;;) {
        operation.throwIfAborted()
        const next = await reader.read()
        if (next.done) break
        size += next.value.byteLength
        if (size > limit) throw new Error('GitHub response exceeds the size limit')
        chunks.push(next.value)
      }
      if (length && Number(length) !== size) throw new Error('Incomplete GitHub response')
      return Buffer.concat(chunks, size)
    } finally { await reader.cancel().catch(() => {}) }
  }
  throw new Error('Too many GitHub asset redirects')
}

export async function fetchRegistry(repository: string, signal: AbortSignal, fetch: ExtensionFetch): Promise<ExtensionRegistry> {
  const url = new URL(`https://raw.githubusercontent.com/${repository}/main/extensions-registry.json`)
  return validateRegistry(parseJson(await download(url, 'index', MAX_INDEX_BYTES, signal, fetch), MAX_INDEX_BYTES, 'extension index'), repository)
}

export async function fetchAsset(repository: string, item: ExtensionAsset, signal: AbortSignal, fetch: ExtensionFetch): Promise<Buffer> {
  return download(new URL(`https://github.com/${repository}/releases/download/${encodeURIComponent(item.tag)}/${encodeURIComponent(item.asset)}`), 'asset', item.size, signal, fetch)
}
