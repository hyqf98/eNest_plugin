/**
 * Windows 进程、服务、启动项、网络连接。
 * 进程的 CPU 用累计处理器时间（和 macOS 的 ps 一致），由调度器求差得到瞬时占用；
 * 仓库里宿主旧实现在 Windows 上 CPU 列恒为 0，就是因为没做这一步求差。
 * 本文件的命令语法未经真实 Windows 机器实测。
 */
import { run, stdoutOf } from './shared.ts'
import { powershellPath } from './winMetrics.ts'
import type {
  ConnectionInfo,
  RawProcess,
  ServiceInfo,
  ServiceStartKind,
  ServiceState,
  StartupInfo,
} from '../../src/shared/contracts.ts'

const PS_ARGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command']

/** 进程列表：累计 CPU 时间、工作集、线程数、句柄数、启动时间、路径、所属用户 */
const PROCESS_SCRIPT = `
$ErrorActionPreference='SilentlyContinue'
@(Get-CimInstance Win32_Process | ForEach-Object {
  $p = $_
  $proc = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
  [pscustomobject]@{
    pid=[int]$p.ProcessId
    ppid=[int]$p.ParentProcessId
    name=$p.Name
    path=$p.ExecutablePath
    cmd=$p.CommandLine
    cpuSec=if($proc){[double]$proc.TotalProcessorTime.TotalSeconds}else{0}
    mem=[double]$p.WorkingSetSize
    threads=if($proc){[int]$proc.Threads.Count}else{0}
    handles=if($proc){[int]$proc.HandleCount}else{0}
    start=if($p.CreationDate){$p.CreationDate.ToUniversalTime().ToString('o')}else{''}
    user=if($proc){($proc.GetOwner()).User}else{''}
    hasWindow=if($proc){$proc.MainWindowHandle -ne 0}else{$false}
  }
}) | ConvertTo-Json -Compress -Depth 3`

interface WindowsProcessRaw {
  pid?: number
  ppid?: number
  name?: string
  path?: string
  cmd?: string
  cpuSec?: number
  mem?: number
  threads?: number
  handles?: number
  start?: string
  user?: string
  hasWindow?: boolean
}

export async function readProcesses(): Promise<RawProcess[]> {
  const text = stdoutOf(await run(powershellPath(), [...PS_ARGS, PROCESS_SCRIPT], { timeoutMs: 10_000, maxBuffer: 16 * 1024 * 1024 }))
  if (!text) return []
  let rows: WindowsProcessRaw[] = []
  try {
    const parsed: unknown = JSON.parse(text)
    rows = Array.isArray(parsed) ? parsed as WindowsProcessRaw[] : parsed ? [parsed as WindowsProcessRaw] : []
  } catch {
    return []
  }
  return rows.filter(row => Number.isSafeInteger(row.pid) && (row.pid ?? 0) > 0).map(row => toProcess(row))
}

function toProcess(row: WindowsProcessRaw): RawProcess {
  const path = row.path || null
  const startMs = row.start ? Date.parse(row.start) : NaN
  return {
    pid: row.pid as number,
    parentPid: Number.isSafeInteger(row.ppid) ? row.ppid as number : null,
    // 启动时间 + 路径当身份，防进程号复用
    identity: `${row.start ?? ''} ${path ?? row.name ?? ''}`,
    name: (row.name ?? '').replace(/\.exe$/i, '') || `进程 ${row.pid}`,
    path,
    commandLine: row.cmd || null,
    user: row.user || null,
    cpuTimeSec: typeof row.cpuSec === 'number' && Number.isFinite(row.cpuSec) ? row.cpuSec : null,
    memoryBytes: typeof row.mem === 'number' && Number.isFinite(row.mem) ? row.mem : null,
    diskReadBytes: null,
    diskWriteBytes: null,
    networkBytes: null,
    gpuPercent: null,
    threadCount: typeof row.threads === 'number' ? row.threads : null,
    handleCount: typeof row.handles === 'number' ? row.handles : null,
    startTimeMs: Number.isFinite(startMs) ? startMs : null,
    hasWindow: row.hasWindow === true,
    // Windows 自带组件放在 System32 下，仅作展示分组用
    isOsComponent: path != null && /\\Windows\\(System32|SysWOW64|WinSxS|servicing)\\/i.test(path),
  }
}

