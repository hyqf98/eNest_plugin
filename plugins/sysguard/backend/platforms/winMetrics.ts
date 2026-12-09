/**
 * Windows 快档指标：处理器、内存、磁盘、网络、显卡、电池、系统计数。
 * Windows 上起一次进程比 macOS 更贵，所以所有指标用一条 PowerShell 脚本一次取齐，输出 JSON 回来解析。
 * 这台开发机是 macOS，本文件的命令语法参照仓库里 ssh-backend 已用过的 Windows 采集脚本；
 * 未经真实 Windows 机器实测，交付时按「未实测」标注。
 */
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
$cpu=@(Get-CimInstance Win32_Processor)
$os=Get-CimInstance Win32_OperatingSystem
$mem=Get-CimInstance Win32_OperatingSystem
$disks=@(Get-CimInstance Win32_PerfRawData_PerfDisk_PhysicalDisk)
$net=@(Get-NetAdapterStatistics)
$gpu=@(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine)
$battery=Get-CimInstance Win32_Battery
$threads=(Get-Process).Count
$handles=(Get-Process | Measure-Object -Property HandleCount -Sum).Sum
$cpuPerf=@(Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor)
@{
  cpuLoad=[double]($cpu | Measure-Object -Property LoadPercentage -Average).Average
  cpuName=($cpu | Select-Object -First 1).Name
  cpuCores=($cpu | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum
  cpuClock=($cpu | Select-Object -First 1).MaxClockSpeed
  memTotal=[double]$mem.TotalVisibleMemorySize*1024
  memFree=[double]$mem.FreePhysicalMemory*1024
  memCached=[double]$mem.CachedVisibleMemorySize*1024
  swapTotal=[double]$mem.TotalVirtualMemorySize*1024
  swapFree=[double]$mem.FreeVirtualMemory*1024
  uptimeSec=((Get-Date)-$os.LastBootUpTime).TotalSeconds
  processCount=@(Get-Process).Count
  threadCount=[int]$threads
  handleCount=[double]$handles
  diskRead=($disks | Measure-Object -Property DiskReadBytesPersec -Sum).Sum
  diskWrite=($disks | Measure-Object -Property DiskWriteBytesPersec -Sum).Sum
  diskBusy=($disks | Measure-Object -Property PercentDiskTime -Average).Average
  netRx=($net | Measure-Object -Property ReceivedBytes -Sum).Sum
  netTx=($net | Measure-Object -Property SentBytes -Sum).Sum
  gpuLoad=($gpu | Measure-Object -Property UtilizationPercentage -Sum).Sum
  batteryPercent=if($battery){$battery.EstimatedChargeRemaining}else{-1}
  batteryCharging=if($battery){$battery.BatteryStatus -eq 2}else{$false}
  perCore=@($cpuPerf | Where-Object {$_.Name -ne '_Total'} | ForEach-Object {[double]$_.PercentProcessorTime})
}|ConvertTo-Json -Compress -Depth 4`

interface WindowsFastRaw {
  cpuLoad?: number
  cpuName?: string
  cpuCores?: number
  cpuClock?: number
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
  diskBusy?: number
  netRx?: number
  netTx?: number
  gpuLoad?: number
  batteryPercent?: number
  batteryCharging?: boolean
  perCore?: number[]
}

export interface WindowsFastResult {
  cpu: CpuReading | null
  memory: MemorySample
  /** 累计读写字节。Windows 的性能计数器给的是速率，不是累计值，这里换算成等效累计值由调度器统一处理 */
  diskTotalBytes: { read: number; write: number } | null
  networkTotalBytes: { received: number; sent: number } | null
  gpu: GpuSample
  battery: BatterySample
  counts: { processCount: number | null; threadCount: number | null; handleCount: number | null; uptimeSec: number | null }
  unsupported: Unsupported[]
}

/** 上一次的等效累计值。Windows 的性能计数器直接给速率，没有累计字节，用「速率 × 时间」累加出等效累计值 */
let syntheticDisk: { read: number; write: number; at: number } | null = null
let syntheticNetwork: { received: number; sent: number; at: number } | null = null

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
  const now = Date.now()
  const memory: MemorySample = {
    totalBytes: numberOrNull(raw.memTotal),
    usedBytes: raw.memTotal != null && raw.memFree != null ? Math.max(0, raw.memTotal - raw.memFree) : null,
    cachedBytes: numberOrNull(raw.memCached),
    swapTotalBytes: numberOrNull(raw.swapTotal),
    swapUsedBytes: raw.swapTotal != null && raw.swapFree != null ? Math.max(0, raw.swapTotal - raw.swapFree) : null,
  }
  const cores = Array.isArray(raw.perCore) ? raw.perCore : []
  const cpu: CpuReading | null = raw.cpuLoad != null
    ? {
        total: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 },
        perCore: cores.map(percent => percentToTimes(percent)),
        info: {
          logicalCount: numberOrNull(raw.cpuCores) ?? cores.length ?? null,
          physicalCount: null,
          // MaxClockSpeed 是标称最高频率，不是当前频率
          frequencyMhz: numberOrNull(raw.cpuClock),
          temperatureC: null,
          powerW: null,
        },
      }
    : null
  // Windows 的性能计数器没有累计字节，用「速率 × 间隔」累加成等效累计值，调度器再用它求差
  const diskTotalBytes = accumulate(syntheticDisk, now, numberOrNull(raw.diskRead) ?? 0, numberOrNull(raw.diskWrite) ?? 0)
  syntheticDisk = diskTotalBytes
  const networkTotalBytes = accumulateNetwork(syntheticNetwork, now, numberOrNull(raw.netRx) ?? 0, numberOrNull(raw.netTx) ?? 0)
  syntheticNetwork = networkTotalBytes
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

/** 把累计速率换算成等效累计字节。调度器再用两次的差值求速率，结果和直接读速率一致 */
function accumulate(previous: { read: number; write: number; at: number } | null, at: number, readRate: number, writeRate: number): { read: number; write: number; at: number } {
  if (!previous) return { read: 0, write: 0, at }
  const seconds = Math.max(0, (at - previous.at) / 1000)
  return { read: previous.read + readRate * seconds, write: previous.write + writeRate * seconds, at }
}

function accumulateNetwork(previous: { received: number; sent: number; at: number } | null, at: number, rx: number, tx: number): { received: number; sent: number; at: number } {
  if (!previous) return { received: 0, sent: 0, at }
  const seconds = Math.max(0, (at - previous.at) / 1000)
  return { received: previous.received + rx * seconds, sent: previous.sent + tx * seconds, at }
}

/** Windows 给的是瞬时百分比，换算成「两个时间片的比例」让调度器的求差逻辑通用 */
function percentToTimes(percent: number): CpuTimes {
  const busy = Math.max(0, Math.min(100, percent))
  return { user: busy, nice: 0, sys: 0, idle: 100 - busy, irq: 0 }
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}
