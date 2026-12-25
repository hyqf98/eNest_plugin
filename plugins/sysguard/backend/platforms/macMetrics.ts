/**
 * macOS 快档指标：处理器、内存、磁盘、网络、显卡、电池、系统计数。
 * 每项各自失败各自返回 null，一项读不到不影响同帧的其他项。
 * 速率不在这里算：这里只给累计值，由 sampler 对相邻两帧求差。
 */
import os from 'node:os'
import { markUnsupported, matchNumber, run, stdoutOf, toNumber } from './shared.ts'
import type {
  BatterySample,
  CpuReading,
  CpuTimes,
  GpuSample,
  MemorySample,
  Unsupported,
} from '../../src/shared/contracts.ts'

export interface DiskSnapshot { read: number; write: number; operations: number }
export interface NetworkSnapshot { received: number; sent: number }

const MIB = 1024 ** 2
let physicalCores: number | null | undefined
/** 两次 os.cpus() 之间才有瞬时占用，单次读到的是开机以来的平均值 */
export async function readCpuSnapshot(unsupported: Unsupported[]): Promise<CpuReading | null> {
  let cores: os.CpuInfo[]
  try {
    cores = os.cpus()
  } catch {
    markUnsupported(unsupported, 'cpu', '读取处理器信息失败')
    return null
  }
  if (!cores.length) {
    markUnsupported(unsupported, 'cpu', '读不到逻辑处理器')
    return null
  }
  if (physicalCores === undefined) {
    physicalCores = (await countPhysicalCores()) ?? null
  }
  markUnsupported(unsupported, 'cpu.frequency', 'Apple 芯片不向普通程序开放实时频率')
  markUnsupported(unsupported, 'cpu.temperature', 'macOS 不向普通程序开放温度传感器')
  markUnsupported(unsupported, 'cpu.power', '读取功率需要管理员权限')
  const perCore = cores.map(core => ({ ...core.times }))
  return {
    total: sumTimes(perCore),
    perCore,
    info: {
      logicalCount: cores.length,
      physicalCount: physicalCores ?? null,
      frequencyMhz: null,
      temperatureC: null,
      powerW: null,
    },
  }
}

function sumTimes(cores: CpuTimes[]): CpuTimes {
  return cores.reduce<CpuTimes>(
    (sum, core) => ({ user: sum.user + core.user, nice: sum.nice + core.nice, sys: sum.sys + core.sys, idle: sum.idle + core.idle, irq: sum.irq + core.irq }),
    { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 },
  )
}

async function countPhysicalCores(): Promise<number | null> {
  // Apple 芯片按性能档分组给物理核数，各组相加
  let total = 0
  for (const level of [0, 1, 2, 3]) {
    const value = await sysctlNumber(`hw.perflevel${level}.physicalcpu`)
    if (value != null) total += value
  }
  return total > 0 ? total : sysctlNumber('hw.physicalcpu')
}

async function sysctlNumber(name: string): Promise<number | null> {
  const result = await run('sysctl', ['-n', name], { timeoutMs: 1_500 })
  return result.ok ? toNumber(result.stdout) : null
}

/* ------------------------------------------------------------------ */

export interface MemoryReading {
  memory: MemorySample
  /** 顺带取到的系统线程数和打开文件数，和交换用量共用同一次 sysctl */
  threadCount: number | null
  handleCount: number | null
}

/**
 * 内存明细和系统计数。交换用量、线程数、文件数三个 sysctl 键合成一次调用，
 * 加上 vm_stat 一共起 2 个进程。
 * sysctl 输出带键名，按键名取值；不按行号对应，某个键在个别系统上缺失时也不会串行。
 */
