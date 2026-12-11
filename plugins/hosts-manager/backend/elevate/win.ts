/**
 * Windows：经「以管理员身份运行」弹系统授权框（UAC 由系统接管），把临时文件的内容写进系统 hosts 文件。
 * 提权进程不继承句柄，拿不到它的输出和退出码；成功与否由调用方读回文件核对。
 * 用户在授权框点「否」时外层 PowerShell 报 1223（操作已被用户取消）。
 * 用「写入原文件」而不是「移动替换」，避免换掉系统文件的属性和访问控制。
 * 命令语法参照任务管理器插件与注册表写入的既有做法，未经真实 Windows 机器实测。
 */
import { run, failResult, ELEVATE_TIMEOUT_MS } from './shared.ts'

const PS_ARGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command']

/** Windows PowerShell 的绝对路径，不信任 PATH。 */
export function powershellPath(): string {
  const root = process.env.SystemRoot || 'C:\\Windows'
  return `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
}

/** PowerShell 单引号字面量，内部单引号翻倍。 */
function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

/** 路径必须是盘符开头的绝对路径，不含换行和空字节。 */
function assertScriptPath(value: string, label: string): string {
  if (!/^[A-Za-z]:[\\/]/.test(value) || /[\0\r\n]/.test(value)) throw new Error(`${label}不是可用的路径`)
  return value
}

export interface WriteOptions {
  from: string
  to: string
}

export async function writeElevated({ from, to }: WriteOptions): Promise<void> {
  assertScriptPath(from, '临时文件')
  assertScriptPath(to, '目标文件')
  // 内层脚本以管理员身份运行：去掉只读属性后把临时文件内容按字节写进目标文件，失败以非零退出码结束
  const inner = [
    "$ErrorActionPreference='Stop'",
    `$to=${psQuote(to)}`,
    `$item = Get-Item -LiteralPath $to`,
    `$item.IsReadOnly = $false`,
    // 按 UTF-8 字节原样写入，不经 PowerShell 的文本编码转换，避免 hosts 里出现 BOM 或被改成 UTF-16
    `[System.IO.File]::WriteAllBytes($to, [System.IO.File]::ReadAllBytes(${psQuote(from)}))`,
  ].join('; ')
  // 用 -EncodedCommand 传脚本，绕开命令行引号与换行的问题
  const encoded = Buffer.from(inner, 'utf16le').toString('base64')
  const outer = `Start-Process -FilePath ${psQuote(powershellPath())} -ArgumentList '-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${encoded}' -Verb RunAs -Wait -WindowStyle Hidden`
  const result = await run(powershellPath(), [...PS_ARGS, outer], { timeoutMs: ELEVATE_TIMEOUT_MS })
  if (!result.ok) throw failResult(result)
}
