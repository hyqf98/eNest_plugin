/**
 * macOS 进程列表与分组依据。
 * ps 的 pcpu 是进程生命周期的平均值，不能当瞬时占用；这里给累计 CPU 时间，
 * 由 sampler 对相邻两帧求差。
 * 「应用」的判定用系统对运行中应用的分类：常规应用（有 Dock 图标）归应用，其余归后台。
 */
import { run, stdoutOf, toNumber } from './shared.ts'
import type { RawProcess } from '../../src/shared/contracts.ts'

interface RunningApp { pid: number; regular: boolean; bundleName: string | null }

const PS_COLUMNS = 'pid=,ppid=,utime=,stime=,rss=,user=,lstart=,comm='

export async function readProcesses(): Promise<RawProcess[]> {
  const [ps, apps] = await Promise.all([runPs(), readRunningApps()])
  if (!ps) return []
  const processes: RawProcess[] = []
  for (const line of ps.split('\n')) {
    const row = parsePsLine(line)
    if (!row) continue
    const app = apps.get(row.pid)
    processes.push({
      ...row,
      // 应用的名字用 .app 里登记的显示名，比可执行文件名更接近用户看到的
      name: app?.bundleName ?? row.name,
      hasWindow: app?.regular ?? false,
      isOsComponent: isOsPath(row.path),
    })
  }
  return processes
}

async function runPs(): Promise<string | null> {
  return stdoutOf(await run('ps', ['-axo', PS_COLUMNS], { timeoutMs: 2_500 }))
}

/**
 * 只读一个进程，结束进程前复核身份用。
 * 身份复核只看「启动时间 + 命令」，所以不必扫全部进程，只查这一个进程号。
 * 进程已退出时 ps 输出为空，返回 null。
 */
export async function readOneProcess(pid: number): Promise<RawProcess | null> {
  const ps = await stdoutOf(await run('ps', ['-p', String(pid), '-o', PS_COLUMNS], { timeoutMs: 1_500 }))
  if (!ps) return null
  const row = parsePsLine(ps.split('\n')[0] ?? '')
  if (!row) return null
  return { ...row, hasWindow: false, isOsComponent: isOsPath(row.path) }
}

function parsePsLine(line: string): Omit<RawProcess, 'hasWindow' | 'isOsComponent'> | null {
  // lstart 固定占 24 个字符
  const matched = /^\s*(\d+)\s+(\d+)\s+([\d:.]+)\s+([\d:.]+)\s+(\d+)\s+(\S+)\s+(.{24})\s+(.+)$/.exec(line)
  if (!matched) return null
  const path = matched[8].trim()
  const startText = matched[7].replace(/\s+/g, ' ').trim()
  return {
    pid: Number(matched[1]),
    parentPid: Number(matched[2]),
    identity: `${startText} ${path}`,
    name: executableName(path),
    path: path.startsWith('/') ? path : null,
    commandLine: null,
    user: matched[6],
    cpuTimeSec: toSeconds(matched[3]) + toSeconds(matched[4]),
    memoryBytes: Number(matched[5]) * 1024,
    diskReadBytes: null,
    diskWriteBytes: null,
    networkBytes: null,
    gpuPercent: null,
    threadCount: null,
    handleCount: null,
    startTimeMs: parseLstart(matched[7]),
  }
}

/** 累计 CPU 时间是「分:秒.厘秒」，超过一小时时前面带小时 */
export function toSeconds(text: string): number {
  const parts = text.split(':').map(Number)
  if (!parts.length || parts.some(part => !Number.isFinite(part))) return 0
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  return parts[0]
}

/** 「Mon Nov 23 10:05:19 2026」→ 时间戳。ps 给的是本地时间 */
export function parseLstart(text: string): number | null {
  const matched = /^([A-Z][a-z]{2}) ([A-Z][a-z]{2}) ([ \d]\d) ([\d:]{8}) (\d{4})$/.exec(text.trim())
  if (!matched) return null
  const month = MONTHS.indexOf(matched[2])
  if (month < 0) return null
  const [hour, minute, second] = matched[4].split(':').map(Number)
  const local = new Date(Number(matched[5]), month, Number(matched[3]), hour, minute, second)
  return Number.isFinite(local.getTime()) ? local.getTime() : null
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function executableName(path: string): string {
  const base = path.split('/').pop() || path
  return base.replace(/\.app\/Contents\/.*$/, '') || base
}

function isOsPath(path: string | null): boolean {
  if (!path) return false
  return /^(\/System\/|\/usr\/libexec\/|\/usr\/sbin\/|\/sbin\/|\/usr\/bin\/|\/bin\/)/.test(path)
}

/**
 * 运行中的应用及其分类。激活策略 0 是常规应用（有 Dock 图标），1 是无界面服务，2 是后台辅助程序。
 * 用系统脚本接口读，约 150 ms，放中档。
 */
async function readRunningApps(): Promise<Map<number, RunningApp>> {
  const result = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', RUNNING_APPS_SCRIPT], { timeoutMs: 2_500 })
  const text = stdoutOf(result)
  const apps = new Map<number, RunningApp>()
  if (!text) return apps
  for (const item of text.trim().split('\n')) {
    const [pidText, policyText, ...nameParts] = item.split('\t')
    const pid = toNumber(pidText)
    if (pid == null) continue
    apps.set(pid, { pid, regular: policyText === '0', bundleName: nameParts.join('\t').trim() || null })
  }
  return apps
}

const RUNNING_APPS_SCRIPT = `
ObjC.import('AppKit');
var out = [];
var list = $.NSWorkspace.sharedWorkspace.runningApplications;
for (var i = 0; i < list.count; i++) {
  var app = list.objectAtIndex(i);
  var name = ObjC.unwrap(app.localizedName) || '';
  out.push(app.processIdentifier + '\\t' + app.activationPolicy + '\\t' + name);
}
out.join('\\n')`
