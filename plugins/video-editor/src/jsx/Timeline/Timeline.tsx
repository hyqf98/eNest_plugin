/**
 * 时间轴：标尺、视频轨、音频轨、播放头。
 *
 * 坐标换算只有一处：秒 → 像素 = 秒 × pps（每秒像素数）。片段的位置和宽度都从它算。
 *
 * 拖动分两个存放处：按下那一刻的快照存在 ref 里，拖动过程中不变；
 * 随指针变化的预览值存在 state 里，渲染只读它。松手才把预览提交给工程，
 * 这样拖动过程中不会每帧都写撤销栈。
 * 四种拖动：挪片段（move）、拖左把手（start）、拖右把手（end）、在标尺上刮擦（scrub）。
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { CornersOut, FilmStrip, Minus, Plus, Waveform } from '@phosphor-icons/react'
import { Button } from '../../ui/index'
import type { Clip, ClipKind, Project } from '../../shared/contracts'
import { moveClip, resizeClip } from '../../js/model/clips'

/** 拖动超过这么多像素才算开始，避免点击时手抖误拖 */
const DRAG_DEAD_ZONE = 4
/** 一秒最少几个像素、最多几个像素（缩放范围） */
const MIN_PPS = 0.5
const MAX_PPS = 400
const DEFAULT_PPS = 40

export interface TimelineProps {
  locked: boolean
  duration: number
  length: number
  video: Clip[]
  audio: Clip[]
  playhead: number
  selectedId: string | null
  /** 缩略图地址前缀；空字符串表示没有（没装 ffmpeg），退回色块 */
  thumbsUrl: string
  /** 缩略图每格宽度（像素） */
  thumbWidth: number
  waveformUrl: string
  /** 这条轨要不要显示；原视频没有音轨时隐藏音频轨 */
  hasAudio: boolean
  onSeek: (time: number) => void
  onSelect: (id: string | null) => void
  onMove: (id: string, start: number) => void
  onResize: (id: string, edge: 'start' | 'end', time: number) => void
}

type DragMode = 'move' | 'start' | 'end' | 'scrub'

/** 按下那一刻的快照，存在 ref 里，拖动过程中不变 */
interface DragSnapshot {
  mode: DragMode
  /** 片段在哪条轨上；在标尺上刮擦时没有 */
  kind?: ClipKind
  clipId?: string
  pointerId: number
  pointerStart: number
  scrollStart: number
  /** 片段按下时的原始值 */
  originStart: number
  originEnd: number
  originTimeline: number
}

/** 拖动中的预览值，存在 state 里驱动渲染 */
interface Preview {
  timelineStart: number
  sourceStart: number
  sourceEnd: number
}

const formatTime = (seconds: number): string => {
  const safe = Math.max(0, Math.round(seconds * 10) / 10)
  const minutes = Math.floor(safe / 60)
  const rest = safe - minutes * 60
  return minutes > 0 ? `${minutes}:${rest.toFixed(1).padStart(4, '0')}` : `${rest.toFixed(1)}s`
}

// 每个刻度为时间文字预留 60 像素，末端空间不足时只画刻度线。
const TICK_LABEL_WIDTH = 60

function rulerStep(pps: number): number {
  const candidates = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
  return candidates.find(step => step * pps >= TICK_LABEL_WIDTH) ?? Math.ceil(TICK_LABEL_WIDTH / pps / 600) * 600
}

