import { useEffect, useMemo, useState } from 'react'
import type { DisplayInfo, MediaPreviewResult, VideoPreviewResult, WallpaperFit } from '../shared/contracts'
import { displayCredit, formatBytes, resolutionLabel } from '../shared/contracts'
import { media } from '../js/api'
import { useThumbnail } from '../js/useThumbnail'
import type { I18nKey } from '../i18n'
import { Button, Dialog, DialogContent, DialogDescription, DialogOverlay, DialogTitle, Select } from '../ui'
import { Icon, MediaBadge, Loading, fitOptions, formatDuration } from './common'
import type { GridItem } from './WallpaperCard'

interface DetailProps {
  entry: GridItem | null
  sourceName?: string
  t: (key: I18nKey) => string
  displays: DisplayInfo[]
  multiMonitor: boolean
  globalFit: boolean
  fits: WallpaperFit[]
  defaultFit: WallpaperFit
  busy: boolean
  onClose: () => void
  onSetStatic?: (entry: GridItem, fit: WallpaperFit, displays: string[]) => void
  onSetDynamic?: (entry: GridItem) => void
  onDownload?: (entry: GridItem) => void
  onFavorite?: (entry: GridItem, favorite: boolean) => void
  onRemove?: (entry: GridItem) => void
  onOpenSource: (url: string) => void
}