/** 只读一个进程，结束前复核身份用 */
export async function readOneProcess(pid: number): Promise<RawProcess | null> {
  const script = `$ErrorActionPreference='SilentlyContinue';$p=Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}';if($p){$proc=Get-Process -Id ${pid};@([pscustomobject]@{pid=[int]$p.ProcessId;ppid=[int]$p.ParentProcessId;name=$p.Name;path=$p.ExecutablePath;cmd=$p.CommandLine;cpuSec=[double]$proc.TotalProcessorTime.TotalSeconds;mem=[double]$p.WorkingSetSize;threads=[int]$proc.Threads.Count;handles=[int]$proc.HandleCount;start=if($p.CreationDate){$p.CreationDate.ToUniversalTime().ToString('o')}else{''};user='';hasWindow=$false})|ConvertTo-Json -Compress}`
  const text = stdoutOf(await run(powershellPath(), [...PS_ARGS, script], { timeoutMs: 6_000 }))
  if (!text) return null
  try {
    const parsed: unknown = JSON.parse(text)
    const row = (Array.isArray(parsed) ? parsed[0] : parsed) as WindowsProcessRaw | undefined
    return row && Number.isSafeInteger(row.pid) ? toProcess(row) : null
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ */
/* 服务                                                                 */
/* ------------------------------------------------------------------ */

const SERVICE_SCRIPT = `
$ErrorActionPreference='SilentlyContinue'
@(Get-CimInstance Win32_Service | ForEach-Object {
  [pscustomobject]@{
    id=$_.Name
    display=$_.DisplayName
    state=$_.State
    start=$_.StartMode
    pid=if($_.ProcessId){[int]$_.ProcessId}else{$null}
    desc=$_.Description
  }
}) | ConvertTo-Json -Compress -Depth 3`

export async function readServices(): Promise<ServiceInfo[]> {
  const text = stdoutOf(await run(powershellPath(), [...PS_ARGS, SERVICE_SCRIPT], { timeoutMs: 10_000, maxBuffer: 8 * 1024 * 1024 }))
  if (!text) return []
  let rows: { id?: string; display?: string; state?: string; start?: string; pid?: number; desc?: string }[] = []
  try {
    const parsed: unknown = JSON.parse(text)
    rows = Array.isArray(parsed) ? parsed : parsed ? [parsed as never] : []
  } catch {
    return []
  }
  return rows.filter(row => typeof row.id === 'string' && row.id).map(row => ({
    id: row.id as string,
    displayName: row.display || (row.id as string),
    pid: Number.isSafeInteger(row.pid) && (row.pid ?? 0) > 0 ? row.pid as number : null,
    state: toServiceState(row.state),
    startKind: toStartKind(row.start),
    startKindLabel: row.start ?? null,
    description: row.desc || null,
    // 系统级服务改动一般要管理员
    needsElevation: true,
  }))
}

function toServiceState(value: string | undefined): ServiceState {
  const state = (value ?? '').toLowerCase()
  if (state === 'running') return 'running'
  if (state === 'stopped') return 'stopped'
  if (state === 'start pending') return 'starting'
  if (state === 'stop pending') return 'stopping'
  return 'other'
}

function toStartKind(value: string | undefined): ServiceStartKind {
  const kind = (value ?? '').toLowerCase()
  if (kind === 'auto') return 'auto'
  if (kind === 'manual') return 'manual'
  if (kind === 'disabled') return 'disabled'
  return 'other'
}

/* ------------------------------------------------------------------ */
/* 启动项                                                               */
/* ------------------------------------------------------------------ */

const STARTUP_SCRIPT = `
$ErrorActionPreference='SilentlyContinue'
@(Get-CimInstance Win32_StartupCommand | ForEach-Object {
  [pscustomobject]@{ id=$_.Name; name=$_.Name; cmd=$_.Command; location=$_.Location; user=$_.User }
}) | ConvertTo-Json -Compress -Depth 3`

export async function readStartupItems(): Promise<StartupInfo[]> {
  const text = stdoutOf(await run(powershellPath(), [...PS_ARGS, STARTUP_SCRIPT], { timeoutMs: 10_000 }))
  if (!text) return []
  let rows: { id?: string; name?: string; cmd?: string; location?: string }[] = []
  try {
    const parsed: unknown = JSON.parse(text)
    rows = Array.isArray(parsed) ? parsed : parsed ? [parsed as never] : []
  } catch {
    return []
  }
  return rows.filter(row => typeof row.id === 'string' && row.id).map(row => {
    const location = row.location ?? ''
    return {
      id: `${location}|${row.id}`,
      name: row.name || (row.id as string),
      publisher: null,
      enabled: true,
      location: location || '启动项',
      locationKind: /registry|注册表/i.test(location) ? 'registry' : /startup|启动/i.test(location) ? 'folder' : 'other',
      command: row.cmd || null,
      missing: false,
      needsElevation: /common|all users|所有用户/i.test(location),
    }
  })
}

/* ------------------------------------------------------------------ */
/* 网络连接                                                             */
/* ------------------------------------------------------------------ */

const CONNECTION_SCRIPT = `
$ErrorActionPreference='SilentlyContinue'
$names=@{}
Get-Process | ForEach-Object { $names[[int]$_.Id]=$_.ProcessName }
$tcp=@(Get-NetTCPConnection | ForEach-Object {
  [pscustomobject]@{
    pid=[int]$_.OwningProcess
    name=$names[[int]$_.OwningProcess]
    proto='TCP'
    family=if($_.LocalAddress -match ':'){6}else{4}
    local=$_.LocalAddress
    lport=[int]$_.LocalPort
    remote=$_.RemoteAddress
    rport=[int]$_.RemotePort
    state=$_.State
  }
})
$udp=@(Get-NetUDPEndpoint | ForEach-Object {
  [pscustomobject]@{ pid=[int]$_.OwningProcess; name=$names[[int]$_.OwningProcess]; proto='UDP'; family=if($_.LocalAddress -match ':'){6}else{4}; local=$_.LocalAddress; lport=[int]$_.LocalPort; remote=''; rport=0; state='Listen' }
})
@($tcp+$udp) | ConvertTo-Json -Compress -Depth 3`

export async function readConnections(): Promise<ConnectionInfo[]> {
  const text = stdoutOf(await run(powershellPath(), [...PS_ARGS, CONNECTION_SCRIPT], { timeoutMs: 10_000, maxBuffer: 16 * 1024 * 1024 }))
  if (!text) return []
  let rows: { pid?: number; name?: string; proto?: string; family?: number; local?: string; lport?: number; remote?: string; rport?: number; state?: string }[] = []
  try {
    const parsed: unknown = JSON.parse(text)
    rows = Array.isArray(parsed) ? parsed : parsed ? [parsed as never] : []
  } catch {
    return []
  }
  return rows.filter(row => Number.isSafeInteger(row.lport)).map(row => ({
    pid: Number.isSafeInteger(row.pid) && (row.pid ?? 0) > 0 ? row.pid as number : null,
    processName: row.name || null,
    protocol: row.proto === 'UDP' ? 'UDP' : 'TCP',
    family: row.family === 6 ? 6 : 4,
    localAddress: row.local ?? '',
    localPort: row.lport as number,
    remoteAddress: row.remote || null,
    remotePort: row.rport ? row.rport : null,
    state: toConnectionState(row.state),
    // 断开连接时用它定位；Windows 只支持断开 IPv4 TCP
    token: `${row.pid ?? 0}|${row.local ?? ''}|${row.lport}|${row.remote ?? ''}|${row.rport ?? 0}`,
  }))
}

function toConnectionState(value: string | undefined): ConnectionInfo['state'] {
  const state = (value ?? '').toLowerCase()
  if (state === 'listen') return 'listen'
  if (state === 'established') return 'established'
  if (state === 'synsent' || state === 'syn received') return 'connecting'
  if (state.startsWith('timewait') || state.startsWith('close')) return 'closing'
  return 'other'
}
