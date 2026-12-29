/** 本地按像素格聚合拍摄地点。只在地图视图请求可见底图，外部服务只接收所在瓦片编号。 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../ui/index'
import { METHODS, type MediaItem } from '../shared/contracts'
import { call } from './api'

const tiles = new Map<string, string>()
function point(item: MediaItem) {
  const { lat, lon } = item.capture
  const angle = Math.max(-85, Math.min(85, lat!)) * Math.PI / 180
  return { x: (lon! + 180) / 360, y: (1 - Math.asinh(Math.tan(angle)) / Math.PI) / 2 }
}

export function PhotoMap({ items, show }: { items: MediaItem[]; show: (items: MediaItem[]) => void }) {
  const located = useMemo(() => items.filter(i => i.capture?.lat != null && i.capture.lon != null), [items])
  const [center, setCenter] = useState(() => located.length ? point(located[0]) : { x: .5, y: .5 })
  const [zoom, setZoom] = useState(3)
  const [area, setArea] = useState({ width: 0, height: 0 })
  const [failed, setFailed] = useState(false)
  const [, update] = useState(0)
  const node = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number }>()
  const scale = 256 * 2 ** zoom
  const left = center.x * scale - area.width / 2
  const top = center.y * scale - area.height / 2
  useEffect(() => {
    const target = node.current!
    const observer = new ResizeObserver(() => setArea({ width: target.clientWidth, height: target.clientHeight }))
    observer.observe(target)
    return () => observer.disconnect()
  }, [])
  const visible = useMemo(() => {
    const result = []
    for (let x = Math.floor(left / 256); x < (left + area.width) / 256; x++) {
      for (let y = Math.floor(top / 256); y < (top + area.height) / 256; y++) {
        if (x >= 0 && y >= 0 && x < 2 ** zoom && y < 2 ** zoom) result.push({ x, y, key: [zoom, x, y].join('/') })
      }
    }
    return result
  }, [area, left, top, zoom])
  useEffect(() => {
    if (!located.length) return
    let current = true
    const pending = visible.filter(tile => !tiles.has(tile.key))
    async function next() {
      while (current && pending.length) {
        const { x, y, key } = pending.shift()!
        try {
          const url = await call<string>(METHODS.mapTile, [zoom, x, y])
          if (tiles.size >= 128) tiles.delete(tiles.keys().next().value!)
          tiles.set(key, url)
          if (current) update(n => n + 1)
        } catch { if (current) setFailed(true) }
      }
    }
    setFailed(false)
    const timer = window.setTimeout(() => { void next(); void next() }, 180)
    return () => { current = false; window.clearTimeout(timer) }
  }, [visible, zoom, located.length])
  const groups = new Map<string, { x: number; y: number; photos: MediaItem[] }>()
  for (const item of located) {
    const origin = point(item)
    const x = origin.x * scale - left
    const y = origin.y * scale - top
    const key = Math.floor(x / 56) + ':' + Math.floor(y / 56)
    if (!groups.has(key)) groups.set(key, { x, y, photos: [] })
    groups.get(key)!.photos.push(item)
  }
  return <div className="mb-map" ref={node} onPointerDown={event => {
    if ((event.target as Element).closest('button')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: center.x + event.clientX / scale, y: center.y + event.clientY / scale }
  }} onLostPointerCapture={() => { drag.current = undefined }} onPointerMove={event => {
    if (!drag.current) return
    const limit = (n: number) => Math.min(1, Math.max(0, n))
    setCenter({ x: limit(drag.current.x - event.clientX / scale), y: limit(drag.current.y - event.clientY / scale) })
  }}>
    {located.length ? <>
      {visible.map(({ x, y, key }) => tiles.has(key) && <img key={key} alt="" draggable={false} style={{ left: x * 256 - left, top: y * 256 - top }} src={tiles.get(key)} />)}
      {[...groups].map(([key, group]) => <Button key={key} className="mb-location" style={{ left: group.x, top: group.y }}
        title={'查看此处的 ' + group.photos.length + ' 项'} onClick={() => show(group.photos)}>{group.photos.length}</Button>)}
      <div className="mb-map-tools"><Button aria-label="放大地图" disabled={zoom >= 18} onClick={() => setZoom(zoom + 1)}>＋</Button>
        <Button aria-label="缩小地图" disabled={zoom <= 1} onClick={() => setZoom(zoom - 1)}>−</Button></div>
      <small>{failed && '底图暂时不可用 · '}© OpenStreetMap contributors</small>
    </> : <div className="pk-empty-state"><span>当前照片没有可用的拍摄地点</span></div>}
  </div>
}
