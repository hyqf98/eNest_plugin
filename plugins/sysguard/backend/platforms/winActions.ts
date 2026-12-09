/**
 * Windows 写操作与硬件信息。
 * 需要管理员权限的操作经「以管理员身份启动」弹系统授权框（UAC 由系统接管），
 * 这是仓库里环境变量插件已经用过的做法。命令语法未经真实 Windows 机器实测。
 */
import { run, stdoutOf } from './shared.ts'
import { powershellPath } from './winMetrics.ts'
import { assertSafeIdentifier } from '../actions.ts'
import type {
  HardwareDisk,
  HardwareGpu,
  HardwareInfo,
  HardwareMemory,
  HardwareNetwork,
} from '../../src/shared/contracts.ts'

const PS_ARGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command']

/**
 * 以管理员身份执行。把脚本写进一个临时文件再用「以管理员身份启动」跑它，
 * 避免多层引号转义出错。用户在系统授权框点「否」时返回失败。
 */
async function runElevated(script: string): Promise<void> {
  // 用 -EncodedCommand 传脚本，绕开命令行引号与换行的问题
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  const inner = `Start-Process -FilePath '${powershellPath()}' -ArgumentList '-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${encoded}' -Verb RunAs -Wait -WindowStyle Hidden`
  const result = await run(powershellPath(), [...PS_ARGS, inner], { timeoutMs: 300_000 })
  if (!result.ok) {
    const text = `${result.stderr} ${result.stdout}`
    // 用户在授权框点了「否」时系统报「操作已被用户取消」
    if (/取消|cancel|1223/i.test(text)) throw new Error('用户取消了管理员授权')
    throw new Error(text.trim() || '管理员操作失败')
  }
}

/** 先用当前身份执行，权限不足再走授权 */
async function runOrElevate(script: string, timeoutMs = 15_000): Promise<void> {
  const result = await run(powershellPath(), [...PS_ARGS, script], { timeoutMs })
  if (result.ok) return
  if (/拒绝访问|Access is denied|权限|requires elevation/i.test(`${result.stderr}${result.stdout}`)) {
    await runElevated(script)
    return
  }
  throw new Error((result.stderr || result.stdout).trim() || '操作失败')
}

export async function killProcess(pid: number, signal: 'TERM' | 'KILL' | 'INT'): Promise<void> {
  // Windows 没有信号语义：正常结束就是关闭进程，KILL 用强制结束
  const force = signal === 'KILL' ? ' -Force' : ''
  await runOrElevate(`Stop-Process -Id ${pid}${force} -ErrorAction Stop`)
}

export async function serviceAction(id: string, action: 'start' | 'stop' | 'restart'): Promise<void> {
  assertSafeIdentifier(id, '服务名')
  const quoted = `'${id.replace(/'/g, "''")}'`
  const script = action === 'start'
    ? `Start-Service -Name ${quoted} -ErrorAction Stop`
    : action === 'stop'
      ? `Stop-Service -Name ${quoted} -Force -ErrorAction Stop`
      : `Restart-Service -Name ${quoted} -Force -ErrorAction Stop`
  await runOrElevate(script, 30_000)
}

export async function setServiceStartKind(id: string, kind: 'auto' | 'manual' | 'disabled'): Promise<void> {
  assertSafeIdentifier(id, '服务名')
  const mode = kind === 'auto' ? 'Automatic' : kind === 'manual' ? 'Manual' : 'Disabled'
  const quoted = `'${id.replace(/'/g, "''")}'`
  await runOrElevate(`Set-Service -Name ${quoted} -StartupType ${mode} -ErrorAction Stop`, 30_000)
}

export async function setStartupEnabled(id: string, enabled: boolean): Promise<void> {
  // 标识形如「位置|名称」，位置里的注册表项决定改哪个键
  const [location, name] = splitStartupId(id)
  const script = buildStartupToggle(location, name, enabled)
  await runOrElevate(script, 30_000)
}

export async function removeStartupItem(id: string): Promise<void> {
  const [location, name] = splitStartupId(id)
  // 删除就是在注册表里移除对应的值，或者删掉启动文件夹里的快捷方式
  const script = buildStartupRemove(location, name)
  await runOrElevate(script, 30_000)
}

function splitStartupId(id: string): [string, string] {
  const separator = id.indexOf('|')
  if (separator < 0) throw new Error('启动项标识无效')
  return [id.slice(0, separator), assertSafeIdentifier(id.slice(separator + 1), '启动项名称')]
}

