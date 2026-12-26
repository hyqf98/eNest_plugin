/** 沉浸式预览。对比时默认固定左图，未固定窗格可独立翻片；联动坐标使用视口比例。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, X, PushPin, Trash, ChartBar, Link, MagnifyingGlassPlus, MagnifyingGlassMinus } from '@phosphor-icons/react'
import { Button, Dialog, DialogContent, DialogOverlay, DialogTitle } from '../ui/index'
import type { MediaItem } from '../shared/contracts'
import { getApi } from './api'
import { Photo, imageUrlOf, videoUrlOf } from './Photo'
import { MarkBar } from './Inspector'
import { members, shortcut, type Marks, type Mark } from './library'

type Viewport = { zoom: number; x: number; y: number }
const fit = { zoom: 1, x: 0, y: 0 }
function zoomTo(view: Viewport, zoom: number): Viewport {
  const scale = Math.min(32, Math.max(.05, zoom))
  const limit = Math.max(0, (scale - 1) / 2)
  const clamp = (v: number) => Math.min(limit, Math.max(-limit, v))
  return { zoom: scale, x: clamp(view.x), y: clamp(view.y) }
}

function histogram(image: HTMLImageElement, canvas: HTMLCanvasElement | null) {
  if (!canvas) return
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(image, 0, 0, 128, 64)
  const { data } = ctx.getImageData(0, 0, 128, 64)
  const bins = Array<number>(128).fill(0)
  for (let i = 0; i < data.length; i += 4) {
    const level = Math.floor((data[i] * .2126 + data[i + 1] * .7152 + data[i + 2] * .0722) / 2)
    bins[level]++
  }
  ctx.clearRect(0, 0, 128, 64)
  ctx.fillStyle = '#fff'
  const peak = Math.max(...bins)
  bins.forEach((n, i) => ctx.fillRect(i, 64, 1, -63 * Math.sqrt(n / peak)))
}

function Pane({ item, viewport, change, graph }: {
  item: MediaItem; viewport: Viewport; change: (view: Viewport) => void; graph: boolean
}) {
  const drag = useRef<{ x: number; y: number; start: Viewport }>()
  const bounds = useRef<HTMLDivElement>(null)
  const chart = useRef<HTMLCanvasElement>(null)
  const player = useRef<HTMLVideoElement>(null)
  const video = item.kind === 'video' && !item.offline
  useEffect(() => {
    if (!video) return
    let playing = false
    const out = getApi().onOut(() => { playing = player.current?.paused === false; player.current?.pause() })
    const enter = getApi().onEnter(() => { if (playing) void player.current?.play().catch(() => undefined) })
    return () => { out(); enter() }
  }, [video])
  useEffect(() => {
    const image = bounds.current?.querySelector('img')
    if (graph && image?.naturalWidth) histogram(image, chart.current)
  }, [graph])
  if (video) return <video ref={player} src={videoUrlOf(item)} controls autoPlay playsInline />
  return <div className="mb-viewport" ref={bounds} data-zoom={viewport.zoom > 1}
    onWheel={event => change(zoomTo(viewport, viewport.zoom * (event.deltaY < 0 ? 1.2 : 1 / 1.2)))}
    onDoubleClick={() => {
      const img = bounds.current?.querySelector('img')
      if (viewport.zoom !== 1 || !img?.naturalWidth) change(fit)
      else change(zoomTo(fit, Math.max(img.naturalWidth / img.clientWidth, img.naturalHeight / img.clientHeight)))
    }}
    onPointerDown={event => {
      if (viewport.zoom <= 1) return
      event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = { x: event.clientX, y: event.clientY, start: viewport }
    }}
    onLostPointerCapture={() => { drag.current = undefined }}
    onPointerMove={event => {
      const origin = drag.current
      if (!origin) return
      const limit = (viewport.zoom - 1) / 2
      const clamp = (value: number) => Math.max(-limit, Math.min(limit, value))
      change({ zoom: viewport.zoom,
        x: clamp(origin.start.x + (event.clientX - origin.x) / event.currentTarget.clientWidth),
        y: clamp(origin.start.y + (event.clientY - origin.y) / event.currentTarget.clientHeight) })
    }}>
    <Photo src={imageUrlOf(item)} fallback={item.thumbUrl} alt={item.name}
      onLoad={event => histogram(event.currentTarget, chart.current)}
      style={{ transform: `translate(${viewport.x * 100}%, ${viewport.y * 100}%) scale(${viewport.zoom})` }} />
    {graph && <canvas width="128" height="64" ref={chart} aria-label="亮度直方图" />}
  </div>
}

export function Viewer({ items, initial, marks, change, close, remove, focus }: {
  items: MediaItem[]; initial: MediaItem[]; marks: Marks
  change: (item: MediaItem, patch: Partial<Mark>, advance?: () => void) => void
  close: () => void; remove: (item: MediaItem) => void; focus: (item: MediaItem) => void
}) {
  const compare = initial.length > 1
  const [panes, setPanes] = useState(initial)
  const [active, setActive] = useState(compare ? 1 : 0)
  const [pinned, setPinned] = useState(compare ? 0 : -1)
  const [views, setViews] = useState(initial.map(() => fit))
  const [linked, setLinked] = useState(true)
  const [graph, setGraph] = useState(false)
  const [idle, setIdle] = useState(false)
  const timer = useRef<number>()
  const item = panes[active]
  const position = items.findIndex(file => file.entryId === item.entryId || file.pair?.entryId === item.entryId || file.motion?.entryId === item.entryId)
  const group = items[position] ?? item
  const viewport = views[active]
  const mark = marks[item.libraryId] ?? {}
  const show = useCallback(() => {
    window.clearTimeout(timer.current)
    setIdle(false)
    timer.current = window.setTimeout(() => setIdle(true), 3000)
  }, [])
  useEffect(() => { show(); return () => window.clearTimeout(timer.current) }, [show])
  const adjust = (index: number, next: Viewport) => setViews(old => old.map((v, i) => linked || index === i ? next : v))
  const step = (delta: number) => {
    const pane = active === pinned ? (active + 1) % panes.length : active
    const start = pane === active ? position : items.findIndex(entry => entry.entryId === panes[pane].entryId)
    if (start < 0) return
    for (let i = start + delta; i >= 0 && i < items.length; i += delta) {
      const candidate = items[i]
      if (compare && (candidate.kind !== 'image' || panes.some(p => p.entryId === candidate.entryId))) continue
      setPanes(old => old.map((p, index) => index === pane ? candidate : p))
      if (!compare) adjust(pane, fit)
      setActive(pane)
      focus(candidate)
      break
    }
  }
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
      show()
      if (item.kind === 'video') return
      const patch = shortcut(event, mark)
      if (patch) change(item, patch, event.shiftKey ? () => step(1) : undefined)
      else if (event.key === 'ArrowLeft') step(-1)
      else if (event.key === 'ArrowRight') step(1)
      else if (event.key === ' ') close()
      else if (event.key === 'Delete' && !item.offline && !event.repeat) remove(item)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  return <Dialog open onOpenChange={open => { if (!open) close() }}>
    <DialogOverlay className="pk-dialog-overlay mb-viewer-overlay" />
    <DialogContent className="mb-lightbox" aria-describedby={undefined}>
      <div className="mb-lightbox-inner" data-idle={idle} onPointerMove={show} onPointerDown={show} onFocus={show}>
        <div className="mb-lightbox-top">
          <DialogTitle className="mb-box-name">{item.name}</DialogTitle>
          {!compare && members(group).length > 1 && members(group).map(member => <Button key={member.entryId} variant="ghost"
            pressed={member.entryId === item.entryId} onClick={() => { setPanes([member]); adjust(0, fit) }}>{member.ext.toUpperCase()}</Button>)}
          {position >= 0 && <span>{position + 1} / {items.length}</span>}
          <Button variant="ghost" aria-label="关闭预览" onClick={close}><X size={18} /></Button>
        </div>
        <div className="mb-panes" data-count={panes.length}>
          {panes.map((file, index) => <section key={index} className="mb-pane" data-active={compare && index === active} onPointerDown={() => setActive(index)}>
            <Pane key={file.entryId} item={file} graph={graph} viewport={views[index]} change={view => adjust(index, view)} />
            {compare && <Button variant="ghost" className="mb-pin" pressed={pinned === index} title="固定或取消固定" onClick={() => setPinned(index === pinned ? -1 : index)}>
              <PushPin weight={index === pinned ? 'fill' : 'regular'} />{file.name}
            </Button>}
          </section>)}
        </div>
        <div className="mb-lightbox-actions">
          <Button variant="ghost" aria-label="上一项" onClick={() => step(-1)}><ArrowLeft /></Button>
          <Button variant="ghost" aria-label="下一项" onClick={() => step(1)}><ArrowRight /></Button>
          <MarkBar mark={mark} update={patch => change(item, patch)} />
          {item.kind === 'image' && <>
            <Button variant="ghost" title="缩小" onClick={() => adjust(active, zoomTo(viewport, viewport.zoom / 1.25))}><MagnifyingGlassMinus /></Button>
            <Button variant="ghost" title="相对于适应窗口的比例，点击重置。双击图片查看原始大小" onClick={() => adjust(active, fit)}>{Math.round(viewport.zoom * 100)}%</Button>
            <Button variant="ghost" title="放大" onClick={() => adjust(active, zoomTo(viewport, viewport.zoom * 1.25))}><MagnifyingGlassPlus /></Button>
            {compare && <Button variant="ghost" title="联动缩放和平移" pressed={linked} onClick={() => { if (!linked) setViews(panes.map(() => viewport)); setLinked(!linked) }}><Link /></Button>}
            <Button variant="ghost" title="亮度直方图" pressed={graph} onClick={() => setGraph(!graph)}><ChartBar /></Button>
          </>}
          <Button variant="ghost" title="移到废纸篓" disabled={item.offline} onClick={() => remove(item)}><Trash /></Button>
        </div>
      </div>
    </DialogContent>
  </Dialog>
}
