/**
 * 后端入口（utilityProcess）。消息循环、初始化与关闭流程在这里；
 * 各业务方法在 dispatch 里按契约的方法名分发。
 *
 * 约定：
 * - 导出请求要跑完整部视频，超时由页面设得很长（最长 24 小时）；探测、波形等短请求用默认 30 秒。
 * - 关闭只有约 900ms：onShutdown 里只取消导出、停回环服务、删缓存。
 * - 路径与句柄不进日志、错误消息与事件。
 */

import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  beginShutdown, currentScope, initializeRuntime, installSignalHandlers, isClosing, onShutdown, parentPort,
  receiveHostResponse, resolveFileHandle, trackProcess, untrackProcess,
} from './runtime.ts'
import { forgetMedia, registerMedia, setWaveform, startMediaServer, stopMediaServer, urlFor } from './mediaServer.ts'
import { probe, type ProbeInfo } from './probe.ts'
import { hasFfmpeg, setProcessRegistry } from './ffmpeg.ts'
import { makeWaveform, THUMB_WIDTH } from './visuals.ts'
import {
  abortSink, cancelExport, cleanStaleWorkDirs, finishSink, isExporting, openSink, runFfmpegExport, shutdownExports, writeSink,
} from './jobs.ts'
import { METHODS } from '../src/shared/contracts.ts'
import type { ExportPlanSegment, ExportSettings, SystemStatus } from '../src/shared/contracts.ts'

setProcessRegistry({ track: trackProcess, untrack: untrackProcess })

const port = parentPort()
let ready: Promise<void> | undefined

/** 当前打开的素材 */
interface OpenedMedia {
  mediaId: string
  source: string
  cacheDir: string
  /** 素材关闭时取消：正在生成的缩略图、波形、探测随之停止 */
  controller: AbortController
  /** ffmpeg 探测到的元信息；没装 ffmpeg 或探测失败时为 null */
  info: ProbeInfo | null
}
let current: OpenedMedia | null = null

/** 关掉当前素材：取消后台任务、清缓存、从回环服务注销 */
async function closeMedia(): Promise<void> {
  const entry = current
  if (!entry) return
  current = null
  entry.controller.abort()
  forgetMedia(entry.mediaId)
  await fs.rm(entry.cacheDir, { recursive: true, force: true }).catch(() => undefined)
}

port.on('message', ({ data }) => {
  if (!data || typeof data !== 'object') return
  const message = data as Record<string, unknown>
  if (message.type === 'init') {
    try {
      initializeRuntime(message as never)
      ready = cleanStaleWorkDirs()
    } catch (error) {
      port.postMessage({ id: 0, ok: false, error: errorText(error) })
    }
    return
  }
  if (message.type === 'host.response') {
    receiveHostResponse(message as never)
    return
  }
  if (message.type === 'shutdown') {
    void beginShutdown()
    return
  }
  if (!Number.isSafeInteger(message.id)) return
  if (typeof message.method !== 'string') {
    port.postMessage({ id: message.id, ok: false, error: 'invalid backend method' })
    return
  }
  void handleRequest(message.id as number, message.method, message.args)
})

installSignalHandlers()

onShutdown(async () => {
  await shutdownExports().catch(() => undefined)
  await closeMedia().catch(() => undefined)
  await stopMediaServer().catch(() => undefined)
})

async function handleRequest(id: number, method: string, rawArgs: unknown): Promise<void> {
  try {
    if (isClosing()) throw new Error('后端正在关闭')
    const scope = currentScope()
    await ready
    const args = Array.isArray(rawArgs) ? rawArgs : []
    const data = await dispatch(method, args)
    if (!scope.isCurrent()) return
    port.postMessage({ id, ok: true, data })
  } catch (error) {
    port.postMessage({ id, ok: false, error: errorText(error) })
  }
}

function text(value: unknown, label: string, max = 512): string {
  if (typeof value !== 'string' || !value) throw new Error(`${label}无效`)
  return value.slice(0, max)
}

/** 把页面传来的导出设置补全默认值并校验范围 */
function exportSettings(value: unknown): ExportSettings {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const quality = ['low', 'medium', 'high'].includes(raw.quality as string) ? raw.quality as ExportSettings['quality'] : 'medium'
  const resolution = ['keep', '1080', '720'].includes(raw.resolution as string) ? raw.resolution as ExportSettings['resolution'] : 'keep'
  const frameRate = typeof raw.frameRate === 'number' && Number.isFinite(raw.frameRate) && raw.frameRate >= 1 && raw.frameRate <= 120 ? raw.frameRate : undefined
  return { format: raw.format === 'mp3' ? 'mp3' : 'mp4', quality, resolution, frameRate, mute: raw.mute === true }
}

