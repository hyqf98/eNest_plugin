// 推荐页按来源保留当前图片与浏览顺序，和发现页的搜索、翻页相互独立。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { defaultFilters } from '../jsx/FacetBar'
import type { GridItem } from '../jsx/WallpaperCard'
import type { SourceListEntry } from '../shared/contracts'
import { getApi, sources } from './api'

interface Album {
  entries: GridItem[]
  index: number
}

function pickSource(available: SourceListEntry[]) {
  const builtin = available.filter(source => source.builtin)
  const pool = builtin.length ? builtin : available
  return pool[Math.floor(Math.random() * pool.length)]?.id ?? ''
}

async function loadAlbum(source: SourceListEntry): Promise<Album> {
  const filters = defaultFilters(source.facets ?? { items: [] })
  if (source.id === 'wallhaven') Object.assign(filters, { sorting: 'toplist', ratios: '16x9', atleast: '1920x1080' })
  const result = await sources.search({ sourceId: source.id, filters, page: 1, perPage: 24, requestId: 'spotlight' })
  const entries = result.items.filter(item => item.mediaType === 'image').map(item => ({ key: item.sourceId + ':' + item.remoteId, item }))
  // 从随机位置循环展示，保留榜单内图片的相对顺序。
  const first = Math.floor(Math.random() * entries.length)
  return { entries: entries.slice(first).concat(entries.slice(0, first)), index: 0 }
}

export function useSpotlight(visible: boolean, providers: SourceListEntry[], library: GridItem[]) {
  const available = useMemo(() => providers.filter(source =>
    source.enabled && source.available !== false && (!source.requiresKey || source.hasKey) && source.mediaTypes.includes('image')
  ), [providers])
  const albums = useRef(new Map<string, Album>())
  const [sourceId, setSourceId] = useState(() => pickSource(available))
  const [automatic, setAutomatic] = useState(true)
  const [album, setAlbum] = useState<Album | null>(null)
  const [foreground, setForeground] = useState(true)
  const active = visible && foreground
  const provider = available.find(source => source.id === sourceId)

  useEffect(() => {
    const api = getApi()
    const offEnter = api.onEnter(() => setForeground(true))
    const offOut = api.onOut(() => setForeground(false))
    return () => { offEnter(); offOut() }
  }, [])

  useEffect(() => {
    for (const id of albums.current.keys()) {
      if (!available.some(source => source.id === id)) albums.current.delete(id)
    }
    if (!provider) {
      setAutomatic(true)
      setSourceId(pickSource(available))
      setAlbum(null)
    }
  }, [provider, available])

  useEffect(() => {
    if (!active || !provider || album) return
    let stale = false
    async function load(primary: SourceListEntry) {
      // 自动推荐允许换到备用源。手选时留在该来源，允许重试或直接换源。
      const spare = available.find(source => source.id === 'bing-daily' && source !== primary)
        ?? available.find(source => source !== primary && source.builtin)
      for (const source of automatic && spare ? [primary, spare] : [primary]) {
        try {
          const next = albums.current.get(source.id) ?? await loadAlbum(source)
          if (stale) return
          if (!next.entries.length) continue
          albums.current.set(source.id, next)
          setSourceId(source.id)
          setAlbum(next)
          return
        } catch {
          if (stale) return
        }
      }
      setAlbum({ entries: [], index: 0 })
    }
    void load(provider)
    // 同一来源的搜索可能已由发现页接管，离开时只丢弃旧回执。
    return () => { stale = true }
  }, [active, available, provider, album, automatic])

  const fallback = !provider || (automatic && album?.entries.length === 0)
  const local = useMemo(() => library.filter(entry => entry.item.mediaType === 'image'), [library])
  const entries = fallback ? local : album?.entries ?? []
  const count = entries.length
  const current = (album?.index ?? 0) % (count || 1)
  const entry = entries[current]
  const next = active && count > 1 ? entries[(current + 1) % count] : undefined
  const previous = active && count > 2 ? entries[(current + count - 1) % count] : undefined

  function selectSource(id: string) {
    if (album?.entries.length) albums.current.set(sourceId, album)
    setAutomatic(false)
    setSourceId(id)
    setAlbum(albums.current.get(id) ?? null)
  }

  const step = useCallback((delta: number) => {
    if (count < 2) return
    setAlbum(value => ({ entries: value?.entries ?? [], index: ((value?.index ?? 0) + delta + count) % count }))
  }, [count])

  return { active, available, provider, selectSource, step, entry, next, previous, count, current,
    loading: !!provider && !album, retry: () => setAlbum(null) }
}