export async function readMemoryAndCounts(): Promise<MemoryReading> {
  const totalBytes = os.totalmem()
  const [vmStat, sysctlResult] = await Promise.all([
    run('vm_stat', [], { timeoutMs: 1_500 }),
    run('sysctl', ['vm.swapusage', 'kern.num_threads', 'kern.num_files'], { timeoutMs: 1_500 }),
  ])
  const memory: MemorySample = { totalBytes, usedBytes: null, cachedBytes: null, swapTotalBytes: null, swapUsedBytes: null }
  const swapText = sysctlValue(sysctlResult.stdout, 'vm.swapusage')
  const swapTotalMib = matchNumber(/total = ([\d.]+)M/, swapText)
  const swapUsedMib = matchNumber(/used = ([\d.]+)M/, swapText)
  memory.swapTotalBytes = swapTotalMib != null ? swapTotalMib * MIB : null
  memory.swapUsedBytes = swapUsedMib != null ? swapUsedMib * MIB : null

  const text = stdoutOf(vmStat)
  if (text) {
    const pageSize = matchNumber(/page size of (\d+) bytes/, text) ?? 4096
    const pages = (label: string): number => matchNumber(new RegExp(`^Pages ${label}:\\s+(\\d+)\\.`, 'm'), text) ?? 0
    // 已用 = 总量减去空闲、非活跃和推测页；非活跃页算作可回收缓存
    const reclaimable = (pages('free') + pages('inactive') + pages('speculative')) * pageSize
    memory.usedBytes = Math.max(0, totalBytes - reclaimable)
    memory.cachedBytes = (pages('inactive') + pages('speculative')) * pageSize
  }
  return {
    memory,
    threadCount: toNumber(sysctlValue(sysctlResult.stdout, 'kern.num_threads')),
    handleCount: toNumber(sysctlValue(sysctlResult.stdout, 'kern.num_files')),
  }
}

/** 从带键名的 sysctl 输出里取一个键的值，每行形如「kern.num_threads: 20480」；键缺失时返回空串 */
function sysctlValue(output: string, key: string): string {
  const matched = new RegExp(`^${key.replace(/\./g, '\\.')}: (.*)$`, 'm').exec(output)
  return matched ? matched[1] : ''
}

/* ------------------------------------------------------------------ */

/** ioreg 里每块盘的累计读写字节。键名形如 "Bytes (Read)"=123，等号两侧没有空格。-d 1 只取一层，输出从 9 KB 降到 1 KB */
export async function readDiskSnapshot(): Promise<DiskSnapshot | null> {
  const result = await run('ioreg', ['-r', '-d', '1', '-c', 'IOBlockStorageDriver', '-w', '0'], { timeoutMs: 2_000 })
  const text = stdoutOf(result)
  if (!text) return null
  const blocks = text.match(/"Statistics" = \{[^}]*\}/g)
  if (!blocks?.length) return null
  let read = 0
  let write = 0
  let operations = 0
  for (const block of blocks) {
    read += matchNumber(/"Bytes \(Read\)"=(\d+)/, block) ?? 0
    write += matchNumber(/"Bytes \(Write\)"=(\d+)/, block) ?? 0
    operations += (matchNumber(/"Operations \(Read\)"=(\d+)/, block) ?? 0) + (matchNumber(/"Operations \(Write\)"=(\d+)/, block) ?? 0)
  }
  return { read, write, operations }
}

/** netstat -ibn 每行一个地址；跳过链路层行和回环，收在第 7 列、发在第 10 列 */
export async function readNetworkSnapshot(): Promise<NetworkSnapshot | null> {
  const result = await run('netstat', ['-ibn'], { timeoutMs: 2_000 })
  const text = stdoutOf(result)
  if (!text) return null
  const perInterface = new Map<string, { received: number; sent: number }>()
  for (const line of text.split('\n').slice(1)) {
    const columns = line.trim().split(/\s+/)
    if (columns.length < 10 || columns[1].startsWith('<Link#')) continue
    const name = columns[0].replace(/\*$/, '')
    if (name === 'lo0') continue
    const received = Number(columns[6])
    const sent = Number(columns[9])
    if (!Number.isFinite(received) || !Number.isFinite(sent)) continue
    // 同一网卡可能有多个地址行，取最大的那行，避免重复累加
    const current = perInterface.get(name)
    perInterface.set(name, {
      received: Math.max(current?.received ?? 0, received),
      sent: Math.max(current?.sent ?? 0, sent),
    })
  }
  if (!perInterface.size) return null
  let received = 0
  let sent = 0
  for (const value of perInterface.values()) {
    received += value.received
    sent += value.sent
  }
  return { received, sent }
}

/* ------------------------------------------------------------------ */

const GPU_INTERVAL_MS = 2_000
const GPU_STALE_MS = 10_000
let gpuCache: { at: number; value: GpuSample; reason: string | null } | null = null

/**
 * 显卡利用率。ioreg 每次都要读整棵系统设备树，是快档里最贵的一项（约 15 ms，且没有更便宜的写法），
 * 而利用率变化平缓，所以 2 秒读一次，中间的帧沿用上次的读数。
 * 读失败不写缓存；超过 10 秒没有新读数就不再沿用旧值，避免一直显示过期数据。
 * 「不支持」的原因跟着缓存走，否则缓存命中的那帧不带原因，页面提示会闪烁。
 */
