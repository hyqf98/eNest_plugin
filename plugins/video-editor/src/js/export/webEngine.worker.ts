/**
 * 内置导出引擎（网页线程）：没有 ffmpeg 时用它导出。
 *
 * 做法：从回环地址读原视频，按导出计划把每个片段的采样解出来，
 * 改写成它们在成片时间轴上的位置，喂给同一个输出。
 * 两条轨各自独立处理，所以声音和画面删的不是同一段、片段被挪过位置都能导出。
 *
 * 和主线程的协议：
 *   主线程 → 这里：{ type: 'start', job } | { type: 'cancel' } | { type: 'ack' }
 *   这里 → 主线程：{ type: 'chunk', position, bytes } | { type: 'progress', ratio } | { type: 'done' } | { type: 'error', message }
 * 每发一块都等主线程回 ack，主线程落盘完成后才继续，内存里最多只有一块在途。
 */

/// <reference lib="webworker" />
import {
  ALL_FORMATS, AudioSampleSink, AudioSampleSource, Input, Mp3OutputFormat, Mp4OutputFormat, Output, Quality,
  StreamTarget, UrlSource, VideoSample, VideoSampleSink, VideoSampleSource, canEncodeAudio, canEncodeVideo,
  type StreamTargetChunk,
} from 'mediabunny'
import type { ExportPlanSegment, ExportSettings } from '../../shared/contracts'

export interface WebExportJob {
  url: string
  settings: ExportSettings
  video: ExportPlanSegment[]
  audio: ExportPlanSegment[]
  width: number
  height: number
}

type Incoming = { type: 'start'; job: WebExportJob } | { type: 'cancel' } | { type: 'ack' }

const scope = self as unknown as DedicatedWorkerGlobalScope
const post = (message: Record<string, unknown>, transfer?: Transferable[]) => scope.postMessage(message, transfer ?? [])

let cancelled = false
/** 等主线程回 ack */
let ackWaiter: (() => void) | null = null

scope.onmessage = (event: MessageEvent<Incoming>) => {
  const message = event.data
  if (message.type === 'ack') { ackWaiter?.(); ackWaiter = null }
  if (message.type === 'cancel') cancelled = true
  if (message.type === 'start') {
    cancelled = false
    void run(message.job).catch(error => {
      post({ type: 'error', message: error instanceof Error ? error.message : String(error) })
    })
  }
}

const checkCancelled = () => { if (cancelled) throw new Error('已取消') }

export async function run(job: WebExportJob): Promise<void> {
  const audioOnly = job.settings.format === 'mp3'
  const input = new Input({ formats: ALL_FORMATS, source: new UrlSource(job.url) })
  try {
    if (audioOnly) {
      if (!(await canEncodeAudio('mp3'))) throw new Error('这台机器的浏览器不支持编码 MP3')
      await exportAudio(job, input)
    } else {
      if (!(await canEncodeVideo('avc', { width: job.width, height: job.height }))) throw new Error('这台机器的浏览器不支持编码 H.264 视频，只能导出 MP3')
      await exportVideo(job, input)
    }
  } finally {
    input.dispose()
  }
}

/** 成片总长：两条轨里最后一个片段的结尾 */
const totalOf = (video: ExportPlanSegment[], audio: ExportPlanSegment[]): number => Math.max(0,
  ...video.map(segment => segment.timelineStart + segment.sourceEnd - segment.sourceStart),
  ...audio.map(segment => segment.timelineStart + segment.sourceEnd - segment.sourceStart))

/**
 * 导出计划里的 timelineStart 本来就是紧凑排列后的成片位置，直接用它。
 * 这里只是把一段的「来源区间」和「成片起点」配成对，方便循环里用。
 */
const piecesOf = (segments: ExportPlanSegment[]) => segments.map(segment => ({
  from: segment.sourceStart, to: segment.sourceEnd, at: segment.timelineStart,
}))

/**
 * 建一个带背压的输出目标：每写一块就等主线程确认。
 * MP4 封装会回头改文件头，所以每块都带它在文件里的字节偏移。
 */
function reportingTarget(): { target: StreamTarget } {
  const writable = new WritableStream<StreamTargetChunk>({
    async write(chunk) {
      checkCancelled()
      const bytes = chunk.data.slice().buffer
      await new Promise<void>(resolve => {
        ackWaiter = resolve
        post({ type: 'chunk', position: chunk.position, bytes }, [bytes])
      })
    },
  })
  return { target: new StreamTarget(writable, { chunked: true, chunkSize: 1 << 20 }) }
}

