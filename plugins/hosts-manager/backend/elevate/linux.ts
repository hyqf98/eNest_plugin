/**
 * Linux：用 pkexec 弹系统授权框，把临时文件的内容写进系统 hosts 文件。
 * pkexec 会转发子进程的输出和退出码，是三个平台里唯一直接拿得到结果的。
 * 依赖桌面会话有 polkit 认证代理；无桌面环境时授权框弹不出来，这里如实报错。
 * 用「写入原文件」而不是「移动替换」，避免换掉系统文件的属主和权限。
 * 命令语法参照任务管理器插件的既有做法，未经真实 Linux 机器实测。
 */
import { run, failResult, ELEVATE_TIMEOUT_MS } from './shared.ts'

/** 路径必须是绝对路径，不含空字节和换行。 */
function assertScriptPath(value: string, label: string): string {
  if (!value.startsWith('/') || /[\0\r\n]/.test(value)) throw new Error(`${label}不是可用的路径`)
  return value
}

export interface WriteOptions {
  from: string
  to: string
}

export async function writeElevated({ from, to }: WriteOptions): Promise<void> {
  assertScriptPath(from, '临时文件')
  assertScriptPath(to, '目标文件')
  // 重定向由 root 身份的 sh 完成：pkexec 直接跑 cat 时，> 是由当前用户的 shell 解释的，写不进系统文件
  const command = `/bin/cat ${from} > ${to}`
  const result = await run('pkexec', ['/bin/sh', '-c', command], { timeoutMs: ELEVATE_TIMEOUT_MS })
  if (!result.ok) throw failResult(result)
}
