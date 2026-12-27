/** 发现时只读进程，保留启动标识防止复用进程号。业务参数和环境变量不传给页面。 */
import { randomUUID } from 'node:crypto'
import type { Discovery, Target, Frame } from '../src/shared/contracts'
import { run, javaTool, type Route } from './channel'

export interface Candidate {
  target: Target
  route: Route
  stamp: string
  command: string
}
const linuxList = [
  'for f in /proc/[0-9]*/comm; do',
  '  read -r name < "$f" 2>/dev/null || continue',
  '  case "$name" in java|javaw|java.exe) ;; *) continue ;; esac',
  '  p=$(dirname "$f"); pid=$(basename "$p")',
  '  start=$(awk \'{print $22}\' "$p/stat")',
  '  owner=$(awk \'/^Uid:/{u=$3} /^Gid:/{print u ":" $3}\' "$p/status")',
  '  args=$(tr "\\000\\012\\015" " " < "$p/cmdline" 2>/dev/null | cut -c1-8192)',
  '  printf "%s\\t%s\\t%s\\t%s\\n" "$pid" "$start" "$owner" "$args"',
  'done',
].join('\n')
const macList = ['ps', '-axo', 'pid=,lstart=,user=,command=']
const windowsList = [
  'powershell.exe',
  '-NoProfile',
  '-NonInteractive',
  '-Command',
  'Get-CimInstance Win32_Process -Filter "Name=\'java.exe\' OR Name=\'javaw.exe\'" | ForEach-Object { @($_.ProcessId, $_.CreationDate.Ticks, "", $_.CommandLine) -join [char]9 }',
]
export function tool(route: Route, name: string) {
  return route.client || route.container ? name : javaTool(name)
}
function appName(command: string, pid: number) {
  const jar = /(?:^|\s)-jar\s+"?([^"\s]+[.]jar)\b/i.exec(command)
  if (jar) return jar[1].split(/[\\/]/).pop()!
  const main = command
    .split(/\s+/)
    .find((token) => /(?:Application|Launcher|Main|Server)$/.test(token) && !token.startsWith('-'))
  return main?.split('.').pop() || 'Java ' + pid
}
function internal(command: string) {
  return /sun\.tools\.(jcmd|jps|jstat)\.|insight(?:-[\da-f-]+)?\.jar\b|^jdk\.jcmd\//i.test(command)
}

async function processes(route: Route) {
  const local = !route.client && !route.container
  const mac = local && process.platform === 'darwin'
  const args = mac ? macList : local && process.platform === 'win32' ? windowsList : ['sh', '-c', linuxList]
  const out = await run(route, args)
  const rows = new Map<number, { stamp: string; user: string; command: string }>()
  for (const line of out.split(/\r?\n/)) {
    const match = mac
      ? /^\s*(\d+)\s+(.{24})\s+(\S+)\s+(.+)$/.exec(line)
      : /^(\d+)\t(\d+)\t([^\t]*)\t(.*)$/.exec(line)
    if (!match || (mac && !/^(?:.*\/)?java(?:\s|$)/.test(match[4].split(/\s+-/)[0]))) continue
    if (!internal(match[4])) rows.set(+match[1], { stamp: match[2], user: match[3], command: match[4] })
  }
  return rows
}

async function list(source: string, route: Route, container?: string): Promise<Candidate[]> {
  const rows = await processes(route).catch(
    () => new Map<number, { stamp: string; user: string; command: string }>(),
  )
  const result: Candidate[] = []
  const listing = await run(route, [tool(route, 'jcmd'), '-l']).catch(() => '')
  const names = new Map<number, string>()
  for (const line of listing.split(/\r?\n/)) {
    const match = /^(\d+)\s+(.+)$/.exec(line)
    if (!match || internal(match[2]) || !+match[1]) continue
    const pid = +match[1]
    names.set(pid, match[2].split(/\s/)[0].split(/[\\/]/).pop() || '')
    if (!rows.has(pid)) rows.set(pid, { stamp: '', user: '', command: match[2] })
  }
  for (const [pid, { stamp, user, command }] of rows) {
    const display = names.get(pid)
    const name = display && !display.startsWith('-') && !display.includes('=') ? display : appName(command, pid)
    const version = /(?:jdk|jre|java)[-_]?(8|11|17|21|2[2-9])\b/i.exec(command.split(' ')[0])?.[1]
    const target = {
      id: randomUUID(),
      source,
      name: name.slice(0, 180),
      pid,
      container,
      owner: user,
      version,
      started: stamp,
    }
    const account = route.container && /^\d+:\d+$/.test(user) ? user : undefined
    result.push({ target, route: { ...route, user: account }, stamp, command })
  }
  return result
}

