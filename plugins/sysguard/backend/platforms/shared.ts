/**
 * 平台实现共用的工具：带超时与输出上限的子进程、系统文件读取、宽松的数字解析。
 * 采集命令一律经这里执行，保证单条命令卡住时在几百毫秒内放弃，
 * 不会拖到宿主的请求超时（超时会让宿主终止整个后端）。
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import type { Unsupported } from '../../src/shared/contracts.ts'

export interface RunOptions {
  timeoutMs?: number
  maxBuffer?: number
  env?: NodeJS.ProcessEnv
}

export interface RunResult {
  ok: boolean
  stdout: string
  stderr: string
  /** 进程退出码；被超时杀掉时为 null */
  code: number | null
  timedOut: boolean
  elapsedMs: number
}

/** 执行过的命令总数。排查性能时用它核对「每帧起了几个进程」 */
export const runStats = { count: 0 }
const commands = new AbortController()

/** 宿主关闭本代后端时取消所有采集请求。已派出的慢命令也需要随之退出。 */
export function stopCommands(): void {
  commands.abort()
}

/**
 * 执行一条命令并等它结束。不抛错：失败、超时、非零退出都体现在返回值里，
 * 调用方按 ok 判断，避免每条采集命令都包一层 try。
 */
export function run(file: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  if (commands.signal.aborted) return Promise.resolve({ ok: false, stdout: '', stderr: '', code: null, timedOut: false, elapsedMs: 0 })
  runStats.count++
  const timeoutMs = options.timeoutMs ?? 2_000
  const started = Date.now()
  return new Promise(resolve => {
    execFile(file, args, {
      signal: commands.signal,
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
      encoding: 'utf8',
      windowsHide: true,
      env: options.env ?? process.env,
    }, (error, stdout, stderr) => {
      const timedOut = Boolean(error && 'killed' in error && error.killed)
      resolve({
        ok: !error,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
        code: error && 'code' in error && typeof error.code === 'number' ? error.code : error ? null : 0,
        timedOut,
        elapsedMs: Date.now() - started,
      })
    })
  })
}

/** 读一个系统文件（/proc、/sys 这类），失败返回 null */
export async function readTextFile(path: string, maxBytes = 1024 * 1024): Promise<string | null> {
  try {
    const text = await readFile(path, 'utf8')
    return text.length > maxBytes ? text.slice(0, maxBytes) : text
  } catch {
    return null
  }
}

/** 把命令成功的标准输出取出来，失败或空输出返回 null */
export function stdoutOf(result: RunResult): string | null {
  return result.ok && result.stdout.trim() ? result.stdout : null
}

/** 宽松取数：解析失败或不是有限数返回 null */
export function toNumber(value: string | null | undefined): number | null {
  if (value == null) return null
  const parsed = Number(value.trim())
  return Number.isFinite(parsed) ? parsed : null
}

/** 从一段文本里按正则取第一个捕获组并转数字，取不到返回 null */
export function matchNumber(pattern: RegExp, text: string): number | null {
  const matched = pattern.exec(text)
  return matched ? toNumber(matched[1]) : null
}

/** 记录一条「此平台取不到」，同一帧内按 key 去重 */
export function markUnsupported(list: Unsupported[], key: string, reason: string): void {
  if (!list.some(item => item.key === key)) list.push({ key, reason })
}

/**
 * 把累计计数器的增量换算成速率。计数器回绕（新值小于旧值，如网卡重置）时返回 null，
 * 负的增量不能当成真实流量画出来。
 */
export function rateFromCounters(previous: number | null, current: number | null, elapsedMs: number): number | null {
  if (previous == null || current == null || !(elapsedMs > 0)) return null
  const delta = current - previous
  if (delta < 0) return null
  return (delta / elapsedMs) * 1000
}

/** 0–100 之间截断，非有限数返回 null */
export function clampPercent(value: number | null): number | null {
  if (value == null || !Number.isFinite(value)) return null
  return Math.max(0, Math.min(100, value))
}
