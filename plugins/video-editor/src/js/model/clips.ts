/**
 * 片段模型：剪开、删除、挪动、拖把手，以及判断剪辑结果是否还能直接复制原始数据。
 *
 * 纯函数，不改入参；界面的撤销重做靠保存整份工程快照实现。
 * 所有函数假定同一条轨里的片段互不重叠，由 moveClip/resizeClip 保证。
 */

import type { Clip, ClipKind, Project } from '../../shared/contracts'

/** 时间精度（秒）：小于这个量的差值当作相等，避免浮点误差制造出零长度的切口 */
export const EPSILON = 1e-4
export const GAP = {
  /** 片段的最短时长，再短就没法在时间轴上显示和拖动 */
  minDuration: 0.05,
  /** 两段之间小于这个间隔算相接 */
  touch: 0.01,
} as const

let counter = 0
const nextId = (): string => `c${Date.now().toString(36)}${(counter++).toString(36)}`

const sorted = (clips: Clip[]): Clip[] => [...clips].sort((a, b) => a.timelineStart - b.timelineStart)
const lengthOf = (clip: Clip): number => clip.sourceEnd - clip.sourceStart

/** 没有打开素材时的空工程 */
export const EMPTY_PROJECT: Project = { name: '', duration: 0, video: [], audio: [] }

/** 导入视频后的初始工程：一条覆盖全片的视频片段，有音轨时再加一条音频片段 */
export function createProject(name: string, duration: number, hasAudio: boolean): Project {
  const base = { sourceStart: 0, sourceEnd: duration, timelineStart: 0 }
  return {
    name,
    duration,
    video: hasAudio || duration > 0 ? [{ ...base, id: nextId(), kind: 'video' }] : [],
    audio: hasAudio ? [{ ...base, id: nextId(), kind: 'audio' }] : [],
  }
}

export function findClip(clips: Clip[], id: string): Clip | null {
  return clips.find(clip => clip.id === id) ?? null
}

/** 返回覆盖指定时间点的片段（时间轴坐标） */
export function clipAt(clips: Clip[], time: number): Clip | null {
  return clips.find(clip => time >= clip.timelineStart - EPSILON && time < clip.timelineStart + lengthOf(clip) - EPSILON) ?? null
}

const replaceClip = (project: Project, kind: ClipKind, id: string, map: (clip: Clip) => Clip | null): Project => {
  const list = project[kind]
  let changed = false
  const next: Clip[] = []
  for (const clip of list) {
    if (clip.id !== id) { next.push(clip); continue }
    const result = map(clip)
    changed = true
    if (result) next.push(result)
  }
  return changed ? { ...project, [kind]: sorted(next) } : project
}

/** 在时间轴的 time 处剪开一条轨；返回新片段的编号，没有片段可切时返回 null 且工程原样 */
export function splitClip(project: Project, kind: ClipKind, time: number): { project: Project; created: Clip | null } {
  const target = clipAt(project[kind], time)
  if (!target) return { project, created: null }
  const offset = time - target.timelineStart
  // 太靠近片段两端的切口没有意义
  if (offset < GAP.minDuration || lengthOf(target) - offset < GAP.minDuration) return { project, created: null }
  const sourceCut = target.sourceStart + offset
  const tail: Clip = { ...target, id: nextId(), sourceStart: sourceCut, timelineStart: time }
  const head: Clip = { ...target, sourceEnd: sourceCut }
  const next = replaceClip(project, kind, target.id, () => head)
  return { project: { ...next, [kind]: sorted([...next[kind], tail]) }, created: tail }
}

export function deleteClip(project: Project, id: string): Project {
  const video = replaceClip(project, 'video', id, () => null)
  return video === project ? replaceClip(project, 'audio', id, () => null) : video
}

/**
 * 把片段挪到时间轴的 start 处；撞到同轨邻居时停在邻居边缘。
 * 往右不设上限：片段往后挪，成片就变长，这是正常剪辑。只保证不小于 0。
 */
