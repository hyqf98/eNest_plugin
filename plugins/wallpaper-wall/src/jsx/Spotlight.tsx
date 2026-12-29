// 首屏独立取榜单，保留搜索页的筛选条件和翻页位置。
import { useEffect, useState } from 'react'
import type { I18nKey } from '../i18n'
import { media } from '../js/api'
import { useSpotlight } from '../js/useSpotlight'
import { useLibraryThumbnail, useThumbnail } from '../js/useThumbnail'
import type { DownloadProgress, SourceListEntry } from '../shared/contracts'
import { displayCredit } from '../shared/contracts'
import { Button, Select } from '../ui'
import { Icon, ProgressBar, Loading } from './common'
import type { GridItem } from './WallpaperCard'

interface Props {
  active: boolean
  providers: SourceListEntry[]
  library: GridItem[]
  busyKey: string
  download?: DownloadProgress
  canSet: boolean
  target: string
  t: (key: I18nKey) => string
  onBrowse: () => void
  onSettings: () => void
  onLibrary: () => void
  onOpen: (entry: GridItem) => void
  onSet: (entry: GridItem) => void
  onDownload: (entry: GridItem) => void
}

// 有的来源给缩略图和预览返回同一地址。只获取一次，由预览管线直接生成展示图。
function smallerThumbnail(entry?: GridItem) {
  if (!entry || entry.library) return
  const { previewUrl, thumbUrl } = entry.item
  return previewUrl && previewUrl !== thumbUrl ? thumbUrl : undefined
}

function Artwork({ entry, active, next, previous, t, onReady }: Pick<Props, 'active' | 't'> & {
  entry: GridItem
  onReady: (key: string) => void
  next?: GridItem
  previous?: GridItem
}) {
  const { item, library } = entry
  const target = library?.id ?? item
  const [preview, setPreview] = useState(() => media.cachedPreview(target))
  const remote = useThumbnail(active && !preview ? smallerThumbnail(entry) : undefined, item.thumbHeaders, true)
  const local = useLibraryThumbnail(!active || preview ? '' : library?.id ?? '', true)
  const thumb = library ? local : remote

  useEffect(() => {
    if (!active || preview !== undefined) return
    let stale = false
    // 快速翻页只读取缩略图。停留后再请求大图，晚到的结果只属于这一张。
    const timer = window.setTimeout(async () => {
      try {
        const result = await media.preview(target)
        if (!stale) setPreview(result.dataUrl ?? null)
      } catch {
        if (!stale) setPreview(null)
      }
    }, 160)
    return () => { stale = true; window.clearTimeout(timer) }
  }, [active, preview, target])

  useEffect(() => {
    if (!active || !preview || !next) return
    let stale = false
    // 当前大图就绪且停留片刻后再顺序预热。换图或离开立即停止派发。
    const timer = window.setTimeout(async () => {
      for (const neighbor of [next, previous]) {
        if (!neighbor || stale) return
        try {
          await media.preload(neighbor.library?.id ?? neighbor.item)
        } catch { /* 预热失败可在实际打开时重试。 */ }
      }
    }, 320)
    return () => { stale = true; window.clearTimeout(timer) }
  }, [active, next, previous, preview])

  useEffect(() => () => onReady(''), [onReady])
  const src = preview || thumb.dataUrl
  if (src) return <img className="wh-feature-image" src={src} alt={displayCredit(item).title} onLoad={() => onReady(entry.key)} onError={() => onReady('')} draggable={false} />
  return (
    <div className="wh-feature-state">
      {preview === undefined || thumb.loading ? <Loading label={t('discover.loading')} /> : (
        <>
          <span role="alert">{t('state.error')}</span>
          <Button onClick={() => setPreview(undefined)}>{t('action.retry')}</Button>
        </>
      )}
    </div>
  )
}