/** 启动项在注册表里的位置映射到注册表路径；启用/禁用写 StartupApproved 键 */
function startupRegistryPath(location: string): string | null {
  const text = location.toLowerCase()
  if (text.includes('hkcu') || text.includes('current user') || text.includes('当前用户')) return 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
  if (text.includes('hklm') || text.includes('common') || text.includes('所有用户')) return 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
  return null
}

function buildStartupToggle(location: string, name: string, enabled: boolean): string {
  const key = startupRegistryPath(location)
  const safeName = name.replace(/'/g, "''")
  if (!key) {
    // 启动文件夹里的项目：改文件名前缀不现实，这里只支持注册表项
    throw new Error('这个启动项不支持直接启用或禁用，请用系统设置管理')
  }
  const approved = key.replace('CurrentVersion\\Run', 'Explorer\\StartupApproved\\Run')
  const flag = enabled ? '02' : '03'
  // StartupApproved 的值是二进制，第一字节 02 表示启用、03 表示禁用
  return `$path='${approved}';if(!(Test-Path $path)){New-Item -Path $path -Force|Out-Null};$bytes=[byte[]](0x${flag},0,0,0,0,0,0,0,0,0,0,0);Set-ItemProperty -Path $path -Name '${safeName}' -Value $bytes -Type Binary -ErrorAction Stop`
}

function buildStartupRemove(location: string, name: string): string {
  const key = startupRegistryPath(location)
  if (!key) throw new Error('这个启动项不支持删除，请用系统设置管理')
  const safeName = name.replace(/'/g, "''")
  return `Remove-ItemProperty -Path '${key}' -Name '${safeName}' -ErrorAction Stop`
}

/** 断开 IPv4 的 TCP 连接。Windows 用 SetTcpEntry 删除连接控制块，需要管理员 */
export async function disconnect(token: string): Promise<void> {
  const parts = token.split('|')
  if (parts.length < 5) throw new Error('连接标识无效')
  const localAddress = parts[1]
  const localPort = Number(parts[2])
  const remoteAddress = parts[3]
  const remotePort = Number(parts[4])
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(localAddress) || !/^\d+\.\d+\.\d+\.\d+$/.test(remoteAddress) || !Number.isInteger(localPort) || !Number.isInteger(remotePort)) {
    throw new Error('只支持断开 IPv4 的 TCP 连接')
  }
  // MIB_TCPROW2 结构体，状态 12 表示删除控制块
  const script = `
$row = New-Object byte[] 20
[BitConverter]::GetBytes([uint32]12).CopyTo($row,0)
[BitConverter]::GetBytes([uint32](${localPort})).CopyTo($row,4)
[BitConverter]::GetBytes([System.Net.IPAddress]::Parse('${localAddress}').GetAddressBytes()).CopyTo($row,8)
[BitConverter]::GetBytes([uint32](${remotePort})).CopyTo($row,12)
[BitConverter]::GetBytes([System.Net.IPAddress]::Parse('${remoteAddress}').GetAddressBytes()).CopyTo($row,16)
$result = [Win32Helper]::SetTcpEntry($row)
if($result -ne 0){throw "SetTcpEntry 失败：$result"}`
  await runElevated(script)
}

/* ------------------------------------------------------------------ */
/* 文件占用与硬件                                                        */
/* ------------------------------------------------------------------ */

export async function findFileLocks(): Promise<{ pid: number; name: string }[]> {
  // Windows 上查文件占用要用重启管理接口，多层嵌套的系统接口在无法实测的情况下容易出错，
  // 这一项先如实标注为不支持；macOS 用 lsof 已实现。
  throw new Error('Windows 暂不支持查询文件占用')
}

const HARDWARE_SCRIPT = `
$ErrorActionPreference='SilentlyContinue'
$cs=Get-CimInstance Win32_ComputerSystem
$os=Get-CimInstance Win32_OperatingSystem
$cpu=@(Get-CimInstance Win32_Processor)
$mem=@(Get-CimInstance Win32_PhysicalMemory)
$disks=@(Get-CimInstance Win32_DiskDrive)
$net=@(Get-NetAdapter)
$gpu=@(Get-CimInstance Win32_VideoController)
@{
  model=$cs.Model
  osName=$os.Caption
  osVersion=$os.Version
  cpuName=($cpu | Select-Object -First 1).Name
  cpuPhysical=($cpu | Measure-Object -Property NumberOfCores -Sum).Sum
  cpuLogical=($cpu | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum
  cpuClock=($cpu | Select-Object -First 1).MaxClockSpeed
  memTotal=($mem | Measure-Object -Property Capacity -Sum).Sum
  memType=($mem | Select-Object -First 1).SMBIOSMemoryType
  memSpeed=($mem | Select-Object -First 1).Speed
  memSlotsUsed=$mem.Count
  disks=@($disks | ForEach-Object { @{ name=$_.Model; kind=$_.MediaType; total=[double]$_.Size } })
  networks=@($net | ForEach-Object { @{ name=$_.Name; iface=$_.InterfaceDescription; kind=$_.InterfaceDescription; speed=$_.LinkSpeed; mac=$_.MacAddress } })
  gpus=@($gpu | ForEach-Object { @{ name=$_.Name; driver=$_.DriverVersion } })
}|ConvertTo-Json -Compress -Depth 5`

export async function readHardware(): Promise<HardwareInfo> {
  const output = stdoutOf(await run(powershellPath(), [...PS_ARGS, HARDWARE_SCRIPT], { timeoutMs: 15_000, maxBuffer: 4 * 1024 * 1024 }))
  const empty: HardwareInfo = {
    model: null, osName: null, osVersion: null,
    cpu: { name: null, physicalCount: null, performanceCores: null, efficiencyCores: null, baseClockGhz: null, logicalCount: null },
    memory: { totalBytes: null, formFactor: null, speedMts: null, slotsUsed: null, slotsTotal: null, type: null },
    disks: [], networks: [], gpus: [],
  }
  if (!output) return empty
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(output) as Record<string, unknown>
  } catch {
    return empty
  }
  const memory: HardwareMemory = {
    totalBytes: numeric(raw.memTotal),
    formFactor: null,
    speedMts: numeric(raw.memSpeed),
    slotsUsed: numeric(raw.memSlotsUsed),
    slotsTotal: null,
    type: memoryTypeName(numeric(raw.memType)),
  }
  const disks: HardwareDisk[] = arrayOf(raw.disks).map(item => ({
    name: text(item.name),
    kind: text(item.kind),
    totalBytes: numeric(item.total),
    mount: null,
  }))
  const networks: HardwareNetwork[] = arrayOf(raw.networks).map(item => ({
    name: text(item.name),
    interfaceName: text(item.iface),
    kind: text(item.kind),
    linkSpeedMbps: parseLinkSpeed(text(item.speed)),
    ipv4: null,
    ipv6: null,
    macAddress: text(item.mac),
  }))
  const gpus: HardwareGpu[] = arrayOf(raw.gpus).map(item => ({
    name: text(item.name),
    dedicatedTotalBytes: null,
    driverVersion: text(item.driver),
  }))
  return {
    model: text(raw.model),
    osName: text(raw.osName),
    osVersion: text(raw.osVersion),
    cpu: {
      name: text(raw.cpuName),
      physicalCount: numeric(raw.cpuPhysical),
      performanceCores: null,
      efficiencyCores: null,
      baseClockGhz: numeric(raw.cpuClock) != null ? (numeric(raw.cpuClock) as number) / 1000 : null,
      logicalCount: numeric(raw.cpuLogical),
    },
    memory,
    disks,
    networks,
    gpus,
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function numeric(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function arrayOf(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value as Record<string, unknown>[]
  return value && typeof value === 'object' ? [value as Record<string, unknown>] : []
}

/** LinkSpeed 形如「1 Gbps」「100 Mbps」 */
function parseLinkSpeed(value: string | null): number | null {
  if (!value) return null
  const matched = /([\d.]+)\s*(G|M|K)?bps/i.exec(value)
  if (!matched) return null
  const amount = Number(matched[1])
  if (!Number.isFinite(amount)) return null
  const unit = (matched[2] ?? '').toUpperCase()
  return unit === 'G' ? amount * 1000 : unit === 'K' ? amount / 1000 : amount
}

function memoryTypeName(code: number | null): string | null {
  const types: Record<number, string> = { 20: 'DDR', 21: 'DDR2', 22: 'DDR2 FB-DIMM', 24: 'DDR3', 26: 'DDR4', 34: 'DDR5' }
  return code != null ? types[code] ?? null : null
}