export function moveClip(project: Project, id: string, start: number): Project {
  const apply = (kind: ClipKind): Project => replaceClip(project, kind, id, clip => {
    const length = lengthOf(clip)
    let target = Math.max(start, 0)
    for (const other of project[kind]) {
      if (other.id === id) continue
      const otherEnd = other.timelineStart + lengthOf(other)
      // 挪动前在自己的原位，和邻居本来相接；只在压进邻居时才让开
      const wasBefore = clip.timelineStart + length <= other.timelineStart + EPSILON
      const wasAfter = clip.timelineStart >= otherEnd - EPSILON
      if (target < otherEnd - GAP.touch && target + length > other.timelineStart + GAP.touch) {
        if (wasBefore) target = Math.min(target, other.timelineStart - length)
        else if (wasAfter) target = Math.max(target, otherEnd)
      }
    }
    if (Math.abs(target - clip.timelineStart) < EPSILON) return clip
    return { ...clip, timelineStart: target }
  })
  const video = apply('video')
  return video === project ? apply('audio') : video
}

/**
 * 拖把手。edge 为 end 时改结尾（掐尾），为 start 时改开头（掐头）。
 *
 * time 是「来源坐标」：片段在原视频里新的起点或终点，单位秒。
 * 掐尾只改结尾，片段在时间轴上的位置不变；掐头时来源起点和时间轴起点一起改，
 * 片段在时间轴上的左边缘跟着移动，两者的偏移量保持不变。
 *
 * 能拖多远受三道限制，取最紧的：
 * 1. 片段至少要有最短时长；
 * 2. 来源区间落在原视频范围内；
 * 3. 时间轴上不能伸进同一条轨的相邻片段。
 * 第 3 条意味着：被删掉的那段内容可以拖回来，但如果它已经被旁边的片段占了就不行。
 */
export function resizeClip(project: Project, id: string, edge: 'start' | 'end', time: number): Project {
  const apply = (kind: ClipKind): Project => replaceClip(project, kind, id, clip => {
    const neighbours = project[kind].filter(other => other.id !== id)
    // 来源坐标 = 时间轴坐标 + shift。片段在两套坐标里的位置一一对应，拖把手时这个偏移不变
    const shift = clip.sourceStart - clip.timelineStart
    if (edge === 'end') {
      // 时间轴上结尾最多到下一个片段的起点；换算成来源坐标后，再不能超过原视频时长
      const nextStarts = neighbours.filter(other => other.timelineStart >= clip.timelineStart).map(other => other.timelineStart)
      const latestOnTimeline = nextStarts.length ? Math.min(...nextStarts) : Infinity
      const latest = Math.min(latestOnTimeline + shift, project.duration)
      const end = Math.min(Math.max(time, clip.sourceStart + GAP.minDuration), latest)
      if (Math.abs(end - clip.sourceEnd) < EPSILON) return clip
      return { ...clip, sourceEnd: end }
    }
    // 时间轴上起点最早到上一个片段的结尾；换算成来源坐标后，再不能小于 0
    const previousEnds = neighbours.filter(other => other.timelineStart < clip.timelineStart).map(other => other.timelineStart + lengthOf(other))
    const earliestOnTimeline = previousEnds.length ? Math.max(...previousEnds) : 0
    const earliest = Math.max(earliestOnTimeline + shift, 0)
    const start = Math.max(Math.min(time, clip.sourceEnd - GAP.minDuration), earliest)
    if (Math.abs(start - clip.sourceStart) < EPSILON) return clip
    // 来源起点和时间轴起点一起改，偏移量不变
    return { ...clip, sourceStart: start, timelineStart: start - shift }
    // 来源起点和时间轴起点一起改
    return { ...clip, sourceStart: start + shift, timelineStart: start }
  })
  const video = apply('video')
  return video === project ? apply('audio') : video
}

/** 紧凑排列后成片的总时长（保留了多少内容） */
export function totalKept(clips: Clip[]): number {
  return clips.reduce((sum, clip) => sum + lengthOf(clip), 0)
}

