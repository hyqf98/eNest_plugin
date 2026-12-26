// 首屏独立取榜单，保留搜索页的筛选条件和翻页位置。
import { useCallback, useEffect, useState } from 'react'
import type { I18nKey } from '../i18n'
import { media, sources } from '../js/api'
import { useLibraryThumbnail, useThumbnail } from '../js/useThumbnail'
import type { DownloadProgress, SourceListEntry } from '../shared/contracts'
import { Button } from '../ui'
import { Icon, Spinner } from './common'
import { defaultFilters } from './FacetBar'
import type { GridItem } from './WallpaperCard'

interface Props {
  active: boolean
  providers: SourceListEntry[]
  library: GridItem[]
  busyKey: string
  download?: DownloadProgress
  canSet: boolean
  t: (key: I18nKey) => string
  onBrowse: () => void
  onSettings: () => void
  onLibrary: () => void
  onOpen: (entry: GridItem) => void
  onSet: (entry: GridItem) => void
  onDownload: (entry: GridItem) => void
}

function Artwork({ entry, active, t }: Pick<Props, 'active' | 't'> & { entry: GridItem }) {
  const { item, library } = entry
  const remote = useThumbnail(library ? undefined : item.thumbUrl, item.thumbHeaders)
  const local = useLibraryThumbnail(library?.id ?? '')
  const thumb = library ? local : remote
  const [preview, setPreview] = useState<string | null>()

  useEffect(() => {
    if (!active || preview !== undefined) return
    let stale = false
    // 快速翻页只读取缩略图。停留后再请求大图，晚到的结果只属于这一张。
    const timer = window.setTimeout(async () => {
      try {
        const result = library ? await media.libraryPreview(library.id) : await media.preview(item)
        if (!stale) setPreview(result.dataUrl ?? null)
      } catch {
        if (!stale) setPreview(null)
      }
    }, 300)
    return () => { stale = true; window.clearTimeout(timer) }
  }, [active, preview, library, item])

  const src = preview || thumb.dataUrl
  return src ? <img className="wh-feature-image" src={src} alt={item.title} draggable={false} />
    : <div className="wh-feature-state">{preview === undefined || thumb.loading ? <Spinner /> : t('state.error')}</div>
}