/** 导出 MP4：画面和声音各自按计划取采样，改时间戳后写进同一个输出 */
async function exportVideo(job: WebExportJob, input: Input): Promise<void> {
  const { settings } = job
  const total = totalOf(job.video, job.audio)
  const videoTrack = await input.getPrimaryVideoTrack()
  if (!videoTrack) throw new Error('这个视频里没有画面')
  const audioTrack = await input.getPrimaryAudioTrack()
  const withAudio = !settings.mute && audioTrack !== null

  const { target } = reportingTarget()
  // 不指定 fastStart：库会按目标类型自动选。用 StreamTarget 时它选「预留」，数据边编码边写，
  // 元数据最后回头填进开头预留的位置，大文件也不会把整片攒在内存里
  const output = new Output({ format: new Mp4OutputFormat(), target })
  const quality = new Quality(settings.quality)
  // 按短边缩放，宽跟着比例走；宽高取偶数（H.264 的要求）
  const edge = settings.resolution === 'keep' ? 0 : Number(settings.resolution)
  const scale = edge ? Math.min(edge / job.width, edge / job.height, 1) : 1
  const width = Math.max(2, Math.round(job.width * scale / 2) * 2)
  const height = Math.max(2, Math.round(job.height * scale / 2) * 2)
  const frameRate = settings.frameRate || 30
  const frameDuration = 1 / frameRate
  const videoSource = new VideoSampleSource({
    codec: 'avc', quality, keyFrameInterval: 5,
    transform: { width, height, frameRate },
  })
  output.addVideoTrack(videoSource)
  const audioSource = withAudio ? new AudioSampleSource({ codec: 'aac', quality: new Quality(settings.quality) }) : null
  if (audioSource) output.addAudioTrack(audioSource)
  await output.start()

  const videoSink = new VideoSampleSink(videoTrack)
  const audioSink = withAudio && audioTrack ? new AudioSampleSink(audioTrack) : null
  const totalSeconds = job.video.reduce((sum, piece) => sum + piece.sourceEnd - piece.sourceStart, 0)
    + job.audio.reduce((sum, piece) => sum + piece.sourceEnd - piece.sourceStart, 0)
  let finished = 0
  const report = () => post({ type: 'progress', ratio: Math.min(0.98, finished / Math.max(totalSeconds, 0.001)) })

  // 画面。片段之间的空隙和结尾用上一段最后一帧定格。
  // 换时间戳的办法：采样本身不能当资源复用，但它的 VideoFrame 可以；
  // new VideoSample(frame, init) 是对帧的近乎零开销的包装，init 里给的时间戳会覆盖原值。
  let lastFrame: VideoFrame | null = null
  let covered = 0
  const fillTo = async (time: number) => {
    if (!lastFrame) return
    while (covered < time - 0.001) {
      await videoSource.add(new VideoSample(lastFrame, { timestamp: covered, duration: frameDuration }))
      covered += frameDuration
    }
  }
  for (const piece of piecesOf(job.video)) {
    for await (const sample of videoSink.samples(piece.from, piece.to)) {
      checkCancelled()
      const at = piece.at + (sample.timestamp - piece.from)
      if (at < covered - 0.001) continue
      await fillTo(at)
      // toVideoFrame 返回的帧要单独关闭；留给下一轮当定格用，换掉时关旧的
      const frame = sample.toVideoFrame()
      await videoSource.add(new VideoSample(frame, { timestamp: at, duration: sample.duration }))
      lastFrame?.close()
      lastFrame = frame
      covered = at + sample.duration
    }
    finished += piece.to - piece.from
    report()
  }
  await fillTo(total)
  lastFrame?.close()

  // 声音。空隙处不写采样，成片里就是静音
  if (audioSink && audioSource) {
    for (const piece of piecesOf(job.audio)) {
      for await (const sample of audioSink.samples(piece.from, piece.to)) {
        checkCancelled()
        sample.setTimestamp(piece.at + (sample.timestamp - piece.from))
        await audioSource.add(sample)
      }
      finished += piece.to - piece.from
      report()
    }
  }

  // 数据是异步编码的，finalize 会等所有采样写完
  await output.finalize()
  post({ type: 'progress', ratio: 1 })
  post({ type: 'done' })
}

/** 导出 MP3：只取声音 */
async function exportAudio(job: WebExportJob, input: Input): Promise<void> {
  const audioTrack = await input.getPrimaryAudioTrack()
  if (!audioTrack) throw new Error('这个视频里没有声音')
  const { target } = reportingTarget()
  const output = new Output({ format: new Mp3OutputFormat(), target })
  const source = new AudioSampleSource({ codec: 'mp3', quality: new Quality(job.settings.quality) })
  output.addAudioTrack(source)
  await output.start()
  const sink = new AudioSampleSink(audioTrack)
  const totalSeconds = job.audio.reduce((sum, piece) => sum + piece.sourceEnd - piece.sourceStart, 0)
  let finished = 0
  for (const piece of piecesOf(job.audio)) {
    for await (const sample of sink.samples(piece.from, piece.to)) {
      checkCancelled()
      sample.setTimestamp(piece.at + (sample.timestamp - piece.from))
      await source.add(sample)
    }
    finished += piece.to - piece.from
    post({ type: 'progress', ratio: Math.min(0.98, finished / Math.max(totalSeconds, 0.001)) })
  }
  await output.finalize()
  post({ type: 'progress', ratio: 1 })
  post({ type: 'done' })
}
