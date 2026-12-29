import type {
  SourceListEntry,
  SourcePage,
  SourceQuery,
  WallpaperItem,
} from '@backend/contracts'
import { resolveSecret } from '@backend/runtime'
import { loadSettings, updateSettings } from '@backend/store'
import { RateLimitError, TtlCache, untilAborted } from '@backend/net'
import { errorMessage, fail, WallpaperError } from '@backend/util'
import type { ResolvedAsset, SourceAdapter, SourceContext } from './types'
import { wallhavenSource } from './wallhaven'
import { nasaApodSource } from './nasa'
import { nasaImagesSource } from './nasa-images'
import { nasaVideosSource } from './nasa-videos'
import { bingSource } from './bing'
import { picsumSource } from './picsum'
import { wikimediaSource } from './wikimedia'
import { openverseSource } from './openverse'
import { articSource } from './artic'
import { metSource } from './met'
import { unsplashSource } from './unsplash'
import { pexelsSource } from './pexels'
import { pixabaySource } from './pixabay'
import { giphySource } from './giphy'
import { alphaCodersSource } from './alphacoders'

const builtinAdapters: SourceAdapter[] = [
  wallhavenSource,
  nasaApodSource,
  nasaImagesSource,
  nasaVideosSource,
  bingSource,
  picsumSource,
  wikimediaSource,
  openverseSource,
  articSource,
  metSource,
  unsplashSource,
  pexelsSource,
  pixabaySource,
  giphySource,
  alphaCodersSource,
]

const scripts = new Map<string, SourceAdapter>()
const pageCache = new TtlCache<SourcePage>(120, 24 * 60 * 60 * 1000)
// 每个来源只保留一个有效的搜索。先登记，再异步读设置，切页后可直接复用相同请求。
const searches = new Map<string, { key: string; controller: AbortController; result: Promise<SourcePage> }>()
const keyCache = new Map<string, { value: string | null; expiresAt: number }>()

export function adapters(): SourceAdapter[] {
  return [...builtinAdapters, ...scripts.values()]
}

export function adapterById(id: string): SourceAdapter {
  const adapter = adapters().find(entry => entry.descriptor.id === id)
  if (!adapter) fail('SOURCE_UNKNOWN', `未知数据源：${id}`)
  return adapter
}

export async function listSources(): Promise<SourceListEntry[]> {
  const settings = await loadSettings()
  return adapters().map(adapter => {
    const descriptor = adapter.descriptor
    const enabled = settings.enabledSources.length
      ? settings.enabledSources.includes(descriptor.id)
      : descriptor.enabledByDefault
    const hasKey = Boolean(settings.sourceKeyRefs[descriptor.id])
    return {
      ...descriptor,
      enabled,
      hasKey,
      available: !descriptor.requiresKey || hasKey,
      unavailableReason: descriptor.requiresKey && !hasKey ? '需要 API Key' : undefined,
    }
  })
}

export async function setSourceEnabled(sourceId: string, enabled: boolean): Promise<SourceListEntry[]> {
  const adapter = adapterById(sourceId)
  const settings = await loadSettings()
  const current = settings.enabledSources.length
    ? settings.enabledSources
    : adapters().filter(entry => entry.descriptor.enabledByDefault).map(entry => entry.descriptor.id)
  const next = enabled
    ? [...new Set([...current, adapter.descriptor.id])]
    : current.filter(id => id !== adapter.descriptor.id)
  await updateSettings({ enabledSources: next })
  return listSources()
}

export async function searchSource(query: SourceQuery): Promise<SourcePage> {
  const cacheKey = JSON.stringify({
    sourceId: query.sourceId,
    query: query.query ?? '',
    page: query.page ?? 1,
    perPage: query.perPage ?? null,
    filters: query.filters ?? {},
  })
  const previous = searches.get(query.sourceId)
  if (previous?.key === cacheKey && !query.refresh) return previous.result
  previous?.controller.abort()
  const controller = new AbortController()
  // 前端搜索等待 45 秒。限流、重定向和读取结果共用 40 秒，超时只结束这一次搜索。
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(40_000)])
  const result = untilAborted(fetchPage(query, cacheKey, signal), signal)
  searches.set(query.sourceId, { key: cacheKey, controller, result })
  try {
    return await result
  } finally {
    if (searches.get(query.sourceId)?.controller === controller) searches.delete(query.sourceId)
  }
}

