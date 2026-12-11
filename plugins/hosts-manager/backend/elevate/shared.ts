/**
 * 带超时与输出上限的子进程执行，三平台的授权命令都经这里。
 * 不抛错：失败、超时、非零退出都体现在返回值里。
 */
import { execFile } from 'node:child_process'

export interface RunOptions {
  timeoutMs?: number
  maxBuffer?: number
}

export interface RunResult {
  ok: boolean
  stdout: string
  stderr: string
  /** 进程退出码；被超时杀掉时为 null */
  code: number | null
  timedOut: boolean
}

/** 授权对话框可能等用户很久，统一给 5 分钟 */
export const ELEVATE_TIMEOUT_MS = 300_000

export function run(file: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  const timeoutMs = options.timeoutMs ?? 15_000
  return new Promise(resolve => {
    execFile(file, args, {
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      maxBuffer: options.maxBuffer ?? 1024 * 1024,
      encoding: 'utf8',
      windowsHide: true,
    }, (error, stdout, stderr) => {
      const timedOut = Boolean(error && 'killed' in error && error.killed)
      resolve({
        ok: !error,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
        code: error && 'code' in error && typeof error.code === 'number' ? error.code : error ? null : 0,
        timedOut,
      })
    })
  })
}

/** 各平台授权框里点取消时的报错各不相同，统一识别成「已取消授权」。 */
export const CANCELLED = '已取消授权'

export function isCancelText(text: string): boolean {
  return /cancel|取消|user canceled|-128\b|1223\b|not authorized|dismissed/i.test(text)
}

/** 把取消、失败归一成两种错误，调用方只需区分「取消」和「失败」。 */
export function failResult(result: RunResult): Error {
  const text = `${result.stderr} ${result.stdout}`.trim()
  if (result.timedOut) return new Error('等待授权超时')
  if (isCancelText(text) || result.code === -128 || result.code === 1223) return new Error(CANCELLED)
  return new Error(text || '管理员操作失败')
}
