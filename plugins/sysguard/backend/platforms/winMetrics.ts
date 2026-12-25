/**
 * Windows 快档指标：处理器、内存、磁盘、网络、显卡、电池、系统计数。
 * Windows 上起一次进程比 macOS 更贵，所以所有指标用一条 PowerShell 脚本一次取齐，输出 JSON 回来解析。
 * 这台开发机是 macOS，本文件的命令语法参照仓库里 ssh-backend 已用过的 Windows 采集脚本；
 * 未经真实 Windows 机器实测，交付时按「未实测」标注。
 */
import { cpus } from 'node:os'
import { markUnsupported, run, stdoutOf } from './shared.ts'
import type {
  BatterySample,
  CpuReading,
  CpuTimes,
  GpuSample,
  MemorySample,
  Unsupported,
} from '../../src/shared/contracts.ts'

const POWERSHELL_ARGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command']

/** Windows PowerShell 的绝对路径，不信任 PATH（与宿主 sysInspectService 的做法一致） */
export function powershellPath(): string {
  const root = process.env.SystemRoot || 'C:\\Windows'
  return `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
}

/** 一次取齐快档指标。输出一个 JSON 对象 */
const FAST_SCRIPT = `
$ErrorActionPreference='SilentlyContinue'
$os=Get-CimInstance Win32_OperatingSystem
$mem=$os
$disks=Get-CimInstance Win32_PerfRawData_PerfDisk_PhysicalDisk -Filter "Name='_Total'"
$net=@(Get-NetAdapterStatistics)
$gpu=@(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine)
$battery=Get-CimInstance Win32_Battery
$counts=Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter "Name='_Total'"
$system=Get-CimInstance Win32_PerfFormattedData_PerfOS_System
@{
  memTotal=[double]$mem.TotalVisibleMemorySize*1024
  memFree=[double]$mem.FreePhysicalMemory*1024
  memCached=[double]$mem.CachedVisibleMemorySize*1024
  swapTotal=[double]$mem.TotalVirtualMemorySize*1024
  swapFree=[double]$mem.FreeVirtualMemory*1024
  uptimeSec=((Get-Date)-$os.LastBootUpTime).TotalSeconds
  processCount=$system.Processes
  threadCount=$system.Threads
  handleCount=$counts.HandleCount
  diskRead=$disks.DiskReadBytesPersec
  diskWrite=$disks.DiskWriteBytesPersec
  netRx=if($net.Count){($net | Measure-Object -Property ReceivedBytes -Sum).Sum}else{$null}
  netTx=if($net.Count){($net | Measure-Object -Property SentBytes -Sum).Sum}else{$null}
  gpuLoad=if($gpu.Count){($gpu | Measure-Object -Property UtilizationPercentage -Sum).Sum}else{$null}
  batteryPercent=if($battery){$battery.EstimatedChargeRemaining}else{-1}
  batteryCharging=if($battery){$battery.BatteryStatus -eq 2}else{$false}
}|ConvertTo-Json -Compress -Depth 4`

interface WindowsFastRaw {
  memTotal?: number
  memFree?: number
  memCached?: number
  swapTotal?: number
  swapFree?: number
  uptimeSec?: number
  processCount?: number
  threadCount?: number
  handleCount?: number
  diskRead?: number
  diskWrite?: number
  netRx?: number
  netTx?: number
  gpuLoad?: number
  batteryPercent?: number
  batteryCharging?: boolean
}

export interface WindowsFastResult {
  cpu: CpuReading | null
  memory: MemorySample
  diskTotalBytes: { read: number; write: number } | null
  networkTotalBytes: { received: number; sent: number } | null
  gpu: GpuSample
  battery: BatterySample
  counts: { processCount: number | null; threadCount: number | null; handleCount: number | null; uptimeSec: number | null }
  unsupported: Unsupported[]
}

export async function readFast(unsupported: Unsupported[]): Promise<WindowsFastResult> {
  const result = await run(powershellPath(), [...POWERSHELL_ARGS, FAST_SCRIPT], { timeoutMs: 6_000, maxBuffer: 4 * 1024 * 1024 })
  const text = stdoutOf(result)
  let raw: WindowsFastRaw = {}
  if (text) {
    try {
      raw = JSON.parse(text) as WindowsFastRaw
    } catch {
      raw = {}
    }
  } else {
    markUnsupported(unsupported, 'system', '读取系统指标失败')
  }
  const memory: MemorySample = {
    totalBytes: numberOrNull(raw.memTotal),
    usedBytes: raw.memTotal != null && raw.memFree != null ? Math.max(0, raw.memTotal - raw.memFree) : null,
    cachedBytes: numberOrNull(raw.memCached),
    swapTotalBytes: numberOrNull(raw.swapTotal),
    swapUsedBytes: raw.swapTotal != null && raw.swapFree != null ? Math.max(0, raw.swapTotal - raw.swapFree) : null,
  }
  // os.cpus() 给出每核累计时间，才能与相邻帧求差。瞬时百分比不能当作时间片。
  const cores = cpus()
  const perCore = cores.map(core => core.times)
  const cpu: CpuReading | null = cores.length ? {
    total: perCore.reduce<CpuTimes>((sum, core) => ({
      user: sum.user + core.user, nice: sum.nice + core.nice, sys: sum.sys + core.sys,
      idle: sum.idle + core.idle, irq: sum.irq + core.irq,
    }), { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 }),
    perCore,
    info: {
      logicalCount: cores.length,
      physicalCount: null,
      frequencyMhz: cores[0].speed > 0 ? cores[0].speed : null,
      temperatureC: null,
      powerW: null,
    },
  } : null
  // RawData 的 Persec 字段为累计字节，_Total 已包含所有磁盘；网卡同样直接返回累计字节。
  const read = numberOrNull(raw.diskRead)
  const write = numberOrNull(raw.diskWrite)
  const received = numberOrNull(raw.netRx)
  const sent = numberOrNull(raw.netTx)
  const diskTotalBytes = read != null && write != null ? { read, write } : null
  const networkTotalBytes = received != null && sent != null ? { received, sent } : null
  const gpuPercent = numberOrNull(raw.gpuLoad)
  const batteryPercent = numberOrNull(raw.batteryPercent)
  return {
    cpu,
    memory,
    diskTotalBytes,
    networkTotalBytes,
    gpu: {
      // 多个引擎的占用相加可能超过 100，截断
      percent: gpuPercent != null ? Math.min(100, gpuPercent) : null,
      engines: null,
      dedicatedUsedBytes: null,
      dedicatedTotalBytes: null,
      temperatureC: null,
      powerW: null,
    },
    battery: {
      installed: batteryPercent != null && batteryPercent >= 0,
      percent: batteryPercent != null && batteryPercent >= 0 ? batteryPercent : null,
      charging: typeof raw.batteryCharging === 'boolean' ? raw.batteryCharging : null,
      cycleCount: null,
    },
    counts: {
      processCount: numberOrNull(raw.processCount),
      threadCount: numberOrNull(raw.threadCount),
      handleCount: numberOrNull(raw.handleCount),
      uptimeSec: numberOrNull(raw.uptimeSec),
    },
    unsupported,
  }
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}
