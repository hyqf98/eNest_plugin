/**
 * macOS：经系统授权对话框以管理员身份把临时文件的内容写进系统 hosts 文件。
 * 每次写入都弹框，不保存凭据。授权框里点取消时 osascript 以「用户已取消」退出。
 *
 * 用「写入原文件」而不是「移动文件替换」：mv 会让系统文件带上临时文件的属主和权限
 * （临时文件是 600，系统 hosts 是 644），替换后别的普通程序会读不了 hosts。
 * 脚本里只出现经过校验的固定路径，hosts 内容本身不进命令行。
 */
import { realpath } from 'node:fs/promises'
import { run, failResult, ELEVATE_TIMEOUT_MS } from './shared.ts'

const OSA_SCRIPT = '/usr/bin/osascript'

/** 把路径安全地包成 AppleScript 字符串字面量：只转义反斜杠和双引号。 */
function appleScriptString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/** 单引号包裹，出现单引号时用标准方法转义。 */
function quote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}`
}

/** 路径必须是绝对路径，不含空字节、换行和双引号，挡住把任意内容拼进管理员命令。 */
function assertScriptPath(value: string, label: string): string {
  if (!value.startsWith('/') || /[\0\r\n"]/.test(value)) throw new Error(`${label}不是可用的路径`)
  return value
}

export interface WriteOptions {
  /** 已经写好的临时文件 */
  from: string
  /** 系统 hosts 的真实路径（已解析符号链接） */
  to: string
}

/** 以管理员身份把临时文件内容写进目标文件。拿不到提权进程的输出，成败由调用方读回核对。 */
export async function writeElevated({ from, to }: WriteOptions): Promise<void> {
  assertScriptPath(from, '临时文件')
  assertScriptPath(to, '目标文件')
  const command = `/bin/cat ${quote(from)} > ${quote(to)}`
  const script = `do shell script ${appleScriptString(command)} with administrator privileges`
  const result = await run(OSA_SCRIPT, ['-e', script], { timeoutMs: ELEVATE_TIMEOUT_MS })
  if (!result.ok) throw failResult(result)
}

/** /etc 是指向 /private/etc 的符号链接，解析成真实路径后再交给授权命令。 */
export async function resolveRealPath(path: string): Promise<string> {
  return realpath(path)
}
