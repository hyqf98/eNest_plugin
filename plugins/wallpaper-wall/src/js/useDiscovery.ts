import { useCallback, useEffect, useRef, useState } from 'react'
import type { I18nKey } from '../i18n'
import type { GridItem } from '../jsx/WallpaperCard'
import type { SourceFacets, SourceFilters } from '../shared/contracts'
import { parseWallpaperError } from '../shared/contracts'
import { sources } from './api'

interface Results {
  key: string
  items: GridItem[]
  page: number
  hasMore: boolean
  failure?: { page: number; hint: I18nKey }
}

// 网络层和第三方来源的报错可能带着原始响应或链接。页面只显示可操作的提示。
function sourceHint(error: unknown): I18nKey {
  const { code, message } = parseWallpaperError(error)
  if (code === 'SOURCE_KEY_REQUIRED') return 'error.sourceKeyRequired'
  if (code === 'SOURCE_RATE_LIMITED' || /HTTP 429/.test(message)) return 'discover.limited'
  if (/net::ERR_|network|socket|connect|fetch failed|timed? ?out|proxy|tls|eai_again|enotfound|econn|证书|代理|连接|超时/i.test(message)) {
    return 'discover.network'
  }
  return 'discover.failed'
}

function appendUnique(current: GridItem[], next: GridItem[]) {
  const seen = new Set(current.map(entry => entry.key))
  const items = current.slice()
  for (const entry of next) {
    if (seen.has(entry.key)) continue
    seen.add(entry.key)
    items.push(entry)
  }
  return items
}

/** 新条件的首屏直接进入加载态。刷新和翻页保留已显示的壁纸，失败后重试原页。 */
export function useDiscovery(active: boolean, sourceId: string, query: string, filters: SourceFilters, onFacets: (value: SourceFacets) => void) {
  const key = JSON.stringify([sourceId, query, filters])
  const [result, setResult] = useState<Results>()
  const [pending, setPending] = useState(false)
  const sequence = useRef(0)
  const current = result?.key === key ? result : undefined
  const needsFirstPage = Boolean(active && sourceId && !current)

  const loadPage = useCallback(async (page: number, refresh = false) => {
    if (!active || !sourceId) return
    const request = ++sequence.current
    setPending(true)
    try {
      const data = await sources.search({ sourceId, query: query || undefined, filters, page, perPage: 24, requestId: String(request), refresh })
      if (request !== sequence.current) return
      const next = data.items.map(item => ({ key: item.sourceId + ':' + item.remoteId, item }))
      setResult(previous => ({
        key, page: data.page, hasMore: data.hasMore,
        items: page > 1 && previous?.key === key ? appendUnique(previous.items, next) : next,
      }))
      if (data.facets?.items.length) onFacets(data.facets)
    } catch (error) {
      if (request !== sequence.current) return
      const failure = { page, hint: sourceHint(error) }
      setResult(previous => previous?.key === key ? { ...previous, failure } : { key, items: [], page: 0, hasMore: false, failure })
    } finally {
      if (request === sequence.current) setPending(false)
    }
  }, [active, sourceId, key, filters, query, onFacets])

  useEffect(() => {
    // 切走、切源或修改条件后，旧请求不能重置新页面的进度和内容。
    setPending(false)
    if (!sourceId) setResult(undefined)
    const timer = needsFirstPage ? window.setTimeout(() => { void loadPage(1) }, query ? 280 : 0) : undefined
    return () => {
      sequence.current++
      window.clearTimeout(timer)
    }
  }, [loadPage, needsFirstPage, query, sourceId])

  useEffect(() => {
    if (active && sourceId) return () => { void sources.cancel(sourceId).catch(() => {}) }
  }, [active, sourceId])

  const loading = needsFirstPage || pending
  return {
    key, loading,
    items: current?.items ?? [],
    hasMore: Boolean(current?.hasMore),
    error: loading ? undefined : current?.failure?.hint,
    retry: () => loadPage(current?.failure?.page ?? 1, true),
    refresh: () => loadPage(1, true),
    loadMore: () => {
      if (current?.hasMore && !current.failure && !loading) void loadPage(current.page + 1)
    },
  }
}