export function Spotlight({ active, providers, library, busyKey, download, canSet, t, onBrowse, onSettings, onLibrary, onOpen, onSet, onDownload }: Props) {
  const [playlist, setPlaylist] = useState<GridItem[] | null>(null)
  const [index, setIndex] = useState(0)
  const provider = providers.find(source => source.id === playlist?.[0]?.item.sourceId && source.enabled)
  const entries = provider && playlist ? playlist : library.filter(entry => entry.item.mediaType === 'image')
  const count = entries.length
  const current = index % (count || 1)
  const entry = entries[current]

  useEffect(() => {
    if (!active || provider || playlist?.length === 0) return
    let cancelled = false
    // 同一来源同时只允许一个搜索请求，离开首屏后交给搜索页处理。
    async function load() {
      const available = providers.filter(source => source.enabled && source.mediaTypes.includes('image') && (!source.requiresKey || source.hasKey))
      const primary = available.find(source => source.id === 'wallhaven') ?? available[0]
      const backup = available.find(source => source.id === 'bing-daily') ?? available[1]
      for (const source of new Set([primary, backup])) {
        if (cancelled) return
        if (!source) continue
        const filters = defaultFilters(source.facets ?? { items: [] })
        if (source.id === 'wallhaven') Object.assign(filters, { sorting: 'toplist', ratios: '16x9', atleast: '1920x1080' })
        try {
          const result = await sources.search({ sourceId: source.id, filters, page: 1, perPage: 24, requestId: 'spotlight' })
          if (cancelled) return
          const images = result.items.filter(item => item.mediaType === 'image')
          if (!images.length) continue
          setPlaylist(images.map(item => ({ key: item.sourceId + ':' + item.remoteId, item })))
          setIndex(0)
          return
        } catch { /* 来源不可用时继续尝试已开启的备用来源。 */ }
      }
      if (!cancelled) setPlaylist([])
    }
    void load()
    return () => { cancelled = true }
  }, [active, providers, provider, playlist])

  const step = useCallback((delta: number) => {
    setIndex(value => (value + delta + count) % count)
  }, [count])
  useEffect(() => {
    if (!active || count < 2) return
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || document.querySelector('[role="dialog"]')) return
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault()
        step(event.key === 'ArrowRight' ? 1 : -1)
      }
    }
    window.addEventListener('keydown', keyDown)
    return () => window.removeEventListener('keydown', keyDown)
  }, [active, count, step])

  // 与搜索网格复用缩略图缓存，只为相邻图片预热。
  const next = active && provider && count > 1 ? entries[(current + 1) % count] : undefined
  const previous = active && provider && count > 2 ? entries[(current + count - 1) % count] : undefined
  useThumbnail(next?.item.thumbUrl, next?.item.thumbHeaders)
  useThumbnail(previous?.item.thumbUrl, previous?.item.thumbHeaders)

  const allowed = entry?.library || entry?.item.downloadAllowed
  const downloading = download && download.remoteId === entry?.item.remoteId && download.sourceId === entry.item.sourceId
  const busy = busyKey === entry?.key || downloading
  return (
    <section className="wh-feature" aria-label={t('feature.title')}>
      {entry ? <Artwork key={entry.key} entry={entry} active={active} t={t} /> : (
        <div className="wh-feature-state">
          {playlist === null ? <Spinner label={t('state.loading')} /> : <>
            <span>{t('feature.empty')}</span>
            <Button onClick={() => setPlaylist(null)}><Icon name="refresh" />{t('action.retry')}</Button>
          </>}
        </div>
      )}
      <div className="wh-feature-head">
        <strong><Icon name="wallpaper" size={19} />{provider?.id === 'wallhaven' ? t('feature.title') : provider?.name ?? (entry ? t('nav.library') : t('app.name'))}</strong>
        <Button variant="ghost" aria-label={t('nav.library')} title={t('nav.library')} onClick={onLibrary}><Icon name="folder" size={18} /></Button>
        <Button variant="ghost" aria-label={t('nav.settings')} title={t('nav.settings')} onClick={onSettings}><Icon name="settings" size={18} /></Button>
      </div>
      {entry && <div className="wh-feature-caption">
        <div className="wh-feature-title" aria-live="polite">
          <span>{current + 1} / {count} · {entry.item.author || provider?.name || t('nav.library')}
            {downloading && <> · {t('action.downloading')} {download.percent != null && Math.round(download.percent) + '%'}</>}
          </span>
          <strong title={entry.item.title}>{entry.item.title}</strong>
        </div>
        <div className="wh-feature-dock">
          {count > 1 && <Button variant="ghost" onClick={() => step(-1)} aria-label={t('action.previous')}><Icon name="chevron-left" size={20} /></Button>}
          <Button variant="ghost" onClick={() => onOpen(entry)} title={t('feature.details')} aria-label={t('feature.details')}><Icon name="info" size={18} /></Button>
          {canSet && allowed && <Button className="wh-feature-apply" onClick={() => onSet(entry)} disabled={busy}><Icon name="monitor" />{t('action.setWallpaper')}</Button>}
          {!entry.library && allowed && <Button variant="ghost" onClick={() => onDownload(entry)} disabled={busy} aria-label={t('action.download')} title={t('action.download')}>{busy ? <Spinner /> : <Icon name="download" size={18} />}</Button>}
          {count > 1 && <Button variant="ghost" onClick={() => step(1)} aria-label={t('action.next')}><Icon name="chevron-right" size={20} /></Button>}
        </div>
      </div>}
      <Button className="wh-feature-search" variant="ghost" onClick={onBrowse}>{t('feature.search')}<Icon name="chevron-right" /></Button>
    </section>
  )
}