/** 校验一组区间：起止合法、按时间轴顺序、互不重叠 */
function segments(value: unknown, label: string): ExportPlanSegment[] {
  if (!Array.isArray(value) || value.length > 500) throw new Error(`${label}无效`)
  let previousEnd = 0
  return value.map((item, index) => {
    const raw = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const sourceStart = Number(raw.sourceStart), sourceEnd = Number(raw.sourceEnd), timelineStart = Number(raw.timelineStart)
    if (![sourceStart, sourceEnd, timelineStart].every(number => Number.isFinite(number) && number >= 0) || sourceEnd <= sourceStart) throw new Error(`${label}第 ${index + 1} 段无效`)
    if (timelineStart < previousEnd - 0.01) throw new Error(`${label}第 ${index + 1} 段与上一段重叠`)
    previousEnd = timelineStart + (sourceEnd - sourceStart)
    return { sourceStart, sourceEnd, timelineStart }
  })
}

async function dispatch(method: string, args: unknown[]): Promise<unknown> {
  switch (method) {
    case METHODS.systemHello: {
      const ffmpeg = await hasFfmpeg()
      const status: SystemStatus = { ffmpeg, ffprobe: ffmpeg, platform: process.platform }
      return status
    }

    /* ---------------- 素材 ---------------- */

    case METHODS.mediaOpen: {
      if (isExporting()) throw new Error('导出完成后再更换视频')
      await closeMedia()
      const source = await resolveFileHandle(text(args[0], '文件句柄'))
      const cacheDir = join(tmpdir(), `enest-video-editor-cache-${process.pid}-${Date.now().toString(36)}`)
      await fs.mkdir(cacheDir, { recursive: true })
      const origin = await startMediaServer()
      const entry: OpenedMedia = { mediaId: '', source, cacheDir, controller: new AbortController(), info: null }
      entry.mediaId = registerMedia(source, cacheDir, entry.controller.signal)
      current = entry
      // 有 ffmpeg 时后台读元信息，比页面从 <video> 元素读的更全（帧率、是否有音轨）
      if (await hasFfmpeg()) {
        entry.info = await probe(source, entry.controller.signal).catch(() => null)
      }
      return {
        mediaId: entry.mediaId,
        origin,
        info: entry.info,
        videoUrl: urlFor('m', entry.mediaId),
        waveformUrl: urlFor('w', entry.mediaId),
      }
    }

    case METHODS.mediaInfo: {
      if (!current) throw new Error('没有打开的视频')
      if (!current.info) current.info = await probe(current.source, current.controller.signal)
      return current.info
    }

    case METHODS.mediaThumbs: {
      if (!current) throw new Error('没有打开的视频')
      // 缩略图按需生成：页面按「地址/秒数」请求可视范围内的格子
      return { template: `${urlFor('t', current.mediaId)}/`, width: THUMB_WIDTH }
    }

    case METHODS.mediaWaveform: {
      if (!current) throw new Error('没有打开的视频')
      if (await hasFfmpeg()) {
        const file = await makeWaveform(current.source, join(current.cacheDir, 'wave.png'), current.controller.signal)
        if (file) setWaveform(current.mediaId, file)
      }
      return { url: urlFor('w', current.mediaId) }
    }

    case METHODS.mediaUrl:
      return { origin: await startMediaServer() }

    case METHODS.mediaClose:
      await closeMedia()
      return null

    /* ---------------- 导出：ffmpeg 路径 ---------------- */

    case METHODS.exportStart: {
      if (isExporting()) throw new Error('已有导出任务在进行中')
      const raw = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as Record<string, unknown>
      if (!current || raw.mediaId !== current.mediaId) throw new Error('素材已失效，请重新导入')
      const settings = exportSettings(raw.settings)
      const video = segments(raw.video, '视频轨')
      const audio = segments(raw.audio, '音频轨')
      if (!video.length && settings.format !== 'mp3') throw new Error('没有可导出的画面')
      if (!video.length && !audio.length) throw new Error('没有可导出的内容')
      const info = current.info ?? await probe(current.source, current.controller.signal)
      const bytes = await runFfmpegExport({
        saveHandleId: text(raw.saveHandleId, '保存位置句柄'),
        source: current.source,
        settings, video, audio,
        canStreamCopy: raw.canStreamCopy === true,
        frameRate: info.frameRate,
        width: info.width,
        height: info.height,
      })
      return { ok: true as const, bytes, engine: 'ffmpeg' as const }
    }

    case METHODS.exportCancel:
      cancelExport()
      return null

    /* ---------------- 导出：页面路径的落盘 ---------------- */

    case METHODS.exportOpen:
      await openSink(text(args[0], '保存位置句柄'))
      return null

    case METHODS.exportWrite: {
      const bytes = args[1]
      if (!(bytes instanceof Uint8Array)) throw new Error('分块数据无效')
      await writeSink(Number(args[0]), bytes)
      return null
    }

    case METHODS.exportFinish:
      return await finishSink()

    case METHODS.exportAbort:
      await abortSink()
      return null

    default:
      throw new Error(`未知后端方法：${method}`)
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
