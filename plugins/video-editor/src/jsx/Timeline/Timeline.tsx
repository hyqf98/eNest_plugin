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

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react'
import type { Clip, ClipKind, Project } from '../../shared/contracts'
import { moveClip, resizeClip } from '../../js/model/clips'

const TRACK_HEIGHT = 64
const RULER_HEIGHT = 26
/** 拖动超过这么多像素才算开始，避免点击时手抖误拖 */
const DRAG_DEAD_ZONE = 4
/** 一秒最少几个像素、最多几个像素（缩放范围） */
const MIN_PPS = 0.5
const MAX_PPS = 400
const DEFAULT_PPS = 40

export interface TimelineProps {
  duration: number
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

/** 一条轨上最后一个片段的结尾 */
const timelineEnd = (clips: Clip[]): number => clips.reduce((end, clip) => Math.max(end, clip.timelineStart + clip.sourceEnd - clip.sourceStart), 0)

const formatTime = (seconds: number): string => {
  const safe = Math.max(0, seconds)
  const minutes = Math.floor(safe / 60)
  const rest = safe - minutes * 60
  return minutes > 0 ? `${minutes}:${rest.toFixed(1).padStart(4, '0')}` : `${rest.toFixed(1)}s`
}

/** 标尺刻度：选一个让相邻刻度至少间隔 60 像素的「整齐」间隔 */
function rulerStep(pps: number): number {
  const candidates = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
  return candidates.find(step => step * pps >= 60) ?? 1200
}

export function Timeline(props: TimelineProps) {
  const { duration, video, audio, playhead, selectedId, thumbsUrl, thumbWidth, waveformUrl, hasAudio } = props
  const [pps, setPps] = useState(DEFAULT_PPS)
  const scrollRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragSnapshot | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [dragging, setDragging] = useState<DragMode | null>(null)
  // 滚动容器的可视宽度：时间轴至少铺满它，视频很短时右边不留空白
  const [viewWidth, setViewWidth] = useState(0)

  useEffect(() => {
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
  const contentEnd = Math.max(duration, timelineEnd(video), timelineEnd(audio))
  const totalWidth = Math.max(contentEnd * pps, viewWidth, 1)

  const timeAt = useCallback((clientX: number): number => {
    const element = scrollRef.current
    if (!element) return 0
    const rect = element.getBoundingClientRect()
    return Math.max(0, Math.min(duration, (clientX - rect.left + element.scrollLeft) / pps))
  }, [duration, pps])

  /* ---------- 缩放：以鼠标所在的时间点为中心 ---------- */
  const onWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    const element = scrollRef.current
    if (!element) return
    const anchorTime = timeAt(event.clientX)
    const next = Math.max(MIN_PPS, Math.min(MAX_PPS, pps * (event.deltaY < 0 ? 1.15 : 1 / 1.15)))
    if (next === pps) return
    setPps(next)
    // 缩放后让鼠标指着的时间点还停在原处
    requestAnimationFrame(() => {
      const rect = element.getBoundingClientRect()
      element.scrollLeft = anchorTime * next - (event.clientX - rect.left)
    })
  }

  /* ---------- 拖动 ---------- */

  /** 按下时的快照，存在 ref 里；拖动过程中不变 */
  const beginDrag = (event: ReactPointerEvent<HTMLDivElement>, mode: DragMode, clip?: Clip) => {
    if (event.button !== 0) return
    if (mode !== 'scrub') {
      event.preventDefault()
      event.stopPropagation()
    }
    dragRef.current = {
      mode,
      clipId: clip?.id,
      kind: clip?.kind,
      pointerStart: event.clientX,
      scrollStart: scrollRef.current?.scrollLeft ?? 0,
      originStart: clip?.sourceStart ?? 0,
      originEnd: clip?.sourceEnd ?? 0,
      originTimeline: clip?.timelineStart ?? 0,
    }
    if (clip) props.onSelect(clip.id)
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* webview 合成事件下可能抛 NotFoundError */ }
  }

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

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    if (drag.mode === 'scrub') {
      props.onSeek(timeAt(event.clientX))
      return
    }
    if (!dragging && Math.abs(event.clientX - drag.pointerStart) < DRAG_DEAD_ZONE) return
    // 预览同时写进 ref 和 state：ref 给松手时提交用，不依赖渲染时机；
    // state 只负责让画面跟着指针动
    const next = computePreview(drag, event.clientX)
    previewRef.current = next
    setDragging(drag.mode)
    setPreview(next)
  }

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    setDragging(null)
    setPreview(null)
    try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* 同上 */ }
    // 提交最后一次算出的预览；从没超过死区时它是 null，等于只是一次点击
    const result = drag.mode === 'scrub' ? null : previewRef.current
    previewRef.current = null
    if (!result || !drag.clipId) return
    if (drag.mode === 'move') {
      if (Math.abs(result.timelineStart - drag.originTimeline) > 1e-4) props.onMove(drag.clipId, result.timelineStart)
    } else if (drag.mode === 'end') {
      if (Math.abs(result.sourceEnd - drag.originEnd) > 1e-4) props.onResize(drag.clipId, 'end', result.sourceEnd)
    } else if (Math.abs(result.sourceStart - drag.originStart) > 1e-4) {
      props.onResize(drag.clipId, 'start', result.sourceStart)
    }
  }

  // 松手时的事件处理器读不到最新的 state，提交用的预览放在这个 ref 里
  const previewRef = useRef<Preview | null>(null)

  // 播放头跑出可视范围时跟上去（仅播放时由外部触发；这里只保证不越界）
  useEffect(() => {
    const element = scrollRef.current
    if (!element || dragging) return
    const x = playhead * pps
    const view = element.scrollLeft
    const width = element.clientWidth
    if (x < view || x > view + width) element.scrollLeft = Math.max(0, x - width / 3)
  }, [playhead, pps, dragging])

  /* ---------- 渲染 ---------- */

  const step = rulerStep(pps)
  const ticks = useMemo(() => {
    const result: number[] = []
    for (let time = 0; time <= duration + 1e-6; time += step) result.push(time)
    return result
  }, [duration, step])

  /** 一个片段渲染出来用的值：正在拖它时用预览，否则用工程里的值 */
  const displayOf = (clip: Clip): Preview => {
    if (dragging && preview && dragRef.current?.clipId === clip.id) return preview
    return clip
  }

  const renderTrack = (kind: ClipKind, clips: Clip[]) => (
    <div className={`ve-track ve-track-${kind}`} data-dragging={dragging ?? undefined}>
      {clips.map(clip => {
        const view = displayOf(clip)
        const left = view.timelineStart * pps
        const width = Math.max(2, (view.sourceEnd - view.sourceStart) * pps)
        const selected = clip.id === selectedId
        const isDragTarget = dragging !== null && dragRef.current?.clipId === clip.id
        // 缩略图按格平铺。缩得很小时每格不到 20 像素，就不铺了，免得一次请求上百张图
        const cellSeconds = thumbWidth / pps
        const cells = thumbsUrl && cellSeconds >= 0.05 ? Math.ceil(width / thumbWidth) : 0
        return (
          <div
            key={clip.id}
            className={`ve-clip${selected ? ' is-selected' : ''}${isDragTarget ? ' is-dragging' : ''}`}
            style={{ left, width }}
            onPointerDown={event => beginDrag(event, 'move', clip)}
            role="button"
            tabIndex={0}
            aria-label={`${kind === 'video' ? '画面' : '声音'}片段 ${formatTime(view.sourceStart)} 到 ${formatTime(view.sourceEnd)}`}
          >
            {kind === 'video' && (
              <div className="ve-clip-thumbs" aria-hidden="true">
                {Array.from({ length: cells }, (_, index) => (
                  <img key={index} className="ve-thumb-cell" style={{ width: thumbWidth }} src={`${thumbsUrl}${(view.sourceStart + index * cellSeconds).toFixed(2)}`} alt="" draggable={false} />
                ))}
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
  )

  return (
    <div className="ve-timeline">
      <div className="ve-track-names" aria-hidden="true">
        <div style={{ height: RULER_HEIGHT }} />
        <div style={{ height: TRACK_HEIGHT }}>画面</div>
        {hasAudio && <div style={{ height: TRACK_HEIGHT }}>声音</div>}
      </div>
      <div className="ve-timeline-scroll" ref={scrollRef} onWheel={onWheel} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
        <div className="ve-timeline-inner" style={{ width: totalWidth }}>
          <div
            className="ve-ruler"
            style={{ height: RULER_HEIGHT }}
            onPointerDown={event => { beginDrag(event, 'scrub'); props.onSeek(timeAt(event.clientX)) }}
          >
            {ticks.map(time => (
              <div key={time} className="ve-tick" style={{ left: time * pps }}>
                <span>{formatTime(time)}</span>
              </div>
            ))}
          </div>
          {renderTrack('video', video)}
          {hasAudio && renderTrack('audio', audio)}
          <div className="ve-playhead" style={{ left: playhead * pps }} aria-hidden="true" />
        </div>
      </div>
    </div>
  )
}

export { TRACK_HEIGHT, RULER_HEIGHT }