export function Spotlight({ active: visible, providers, library, busyKey, download, canSet, target, t, onBrowse, onSettings, onLibrary, onOpen, onSet, onDownload }: Props) {
  const { active, available, provider, selectSource, step, entry, count, current, next, previous, loading, retry } = useSpotlight(visible, providers, library)
  useEffect(() => {
    if (!active || count < 2) return
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || document.querySelector('[role="dialog"], [role="listbox"]')) return
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault()
        step(event.key === 'ArrowRight' ? 1 : -1)
      }
    }
    window.addEventListener('keydown', keyDown)
    return () => window.removeEventListener('keydown', keyDown)
  }, [active, count, step])

  // 本地库的缩略图由宿主管理，避免把本地条目当作远端地址请求。
  useThumbnail(smallerThumbnail(next), next?.item.thumbHeaders)
  useThumbnail(smallerThumbnail(previous), previous?.item.thumbHeaders)

  const [loadedKey, setLoadedKey] = useState('')
  const credit = entry && displayCredit(entry.item)
  const allowed = entry?.library || entry?.item.downloadAllowed
  const downloading = download && download.remoteId === entry?.item.remoteId && download.sourceId === entry.item.sourceId
  const busy = Boolean(busyKey || downloading || loadedKey !== entry?.key)
  return (
    <section className="wh-feature" aria-label={t('feature.title')}>
      {entry ? <Artwork key={entry.key} entry={entry} onReady={setLoadedKey} next={next} previous={previous} active={active} t={t} /> : (
        <div className={loading ? 'wh-feature-state' : 'wh-feature-state pk-empty-state'}>
          {loading ? <Loading label={t('discover.loading')} /> : <>
            <Icon name="wallpaper" size={32} />
            <span>{t('feature.empty')}</span>
            {provider && <Button onClick={retry}>{t('action.retry')}</Button>}
          </>}
        </div>
      )}
      <div className="wh-feature-head">
        {provider && <Select className="wh-feature-source" value={provider.id} ariaLabel={t('label.sources')}
          options={available.map(source => ({ value: source.id, label: source.name }))} onChange={selectSource} />}
        <Button variant="ghost" onClick={onBrowse}>{t('feature.search')}</Button>
        <Button variant="ghost" aria-label={t('nav.library')} title={t('nav.library')} onClick={onLibrary}>{t('nav.library')}</Button>
        <Button variant="ghost" aria-label={t('nav.settings')} title={t('nav.settings')} onClick={onSettings}>{t('nav.settings')}</Button>
      </div>
      {entry && <div className="wh-feature-caption">
        <div className="wh-feature-title" aria-live="polite">
          <strong title={credit?.title}>{credit?.title}</strong>
          <span>{current + 1} / {count}{entry.library && <> · {t('nav.library')}</>}
            {credit?.author && credit?.author !== provider?.name && <> · {credit?.author}</>}
            {downloading && <> · {t('action.downloading')} {download.percent != null && Math.round(download.percent) + '%'}</>}
          </span>
          {downloading && <ProgressBar percent={download.percent} label={t('action.downloading')} />}
        </div>
        <div className="wh-feature-dock">
          {count > 1 && <Button variant="ghost" onClick={() => step(-1)}>{t('action.previous')}</Button>}
          {count > 1 && <Button variant="ghost" onClick={() => step(1)}>{t('action.next')}</Button>}
          <Button variant="ghost" onClick={() => onOpen(entry)}>{t('feature.details')}</Button>
          {!entry.library && allowed && <Button className="wh-feature-save" variant="ghost" onClick={() => onDownload(entry)} disabled={busy}>{t('action.download')}</Button>}
          {canSet && allowed && <>
            <span className="wh-feature-target" title={target}>{target}</span>
            <Button className="wh-feature-apply" onClick={() => onSet(entry)} disabled={busy}>{t('action.setWallpaper')}</Button>
          </>}
        </div>
      </div>}
    </section>
  )
}
