/**
 * macOS 的写操作：结束进程、服务启停、启动项开关、查文件占用。
 * 需要管理员权限的命令一律经系统授权对话框执行：do shell script ... with administrator privileges。
 * 拼进脚本的参数必须是单引号字面量，标识符先过白名单，否则等于借管理员身份执行任意内容。
 * 断开单个 TCP 连接在 macOS 上没有开放的办法，这里不实现，由入口统一回复「此平台不支持」。
 */
import { execFile } from 'node:child_process'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { assertSafeIdentifier, assertSafePath, shellQuote } from '../actions.ts'
import { run } from './shared.ts'
import { invalidateServiceCache } from './macSystem.ts'

const SIGNALS: Record<string, number> = { TERM: 15, KILL: 9, INT: 2 }

export async function killProcess(pid: number, signal: 'TERM' | 'KILL' | 'INT'): Promise<void> {
  // 结束别的用户的进程要管理员；先用当前身份试，权限不足再走授权
  const direct = await run('/bin/kill', ['-' + SIGNALS[signal], String(pid)], { timeoutMs: 2_000 })
  if (direct.ok) return
  if (/operation not permitted/i.test(direct.stderr)) {
    await runPrivileged(`/bin/kill -${SIGNALS[signal]} ${pid}`)
    return
  }
  throw new Error(direct.stderr.trim() || `结束进程 ${pid} 失败`)
}

const SERVICE_TARGET = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/

export async function serviceAction(id: string, action: 'start' | 'stop' | 'restart'): Promise<void> {
  assertSafeIdentifier(id, '服务名')
  if (!SERVICE_TARGET.test(id)) throw new Error('服务名包含不支持的字符')
  const target = `gui/${userInfo().username}/${id}`
  // 按系统命令的真实语义：启动是 kickstart，停止是发结束信号（任务保持已加载），重启是 kickstart -k
  const args = action === 'start' ? ['kickstart', target] : action === 'stop' ? ['kill', 'SIGTERM', target] : ['kickstart', '-k', target]
  const result = await run('/bin/launchctl', args, { timeoutMs: 8_000 })
  if (!result.ok) {
    // 当前会话里改不动的多半是系统级任务，走授权再来一次
    await runPrivileged(`/bin/launchctl ${args.map(shellQuote).join(' ')}`)
  }
  invalidateServiceCache()
}

export async function setServiceStartKind(id: string, kind: 'auto' | 'manual' | 'disabled'): Promise<void> {
  assertSafeIdentifier(id, '服务名')
  if (!SERVICE_TARGET.test(id)) throw new Error('服务名包含不支持的字符')
  // 改启动类型就是改配置文件里的 RunAtLoad。禁用另外用 launchctl disable 记一笔，系统重启后仍然生效
  const file = await findServiceFile(id)
  if (!file) throw new Error(`找不到服务 ${id} 的配置文件`)
  const script = [
    `/usr/bin/plutil -replace RunAtLoad -bool ${kind === 'auto' ? 'true' : 'false'} ${shellQuote(file)}`,
    ...(kind === 'disabled' ? [`/bin/launchctl disable gui/${shellQuote(userInfo().username)}/${shellQuote(id)}`] : []),
  ].join(' && ')
  const inUserDirectory = file.startsWith(join(homedir(), 'Library') + '/')
  if (inUserDirectory) {
    const result = await run('/bin/sh', ['-c', script], { timeoutMs: 5_000 })
    if (result.ok) { invalidateServiceCache(); return }
  }
  await runPrivileged(script)
  invalidateServiceCache()
}

async function findServiceFile(id: string): Promise<string | null> {
  const candidates = [
    join(homedir(), 'Library', 'LaunchAgents', `${id}.plist`),
    `/Library/LaunchAgents/${id}.plist`,
    `/Library/LaunchDaemons/${id}.plist`,
  ]
  for (const candidate of candidates) {
    if ((await run('/usr/bin/test', ['-f', candidate], { timeoutMs: 1_000 })).ok) return candidate
  }
  return null
}