export function DetailSheet({
  entry,
  sourceName,
  t,
  displays,
  multiMonitor,
  globalFit,
  fits,
  defaultFit,
  busy,
  onClose,
  onSetStatic,
  onSetDynamic,
  onDownload,
  onFavorite,
  onRemove,
  onOpenSource,
}: DetailProps) {
  const [preview, setPreview] = useState<MediaPreviewResult | null>(null)
  const [video, setVideo] = useState<VideoPreviewResult | null>(null)
  const [videoError, setVideoError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [showInfo, setShowInfo] = useState(false)
  const [fit, setFit] = useState<WallpaperFit>(defaultFit)
  const [selectedDisplays, setSelectedDisplays] = useState<string[]>([])
  const [confirmedScreens, setConfirmedScreens] = useState('')
  const screens = multiMonitor ? displays.filter(display => display.id !== 'all') : []
  const screenList = JSON.stringify(screens.map(display => display.id).sort())
  const item = entry?.item
  const credit = item && displayCredit(item)
  const sourceUrl = item?.sourceUrl
  const libraryId = entry?.library?.id
  const cached = item ? media.cachedPreview(libraryId ?? item) : undefined
  const needThumb = item?.mediaType !== 'image' || (item.previewUrl && item.previewUrl !== item.thumbUrl)
  const thumb = useThumbnail(!cached && needThumb ? item?.thumbUrl : undefined, item?.thumbHeaders, true)

  useEffect(() => {
    setFit(defaultFit)
    setConfirmedScreens(screenList)
    setSelectedDisplays(screens.length === 1 ? [screens[0]!.id] : [])
    setShowInfo(false)
  }, [entry?.key])

  // 首次打开和重试共用加载状态，重试时保留已经选择的屏幕与填充方式。
  useEffect(() => {
    setPreview(null)
    if (!item || item.mediaType === 'video') return
    let cancelled = false
    const request = media.preview(libraryId ?? item)
    void request.then(result => {
      if (!cancelled) setPreview(result)
    }).catch(() => {
      if (!cancelled) setPreview({ dataUrl: null, mediaType: item.mediaType })
    })
    return () => { cancelled = true }
  }, [item, libraryId, attempt])

  useEffect(() => {
    setVideo(null)
    setVideoError(false)
    if (!entry || !item || item.mediaType !== 'video') return
    let cancelled = false
    let token: string | undefined
    const request = entry.library ? media.video({ libraryId: entry.library.id }) : media.video({ item })
    void request.then(result => {
      if (cancelled) {
        void media.releaseVideo(result.token).catch(() => {})
        return
      }
      token = result.token
      setVideo(result)
    }).catch(() => {
      if (!cancelled) setVideoError(true)
    })
    return () => {
      cancelled = true
      if (token) void media.releaseVideo(token).catch(() => {})
    }
  }, [entry?.key, libraryId, item?.mediaType, attempt])

  const dynamic = item ? item.mediaType === 'video' || item.mediaType === 'gif' || item.mediaType === 'web' : false
  const meta = useMemo(() => {
    if (!item) return []
    const rows: Array<[string, string]> = []
    rows.push([t('label.source'), sourceName || item.sourceId])
    const author = displayCredit(item).author
    if (author) rows.push([t('label.author'), author])
    rows.push([t('label.resolution'), resolutionLabel(item)])
    if (item.fileSize) rows.push([t('label.size'), formatBytes(item.fileSize)])
    if (item.durationMs) rows.push([t('label.duration'), formatDuration(item.durationMs)])
    if (item.license) rows.push([t('label.license'), item.license])
    if (item.attribution) rows.push([t('label.attribution'), item.attribution])
    return rows
  }, [item, sourceName, t])

  const description = typeof item?.meta?.description === 'string' ? item.meta.description : undefined
  const hasMoreInfo = Boolean(description || item?.tags?.length || meta.length > 5 || meta.some(([, value]) => value.length > 18))
  const previewSource = cached || preview?.dataUrl || thumb.dataUrl
  function renderPreview() {
    if (!item) return null
    if (item.mediaType === 'video' && !videoError) {
      if (!video) return <Loading label={t('state.loading')} />
      return <video className="wh-detail-video" src={video.url} poster={previewSource || undefined} controls autoPlay muted loop playsInline onError={() => setVideoError(true)} />
    }
    if (item.mediaType !== 'video') {
      if (previewSource) return <img src={previewSource} alt={credit?.title} decoding="async" />
      if (!preview || thumb.loading) return <Loading label={t('state.loading')} />
      if (item.mediaType === 'web') {
        return <div className="wh-detail-placeholder"><Icon name="play" size={36} /><span>{preview.message || t('state.empty')}</span></div>
      }
    }
    return (
      <div className="wh-detail-placeholder">
        <span role="alert">{t('state.error')}</span>
        <Button size="sm" onClick={() => setAttempt(value => value + 1)}>{t('action.retry')}</Button>
      </div>
    )
  }
  const canApply = entry?.library || item?.downloadAllowed
  const showUnsupportedExport = item && !item.exportAllowed
  // 拔屏后保留失效状态，等用户重新指定目标，不能自动切回“全部”。
  const missingDisplay = multiMonitor && (!screens.length || confirmedScreens !== screenList)
  const all = selectedDisplays.includes('all')
  const toggleDisplay = (id: string) => {
    setConfirmedScreens(screenList)
    if (missingDisplay || id === 'all' || all) setSelectedDisplays([id])
    else setSelectedDisplays(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id])
  }
  const invalidFit = globalFit && fit === 'span' && !all && selectedDisplays.length !== screens.length
  const needsTarget = !selectedDisplays.length || missingDisplay || invalidFit

  return (
    <Dialog open={Boolean(entry)} onOpenChange={value => { if (!value) onClose() }}>
      <DialogOverlay />
      <DialogContent className="wh-detail" aria-describedby="wh-detail-description">
        {!entry || !item ? null : (
          <>
            <header className="wh-detail-head">
              <div className="wh-detail-title">
                <DialogTitle><span title={credit?.title}>{credit?.title}</span></DialogTitle>
                <DialogDescription id="wh-detail-description">
                  <MediaBadge mediaType={item.mediaType} label={t(`media.${item.mediaType}` as I18nKey)} />
                </DialogDescription>
              </div>
              <div className="wh-detail-tools">
                <Button className="wh-detail-info-toggle" variant="ghost" pressed={showInfo} data-more={hasMoreInfo}
                  aria-label={t('label.notes')} aria-controls="wh-detail-info" title={t('label.notes')} onClick={() => setShowInfo(!showInfo)}>
                  {t('label.notes')}
                </Button>
                {sourceUrl && <Button variant="ghost" onClick={() => onOpenSource(sourceUrl)}>{t('action.openSource')}</Button>}
                <Button variant="ghost" onClick={onClose}>{t('action.cancel')}</Button>
              </div>
            </header>

            <div className="wh-detail-layout" data-info={showInfo}>
              <div className="wh-detail-media">{renderPreview()}</div>

              <div className="wh-detail-side">
                <div className="wh-detail-info" id="wh-detail-info">
                  <dl className="wh-meta">
                    {(showInfo ? meta : meta.slice(0, 5)).map(([label, value]) => (
                      <div key={label}><dt>{label}</dt><dd title={value}>{value}</dd></div>
                    ))}
                  </dl>
                  {showInfo && description ? <p className="wh-detail-description">{description}</p> : null}
                  {showInfo && item.tags?.length ? <div className="wh-tags">{item.tags.map(tag => <span key={tag}>{tag}</span>)}</div> : null}
                  {showUnsupportedExport ? <p className="wh-hint"><Icon name="info" size={14} />{t('hint.exportBlocked')}</p> : null}
                </div>

                {!dynamic && onSetStatic && canApply && <div className="wh-detail-controls">
                  {fits.length > 1 ? (
                    <label className="wh-inline-field">
                      <span>{t('label.fit')}</span>
                      <Select value={fit} options={fitOptions(t, fits)} onChange={value => setFit(value as WallpaperFit)} ariaLabel={t('label.fit')} />
                    </label>
                  ) : null}
                  {globalFit && <span className="wh-hint">{t('hint.globalFit')}</span>}
                  <span className="wh-display-label">{t(multiMonitor ? 'label.selectDisplay' : 'hint.allDisplays')}</span>
                    <div className="wh-display-picker" role="group" aria-label={t('label.displays')}>
                      {(!multiMonitor || screens.length > 1) && <button type="button" className={`wh-chip${all && !missingDisplay ? ' active' : ''}`} aria-pressed={all && !missingDisplay} onClick={() => toggleDisplay('all')}>{t('label.allDisplays')}</button>}
                      {screens.map(display => (
                        <button
                          key={display.id}
                          type="button"
                          className={`wh-chip${!missingDisplay && selectedDisplays.includes(display.id) ? ' active' : ''}`}
                          aria-pressed={!missingDisplay && selectedDisplays.includes(display.id)}
                          onClick={() => toggleDisplay(display.id)}
                          title={display.name}
                        >
                          {display.name}
                          {display.width ? <small>{display.width}×{display.height}</small> : null}
                        </button>
                      ))}
                      {invalidFit && <span className="wh-hint wh-hint-error" role="alert">{t('hint.span')}</span>}
                      {missingDisplay && <span className="wh-hint wh-hint-error" role="alert">{t('error.displayMissing')}</span>}
                    </div>
                </div>}

              </div>
            </div>

            <footer className="wh-detail-actions">
              {!dynamic && onSetStatic && canApply && (
                <Button variant="primary" onClick={() => onSetStatic(entry, fit, selectedDisplays)} disabled={busy || needsTarget || showInfo || !previewSource}>
                  {t('action.setWallpaper')}
                </Button>
              )}
              {dynamic && onSetDynamic && canApply && (
                <Button variant="primary" onClick={() => onSetDynamic(entry)} disabled={busy}>
                  {t('action.setDynamic')}
                </Button>
              )}
              {!entry.library && item.downloadAllowed && onDownload ? (
                <Button onClick={() => onDownload(entry)} disabled={busy}>{t('action.download')}</Button>
              ) : null}
              {entry.library && onFavorite ? (
                <Button onClick={() => onFavorite(entry, !entry.library?.favorite)} disabled={busy} pressed={entry.library.favorite}>
                  {t(entry.library.favorite ? 'action.unfavorite' : 'label.favorites')}
                </Button>
              ) : null}
              {entry.library && onRemove ? (
                <Button variant="danger" onClick={() => onRemove(entry)} disabled={busy}>{t('action.remove')}</Button>
              ) : null}
            </footer>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