async function fetchPage(query: SourceQuery, cacheKey: string, signal: AbortSignal): Promise<SourcePage> {
  const adapter = adapterById(query.sourceId)
  const settings = await loadSettings()
  signal.throwIfAborted()
  const enabled = settings.enabledSources.length
    ? settings.enabledSources.includes(query.sourceId)
    : adapter.descriptor.enabledByDefault
  if (!enabled) fail('SOURCE_DISABLED', `数据源 ${adapter.descriptor.name} 已停用`)
  // 主动刷新重取当前页。成功后再替换缓存，断网时仍可查看上一份结果。
  const cached = query.refresh ? undefined : pageCache.get(cacheKey)
  if (cached) return cached
  const key = await sourceKey(query.sourceId)
  signal.throwIfAborted()
  try {
    const page = await adapter.search(query, { signal, key, log: () => {} })
    signal.throwIfAborted()
    pageCache.set(cacheKey, page)
    return page
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    if (error instanceof RateLimitError) fail('SOURCE_RATE_LIMITED', `${adapter.descriptor.name}：${error.message}`)
    if (error instanceof WallpaperError) throw error
    const raw = errorMessage(error)
    const match = /^([A-Z][A-Z_]{2,}):\s*([\s\S]*)$/.exec(raw)
    if (match?.[1] === 'SOURCE_KEY_REQUIRED') fail('SOURCE_KEY_REQUIRED', match[2] || raw)
    fail('SOURCE_REQUEST_FAILED', `${adapter.descriptor.name}：${raw}`)
  }
}

export function cancelSearch(sourceId?: string): void {
  for (const [id, task] of searches) {
    if (sourceId && id !== sourceId) continue
    searches.delete(id)
    task.controller.abort()
  }
}

export async function detailSource(sourceId: string, remoteId: string): Promise<WallpaperItem | null> {
  const adapter = adapterById(sourceId)
  if (!adapter.detail) return null
  const key = await sourceKey(sourceId)
  const context: SourceContext = { signal: AbortSignal.timeout(20_000), key, log: () => {} }
  try {
    return await adapter.detail(remoteId, context)
  } catch (error) {
    fail('SOURCE_REQUEST_FAILED', `${adapter.descriptor.name}：${errorMessage(error)}`)
  }
}

export async function resolveAsset(item: WallpaperItem): Promise<ResolvedAsset> {
  const adapter = adapterById(item.sourceId)
  if (!adapter.resolve) return { url: item.fullUrl }
  const key = await sourceKey(item.sourceId)
  const context: SourceContext = { signal: AbortSignal.timeout(30_000), key, log: () => {} }
  try {
    return await adapter.resolve(item, context)
  } catch (error) {
    fail('SOURCE_REQUEST_FAILED', `${adapter.descriptor.name}：${errorMessage(error)}`)
  }
}

export async function sourceKey(sourceId: string): Promise<string | null> {
  const settings = await loadSettings()
  const ref = settings.sourceKeyRefs[sourceId]
  if (!ref) return null
  const cached = keyCache.get(sourceId)
  if (cached && cached.expiresAt > Date.now()) return cached.value
  let value: string | null = null
  try {
    value = await resolveSecret(ref)
  } catch {
    value = null
  }
  keyCache.set(sourceId, { value, expiresAt: Date.now() + 5 * 60 * 1000 })
  return value
}

export function invalidateSourceKey(sourceId: string): void {
  keyCache.delete(sourceId)
}

export function checkScriptId(id: string): void {
  if (builtinAdapters.some(entry => entry.descriptor.id === id)) fail('SCRIPT_INVALID', '数据源名称与内置来源冲突：' + id)
}

/** 只有脚本、来源开关和密钥引用提交成功后，才替换正在使用的适配器。 */
export function setScriptAdapter(id: string, adapter?: SourceAdapter): void {
  checkScriptId(id)
  cancelSearch(id)
  invalidateSourceKey(id)
  pageCache.clear()
  if (adapter) scripts.set(id, adapter)
  else scripts.delete(id)
}

export function scriptAdapters(): SourceAdapter[] {
  return [...scripts.values()]
}

export function shutdownSources(): void {
  cancelSearch()
  keyCache.clear()
  pageCache.clear()
}
