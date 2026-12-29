/**
 * 导出任务与落盘。
 *
 * 一次只跑一个导出任务。任务持有取消信号和活动租约，页面取消、插件关闭、导出完成都走同一个收尾。
 *
 * 两条导出路径共用同一个保存位置：
 * - ffmpeg 路径：后台让 ffmpeg 写到「保存位置同目录的临时文件」，成功后改成正式文件名。
 * - 页面路径：页面在线程里编码，产出带字节偏移的分块，经 export.write 交到这里按偏移写入。
 *   MP4 封装会回头改文件头，所以不能追加写，必须按偏移写。
 *
 * 路径不进错误消息和事件。
 */

import { promises as fs } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acquireActivity, postEvent, resolveFileHandle } from './runtime.ts'
import { exportWithFfmpeg } from './exporter.ts'
import { hasEncoder } from './ffmpeg.ts'
import type { ExportPlanSegment, ExportProgress, ExportSettings } from '../src/shared/contracts.ts'

/** 分块写入：单块上限 4 MiB（页面调用参数的预算是 4 MiB） */
const MAX_CHUNK = 4 * 1024 * 1024
/** 临时文件后缀；导出中途它在保存位置旁边，成功后去掉 */
const PART_SUFFIX = '.enest-part'
const WORK_PREFIX = 'enest-video-editor-'

export interface FfmpegJob {
  /** 保存位置的句柄 */
  saveHandleId: string
  source: string
  settings: ExportSettings
  video: ExportPlanSegment[]
  audio: ExportPlanSegment[]
  canStreamCopy: boolean
  frameRate: number | null
  width: number
  height: number
}

interface Running {
  controller: AbortController
  release: () => Promise<void>
  /** 切段等中间文件的目录，任务结束就删 */
  workDir: string
  /** 成品要落到的路径；取消或失败时据此删掉临时文件 */
  target: string
  /** 页面路径：临时文件的句柄 */
  sink?: FileHandle
}

let running: Running | null = null

export function isExporting(): boolean {
  return running !== null
}

/** 取消当前任务；没有任务时什么都不做。正在跑的导出会在自己的流程里收尾。 */
export function cancelExport(): void {
  running?.controller.abort()
}

/** 关闭或撤权时调用：取消任务并等一小会儿让它收尾，不拖住关闭流程 */
export async function shutdownExports(): Promise<void> {
  const current = running
  if (!current) return
  current.controller.abort()
  for (let waited = 0; waited < 800 && running === current; waited += 40) {
    await new Promise(resolve => setTimeout(resolve, 40))
  }
}

/** 开始一个任务：占位、申请活动租约、建临时目录 */
async function begin(): Promise<Running> {
  if (running) throw new Error('已有导出任务在进行中')
  const release = await acquireActivity('正在导出视频')
  const workDir = join(tmpdir(), `${WORK_PREFIX}${process.pid}-${Date.now().toString(36)}`)
  await fs.mkdir(workDir, { recursive: true })
  running = { controller: new AbortController(), release, workDir, target: '' }
  return running
}

/** 收尾：关句柄、删临时目录、释放租约、让出位置。重复调用无副作用。 */
async function finish(job: Running): Promise<void> {
  if (job.sink) {
    await job.sink.close().catch(() => undefined)
    job.sink = undefined
  }
  await fs.rm(job.workDir, { recursive: true, force: true }).catch(() => undefined)
  await job.release()
  if (running === job) running = null
}

const partPath = (target: string): string => target + PART_SUFFIX

const progress = (data: ExportProgress): void => postEvent('export.progress', data)

/** ffmpeg 路径：把保存句柄换成路径，跑 ffmpeg，完成后返回字节数 */
export async function runFfmpegExport(job: FfmpegJob): Promise<number> {
  const current = await begin()
  const signal = current.controller.signal
  try {
    const target = await resolveFileHandle(job.saveHandleId, 'write')
    current.target = target
    const bytes = await exportWithFfmpeg({
      source: job.source,
      target: partPath(target),
      settings: job.settings,
      video: job.video,
      audio: job.audio,
      canStreamCopy: job.canStreamCopy,
      frameRate: job.frameRate,
      width: job.width,
      height: job.height,
      workDir: current.workDir,
    }, {
      signal,
      onProgress: ratio => progress({ ratio, stage: job.canStreamCopy ? 'copy' : 'encode' }),
      hasEncoder,
    })
    if (signal.aborted) throw new Error('已取消')
    progress({ ratio: 0.99, stage: 'finalize' })
    await fs.rename(partPath(target), target)
    return bytes
  } catch (error) {
    // 失败或取消：删掉半成品，保存位置不留临时文件
    if (current.target) await fs.rm(partPath(current.target), { force: true }).catch(() => undefined)
    throw error
  } finally {
    await finish(current)
  }
}

/** 页面路径：打开保存位置旁边的临时文件准备写入 */
export async function openSink(saveHandleId: string): Promise<void> {
  const current = await begin()
  try {
    const target = await resolveFileHandle(saveHandleId, 'write')
    current.target = target
    current.sink = await open(partPath(target), 'w')
  } catch (error) {
    await finish(current)
    throw error
  }
}

/** 页面路径：按偏移写入一块 */
export async function writeSink(position: number, bytes: Uint8Array): Promise<void> {
  const sink = running?.sink
  if (!sink) throw new Error('没有打开的导出')
  if (running!.controller.signal.aborted) throw new Error('已取消')
  if (bytes.byteLength > MAX_CHUNK) throw new Error('分块过大')
  if (!Number.isSafeInteger(position) || position < 0) throw new Error('偏移无效')
  await sink.write(bytes, 0, bytes.byteLength, position)
}

/** 页面路径：收尾，把临时文件改成正式文件名，返回字节数 */
export async function finishSink(): Promise<number> {
  const current = running
  if (!current?.sink) throw new Error('没有打开的导出')
  try {
    if (current.controller.signal.aborted) throw new Error('已取消')
    await current.sink.sync()
    const size = (await current.sink.stat()).size
    await current.sink.close()
    current.sink = undefined
    await fs.rename(partPath(current.target), current.target)
    return size
  } catch (error) {
    if (current.target) await fs.rm(partPath(current.target), { force: true }).catch(() => undefined)
    throw error
  } finally {
    await finish(current)
  }
}

/** 页面路径：放弃，删掉写到一半的文件 */
export async function abortSink(): Promise<void> {
  const current = running
  if (!current) return
  current.controller.abort()
  const target = current.target
  await finish(current)
  if (target) await fs.rm(partPath(target), { force: true }).catch(() => undefined)
}

/** 进程启动时清掉上次异常退出遗留的临时目录 */
export async function cleanStaleWorkDirs(): Promise<void> {
  let names: string[]
  try {
    names = await fs.readdir(tmpdir())
  } catch {
    return
  }
  for (const name of names) {
    if (name.startsWith(WORK_PREFIX)) await fs.rm(join(tmpdir(), name), { recursive: true, force: true }).catch(() => undefined)
  }
}
