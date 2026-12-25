/**
 * 预览播放：播放头由时钟推进，两个 <video> 元素只是从动方。
 *
 * 两个元素读同一个原视频：
 * - 画面元素：始终静音，负责显示画面；
 * - 声音元素：不显示，负责出声。
 * 两条轨的片段可以不一样（比如声音被挪后了），所以各算各的。
 *
 * 为什么不让视频元素当时间源：画面轨有空隙时画面元素会停住，播放头跟着它就卡死了。
 * 用时钟推进播放头，再把元素对到该在的位置，空隙和错位都能表达。
 */

import { useEffect, useRef, type RefObject } from 'react'
import type { Clip } from '../shared/contracts'
import { clipAt } from './model/clips'

/** 元素实际位置和应在位置差超过这么多才纠正；小偏差让它自己追，避免反复定位造成卡顿 */
const DRIFT = 0.12

export interface PlayerHandle {
  videoRef: RefObject<HTMLVideoElement>
  audioRef: RefObject<HTMLVideoElement>
}

/** 播放头所在位置对应的「原视频时间」；不在任何片段里时返回 null */
export function sourceTimeAt(clips: Clip[], playhead: number): number | null {
  const clip = clipAt(clips, playhead)
  return clip ? clip.sourceStart + (playhead - clip.timelineStart) : null
}

interface SyncOptions {
  /** true 表示正在播放，元素该动起来；false 表示静止，元素该停住 */
  playing: boolean
}

/**
 * 把两个元素对到播放头位置。播放循环每帧调用，暂停或刮擦时也调用（playing 为 false）。
 */
export function syncTo(handle: PlayerHandle, video: Clip[], audio: Clip[], playhead: number, options: SyncOptions): void {
  const visual = handle.videoRef.current
  const sound = handle.audioRef.current
  // 暂停后逐帧定位，不能沿用播放中的容差，否则连按数次方向键才会更新画面。
  const tolerance = options.playing ? DRIFT : 0.001

  if (visual) {
    const time = sourceTimeAt(video, playhead)
    if (time === null) {
      // 不在画面片段里：停在原处，外层蒙黑表示空隙
      if (!visual.paused) visual.pause()
    } else {
      if (Math.abs(visual.currentTime - time) > tolerance) visual.currentTime = time
      if (options.playing && visual.paused) void visual.play().catch(() => undefined)
      else if (!options.playing && !visual.paused) visual.pause()
    }
  }

  if (sound) {
    const time = sourceTimeAt(audio, playhead)
    if (time === null) {
      // 不在声音片段里：静音并停住
      sound.muted = true
      if (!sound.paused) sound.pause()
    } else {
      sound.muted = !options.playing
      if (Math.abs(sound.currentTime - time) > tolerance) sound.currentTime = time
      if (options.playing && sound.paused) void sound.play().catch(() => undefined)
      else if (!options.playing && !sound.paused) sound.pause()
    }
  }
}

/** 播放循环：active 时每帧调用 tick */
export function usePlaybackLoop(active: boolean, tick: () => void): void {
  const tickRef = useRef(tick)
  tickRef.current = tick
  useEffect(() => {
    if (!active) return
    let frame = 0
    const loop = () => {
      tickRef.current()
      frame = requestAnimationFrame(loop)
    }
    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  }, [active])
}
