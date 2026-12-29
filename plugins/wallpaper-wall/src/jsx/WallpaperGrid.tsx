import { useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, UIEvent } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { I18nKey } from '../i18n'
import type { GridItem } from './WallpaperCard'
import { WallpaperCard } from './WallpaperCard'
import { EmptyState, Loading } from './common'

interface GridProps {
  items: GridItem[]
  sourceNames: Record<string, string>
  t: (key: I18nKey) => string
  loading: boolean
  failure?: ReactNode
  hasMore: boolean
  onLoadMore: () => void
  onOpen: (entry: GridItem) => void
  canSetStatic: boolean
  canSetDynamic: boolean
  onSet: (entry: GridItem) => void
  onDownload?: (entry: GridItem) => void
  onFavorite?: (entry: GridItem, favorite: boolean) => void
  onRemove?: (entry: GridItem) => void
  busyKey?: string
  emptyTitle: string
  emptyBody?: string
  emptyAction?: ReactNode
  minCardWidth?: number
}

const GAP = 14

export function WallpaperGrid({
  items,
  sourceNames,
  t,
  loading,
  failure,
  hasMore,
  onLoadMore,
  onOpen,
  onSet,
  canSetStatic,
  canSetDynamic,
  onDownload,
  onFavorite,
  onRemove,
  busyKey,
  emptyTitle,
  emptyBody,
  emptyAction,
  minCardWidth = 220,
}: GridProps) {
  const parentRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(960)
  const [columns, setColumns] = useState(3)

  useLayoutEffect(() => {
    const element = parentRef.current
    if (!element) return
    const update = () => {
      // 发现页切到后台时不要用零宽度重新排版，否则回到网格时会丢失当前行。
      const nextWidth = element.clientWidth
      if (!nextWidth) return
      setWidth(nextWidth)
      setColumns(Math.max(1, Math.floor((nextWidth + GAP) / (minCardWidth + GAP))))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [minCardWidth])

  const cardWidth = Math.max(120, (width - GAP * (columns - 1)) / columns)
  // 文字区压在图片底部，卡片高度只由 16:10 的图片决定
  const rowHeight = Math.round(cardWidth * 0.625)
  const rowCount = Math.ceil(items.length / columns)
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => parentRef.current,
    estimateSize: () => rowHeight,
    gap: GAP,
    overscan: 3,
  })

  useLayoutEffect(() => {
    virtualizer.measure()
  }, [rowHeight, columns, virtualizer])

  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget
    if (hasMore && !loading && element.scrollTop + element.clientHeight > element.scrollHeight - 700) onLoadMore()
  }

  if (!items.length) {
    return (
      <div className="wh-grid-scroll" ref={parentRef}>
        {loading ? <Loading label={t('discover.loading')} /> : (
          failure ?? <EmptyState title={emptyTitle} body={emptyBody} action={emptyAction} />
        )}
      </div>
    )
  }

  return (
    <div className="wh-grid-scroll" ref={parentRef} onScroll={handleScroll}>
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map(row => {
          const start = row.index * columns
          const rowItems = items.slice(start, start + columns)
          return (
            <div
              key={row.key}
              className="wh-grid-row"
              style={{ transform: `translateY(${row.start}px)`, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: GAP }}
            >
              {rowItems.map(entry => (
                <WallpaperCard
                  key={entry.key}
                  entry={entry}
                  sourceName={sourceNames[entry.item.sourceId]}
                  t={t}
                  onOpen={onOpen}
                  onSet={(entry.item.mediaType === 'image' ? canSetStatic : canSetDynamic) ? onSet : undefined}
                  onDownload={onDownload}
                  onFavorite={onFavorite}
                  onRemove={onRemove}
                  busy={busyKey === entry.key}
                />
              ))}
            </div>
          )
        })}
      </div>
      {!hasMore && <div className="wh-grid-tail">{t('state.noMore')}</div>}
    </div>
  )
}
