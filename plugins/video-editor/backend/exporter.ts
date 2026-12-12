/**
 * 导出引擎（ffmpeg 路径）：按导出计划生成成片。
 *
 * 两条路：
 * - 快速复制：每段单独 -c copy 切出（加 -frames:v 卡准帧数），用 setts 把音频开头的预滚动
 *   时间戳抬成非负，再用 concat 分离器无损拼接。不重新编码，几秒完成，画质不损。
 * - 重新编码：片段被挪过位置、两条轨删的不是同一段、或改了分辨率帧率时，用滤镜拼出成片再编码。
 *
 * 快速复制只在恒定帧率时使用：-frames:v 需要按帧率把秒数换算成帧数。
 */

import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { run, type ProgressListener } from './ffmpeg.ts'
import type { ExportPlanSegment, ExportSettings } from '../src/shared/contracts.ts'
import { exportTracks } from '../src/shared/exportTracks.ts'

export interface ExportInput {
  /** 原视频的绝对路径 */
  source: string
  /** 成片要写到的绝对路径 */
  target: string
  settings: ExportSettings
  video: ExportPlanSegment[]
  audio: ExportPlanSegment[]
  canStreamCopy: boolean
  /** 原视频帧率；可变帧率时为 null */
  frameRate: number | null
  /** 原视频分辨率 */
  width: number
  height: number
  /** 临时文件放这里；导出结束或失败后由调用方清理 */
  workDir: string
}

export interface ExportContext {
  signal: AbortSignal
  onProgress: (ratio: number) => void
  hasEncoder: (name: string) => Promise<boolean>
}

/** 画质三档对应的恒定质量系数（数值越小画质越好、文件越大） */
const VIDEO_CRF: Record<ExportSettings['quality'], number> = { low: 28, medium: 21, high: 17 }
const AUDIO_KBPS: Record<ExportSettings['quality'], number> = { low: 96, medium: 160, high: 256 }
const MP3_QUALITY: Record<ExportSettings['quality'], number> = { low: 6, medium: 4, high: 2 }
/** 编码预设：veryfast 在速度和压缩率之间比较均衡 */
const PRESET = 'veryfast'
/** 输出分辨率按短边命名；keep 跟随原视频 */
const SHORT_EDGE: Record<Exclude<ExportSettings['resolution'], 'keep'>, number> = { '1080': 1080, '720': 720 }
/** AAC 每个音频包的时长（秒），1024 个采样点除以 48000 */
const AAC_PACKET_SECONDS = 1024 / 48000

const fmt = (seconds: number): string => Math.max(0, seconds).toFixed(6)
const listArg = (piece: string): string => `file '${piece.replaceAll("'", "'\\''")}'`

/** 取一个短命令的输出；失败或取消时抛 FfmpegError 风格的错误 */
function capture(command: string, args: string[], signal: AbortSignal): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    execFile(command, args, { maxBuffer: 8 << 20, windowsHide: true, signal }, (error, output) => {
      if (error) reject(new Error(error.name === 'AbortError' ? '已取消' : '读取媒体信息失败'))
      else resolve(String(output))
    })
  })
}

/**
 * 读出一个片段音频轨开头「时间戳为负」的部分有多长，返回抬平它所需的偏移量（秒）。
 * 音频从 0 或正数开始、或没有音轨时返回 0。
 */
export async function audioPreroll(piece: string, signal: AbortSignal): Promise<number> {
  let stdout: string
  try {
    stdout = await capture('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', piece], signal)
  } catch (error) {
    if ((error as Error).message === '已取消') throw error
    return 0
  }
  let lead = 0
  for (const line of stdout.split('\n')) {
    const value = Number(line.trim().split(',')[0])
    if (!Number.isFinite(value)) continue
    if (value >= 0) break
    lead = Math.max(lead, -value)
  }
  // 多抬一个包，保证最后一个负时间戳包也落到 0 之后，和后面正时间戳的包间隔均匀
  return lead > 0 ? lead + AAC_PACKET_SECONDS : 0
}

/** 音频流的时间基（每秒多少个 tick），用来把秒换算成 setts 表达式里的偏移量 */
async function audioTimeBase(piece: string, signal: AbortSignal): Promise<number> {
  try {
    const stdout = await capture('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=time_base', '-of', 'csv=p=0', piece], signal)
    const [numerator, denominator] = stdout.trim().split('/').map(Number)
    // time_base 写作 "1/48000"，表示每个 tick 是 1/48000 秒
    const rate = numerator > 0 ? denominator / numerator : 0
    return rate > 0 ? rate : 48000
  } catch (error) {
    if ((error as Error).message === '已取消') throw error
    return 48000
  }
}

