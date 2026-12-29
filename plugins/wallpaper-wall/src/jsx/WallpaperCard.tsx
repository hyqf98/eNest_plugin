import { memo } from 'react'
import type { LibraryItem, MediaType, WallpaperItem } from '../shared/contracts'
import { displayCredit, formatBytes, resolutionLabel } from '../shared/contracts'
import { useLibraryThumbnail, useThumbnail } from '../js/useThumbnail'
import type { I18nKey } from '../i18n'
import { Button } from '../ui'
import { Icon, MediaBadge, formatDuration } from './common'

export interface GridItem {
  key: string
  item: WallpaperItem
  library?: LibraryItem
}

interface CardProps {
  entry: GridItem
  sourceName?: string
  t: (key: I18nKey) => string
  onOpen: (entry: GridItem) => void
  onSet?: (entry: GridItem) => void
  onDownload?: (entry: GridItem) => void
  onFavorite?: (entry: GridItem, favorite: boolean) => void
  onRemove?: (entry: GridItem) => void
  busy?: boolean
}

export const WallpaperCard = memo(function WallpaperCard({ entry, sourceName, t, onOpen, onSet, onDownload, onFavorite, onRemove, busy }: CardProps) {
  const credit = displayCredit(entry.item)
  const sourceThumb = useThumbnail(entry.library ? undefined : entry.item.thumbUrl, entry.item.thumbHeaders)
  const libraryThumb = useLibraryThumbnail(entry.library?.id ?? '')
  const thumb = entry.library ? libraryThumb : sourceThumb
  const isDynamic = entry.item.mediaType === 'video' || entry.item.mediaType === 'gif' || entry.item.mediaType === 'web'
  const color = entry.item.color || 'var(--wash, var(--wh-surface-2))'
  return (
    <article className={`wh-card${busy ? ' wh-card-busy' : ''}`} data-media={entry.item.mediaType}>
      <button type="button" className="wh-card-open" onClick={() => onOpen(entry)} aria-label={`${credit.title} · ${t('feature.details')}`}>
        <span className="wh-card-media" style={{ backgroundColor: color }} aria-busy={thumb.loading}>
          {thumb.dataUrl ? (
            <img src={thumb.dataUrl} alt="" loading="lazy" decoding="async" draggable={false} />
          ) : (
            <span className="wh-card-placeholder">{!thumb.loading && <Icon name={entry.item.mediaType === 'video' ? 'play' : 'image'} size={22} />}</span>
          )}
          <span className="wh-card-badges">
            <MediaBadge mediaType={entry.item.mediaType} label={t(`media.${entry.item.mediaType}` as I18nKey)} />
            {isDynamic ? <span className="wh-card-dynamic">{t('media.dynamic')}</span> : null}
          </span>
          {entry.item.durationMs ? <span className="wh-card-duration">{formatDuration(entry.item.durationMs)}</span> : null}
        </span>
        <span className="wh-card-body">
          <strong className="wh-card-title" title={credit.title}>{credit.title}</strong>
          <span className="wh-card-meta">
            <span>{resolutionLabel(entry.item)}</span>
            <span aria-hidden="true">·</span>
            <span>{entry.library ? formatBytes(entry.library.bytes) : (sourceName || entry.item.sourceId)}</span>
          </span>
          {credit.author ? <span className="wh-card-author">{credit.author}</span> : null}
        </span>
      </button>
      <div className="wh-card-actions">
        {onSet && (entry.library || entry.item.downloadAllowed) && <Button size="sm" variant="primary" onClick={() => onSet(entry)} disabled={busy}>{isDynamic ? t('action.setDynamic') : t('action.setWallpaper')}</Button>}
        {entry.library ? (
          <>
            {onFavorite ? <Button size="sm" variant="ghost" pressed={entry.library.favorite} onClick={() => onFavorite(entry, !entry.library?.favorite)}>{t(entry.library.favorite ? 'action.unfavorite' : 'label.favorites')}</Button> : null}
            {onRemove ? <Button size="sm" variant="ghost" aria-label={t('action.remove')} title={t('action.remove')} onClick={() => onRemove(entry)}>{t('action.remove')}</Button> : null}
          </>
        ) : onDownload && entry.item.downloadAllowed ? (
          <Button size="sm" variant="ghost" aria-label={t('action.download')} title={t('action.download')} onClick={() => onDownload(entry)} disabled={busy}>{t('action.download')}</Button>
        ) : null}
      </div>
    </article>
  )
})

export function mediaIcon(mediaType: MediaType): 'image' | 'video' | 'gif' | 'web' {
  return mediaType === 'video' ? 'video' : mediaType === 'gif' ? 'gif' : mediaType === 'web' ? 'web' : 'image'
}
