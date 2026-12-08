/**
 * 预览区：一个出画面的 <video>，一个只出声的 <video>，加播放控制和当前时间。
 *
 * 播放头由这里的时钟推进（见 playback.ts 的说明）。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { CaretLeft, CaretRight, Pause, Play, SkipBack, SkipForward } from '@phosphor-icons/react'
import { Button } from '../ui/index'
import type { Clip } from '../shared/contracts'
import { clipAt, timelineLength } from '../js/model/clips'
import { syncTo, usePlaybackLoop, type PlayerHandle } from '../js/playback'

const formatTime = (seconds: number): string => {
  const safe = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(safe / 60)
  const rest = safe % 60
  const hours = Math.floor(minutes / 60)
  const mm = hours ? String(minutes % 60).padStart(2, '0') : String(minutes)
  return `${hours ? `${hours}:` : ''}${mm}:${String(rest).padStart(2, '0')}`
}

export interface PreviewProps {
  videoUrl: string
  video: Clip[]
  audio: Clip[]
  playhead: number
  hasAudio: boolean
  onPlayhead: (time: number) => void
}

export function Preview(props: PreviewProps) {
  const { videoUrl, video, audio, playhead, hasAudio, onPlayhead } = props
  const videoRef = useRef<HTMLVideoElement>(null)
  const audioRef = useRef<HTMLVideoElement>(null)
  const handle: PlayerHandle = { videoRef, audioRef }
  const [playing, setPlaying] = useState(false)
  const [ready, setReady] = useState(false)
  // 时钟起点：开始播放那一刻的播放头和时刻
  const clock = useRef({ playhead: 0, at: 0 })
  const length = timelineLength(video)

  /** 开始播放：记下时钟起点 */
  const start = useCallback(() => {
    if (length <= 0) return
    clock.current = { playhead: playhead >= length - 0.01 ? 0 : playhead, at: performance.now() }
    setPlaying(true)
  }, [playhead, length])

  const stop = useCallback(() => setPlaying(false), [])
  const step = (seconds: number) => {
    stop()
    onPlayhead(Math.max(0, Math.min(length, playhead + seconds)))
  }

  usePlaybackLoop(playing, () => {
    const next = Math.min(length, clock.current.playhead + (performance.now() - clock.current.at) / 1000)
    onPlayhead(next)
    if (next >= length) {
      setPlaying(false)
      return
    }
    syncTo(handle, video, audio, next, { playing: true })
  })

  // 静止时（暂停、刮擦、剪辑改动）把元素对到播放头
  useEffect(() => {
    if (!playing) syncTo(handle, video, audio, playhead, { playing: false })
  }, [playing, playhead, video, audio])

  useEffect(() => {
    const visual = videoRef.current
    if (!visual) return
    const markReady = () => setReady(true)
    const markLoading = () => setReady(false)
    visual.addEventListener('loadeddata', markReady)
    visual.addEventListener('waiting', markLoading)
    return () => {
      visual.removeEventListener('loadeddata', markReady)
      visual.removeEventListener('waiting', markLoading)
    }
  }, [videoUrl])

  // 播放头是否落在画面轨的空隙里
  const inVideoGap = video.length > 0 && clipAt(video, playhead) === null

  return (
    <div className="ve-preview">
      <div className="ve-screen" data-gap={inVideoGap || undefined}>
        <video ref={videoRef} className="ve-screen-video" src={videoUrl} muted playsInline preload="auto" />
        {hasAudio && <video ref={audioRef} className="ve-screen-audio" src={videoUrl} playsInline preload="auto" />}
        {!ready && <div className="ve-screen-note">正在读取画面…</div>}
        {inVideoGap && ready && <div className="ve-screen-note">这里没有画面</div>}
      </div>
      <div className="ve-transport">
        <Button variant="ghost" className="ve-icon-btn" aria-label="回到开头" onClick={() => step(-playhead)}><SkipBack /></Button>
        <Button variant="ghost" className="ve-icon-btn" aria-label="后退一秒" onClick={() => step(-1)}><CaretLeft /></Button>
        <Button variant="primary" className="ve-icon-btn ve-icon-btn-main" aria-label={playing ? '暂停' : '播放'} onClick={() => (playing ? stop() : start())}>
          {playing ? <Pause /> : <Play weight="fill" />}
        </Button>
        <Button variant="ghost" className="ve-icon-btn" aria-label="前进一秒" onClick={() => step(1)}><CaretRight /></Button>
        <Button variant="ghost" className="ve-icon-btn" aria-label="到结尾" onClick={() => step(length - playhead)}><SkipForward /></Button>
        <span className="ve-time">{formatTime(playhead)} <span className="ve-time-total">/ {formatTime(length)}</span></span>
      </div>
    </div>
  )
}