/** 从 0 到最后一个片段的结尾，含空隙 */
export function timelineLength(clips: Clip[]): number {
  return clips.reduce((end, clip) => Math.max(end, clip.timelineStart + lengthOf(clip)), 0)
}

/** 别名：成片里这条轨占的总时长 */
export const durationOf = totalKept

/** 把来源和时间轴都首尾相接的相邻片段合成一个 */
export function mergeAdjacent(clips: Clip[]): Clip[] {
  const result: Clip[] = []
  for (const clip of sorted(clips)) {
    const last = result[result.length - 1]
    if (last && Math.abs(last.sourceEnd - clip.sourceStart) < GAP.touch && Math.abs(last.timelineStart + lengthOf(last) - clip.timelineStart) < GAP.touch) {
      result[result.length - 1] = { ...last, sourceEnd: clip.sourceEnd }
    } else {
      result.push(clip)
    }
  }
  return result
}

const hasGaps = (clips: Clip[]): boolean => {
  const list = sorted(clips)
  for (let index = 1; index < list.length; index++) {
    if (list[index].timelineStart - (list[index - 1].timelineStart + lengthOf(list[index - 1])) > GAP.touch) return true
  }
  return false
}

export const videoHasGaps = (project: Project): boolean => hasGaps(project.video)
export const audioHasGaps = (project: Project): boolean => hasGaps(project.audio)

/**
 * 一条轨保留下来的原视频区间：按时间轴顺序排列，再把来源和时间轴都首尾相接的段合并。
 * sourceStart/sourceEnd 取自原视频，timelineStart/timelineEnd 是它在时间轴上占的位置。
 */
export interface KeptRange {
  sourceStart: number
  sourceEnd: number
  timelineStart: number
  timelineEnd: number
}

export function keptRanges(clips: Clip[]): KeptRange[] {
  const result: KeptRange[] = []
  for (const clip of mergeAdjacent(clips.filter(item => lengthOf(item) >= GAP.minDuration))) {
    result.push({ sourceStart: clip.sourceStart, sourceEnd: clip.sourceEnd, timelineStart: clip.timelineStart, timelineEnd: clip.timelineStart + lengthOf(clip) })
  }
  return result
}

/**
 * 两条轨保留下来的区间「连同时间轴上的间隔」完全一致。
 * 这是成片能由「原视频切几刀、按原顺序拼起来」得到的条件：声音和画面删掉的是同一段时间，
 * 且片段之间的间隔也一样。
 */
const sameRanges = (a: KeptRange[], b: KeptRange[]): boolean => {
  if (a.length !== b.length) return false
  return a.every((item, index) => Math.abs(item.sourceStart - b[index].sourceStart) < GAP.touch
    && Math.abs(item.sourceEnd - b[index].sourceEnd) < GAP.touch
    && Math.abs(item.timelineStart - b[index].timelineStart) < GAP.touch)
}

/**
 * 时间轴上的先后顺序和原视频里的先后顺序一致，即没有把后面的片段挪到前面去。
 * 两条轨各自都要满足，成片才可能靠复制得到。
 */
const inSourceOrder = (clips: Clip[]): boolean => {
  const list = sorted(clips)
  for (let index = 1; index < list.length; index++) {
    if (list[index].sourceStart < list[index - 1].sourceStart - GAP.touch) return false
  }
  return true
}

/**
 * 判断成片能不能由「原视频切几刀、按原顺序拼起来」得到。
 *
 * 能这样拼的条件：每条轨内部的先后顺序没被打乱，且两条轨保留的区间连同间隔完全一样。
 * 只要声音和画面删的不是同一段、片段之间的间隔不同、或者顺序被打乱，就得重新编码。
 * 没有音轨要处理时（原视频无声，或声音被全部删掉），只看视频轨的顺序。
 */
export function needsReencode(project: Project): boolean {
  if (!inSourceOrder(project.video) || !inSourceOrder(project.audio)) return true
  const video = keptRanges(project.video)
  const audio = keptRanges(project.audio)
  if (audio.length === 0) return false
  return !sameRanges(video, audio)
}

export const canStreamCopy = (project: Project): boolean => !needsReencode(project)
