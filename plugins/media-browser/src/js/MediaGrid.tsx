/**
 * 右侧网格：图片与视频同一套卡片；视频只在缩略图上叠一个播放按钮。
 * 单击图片放大预览，单击视频播放；Shift 范围选、Ctrl/Cmd 追加选；卡片可拖拽到左侧文件夹。
 */

import { memo, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import type { MediaItem } from '../shared/contracts'
import { DRAG_TYPE } from './FolderTree'
import { mbIcon } from './icons'
import { formatSize, type Mark, type Marks } from './library'
import { Photo } from './Photo'

export interface GridActions {
  clickGrid(item: MediaItem, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }): void
  open(item: MediaItem): void
  preview(item: MediaItem): void
  /** 右键菜单；event 已由调用方 preventDefault */
  contextMenu(item: MediaItem, event: MouseEvent): void
}

interface GridProps {
  previewId?: string
  items: MediaItem[]
  selected: Set<string>
  filmstrip: boolean
  marks: Marks
  tileSize: string
  resetKey: string
  actions: GridActions
}

const Card = memo(function Card({ item, selected, previewed, selectedIds, mark, actions }: {
  item: MediaItem
  selected: boolean
  previewed: boolean
  /** 当前全部选中的条目，多选拖拽时一并带上 */
  selectedIds: string[]
  mark?: Mark
  actions: GridActions
}) {
  const isVideo = item.kind === 'video'
  return (
    <div
      role="option"
      aria-selected={selected}
      aria-label={item.name}
      draggable
      tabIndex={0}
      data-entry-id={item.entryId}
      className={`mb-card${previewed ? ' is-previewed' : ''}${selected ? ' is-selected' : ''}`}
      title={`${item.name}${item.size ? ` · ${formatSize(item.size)}` : ''}`}
      onClick={(event: MouseEvent) => {
        actions.clickGrid(item, event)
        // 单击（无修饰键）直接打开；Shift/Cmd 只改选择
        if (!(event.shiftKey || event.metaKey || event.ctrlKey)) actions.open(item)
      }}
      onDoubleClick={() => actions.preview(item)}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); actions.preview(item) } }}
      onContextMenu={event => actions.contextMenu(item, event)}
      onDragStart={event => {
        // 选中多张时拖拽带上全部选中项，否则只拖当前这一张
        const payload = selected && selectedIds.length > 1 ? selectedIds : [item.entryId]
        event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(payload))
        event.dataTransfer.effectAllowed = 'move'
      }}
    >
      <div className={`mb-card-frame${isVideo ? ' is-video' : ''}`}>
        <Photo className="mb-card-img" src={item.thumbUrl} alt={item.name} />
        <span className="mb-card-badges">
          {mark?.favorite && <b>♥</b>}
          {mark?.flag === 'pick' && <b>✓</b>}
          {mark?.flag === 'reject' && <b>×</b>}
          {Boolean(mark?.rating) && <b>★ {mark?.rating}</b>}
          {item.pair && <b>原片</b>}
          {item.motion && <b>动态</b>}
          {item.offline && <b>离线</b>}
        </span>
        {isVideo ? (
          <span className="mb-card-play" aria-hidden="true" dangerouslySetInnerHTML={{ __html: mbIcon('playFill', 17) }} />
        ) : null}
      </div>
      <div className="mb-card-info">
        <div className="mb-card-name">{item.name}</div>
        <div className="mb-card-meta">
          <span>{item.ext.toUpperCase()}</span>
          {item.size ? <span>{formatSize(item.size)}</span> : null}
        </div>
      </div>
    </div>
  )
})

/** 网格按行、胶片按列复用同一个滚动窗口；只为屏幕附近的卡片创建图片请求。 */
export function MediaGrid({ items, selected, previewId, marks, actions, filmstrip, tileSize, resetKey }: GridProps) {
  const outer = useRef<HTMLDivElement>(null)
  const selectedIds = useMemo(() => [...selected], [selected])
  const [geometry, setGeometry] = useState({ width: 0, height: 0, offset: 0 })
  useLayoutEffect(() => {
    const node = outer.current!
    const measure = () => setGeometry({ width: node.clientWidth, height: node.clientHeight, offset: filmstrip ? node.scrollLeft : node.scrollTop })
    node.scrollTo(0, 0)
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    node.addEventListener('scroll', measure, { passive: true })
    measure()
    return () => { observer.disconnect(); node.removeEventListener('scroll', measure) }
  }, [filmstrip, resetKey])
  const { width, height, offset } = geometry
  const gap = filmstrip ? 7 : 12
  const preferred = tileSize === 'compact' ? 128 : tileSize === 'large' ? 246 : 178
  const columns = filmstrip ? 1 : Math.max(1, Math.floor((width - 12) / (preferred + gap)))
  const cardWidth = filmstrip ? Math.max(78, Math.round((height - 24) * 1.52)) : Math.floor((width - 24 + gap) / columns) - gap
  const stride = filmstrip ? cardWidth + gap : Math.max(cardWidth, 90) + 66
  const viewport = filmstrip ? width : height
  const from = Math.max(0, Math.floor(offset / stride) - 3) * columns
  const end = Math.min(items.length, (Math.ceil((offset + viewport) / stride) + 3) * columns)
  const extent = Math.ceil(items.length / columns) * stride + 24 - gap
  const focus = items.findIndex(item => item.entryId === previewId)
  useLayoutEffect(() => {
    const node = outer.current
    if (focus < 0 || !node) return
    const start = Math.floor(focus / columns) * stride
    const at = filmstrip ? node.scrollLeft : node.scrollTop
    const limit = start + stride + 16
    if (start >= at && limit <= at + viewport) return
    const next = start < at ? start : limit - viewport
    if (filmstrip) node.scrollLeft = next
    else node.scrollTop = next
  }, [focus, columns, stride, viewport, filmstrip])
  return (
    <div ref={outer} className="mb-grid" role="listbox" aria-label="媒体" aria-multiselectable="true" tabIndex={0}>
      <div className="mb-grid-track" style={filmstrip ? { width: extent } : { height: extent }}>
        {items.slice(from, end).map((item, index) => {
          const i = index + from
          const left = 12 + (filmstrip ? i : i % columns) * (cardWidth + gap)
          const top = filmstrip ? 8 : 12 + Math.floor(i / columns) * stride
          return <div key={item.entryId} className="mb-cell" style={{ left, top, width: cardWidth, height: filmstrip ? height - 20 : stride - gap }}>
            <Card item={item} selected={selected.has(item.entryId)} previewed={item.entryId === previewId}
              selectedIds={selectedIds} mark={marks[item.libraryId]} actions={actions} />
          </div>
        })}
      </div>
    </div>
  )
}