/** 启动项的标识形如「范围:文件名」，从这里取出配置文件的完整路径 */
export async function setStartupEnabled(id: string, enabled: boolean): Promise<void> {
  const file = startupFilePath(id)
  // 用户目录的启动项归当前登录会话管；系统目录的归系统级域
  const domain = id.startsWith('user:') ? `gui/${userInfo().username}` : 'system'
  const label = assertSafeIdentifier(id.slice(id.indexOf(':') + 1).replace(/\.plist$/, ''), '启动项名称')
  const script = [
    `/usr/bin/plutil -replace RunAtLoad -bool ${enabled ? 'true' : 'false'} ${shellQuote(file)}`,
    `/bin/launchctl ${enabled ? 'enable' : 'disable'} ${shellQuote(`${domain}/${label}`)}`,
  ].join(' && ')
  const inUserDirectory = file.startsWith(join(homedir(), 'Library') + '/')
  if (inUserDirectory) {
    const result = await run('/bin/sh', ['-c', script], { timeoutMs: 5_000 })
    if (result.ok) return
  }
  await runPrivileged(script)
}

export async function removeStartupItem(id: string): Promise<void> {
  const file = startupFilePath(id)
  const inUserDirectory = file.startsWith(join(homedir(), 'Library') + '/')
  const domain = id.startsWith('user:') ? `gui/${userInfo().username}` : 'system'
  const label = assertSafeIdentifier(id.slice(id.indexOf(':') + 1).replace(/\.plist$/, ''), '启动项名称')
  // 先让任务停止并卸载，再删配置文件；任务本来就没加载时卸载会报错，所以不因它中断
  const script = `/bin/launchctl bootout ${shellQuote(`${domain}/${label}`)} 2>/dev/null; /bin/rm -f ${shellQuote(file)}`
  if (inUserDirectory) {
    const result = await run('/bin/sh', ['-c', script], { timeoutMs: 5_000 })
    if (result.ok) return
  }
  await runPrivileged(script)
}

function startupFilePath(id: string): string {
  const separator = id.indexOf(':')
  if (separator < 0) throw new Error('启动项标识无效')
  const scope = id.slice(0, separator)
  const file = assertSafeIdentifier(id.slice(separator + 1), '启动项文件名')
  if (scope === 'user') return join(homedir(), 'Library', 'LaunchAgents', file)
  if (scope === 'all') return join('/Library/LaunchAgents', file)
  throw new Error('启动项标识无效')
}

/* ------------------------------------------------------------------ */
/* 文件占用                                                             */
/* ------------------------------------------------------------------ */

/** lsof 查谁打开了这个文件或目录。目标路径作为独立参数传入，不拼进命令行 */
export async function findFileLocks(path: string): Promise<{ pid: number; name: string }[]> {
  assertSafePath(path, '路径')
  const result = await run('/usr/sbin/lsof', ['-t', '--', path], { timeoutMs: 8_000, maxBuffer: 4 * 1024 * 1024 })
  if (!result.ok && !result.stdout.trim()) return []
  const pids = [...new Set(result.stdout.split('\n').map(line => Number(line.trim())).filter(value => Number.isInteger(value) && value > 0))]
  const locks: { pid: number; name: string }[] = []
  for (const pid of pids) {
    const name = await run('/bin/ps', ['-p', String(pid), '-o', 'comm='], { timeoutMs: 1_000 })
    const command = name.stdout.trim()
    locks.push({ pid, name: command.split('/').pop() || `进程 ${pid}` })
  }
  return locks
}

/* ------------------------------------------------------------------ */
/* 管理员授权                                                            */
/* ------------------------------------------------------------------ */

/**
 * 经系统授权对话框以管理员身份执行一条命令。每次都弹框，不保存凭据。
 * 用户在系统框里点取消时 osascript 以「用户已取消」退出，这里原样抛出让上层识别为取消。
 */
async function runPrivileged(command: string): Promise<void> {
  // 脚本里只放单引号字面量；双引号包裹整个命令是为了让 AppleScript 把它当成一个字符串
  const script = `do shell script ${appleScriptString(command)} with administrator privileges`
  await new Promise<void>((resolve, reject) => {
    execFile('/usr/bin/osascript', ['-e', script], { timeout: 300_000, maxBuffer: 1024 * 1024 }, (error, _stdout, stderr) => {
      if (!error) { resolve(); return }
      reject(new Error(String(stderr || error.message).trim()))
    })
  })
}

/** AppleScript 字符串字面量：只转义反斜杠和双引号 */
function appleScriptString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}