/** 无损切入只能从关键帧起步，否则会把切口前的画面和声音带回成片。 */
async function startsOnKeyframes(input: ExportInput, signal: AbortSignal): Promise<boolean> {
  for (const { sourceStart } of input.video) {
    if (sourceStart === 0) continue
    try {
      const packet = await capture('ffprobe', [
        '-v', 'error', '-select_streams', 'v:0', '-read_intervals', `${fmt(sourceStart)}%+#1`,
        '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', input.source,
      ], signal)
      const [time, flags] = packet.trim().split(',')
      if (!flags?.includes('K') || !(Math.abs(Number(time) - sourceStart) < 0.0001)) return false
    } catch (error) {
      if (signal.aborted) throw error
      return false
    }
  }
  return true
}

/**
 * 快速复制：每段切出独立文件再拼接。只在两条轨区间完全一致时调用。
 * 返回写入的字节数。
 */
async function streamCopy(input: ExportInput, context: ExportContext): Promise<number> {
  const { source, target, video, workDir, frameRate } = input
  const { signal, onProgress } = context
  const rate = frameRate ?? 30
  const withAudio = input.audio.length > 0
  const pieces: string[] = []

  for (const [index, segment] of video.entries()) {
    onProgress(0.03 + 0.55 * (index / video.length))
    const piece = join(workDir, `piece${index}.mp4`)
    const frames = Math.max(1, Math.round((segment.sourceEnd - segment.sourceStart) * rate))
    await run('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-ss', fmt(segment.sourceStart), '-to', fmt(segment.sourceEnd), '-i', source,
      '-map', '0:v:0', ...(withAudio ? ['-map', '0:a:0'] : ['-an']), '-c', 'copy', '-frames:v', String(frames), piece,
    ], { signal })
    pieces.push(piece)
  }

  // 每段音频开头有 AAC 预滚动包，时间戳为负；直接拼接会让它们挤在一起变成杂音。
  // 这里按音频流的时间基把偏移量换算成 tick 数，只平移音频，画面不动。
  for (const [index, piece] of pieces.entries()) {
    if (!withAudio) break
    const lead = await audioPreroll(piece, signal)
    if (lead <= 0) continue
    const ticks = Math.round(lead * await audioTimeBase(piece, signal))
    const shifted = join(workDir, `shift${index}.mp4`)
    await run('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', piece,
      '-map', '0', '-c', 'copy', '-bsf:a', `setts=ts=TS+${ticks}`, shifted,
    ], { signal })
    pieces[index] = shifted
    await fs.rm(piece, { force: true })
  }

  onProgress(0.62)
  if (pieces.length === 1) {
    // 只有一段时直接落到目标，不需要拼接
    await fs.copyFile(pieces[0], target)
  } else {
    const list = join(workDir, 'list.txt')
    await fs.writeFile(list, pieces.map(listArg).join('\n') + '\n')
    await run('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', '-f', 'mp4', target,
    ], { signal })
  }
  onProgress(0.98)
  return (await fs.stat(target)).size
}

/**
 * 重新编码：用滤镜把两条轨各自拼成一路，再合成成片。
 *
 * 视频轨：每段 trim 出来，结尾用末帧定格填满到下一段的空隙，然后首尾相接；
 * 开头的空隙垫黑场。音频轨：每段 atrim 出来用 adelay 挪到时间轴位置，再叠成一路，
 * 空隙和结尾都是静音。
 *
 * 实测确定的顺序规则（改动前先用样例视频验证）：
 * - 视频必须是 trim → tpad → setpts。tpad 放在 setpts 后面补不进帧；往前补会让真实内容带着原始时间戳。
 * - 音频的 apad 用来把声音补静音到成片结束，否则音轨比画面短。
 */
