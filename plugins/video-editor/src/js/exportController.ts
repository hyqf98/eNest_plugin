/**
 * 导出流程编排：选保存位置，按有没有 ffmpeg 走两条路，维护进度和取消。
 *
 * - ffmpeg 路径：把保存句柄交给后台，后台跑 ffmpeg，进度经 backend.event 推回来。
 * - 内置路径：线程里用 mediabunny 编码，产出的分块经后台按偏移写进保存位置。
 *
 * 两条路共用同一个保存位置句柄，保存框只弹一次。
 */

import type { ExportPlanSegment, ExportSettings } from '../shared/contracts'
import { backend, host, onExportProgress } from './api'

export interface ExportRequest {
  mediaId: string
  videoUrl: string
  settings: ExportSettings
  video: ExportPlanSegment[]
  audio: ExportPlanSegment[]
  canStreamCopy: boolean
  width: number
  height: number
  useFfmpeg: boolean
}

export type ExportOutcome =
  | { ok: true; bytes: number; engine: 'ffmpeg' | 'web' }
  | { ok: false; cancelled: true }
  | { ok: false; cancelled: false; message: string }

export interface ExportHooks {
  onProgress: (ratio: number) => void
  onStage: (text: string) => void
  onCommit: () => void
}

export interface WebEncoders {
  /** 能否编码 H.264 画面；内置路径导出 MP4 需要它 */
  video: boolean
  /** 能否编码 AAC 声音；内置路径导出带声音的 MP4 需要它 */
  aac: boolean
  /** 能否编码 MP3；内置路径导出 MP3 需要它。浏览器普遍编不了 */
  mp3: boolean
}

/** 这台机器的浏览器能编码哪些格式；直接问浏览器的编码接口，查不了一律当作不支持 */
export async function probeWebEncoders(width: number, height: number): Promise<WebEncoders> {
  const none: WebEncoders = { video: false, aac: false, mp3: false }
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') return none
  const supported = (query: Promise<{ supported?: boolean }>) => query.then(result => result.supported === true, () => false)
  const [video, aac, mp3] = await Promise.all([
    supported(VideoEncoder.isConfigSupported({ codec: 'avc1.42001f', width, height, framerate: 30, bitrateMode: 'variable' })),
    supported(AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 })),
    supported(AudioEncoder.isConfigSupported({ codec: 'mp3', sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 })),
  ])
  return { video, aac, mp3 }
}

/** 一次导出的句柄：等待结果、取消 */
export interface RunningExport {
  done: Promise<ExportOutcome>
  cancel: () => void
}

export function startExport(request: ExportRequest, saveHandleId: string, hooks: ExportHooks): RunningExport {
  return request.useFfmpeg ? runFfmpeg(request, saveHandleId, hooks) : runWeb(request, saveHandleId, hooks)
}

function failureOf(error: unknown, cancelRequested: boolean): ExportOutcome {
  const message = error instanceof Error ? error.message : String(error)
  return cancelRequested || message.includes('已取消')
    ? { ok: false, cancelled: true }
    : { ok: false, cancelled: false, message }
}

function runFfmpeg(request: ExportRequest, saveHandleId: string, hooks: ExportHooks): RunningExport {
  let cancelRequested = false
  let committing = false
  const offProgress = onExportProgress((ratio, stage) => {
    if (stage === 'finalize') {
      committing = true
      hooks.onCommit()
    }
    hooks.onProgress(ratio)
  })
  const done = (async (): Promise<ExportOutcome> => {
    try {
      hooks.onStage(request.canStreamCopy ? '正在导出…' : '正在编码…')
      const result = await backend.exportStart({
        mediaId: request.mediaId,
        saveHandleId,
        settings: request.settings,
        video: request.video,
        audio: request.audio,
        canStreamCopy: request.canStreamCopy,
      })
      return result.ok ? { ok: true, bytes: result.bytes, engine: 'ffmpeg' } : { ok: false, cancelled: true }
    } catch (error) {
      return failureOf(error, cancelRequested)
    } finally {
      offProgress()
    }
  })()
  return {
    done,
    cancel: () => {
      if (committing || cancelRequested) return
      cancelRequested = true
      void backend.exportCancel().catch(() => undefined)
    },
  }
}

/**
 * 内置路径。线程每发来一块，就交给后台写盘，写完回一个 ack 让线程继续。
 */
function runWeb(request: ExportRequest, saveHandleId: string, hooks: ExportHooks): RunningExport {
  let worker: Worker
  try {
    worker = new Worker(new URL('./export/webEngine.worker.ts', import.meta.url), { type: 'module' })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { done: Promise.resolve({ ok: false, cancelled: false, message: `无法启动导出线程：${message}` }), cancel: () => undefined }
  }

  let cancelRequested = false
  let settled = false
  let committing = false
  let settle: (outcome: ExportOutcome) => void = () => undefined
  const done = new Promise<ExportOutcome>(resolve => { settle = resolve })
  hooks.onStage('正在用内置引擎编码…')
  // 打开、写入和取消串行执行。等待保存位置时点取消，也要等句柄打开后再放弃。
  let opened = false
  let chain = backend.exportOpen(saveHandleId).then(() => { opened = true })
  const finish = async (outcome: ExportOutcome) => {
    if (settled) return
    settled = true
    worker.terminate()
    if (!outcome.ok && opened) await backend.exportAbort().catch(() => undefined)
    settle(outcome)
  }
  const enqueue = (step: () => void | Promise<void>) => {
    chain = chain.then(() => {
      if (settled || cancelRequested) return
      return step()
    }).catch(error => finish(failureOf(error, cancelRequested)))
  }

  worker.onerror = event => enqueue(() => finish({ ok: false, cancelled: false, message: event.message || '导出线程异常退出' }))

  // 分块按到达顺序排队写盘并回 ack，保证偏移写入不乱序；一旦失败就不再接后续分块
  worker.onmessage = event => {
    if (settled || cancelRequested) return
    const message = event.data as { type: string; position?: number; bytes?: ArrayBuffer; ratio?: number; message?: string }
    if (message.type === 'chunk' && typeof message.position === 'number' && message.bytes) {
      const position = message.position
      const bytes = new Uint8Array(message.bytes)
      enqueue(async () => {
        await backend.exportWrite(position, bytes)
        if (!cancelRequested) worker.postMessage({ type: 'ack' })
      })
      return
    }
    if (message.type === 'progress' && typeof message.ratio === 'number') { hooks.onProgress(message.ratio); return }
    if (message.type === 'done') {
      enqueue(async () => {
        committing = true
        hooks.onCommit()
        await finish({ ok: true, bytes: await backend.exportFinish(), engine: 'web' })
      })
      return
    }
    if (message.type === 'error') {
      enqueue(() => finish({ ok: false, cancelled: false, message: message.message || '导出失败' }))
    }
  }

  enqueue(() => worker.postMessage({
    type: 'start',
    job: { url: request.videoUrl, settings: request.settings, video: request.video, audio: request.audio, width: request.width, height: request.height },
  }))

  return {
    done,
    cancel: () => {
      if (settled || committing || cancelRequested) return
      cancelRequested = true
      worker.postMessage({ type: 'cancel' })
      chain = chain.then(() => finish({ ok: false, cancelled: true }))
    },
  }
}

/** 弹保存框选位置；取消返回 null */
export async function chooseDestination(settings: ExportSettings, name: string): Promise<{ handleId: string } | null> {
  const base = name.replace(/\.[^.]+$/, '') || '视频'
  return host.pickSave(`${base}-剪辑.${settings.format === 'mp3' ? 'mp3' : 'mp4'}`)
}