export async function discover(
  source: string,
  route: Route,
): Promise<{ data: Discovery; candidates: Candidate[] }> {
  const notes: string[] = []
  const candidates = await list(source, route)
  let containers = ''
  try {
    containers = await run(route, ['docker', 'ps', '--no-trunc', '--format', '{{.ID}} {{.Names}}'], 6000)
  } catch {
    notes.push('Docker 未连接或当前账号没有访问权限。')
  }
  for (const line of containers.trim().split('\n')) {
    route.signal.throwIfAborted()
    const match = /^([a-f0-9]{64}) ([\w.-]+)$/.exec(line.trim())
    if (!match) continue
    const container = match[1]
    // 先筛选有 Java 的容器，避免在无关的业务容器中逐个启动诊断工具。
    const top = await run(route, ['docker', 'top', container, '-eo', 'comm']).catch(() => '')
    if (top && !/^\s*(?:.*\/)?javaw?\s*$/m.test(top)) continue
    const child = { ...route, container }
    const listInContainer = await list(source, child, match[2])
    if (!listInContainer.length) {
      if (/^java\s*$/m.test(top)) notes.push(match[2] + ' 能看到 Java，但容器缺少进程工具或诊断权限。')
    }
    candidates.push(...listInContainer)
  }
  if (!candidates.length) notes.unshift('没有找到 Java 应用，请启动服务后刷新列表。')
  return { data: { targets: candidates.map((c) => c.target), notes }, candidates }
}

export async function check(candidate: Candidate) {
  if (!candidate.stamp) {
    const out = await run(candidate.route, [tool(candidate.route, 'jcmd'), '-l'])
    if (out.split(/\r?\n/).some((line) => line === candidate.target.pid + ' ' + candidate.command)) return
  } else {
    const current = (await processes(candidate.route)).get(candidate.target.pid)
    if (current?.stamp === candidate.stamp) return
  }
  throw new Error('进程已退出或重新启动，请刷新应用列表后重新选择。')
}

export async function basic(candidate: Candidate): Promise<Frame> {
  const { route, target } = candidate
  await check(candidate)
  const pid = String(target.pid)
  const frame: Frame = { at: Date.now() }
  try {
    const lines = (await run(route, [tool(route, 'jstat'), '-gc', pid, '1', '1'])).trim().split(/\r?\n/)
    const values = lines[1].trim().split(/\s+/).map(Number)
    const sample = Object.fromEntries(
      lines[0]
        .trim()
        .split(/\s+/)
        .map((key, i) => [key, values[i] || 0]),
    )
    if (sample.EU != null) {
      frame.heap = (sample.EU + sample.OU + sample.S0U + sample.S1U) * 1024
      frame.committed = (sample.EC + sample.OC + sample.S0C + sample.S1C) * 1024
      frame.gcMs = sample.GCT * 1000
      frame.gcCount = sample.YGC + sample.FGC + (sample.CGC || 0)
      frame.nonHeap = (sample.MU || 0) * 1024
    }
  } catch {
    /* 仅运行环境可能只有系统统计 */
  }
  if (!route.client && !route.container && process.platform === 'win32') {
    const rss = await run(route, [
      'powershell.exe',
      '-NoProfile',
      '-Command',
      '(Get-Process -Id ' + pid + ').WorkingSet64',
    ])
    if (Number(rss) > 0) frame.rss = Number(rss)
  } else {
    const data = await run(route, ['ps', '-p', pid, '-o', '%cpu=,rss=']).catch(() => '')
    const [cpu, rss] = data.trim().split(/\s+/).map(Number)
    if (rss > 0) {
      frame.cpu = cpu
      frame.rss = rss * 1024
    } else if (route.client || route.container || process.platform === 'linux') {
      const status = await run(route, ['cat', '/proc/' + pid + '/status']).catch(() => '')
      const used = /VmRSS:\s*(\d+)/.exec(status)?.[1]
      if (used) frame.rss = Number(used) * 1024
    }
  }
  if (!frame.rss && frame.heap == null) throw new Error('无法读取指标，请使用应用启动账号并检查 Java 诊断工具。')
  return frame
}
