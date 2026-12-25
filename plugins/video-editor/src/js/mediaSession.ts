/**
 * 素材载入与工程保存。
 *
 * 导入：选文件或拖入 → 交给后台打开 → 用 <video> 元素试播，播不了就拒绝 → 建工程。
 * 恢复：启动时读上次存的工程，用 confirmPaths 让用户确认一次读取原视频。
 *
 * 存进私有存储的只有：原视频的路径、两条轨的片段。句柄不存，跨重启无效。
 */

import type { Clip, MediaInfo, Project, SourceFile } from '../shared/contracts'
import { backend, host } from './api.ts'
import type { LoadedMedia } from './useEditorState.ts'

const STORAGE_KEY = 'project.v1'

/** 存在私有存储里的工程快照 */
interface SavedProject {
  name: string
  /** 原视频的绝对路径；只用于下次恢复时请用户确认，不构成授权 */
  path: string
  size: number
  duration: number
  hasAudio: boolean
  video: Clip[]
  audio: Clip[]
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object'

/** 校验存下来的工程，字段不对就当没有，不让坏数据进界面 */
export function parseSaved(value: unknown): SavedProject | null {
  if (!isRecord(value)) return null
  const { name, path, size, duration, hasAudio, video, audio } = value
  if (typeof name !== 'string' || typeof path !== 'string' || !path) return null
  if (typeof size !== 'number' || !Number.isFinite(size)) return null
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) return null
  const clips = (list: unknown): Clip[] | null => {
    if (!Array.isArray(list) || list.length > 500) return null
    const result: Clip[] = []
    for (const item of list) {
      if (!isRecord(item) || typeof item.id !== 'string' || typeof item.sourceStart !== 'number' || typeof item.sourceEnd !== 'number' || typeof item.timelineStart !== 'number') return null
      if (!(item.sourceEnd > item.sourceStart) || item.sourceStart < 0 || item.timelineStart < 0) return null
      result.push({ id: item.id, kind: item.kind === 'audio' ? 'audio' : 'video', sourceStart: item.sourceStart, sourceEnd: item.sourceEnd, timelineStart: item.timelineStart })
    }
    return result
  }
  const videoClips = clips(video), audioClips = clips(audio)
  if (!videoClips || !audioClips) return null
  return { name, path, size, duration, hasAudio: hasAudio === true, video: videoClips, audio: audioClips }
}

export function serializeProject(media: LoadedMedia, project: Project): SavedProject {
  return {
    name: project.name,
    path: media.file.displayPath,
    size: media.file.size,
    duration: project.duration,
    hasAudio: media.info.hasAudio,
    video: project.video,
    audio: project.audio,
  }
}

export async function readSaved(): Promise<SavedProject | null> {
  try {
    return parseSaved(await host.storage.get<unknown>(STORAGE_KEY))
  } catch {
    return null
  }
}

export async function writeSaved(value: SavedProject | null): Promise<void> {
  try {
    await host.storage.set(STORAGE_KEY, value)
  } catch {
    // 存不下不该打断剪辑；下次改动时再存
  }
}

export interface OpenRequest {
  file: SourceFile
}

/** 缩略图每格宽度的默认值；后台会把它实际用的宽度告诉页面 */
const DEFAULT_THUMB_WIDTH = 160

/**
 * 打开素材：后台登记、试播、读元信息、取缩略图和波形。
 * 试播用一个离屏的 <video>：解码不了（格式不支持、文件损坏）时拒绝，不进时间轴。
 * 缩略图和波形只有装了 ffmpeg 才有；取不到时地址为空，时间轴退回色块。
 */
export async function openMedia(request: OpenRequest): Promise<LoadedMedia> {
  const opened = await backend.open(request.file.handleId)
  if (!opened.videoUrl) throw new Error('预览服务没有启动，请重试')

  const probed = await tryPlay(opened.videoUrl)
  const info = mergeInfo(opened.info, probed)

  const thumbs = await backend.thumbs(opened.mediaId).catch(() => null)
  // 波形要显式让后台生成一次；没有音轨时后台返回的地址指向一张透明图
  const waveform = await backend.waveform(opened.mediaId).catch(() => null)
  return {
    mediaId: opened.mediaId,
    videoUrl: opened.videoUrl,
    thumbsUrl: thumbs?.template ?? '',
    thumbWidth: thumbs?.width || DEFAULT_THUMB_WIDTH,
    waveformUrl: waveform?.url ?? opened.waveformUrl ?? '',
    info,
    file: request.file,
  }
}

/** 离屏试播：第一帧真的解出来才算能播。能读出时长但解不了码的文件会在这一步被拒 */
function tryPlay(url: string): Promise<Partial<MediaInfo>> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video')
    let settled = false
    const done = (run: () => void) => { if (settled) return; settled = true; run() }
    const cleanup = () => {
      clearTimeout(timer)
      video.onloadeddata = null
      video.onerror = null
      video.removeAttribute('src')
      video.load()
    }
    video.onloadeddata = () => done(() => {
      // 清空 src 再 load 会重置时长和尺寸，内置导出依赖这些信息。
      const info = { duration: video.duration, width: video.videoWidth, height: video.videoHeight }
      cleanup()
      resolve(info)
    })
    video.onerror = () => done(() => {
      cleanup()
      reject(new Error('这个视频的格式或编码不支持播放，请先转成 MP4（H.264）再导入'))
    })
    const timer = setTimeout(() => done(() => { cleanup(); reject(new Error('读取视频超时，请重试或换一个文件')) }), 20_000)
    video.muted = true
    video.preload = 'auto'
    video.playsInline = true
    video.src = url
  })
}

/** 后端探测的结果更全（帧率、音轨），页面读到的更可信（时长）；以后者为准补前者的缺 */
function mergeInfo(probed: MediaInfo | null, played: Partial<MediaInfo>): MediaInfo {
  return {
    duration: played.duration && Number.isFinite(played.duration) ? played.duration : probed?.duration ?? 0,
    width: played.width || probed?.width || 0,
    height: played.height || probed?.height || 0,
    frameRate: probed?.frameRate ?? null,
    // 页面判断不了有没有音轨，只能信后端；没装 ffmpeg 时按「有」处理，让用户自己决定删不删
    hasAudio: probed?.hasAudio ?? true,
    size: probed?.size ?? 0,
  }
}

/** 恢复工程：确认读取原视频，打开它，再用存下来的片段覆盖初始工程 */
export async function restoreSaved(saved: SavedProject): Promise<{ media: LoadedMedia; project: Project } | null> {
  const file = await host.confirmPath(saved.path)
  if (!file) return null
  const media = await openMedia({ file })
  // 时长对不上说明文件被换过或重新编码过，存下来的片段位置就不可信了
  if (Math.abs(media.info.duration - saved.duration) > Math.max(0.5, saved.duration * 0.02)) {
    await backend.close()
    throw new Error(`「${saved.name}」和上次编辑时不一样了（时长从 ${saved.duration.toFixed(1)} 秒变成 ${media.info.duration.toFixed(1)} 秒），请重新导入`)
  }
  return {
    media,
    project: {
      name: saved.name,
      duration: media.info.duration,
      video: saved.video,
      audio: media.info.hasAudio ? saved.audio : [],
    },
  }
}
