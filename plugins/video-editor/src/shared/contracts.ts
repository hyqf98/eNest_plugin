/**
 * 页面与后台共用的契约：方法名与数据类型。
 *
 * 页面只持有 mediaId（后台签发的不透明编号）和宿主的文件句柄，不接触绝对路径。
 * 时间一律用秒（浮点），字节偏移和长度用整数。
 */

export const METHODS = {
  systemHello: 'system.hello',
  /** 素材 */
  mediaOpen: 'media.open',
  mediaInfo: 'media.info',
  mediaThumbs: 'media.thumbs',
  mediaWaveform: 'media.waveform',
  mediaUrl: 'media.url',
  mediaClose: 'media.close',
  /** 导出 */
  exportStart: 'export.start',
  exportCancel: 'export.cancel',
  exportOpen: 'export.open',
  exportWrite: 'export.write',
  exportFinish: 'export.finish',
  exportAbort: 'export.abort',
} as const

export type ExportFormat = 'mp4' | 'mp3'
export type ExportQuality = 'low' | 'medium' | 'high'
/** 分辨率：keep 跟随原视频，其余按短边命名 */
export type ExportResolution = 'keep' | '1080' | '720'

/**
 * 页面持有的一个本地文件：宿主签发的只读句柄，加用于展示的信息。
 * 句柄只在当前运行实例内有效，不跨重启保存；displayPath 只是展示用，不构成授权。
 */
export interface SourceFile {
  handleId: string
  name: string
  size: number
  displayPath: string
}

export interface ExportSettings {
  format: ExportFormat
  quality: ExportQuality
  resolution: ExportResolution
  /** 目标帧率；省略表示跟随原视频 */
  frameRate?: number
  /** 为 true 时导出的视频不带音轨 */
  mute: boolean
}

export type ClipKind = 'video' | 'audio'

/**
 * 一个片段。sourceStart/sourceEnd 是它取自原视频的时间区间，
 * timelineStart 是它在成片时间轴上的起点。两者相等表示片段还在原位。
 */
export interface Clip {
  id: string
  kind: ClipKind
  sourceStart: number
  sourceEnd: number
  timelineStart: number
}

export interface Project {
  /** 原视频的名称，仅用于展示 */
  name: string
  duration: number
  video: Clip[]
  audio: Clip[]
}

export interface MediaInfo {
  duration: number
  width: number
  height: number
  /** 每秒帧数；探测不到时为 null */
  frameRate: number | null
  /** 是否带音轨 */
  hasAudio: boolean
  /** 文件大小，字节 */
  size: number
}

/** media.open 的返回：素材编号、预览地址、元信息 */
export interface OpenedMedia {
  mediaId: string
  info: MediaInfo | null
  /** 回环服务地址；空字符串表示服务还没起来 */
  origin: string
  videoUrl: string | null
  waveformUrl: string | null
}

/** media.thumbs 的返回：缩略图按需生成，页面在地址前缀后面拼上秒数 */
export interface ThumbSource {
  template: string
  /** 每格宽度（像素） */
  width: number
}

export interface ExportPlanSegment {
  sourceStart: number
  sourceEnd: number
  timelineStart: number
}

/** 交给后台的导出计划：两条轨各自的片段列表，以及是否允许直接复制原始画面数据 */
export interface ExportJob {
  mediaId: string
  /** 宿主签发的保存位置句柄；后台用它换出写入路径 */
  saveHandleId: string
  settings: ExportSettings
  video: ExportPlanSegment[]
  audio: ExportPlanSegment[]
  /** 两条轨都没挪过位置时可快速复制 */
  canStreamCopy: boolean
}

export interface ExportProgress {
  /** 0 到 1 */
  ratio: number
  stage: 'prepare' | 'copy' | 'encode' | 'finalize'
}

export interface ExportResult {
  ok: true
  /** 写出的字节数 */
  bytes: number
  /** 实际使用的引擎 */
  engine: 'ffmpeg' | 'web'
}

export interface ExportCancelled {
  ok: false
  cancelled: true
}

export interface SystemStatus {
  ffmpeg: boolean
  /** ffprobe 与 ffmpeg 一起出现；单独缺失时按没有处理 */
  ffprobe: boolean
  platform: string
}

export const VIDEO_EXTENSIONS = new Set([
  'mp4', 'm4v', 'mov', 'webm', 'ogv',
])

export const ACCEPT_VIDEO = [...VIDEO_EXTENSIONS].map(ext => `.${ext}`).join(',')
