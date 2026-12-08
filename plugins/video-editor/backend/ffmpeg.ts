/**
 * ffmpeg 调用层：探测可用性、统一启动子进程、解析进度、响应取消。
 *
 * 所有命令都用本机 PATH 上的 ffmpeg/ffprobe，不随插件分发。
 * 路径不进日志与错误消息；对外只报「哪一步失败」和 ffmpeg 自己的简短原因。
 * 子进程经 run() 统一启动：登记到宿主、响应取消信号、退出后解除登记。
 */

import { spawn, type ChildProcess } from 'node:child_process'

/** stderr 只保留末尾这么多字节，避免长时间编码时内存无限增长 */
const TAIL_BYTES = 8 * 1024
const PROBE_TIMEOUT_MS = 15_000

export class FfmpegError extends Error {
  readonly cancelled: boolean
  constructor(message: string, cancelled = false) {
    super(message)
    this.name = 'FfmpegError'
    this.cancelled = cancelled
  }
}

export type ProgressListener = (outTimeSeconds: number) => void

interface RunOptions {
  /** 触发后杀掉进程，run 以 FfmpegError(cancelled) 结束 */
  signal?: AbortSignal
  /** 传入后 ffmpeg 以 -progress pipe:1 输出，解析出已处理秒数后回调 */
  onProgress?: ProgressListener
  timeoutMs?: number
}

/** 子进程归属登记。由入口注入宿主通道，本模块不直接依赖消息循环。 */
export interface ProcessRegistry {
  track: (pid: number) => Promise<boolean>
  untrack: (pid: number) => Promise<void>
}

let registry: ProcessRegistry = { track: async () => false, untrack: async () => undefined }

export function setProcessRegistry(value: ProcessRegistry): void {
  registry = value
}

let available: boolean | undefined

/** 探测一次并缓存：PATH 上能否运行 ffmpeg -version */
export async function hasFfmpeg(): Promise<boolean> {
  if (available !== undefined) return available
  available = await new Promise<boolean>(resolve => {
    let child: ChildProcess
    try {
      child = spawn('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true })
    } catch {
      resolve(false)
      return
    }
    const timer = setTimeout(() => { child.kill() }, PROBE_TIMEOUT_MS)
    child.once('error', () => { clearTimeout(timer); resolve(false) })
    child.once('close', code => { clearTimeout(timer); resolve(code === 0) })
  })
  return available
}

/** 收集一个短命令的完整输出；超时或失败返回空串 */
function capture(args: string[], stdout: boolean): Promise<string> {
  return new Promise<string>(resolve => {
    let child: ChildProcess
    try {
      child = spawn('ffmpeg', ['-hide_banner', ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch {
      resolve('')
      return
    }
    const chunks: Buffer[] = []
    let bytes = 0
    const timer = setTimeout(() => { child.kill() }, PROBE_TIMEOUT_MS)
    const sink = stdout ? child.stdout : child.stderr
    sink?.on('data', (chunk: Buffer) => {
      // 输出上限 1 MiB：-encoders 远小于此，防御性截断
      if (bytes + chunk.length > 1 << 20) { child.kill(); return }
      chunks.push(chunk)
      bytes += chunk.length
    })
    child.once('error', () => { clearTimeout(timer); resolve('') })
    child.once('close', () => { clearTimeout(timer); resolve(Buffer.concat(chunks).toString('utf8')) })
  })
}

/** 本机的 ffmpeg 是否认某个编码器（如 libx264、libmp3lame、aac） */
export async function hasEncoder(name: string): Promise<boolean> {
  if (!(await hasFfmpeg())) return false
  const list = await capture(['-encoders'], true)
  return list.split('\n').some(line => {
    const fields = line.trim().split(/\s+/)
    return fields.length >= 2 && fields[1] === name
  })
}

/** 从 ffmpeg 的 stderr 末尾挑出最适合给用户看的一行原因 */
function reasonFrom(tail: string): string {
  const lines = tail.split('\n').map(line => line.trim()).filter(Boolean)
  const specific = lines.find(line => /error|invalid|not found|no such|unable|cannot|unknown|does not contain/i.test(line)
    && !/^Error (opening|splitting|initializing|while)/i.test(line))
  return (specific ?? lines[lines.length - 1] ?? '').slice(0, 300)
}

/**
 * 运行一个外部命令并等它结束。
 * 结束码非 0、被取消、超时都 reject；成功 resolve。
 */
export function run(command: string, args: string[], options: RunOptions = {}): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new FfmpegError('已取消', true))
      return
    }
    let child: ChildProcess
    try {
      child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (error) {
      reject(new FfmpegError(`无法启动 ${command}：${error instanceof Error ? error.message : String(error)}`))
      return
    }
    const err: Buffer[] = []
    let errBytes = 0
    let progressText = ''
    let settled = false
    let timedOut = false
    let tracked = false
    const timer = options.timeoutMs ? setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, options.timeoutMs) : undefined

    const onAbort = (): void => { try { child.kill('SIGKILL') } catch { /* 已退出 */ } }
    const settle = (code: number | null): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      if (options.signal?.aborted) reject(new FfmpegError('已取消', true))
      else if (timedOut) reject(new FfmpegError('处理超时'))
      else if (code === 0) resolve()
      else reject(new FfmpegError(reasonFrom(Buffer.concat(err).toString('utf8')) || `退出码 ${code ?? '未知'}`))
    }

    child.stderr?.on('data', (chunk: Buffer) => {
      err.push(chunk)
      errBytes += chunk.length
      while (err.length > 1 && errBytes > TAIL_BYTES) errBytes -= (err.shift() as Buffer).length
    })
    child.stdout?.on('data', (chunk: Buffer) => {
      if (!options.onProgress) return
      progressText += chunk.toString('utf8')
      let index = progressText.indexOf('\n')
      while (index >= 0) {
        const match = /^out_time_us=(\d+)/.exec(progressText.slice(0, index))
        if (match) options.onProgress(Number(match[1]) / 1e6)
        progressText = progressText.slice(index + 1)
        index = progressText.indexOf('\n')
      }
      if (progressText.length > 4096) progressText = ''
    })
    child.once('error', error => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      reject(new FfmpegError(`无法启动 ${command}：${error.message}`))
    })
    // 进程退出后先解除登记再结算，宿主才能确认没有遗留的后代进程
    child.once('close', code => {
      if (child.pid && tracked) void registry.untrack(child.pid).finally(() => settle(code))
      else settle(code)
    })
    options.signal?.addEventListener('abort', onAbort, { once: true })
    if (child.pid) {
      void registry.track(child.pid).then(ok => {
        // 登记完成前进程可能已经退出；退出后不再补登记
        if (ok && !settled) tracked = true
      }).catch(() => undefined)
    }
  })
}