async function reencode(input: ExportInput, context: ExportContext, total: number): Promise<number> {
  const { source, target, settings, video, audio, frameRate } = input
  const { signal, onProgress, hasEncoder } = context
  const audioOnly = settings.format === 'mp3'
  const filters: string[] = []
  const maps: string[] = []
  const args: string[] = ['-hide_banner', '-loglevel', 'error', '-y', '-i', source]

  if (!audioOnly && video.length) {
    const scale = settings.resolution === 'keep' ? '' : `,scale=-2:${SHORT_EDGE[settings.resolution]}`
    const fps = settings.frameRate ? `,fps=${settings.frameRate}` : ''
    // 空隙一律「往后补」：每段结尾用末帧定格填满它到下一段起点的空隙，再首尾相接。
    // 顺序必须是 trim → tpad → setpts。往前补（start_duration）会让真实内容带着原始时间戳，拼完时长错乱。
    const parts = video.map((segment, index) => {
      const end = segment.timelineStart + segment.sourceEnd - segment.sourceStart
      const next = video[index + 1]
      const gap = next ? Math.max(0, next.timelineStart - end) : 0
      const pad = gap > 0 ? `,tpad=stop_mode=clone:stop_duration=${fmt(gap)}` : ''
      return `[0:v]trim=start=${fmt(segment.sourceStart)}:end=${fmt(segment.sourceEnd)}${pad},setpts=PTS-STARTPTS${scale}${fps},format=yuv420p[v${index}]`
    })
    filters.push(...parts)
    const chain = video.map((_, index) => `[v${index}]`)
    // 开头有空隙时在最前面垫黑场
    const lead = video[0].timelineStart
    if (lead > 0) {
      const size = settings.resolution === 'keep'
        ? `${input.width}x${input.height}`
        : `${Math.round(SHORT_EDGE[settings.resolution] * input.width / input.height)}x${SHORT_EDGE[settings.resolution]}`
      filters.push(`color=c=black:s=${size}:r=${settings.frameRate || frameRate || 30}:d=${fmt(lead)},format=yuv420p[vbase]`)
      chain.unshift('[vbase]')
    }
    if (chain.length === 1) maps.push(chain[0])
    else {
      filters.push(`${chain.join('')}concat=n=${chain.length}:v=1:a=0[vout]`)
      maps.push('[vout]')
    }
  }

  if (audio.length) {
    // adelay 用 all=1 对所有声道生效，不必知道原视频有几个声道
    const parts = audio.map((segment, index) => {
      const delayMs = Math.max(0, Math.round(segment.timelineStart * 1000))
      return `[0:a]atrim=start=${fmt(segment.sourceStart)}:end=${fmt(segment.sourceEnd)},asetpts=PTS-STARTPTS,aresample=async=1${delayMs ? `,adelay=delays=${delayMs}:all=1` : ''}[a${index}]`
    })
    filters.push(...parts)
    // 多段时叠成一路（它们在时间轴上不重叠，叠加只是合到同一条流）；apad 把结尾补静音到成片结束
    const inputs = audio.map((_, index) => `[a${index}]`)
    const mixed = audio.length > 1 ? `${inputs.join('')}amix=inputs=${audio.length}:duration=longest:normalize=0,` : inputs[0]
    filters.push(`${mixed}apad=whole_dur=${fmt(total)}[aout]`)
    maps.push('[aout]')
  }

  args.push('-filter_complex', filters.join(';'))
  for (const map of maps) args.push('-map', map)

  if (audioOnly) {
    if (!(await hasEncoder('libmp3lame'))) throw new Error('本机 ffmpeg 不带 MP3 编码器，请换一个 ffmpeg 版本，或导出 MP4')
    args.push('-c:a', 'libmp3lame', '-q:a', String(MP3_QUALITY[settings.quality]))
  } else {
    if (!(await hasEncoder('libx264'))) throw new Error('本机 ffmpeg 不带 H.264 编码器，请换一个 ffmpeg 版本')
    args.push('-c:v', 'libx264', '-crf', String(VIDEO_CRF[settings.quality]), '-preset', PRESET, '-pix_fmt', 'yuv420p')
    if (settings.frameRate || frameRate) args.push('-r', String(settings.frameRate || frameRate))
    if (maps.some(map => map.startsWith('[a'))) args.push('-c:a', 'aac', '-b:a', `${AUDIO_KBPS[settings.quality]}k`)
    else args.push('-an')
  }
  if (!audioOnly) args.push('-movflags', '+faststart')
  args.push('-t', fmt(total), '-f', settings.format)

  // 进度：ffmpeg 报告的是输出时间轴上已处理到的秒数
  const onOut: ProgressListener = out => onProgress(0.03 + 0.95 * Math.min(1, out / Math.max(total, 0.001)))
  await run('ffmpeg', [...args, '-progress', 'pipe:1', '-nostats', target], { signal, onProgress: onOut })
  return (await fs.stat(target)).size
}

/** 导出入口：决定走哪条路，返回写入的字节数 */
export async function exportWithFfmpeg(input: ExportInput, context: ExportContext): Promise<number> {
  const { settings, canStreamCopy } = input
  const { video, audio, duration } = exportTracks(input, settings)
  if (!duration) throw new Error(settings.format === 'mp3' ? '没有可导出的声音' : '没有可导出的画面')
  const selected = { ...input, video, audio }
  const copyable = canStreamCopy && input.frameRate !== null && settings.format === 'mp4'
    && settings.resolution === 'keep' && !settings.frameRate
  if (copyable && await startsOnKeyframes(selected, context.signal)) return streamCopy(selected, context)
  return reencode(selected, context, duration)
}
