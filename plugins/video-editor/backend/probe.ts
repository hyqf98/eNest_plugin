/**
 * ffprobe：读视频时长、分辨率、帧率、是否有音轨。
 * 没装 ffmpeg 时页面会自己从 <video> 元素读基础信息，这里的探测只在 ffmpeg 可用时使用。
 */

export interface ProbeInfo {
  duration: number
  width: number
  height: number
  /** 帧率（每秒帧数）；可变帧率或读不到时为 null */
  frameRate: number | null
  hasAudio: boolean
  size: number
  /** 视频轨是否为恒定帧率；可变帧率的视频不能走快速复制 */
  constantFrameRate: boolean
}

interface ProbeStream {
  codec_type?: string
  width?: number
  height?: number
  r_frame_rate?: string
  avg_frame_rate?: string
  duration?: string
}

interface ProbeFormat {
  duration?: string
  size?: string
}

/** "30/1" → 30；"0/0" 或解析不了 → null */
export function parseRate(value: string | undefined): number | null {
  if (!value) return null
  const [numerator, denominator] = value.split('/').map(Number)
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0 || numerator <= 0) return null
  return numerator / denominator
}

/**
 * 用 ffprobe 读元信息。
 * 用 node:child_process 直接取 stdout（run() 只关心退出码），失败时抛错由调用方决定是否降级。
 */
export async function probe(path: string, signal?: AbortSignal): Promise<ProbeInfo> {
  const { execFile } = await import('node:child_process')
  const stdout = await new Promise<string>((resolve, reject) => {
    execFile('ffprobe', [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path,
    ], { maxBuffer: 4 << 20, windowsHide: true, signal }, (error, output) => {
      if (error) reject(new Error(error.name === 'AbortError' ? '已取消' : '无法读取视频信息'))
      else resolve(String(output))
    })
  })
  let parsed: { streams?: ProbeStream[]; format?: ProbeFormat }
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new Error('视频信息格式无法识别')
  }
  const video = parsed.streams?.find(stream => stream.codec_type === 'video')
  const audio = parsed.streams?.some(stream => stream.codec_type === 'audio')
  if (!video?.width || !video?.height) throw new Error('这个文件里没有可用的画面')

  const rates = new Set([video.r_frame_rate, video.avg_frame_rate].filter(Boolean))
  // 两个帧率估计值一致（或只有其中一个）时认为是恒定帧率
  const constantFrameRate = rates.size <= 1
  return {
    duration: Number(parsed.format?.duration ?? video.duration) || 0,
    width: video.width,
    height: video.height,
    frameRate: constantFrameRate ? parseRate(video.r_frame_rate) : null,
    hasAudio: Boolean(audio),
    size: Number(parsed.format?.size) || 0,
    constantFrameRate,
  }
}