export function Timeline(props: TimelineProps) {
  const { duration, length, video, audio, playhead, selectedId, thumbsUrl, thumbWidth, waveformUrl, hasAudio, onSelect } = props
  // 初次打开让短片铺满，长片保留可剪辑的精度。点「适配」后随窗口缩放。
  const [scale, setScale] = useState<number | 'fit' | 'auto'>('auto')
  const [scrollLeft, setScrollLeft] = useState(0)
  const zoomLeft = useRef<number | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragSnapshot | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [dragging, setDragging] = useState<DragMode | null>(null)
  // 滚动容器的可视宽度：时间轴至少铺满它，视频很短时右边不留空白
  const [viewWidth, setViewWidth] = useState(0)

  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const measure = () => setViewWidth(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // 时间轴总宽：原视频时长、片段挪到最远的位置、容器宽度三者取最大。
  // 片段被往后挪之后成片比原视频长，要给它留出显示的空间
  const contentEnd = Math.max(duration, length)
  const fit = contentEnd > 0 ? Math.min(MAX_PPS, Math.max(1, viewWidth - 4) / contentEnd) : DEFAULT_PPS
  const pps = scale === 'auto' ? Math.max(fit, DEFAULT_PPS) : scale === 'fit' ? fit : scale
  const totalWidth = Math.max(contentEnd * pps + 4, viewWidth, 1)
  const minScale = Math.min(MIN_PPS, fit)

  const timeAt = (clientX: number): number => {
    const element = scrollRef.current
    if (!element) return 0
    const x = clientX - element.getBoundingClientRect().left + element.scrollLeft
    return Math.max(0, Math.min(contentEnd, x / pps))
  }

  // 滚轮锚定鼠标，按钮锚定播放头。等新刻度的宽度生效再修正滚动位置。
  const zoom = useCallback((factor: number, anchor: number) => {
    const element = scrollRef.current
    if (!element || dragRef.current) return
    const next = Math.max(minScale, Math.min(MAX_PPS, pps * factor))
    if (next === pps) return
    zoomLeft.current = anchor * next - (anchor * pps - element.scrollLeft)
    setScale(next)
  }, [minScale, pps])

  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element || zoomLeft.current === null) return
    element.scrollLeft = zoomLeft.current
    setScrollLeft(element.scrollLeft)
    zoomLeft.current = null
  }, [pps])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const x = event.clientX - element.getBoundingClientRect().left + element.scrollLeft
      zoom(event.deltaY < 0 ? 1.15 : 1 / 1.15, x / pps)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [zoom, pps])

  /* ---------- 拖动 ---------- */

  /** 按下时的快照，存在 ref 里；拖动过程中不变 */
  const beginDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>, mode: DragMode, clip?: Clip) => {
    if (props.locked || event.button !== 0 || dragRef.current) return
    if (mode !== 'scrub') {
      event.preventDefault()
      event.stopPropagation()
    }
    dragRef.current = {
      mode,
      clipId: clip?.id,
      kind: clip?.kind,
      pointerId: event.pointerId,
      pointerStart: event.clientX,
      scrollStart: scrollRef.current?.scrollLeft ?? 0,
      originStart: clip?.sourceStart ?? 0,
      originEnd: clip?.sourceEnd ?? 0,
      originTimeline: clip?.timelineStart ?? 0,
    }
    if (clip) onSelect(clip.id)
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* webview 合成事件下可能抛 NotFoundError */ }
  }, [onSelect, props.locked])

  /**
   * 按指针位置算出片段的新值，用于拖动时的预览。
   * 直接调模型函数来算，这样预览和松手后的提交走同一段代码：
   * 撞到邻居停在哪里、掐头掐尾最多拖到哪，两边永远一致。
   */
  const computePreview = (drag: DragSnapshot, clientX: number): Preview => {
    const scrollDelta = (scrollRef.current?.scrollLeft ?? 0) - drag.scrollStart
    const delta = (clientX - drag.pointerStart + scrollDelta) / pps
    if (!drag.clipId || !drag.kind) return { timelineStart: drag.originTimeline, sourceStart: drag.originStart, sourceEnd: drag.originEnd }
    const current: Project = { name: '', duration, video, audio }
    const find = (next: Project) => next[drag.kind!].find(clip => clip.id === drag.clipId)
    if (drag.mode === 'move') {
      const clip = find(moveClip(current, drag.clipId, drag.originTimeline + delta))
      return clip ? { timelineStart: clip.timelineStart, sourceStart: clip.sourceStart, sourceEnd: clip.sourceEnd }
        : { timelineStart: drag.originTimeline, sourceStart: drag.originStart, sourceEnd: drag.originEnd }
    }
    // 到这里只剩掐头（start）和掐尾（end）；刮擦在调用处已经处理掉了
    const edge = drag.mode === 'end' ? 'end' : 'start'
    // 掐头掐尾：指针拖了多少，来源坐标就跟着变多少
    const time = edge === 'end' ? drag.originEnd + delta : drag.originStart + delta
    const clip = find(resizeClip(current, drag.clipId, edge, time))
    return clip ? { timelineStart: clip.timelineStart, sourceStart: clip.sourceStart, sourceEnd: clip.sourceEnd }
      : { timelineStart: drag.originTimeline, sourceStart: drag.originStart, sourceEnd: drag.originEnd }
  }

  // 指针事件可能比屏幕刷新更快，只计算本帧最后一个位置。松手直接读取终点。
  const frame = useRef<number | null>(null)
  const cancelPending = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
  }
  useEffect(() => cancelPending, [])
  // 选择保存位置时就终止还在拖动的手势，避免随后松手改动导出快照。
  useLayoutEffect(() => {
    if (!props.locked) return
    cancelPending()
    dragRef.current = null
    setDragging(null)
    setPreview(null)
  }, [props.locked])

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const x = event.clientX
    cancelPending()
    frame.current = requestAnimationFrame(() => {
      frame.current = null
      if (drag.mode === 'scrub') props.onSeek(timeAt(x))
      else if (dragging || Math.abs(x - drag.pointerStart) >= DRAG_DEAD_ZONE) {
        setDragging(drag.mode)
        setPreview(computePreview(drag, x))
      }
    })
  }

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    cancelPending()
    dragRef.current = null
    setDragging(null)
    setPreview(null)
    // 系统取消或失去指针捕获时丢弃预览，保持撤销栈原样。
    if (props.locked || event.type !== 'pointerup') return
    if (drag.mode === 'scrub') {
      props.onSeek(timeAt(event.clientX))
      return
    }
    if (!drag.clipId || (!dragging && Math.abs(event.clientX - drag.pointerStart) < DRAG_DEAD_ZONE)) return
    const result = computePreview(drag, event.clientX)
    if (drag.mode === 'move') {
      if (Math.abs(result.timelineStart - drag.originTimeline) > 1e-4) props.onMove(drag.clipId, result.timelineStart)
    } else if (drag.mode === 'end') {
      if (Math.abs(result.sourceEnd - drag.originEnd) > 1e-4) props.onResize(drag.clipId, 'end', result.sourceEnd)
    } else if (Math.abs(result.sourceStart - drag.originStart) > 1e-4) {
      props.onResize(drag.clipId, 'start', result.sourceStart)
    }
  }

  // 播放头跑出可视范围时跟上去（仅播放时由外部触发；这里只保证不越界）
  useEffect(() => {
    const element = scrollRef.current
    if (!element || dragRef.current) return
    const x = playhead * pps
    const view = element.scrollLeft
    const width = element.clientWidth
    if (x < view || x > view + width) element.scrollLeft = Math.max(0, x - width / 3)
  }, [playhead])

  /* ---------- 渲染 ---------- */

  // 刻度与缩略图只覆盖视口及左右各一格。播放时复用轨道节点，只移动播放头。
  const from = Math.max(0, scrollLeft - thumbWidth)
  const to = scrollLeft + viewWidth + thumbWidth
  const ticks = useMemo(() => {
    const result = []
    const step = rulerStep(pps)
    const first = Math.floor(from / (pps * step))
    const last = Math.floor(Math.min(contentEnd, to / pps) / step)
    for (let index = first; index <= last; index++) {
      const time = index * step
      const left = time * pps
      const label = totalWidth - left >= TICK_LABEL_WIDTH ? formatTime(time) : null
      result.push(<div key={index} className="ve-tick" style={{ left }}>{label}</div>)
    }
    return result
  }, [from, to, pps, contentEnd, totalWidth])

  const dragId = dragging ? dragRef.current?.clipId : null
  const renderTrack = useCallback((kind: ClipKind, clips: Clip[]) => (
    <div className={`ve-track ve-track-${kind}`} data-dragging={dragging ?? undefined}>
      {clips.map(clip => {
        const isDragTarget = dragId === clip.id
        const view = isDragTarget && preview ? preview : clip
        const left = view.timelineStart * pps
        const width = Math.max(2, (view.sourceEnd - view.sourceStart) * pps)
        const selected = clip.id === selectedId
        // 拖左把手时移动缩略图裁切窗口，取样仍锚定原素材，避免每帧请求一批新图。
        const cellSeconds = thumbWidth / pps
        const offset = (view.sourceStart - clip.sourceStart) * pps
        const first = Math.max(Math.floor(offset / thumbWidth), Math.floor((from - left + offset) / thumbWidth))
        const last = Math.ceil((Math.min(width, to - left) + offset) / thumbWidth)
        const cells = thumbsUrl && viewWidth > 0 ? Math.max(0, last - first) : 0
        return (
          <div
            key={clip.id}
            className={`ve-clip${selected ? ' is-selected' : ''}${isDragTarget ? ' is-dragging' : ''}`}
            style={{ left, width }}
            onPointerDown={event => beginDrag(event, 'move', clip)}
            role="button"
            aria-pressed={selected}
            onKeyDown={event => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              if (!event.repeat) onSelect(selected ? null : clip.id)
            }}
            tabIndex={0}
            aria-label={`${kind === 'video' ? '画面' : '声音'}片段 ${formatTime(view.sourceStart)} 到 ${formatTime(view.sourceEnd)}`}
          >
            {kind === 'video' && (
              <div className="ve-clip-thumbs" aria-hidden="true">
                {Array.from({ length: cells }, (_, cell) => {
                  const index = first + cell
                  const second = Math.max(0, clip.sourceStart + index * cellSeconds)
                  return <img key={index} className="ve-thumb-cell" style={{ left: index * thumbWidth - offset, width: thumbWidth }}
                    src={`${thumbsUrl}${second.toFixed(2)}`} alt="" draggable={false} />
                })}
              </div>
            )}
            {kind === 'audio' && waveformUrl && (
              <div className="ve-clip-wave" aria-hidden="true">
                {/* 波形是整段一张图。片段里只显示它取自原视频的那一段：把图按时间轴总宽铺开，再往左推出片段的来源起点 */}
                <img className="ve-wave-image" style={{ width: duration * pps, left: -view.sourceStart * pps }} src={waveformUrl} alt="" draggable={false} />
              </div>
            )}
            <span className="ve-clip-label">{formatTime(view.sourceStart)} – {formatTime(view.sourceEnd)}</span>
            <div className="ve-handle ve-handle-start" onPointerDown={event => beginDrag(event, 'start', clip)} />
            <div className="ve-handle ve-handle-end" onPointerDown={event => beginDrag(event, 'end', clip)} />
          </div>
        )
      })}
    </div>
  ), [dragging, dragId, preview, pps, selectedId, thumbWidth, thumbsUrl, waveformUrl, duration, from, to, viewWidth, beginDrag, onSelect])
  const tracks = useMemo(() => (
    <>
      {renderTrack('video', video)}
      {hasAudio && renderTrack('audio', audio)}
    </>
  ), [video, audio, hasAudio, renderTrack])

  return (
    <div className="ve-timeline">
      <div className="ve-track-names">
        <div className="ve-zoom" role="group" aria-label="时间轴缩放">
          <Button variant="ghost" className="ve-icon-btn" aria-label="缩小时间轴" title="缩小时间轴" onClick={() => zoom(1 / 1.5, playhead)} disabled={pps <= minScale}><Minus /></Button>
          <Button variant="ghost" className="ve-icon-btn" aria-label="显示完整时间轴" title="显示完整时间轴" pressed={scale === 'fit'} onClick={() => setScale('fit')}><CornersOut /></Button>
          <Button variant="ghost" className="ve-icon-btn" aria-label="放大时间轴" title="放大时间轴" onClick={() => zoom(1.5, playhead)} disabled={pps >= MAX_PPS}><Plus /></Button>
        </div>
        <div className="ve-track-label"><FilmStrip />画面</div>
        {hasAudio && <div className="ve-track-label"><Waveform />声音</div>}
      </div>
      <div className="ve-timeline-scroll" ref={scrollRef} onScroll={event => setScrollLeft(event.currentTarget.scrollLeft)}
        onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
        <div className="ve-timeline-inner" style={{ width: totalWidth }}
          onPointerDown={event => {
            if (props.locked || event.button !== 0 || dragRef.current) return
            if (event.target instanceof Element && event.target.closest('.ve-track')) onSelect(null)
            beginDrag(event, 'scrub')
            props.onSeek(timeAt(event.clientX))
          }}>
          <div className="ve-ruler">{ticks}</div>
          {tracks}
          <div className="ve-playhead" style={{ transform: `translateX(${playhead * pps}px)` }} aria-hidden="true" />
        </div>
      </div>
    </div>
  )
}