export async function readGpu(unsupported: Unsupported[]): Promise<GpuSample> {
  const now = Date.now()
  if (gpuCache && now - gpuCache.at < GPU_INTERVAL_MS) {
    if (gpuCache.reason) markUnsupported(unsupported, 'gpu', gpuCache.reason)
    return gpuCache.value
  }
  const reason: Unsupported[] = []
  const value = await readGpuNow(reason)
  if (value) gpuCache = { at: now, value, reason: reason[0]?.reason ?? null }
  const fresh = gpuCache && now - gpuCache.at < GPU_STALE_MS
  const current = fresh ? gpuCache : null
  if (current?.reason) markUnsupported(unsupported, 'gpu', current.reason)
  return current?.value ?? EMPTY_GPU
}

async function readGpuNow(unsupported: Unsupported[]): Promise<GpuSample | null> {
  const result = await run('ioreg', ['-r', '-d', '1', '-c', 'IOAccelerator', '-w', '0'], { timeoutMs: 2_000 })
  // 命令没跑成功时读数不可信，返回 null 让下一帧重试
  if (!result.ok) return null
  const text = result.stdout
  // 命令成功但没有输出，说明这台机器没有这类显卡节点
  if (!text.trim()) {
    markUnsupported(unsupported, 'gpu', '这台机器没有可报告利用率的显卡')
    return EMPTY_GPU
  }
  const block = /"PerformanceStatistics" = \{([^}]*)\}/.exec(text)?.[1]
  if (!block) {
    markUnsupported(unsupported, 'gpu', '显卡不报告利用率')
    return EMPTY_GPU
  }
  const field = (label: string): number | null => matchNumber(new RegExp(`"${label}"=(\\d+)`), block)
  const device = field('Device Utilization %')
  const engines = ['Renderer Utilization %', 'Tiler Utilization %']
    .map(label => ({ name: label.replace(' Utilization %', ''), percent: field(label) }))
    .filter((item): item is { name: string; percent: number } => item.percent != null)
  return {
    percent: device != null ? Math.max(0, Math.min(100, device)) : engines[0]?.percent ?? null,
    engines: engines.length ? engines : null,
    // 苹果芯片的显存与内存共用，这里给已分配的量
    dedicatedUsedBytes: field('In use system memory'),
    dedicatedTotalBytes: null,
    temperatureC: null,
    powerW: null,
  }
}

const EMPTY_GPU: GpuSample = { percent: null, engines: null, dedicatedUsedBytes: null, dedicatedTotalBytes: null, temperatureC: null, powerW: null }

const BATTERY_INTERVAL_MS = 30_000
let batteryCache: { at: number; value: BatterySample } | null = null

/**
 * 电池状态。电量几秒才变一次、台式机根本没有电池，没必要每秒起一个进程去读，
 * 所以 30 秒取一次并缓存。读失败不写缓存，下一帧重试，避免把「没读到」当成「没有电池」。
 */
export async function readBattery(): Promise<BatterySample> {
  if (batteryCache && Date.now() - batteryCache.at < BATTERY_INTERVAL_MS) return batteryCache.value
  const value = await readBatteryNow()
  if (value) batteryCache = { at: Date.now(), value }
  return value ?? NO_BATTERY
}

async function readBatteryNow(): Promise<BatterySample | null> {
  const result = await run('ioreg', ['-rc', 'AppleSmartBattery', '-w', '0'], { timeoutMs: 2_000 })
  // 命令没跑成功时读数不可信，返回 null 让下一帧重试
  if (!result.ok) return null
  const text = result.stdout
  const capacity = matchNumber(/"MaxCapacity" = (\d+)/, text)
  // 台式机没有电池：容量读出来是 0，要报「未安装」而不是 0%
  if (!capacity) return NO_BATTERY
  const current = matchNumber(/"CurrentCapacity" = (\d+)/, text)
  return {
    installed: true,
    percent: current != null ? Math.round((current / capacity) * 100) : null,
    charging: /"IsCharging" = Yes/.test(text),
    cycleCount: matchNumber(/"CycleCount" = (\d+)/, text),
  }
}

const NO_BATTERY: BatterySample = { installed: false, percent: null, charging: null, cycleCount: null }
