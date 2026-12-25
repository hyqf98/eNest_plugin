/**
 * 采样调度：按快、中两档定时读取，用相邻两帧的累计值求差得到速率和瞬时占用，再把帧推给页面。
 * 求差算法只有这一份，三个平台都把累计值交给这里。
 * 性能约束（起一个系统进程的开销远大于命令本身，所以按「每帧起几个进程」来控制）：
 * 1. 快档按用户间隔读取计数器，默认 1 秒。
 * 2. 进程列表约 150 ms、要起两个进程，放 3 秒一次的中档，不跟快档。
 * 3. 页面隐藏时只留快档（历史记录要用），进程列表停采。
 * 4. 页面不在看进程表时，进程列表也停采。
 * 5. 服务、启动项、连接不走这里，由页面打开对应页签时按需取。
 * 数据规则：
 * 1. 上一帧读不到、或计数器回绕时，速率是 null，不能画成 0。
 * 2. 新出现的进程没有上一帧数据，这一帧的占用是 null。
 * 3. 一帧没采完不发下一帧，命令慢时宁可跳过，不叠加。
 */
import type {
  CpuReading,
  CpuTimes,
  DiskRateSample,
  FastFrame,
  MediumFrame,
  NetworkRateSample,
  PlatformCollector,
  ProcessSample,
  RawProcess,
  SampleInterval,
  Unsupported,
} from '../src/shared/contracts.ts'

/** 页面隐藏时的快档间隔 */
const HIDDEN_INTERVAL_MS = 5_000
/** 进程列表间隔：全量扫一遍要起进程，不能太勤 */
const PROCESS_INTERVAL_MS = 3_000

interface PreviousFast {
  at: number
  cpu: CpuReading | null
  disk: { read: number; write: number } | null
  network: { received: number; sent: number } | null
}

interface PreviousProcesses {
  at: number
  processes: Map<number, RawProcess>
}

export interface SamplerSink {
  /** 推一帧给页面 */
  emit(frame: FastFrame | MediumFrame): void
}

export class Sampler {
  private timer: NodeJS.Timeout | null = null
  private busy = false
  private hidden = false
  private intervalMs: SampleInterval = 1000
  private stopped = true
  private processesWanted = true
  private lastProcessesAt = 0
  private previousFast: PreviousFast | null = null
  private latest: FastFrame | null = null
  private reading: Promise<FastFrame> | null = null
  private previousProcesses: PreviousProcesses | null = null

  constructor(private readonly collector: PlatformCollector, private readonly sink: SamplerSink) {}

  start(intervalMs: SampleInterval = 1000): void {
    if (!this.stopped && this.intervalMs === intervalMs) return
    this.intervalMs = intervalMs
    const starting = this.stopped
    this.stopped = false
    this.schedule(this.hidden ? HIDDEN_INTERVAL_MS : this.intervalMs)
    // 切换间隔只替换定时器，保留相邻计数器，避免重复采样和速率断点。
    if (starting) void this.tick()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) { clearInterval(this.timer); this.timer = null }
    // 停掉之后上一帧作废，重新开始时不拿很久以前的累计值求差
    this.latest = null
    this.previousFast = null
    this.previousProcesses = null
  }

  /** 页面隐藏时降频，并停掉进程列表 */
  setHidden(hidden: boolean): void {
    if (this.hidden === hidden) return
    this.hidden = hidden
    if (this.stopped) return
    this.schedule(hidden ? HIDDEN_INTERVAL_MS : this.intervalMs)
    // 回到前台立即补一帧，曲线不出现空档
    if (!hidden) void this.tick()
  }

  /** 页面是否在看进程表。不看就不扫进程列表，这是整个插件最贵的一项 */
  setProcessesWanted(wanted: boolean): void {
    this.processesWanted = wanted
    // 重新需要时立刻取一次，并让上一帧作废，避免拿很久以前的累计值求差
    if (wanted && this.previousProcesses && Date.now() - this.previousProcesses.at > PROCESS_INTERVAL_MS * 2) {
      this.previousProcesses = null
    }
    if (wanted && !this.stopped) void this.tick()
  }

  /** 页面首次进入时不等定时器，立即取一帧 */
  async tickNow(): Promise<void> {
    await this.tick()
  }

  private schedule(intervalMs: number): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = setInterval(() => { void this.tick() }, intervalMs)
    // 定时器不阻止进程退出，关闭流程由 shutdown 消息主导
    this.timer.unref?.()
  }

  private async tick(): Promise<void> {
    if (this.stopped || this.busy) return
    this.busy = true
    try {
      const frame = await this.readFastFrame()
      if (this.stopped) return
      this.sink.emit(frame)
      // 读快档期间页面可能已隐藏或切走了页签，取进程列表前再判断一次
      if (this.shouldReadProcesses()) await this.readMediumFrame()
    } catch {
      // 单帧失败不影响后续采样
    } finally {
      this.busy = false
    }
  }

  private shouldReadProcesses(): boolean {
    if (this.hidden || !this.processesWanted) return false
    return Date.now() - this.lastProcessesAt >= PROCESS_INTERVAL_MS
  }

  /** 托盘复用最近完整读数。只有首次或间隔过久才补一帧，不发事件、不写历史、不启动定时器。 */
  async overview(): Promise<FastFrame> {
    const cached = this.latest
    const age = cached ? Date.now() - cached.at : Infinity
    if (cached && age >= 0 && age <= 1500 && cached.cpu.percent != null) return cached
    const first = age < 350 && age >= 0 && cached ? cached : await this.readFastFrame()
    if (age >= 350 && age < 10_000) return first
    const wait = 350 - (Date.now() - first.at)
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
    if (this.latest && this.latest.at > first.at) return this.latest
    return this.readFastFrame()
  }

  /** 主窗口与卡片可能同时请求同一批计数器，合并在途读取，避免并行拉起两份系统命令。 */
  private readFastFrame(): Promise<FastFrame> {
    this.reading ??= this.collectFast().finally(() => { this.reading = null })
    return this.reading
  }

  private async collectFast(): Promise<FastFrame> {
    const reading = await this.collector.readFast()
    const at = Date.now()
    const previous = this.previousFast
    const elapsedMs = previous ? at - previous.at : 0
    const unsupported: Unsupported[] = [...reading.unsupported]

    // 上一帧的处理器读数还没有时，占用留给空值，先报出核数等信息
    let cpu: FastFrame['cpu'] = reading.cpu
      ? { ...reading.cpu.info, percent: null, perCore: null }
      : emptyCpuInfo()
    if (reading.cpu) {
      if (previous?.cpu) {
        cpu = { ...reading.cpu.info, ...cpuPercentBetween(previous.cpu, reading.cpu) }
      } else {
        unsupported.push({ key: 'cpu.percent', reason: '等待第二帧采样' })
      }
    }

    const disk: DiskRateSample = {
      readBytesPerSec: rate(previous?.disk?.read, reading.diskTotalBytes?.read, elapsedMs),
      writeBytesPerSec: rate(previous?.disk?.write, reading.diskTotalBytes?.write, elapsedMs),
      activePercent: null,
    }
    const network: NetworkRateSample = {
      receivedBytesPerSec: rate(previous?.network?.received, reading.networkTotalBytes?.received, elapsedMs),
      sentBytesPerSec: rate(previous?.network?.sent, reading.networkTotalBytes?.sent, elapsedMs),
    }

    this.previousFast = {
      at,
      cpu: reading.cpu,
      disk: reading.diskTotalBytes,
      network: reading.networkTotalBytes,
    }
    const frame: FastFrame = {
      tier: 'fast',
      at,
      cpu,
      memory: reading.memory,
      disk,
      network,
      gpu: reading.gpu,
      battery: reading.battery,
      counts: reading.counts,
      unsupported,
    }
    this.latest = frame
    return frame
  }

  private async readMediumFrame(): Promise<void> {
    const raw = await this.collector.readProcesses()
    if (this.stopped || this.hidden || !this.processesWanted) return
    const at = Date.now()
    this.lastProcessesAt = at
    const previous = this.previousProcesses
    const elapsedMs = previous ? at - previous.at : 0
    const current = new Map<number, RawProcess>()
    const unsupported: Unsupported[] = []
    let missingDisk = false
    let missingNetwork = false
    let missingGpu = false
    let sawAny = false

    const processes: ProcessSample[] = raw.map(item => {
      current.set(item.pid, item)
      sawAny ||= true
      const before = previous?.processes.get(item.pid)
      // 进程号被复用时身份串会变，当作新进程处理
      const sameProcess = before != null && before.identity === item.identity
      let cpuPercent: number | null = null
      if (sameProcess && item.cpuTimeSec != null && before.cpuTimeSec != null && elapsedMs > 0) {
        const delta = item.cpuTimeSec - before.cpuTimeSec
        if (delta >= 0) cpuPercent = (delta * 100_000) / elapsedMs
      }
      missingDisk ||= item.diskReadBytes == null || item.diskWriteBytes == null
      missingNetwork ||= item.networkBytes == null
      missingGpu ||= item.gpuPercent == null
      return {
        pid: item.pid,
        parentPid: item.parentPid,
        identity: item.identity,
        name: item.name,
        path: item.path,
        commandLine: item.commandLine,
        user: item.user,
        cpuPercent,
        memoryBytes: item.memoryBytes,
        diskReadBytesPerSec: sameProcess ? rate(before.diskReadBytes, item.diskReadBytes, elapsedMs) : null,
        diskWriteBytesPerSec: sameProcess ? rate(before.diskWriteBytes, item.diskWriteBytes, elapsedMs) : null,
        networkBytesPerSec: sameProcess ? rate(before.networkBytes, item.networkBytes, elapsedMs) : null,
        gpuPercent: item.gpuPercent,
        threadCount: item.threadCount,
        handleCount: item.handleCount,
        startTimeMs: item.startTimeMs,
        hasWindow: item.hasWindow,
        isOsComponent: item.isOsComponent,
      }
    })

    if (sawAny && missingDisk) unsupported.push({ key: 'process.disk', reason: '此平台不提供每个进程的磁盘读写' })
    if (sawAny && missingNetwork) unsupported.push({ key: 'process.network', reason: '此平台不提供每个进程的网络用量' })
    if (sawAny && missingGpu) unsupported.push({ key: 'process.gpu', reason: '此平台不提供每个进程的显卡占用' })

    this.previousProcesses = { at, processes: current }
    const frame: MediumFrame = { tier: 'medium', at, processes, unsupported }
    this.sink.emit(frame)
  }
}

/** 两帧之间的整机与每核占用 */
export function cpuPercentBetween(before: CpuReading, after: CpuReading): Pick<FastFrame['cpu'], 'percent' | 'perCore'> {
  const perCore = after.perCore.map((current, index) => {
    const previous = before.perCore[index]
    return previous ? percentOfDelta(previous, current) : null
  })
  return {
    percent: percentOfDelta(before.total, after.total),
    perCore: perCore.length && perCore.every((value): value is number => value != null) ? perCore : null,
  }
}

function percentOfDelta(before: CpuTimes, after: CpuTimes): number | null {
  const idle = after.idle - before.idle
  const total = after.user - before.user + (after.nice - before.nice) + (after.sys - before.sys) + idle + (after.irq - before.irq)
  if (!(total > 0)) return null
  return Math.max(0, Math.min(100, 100 * (1 - idle / total)))
}

/** 累计值增量换算成每秒速率。回绕或上一帧缺失时返回 null */
function rate(previous: number | null | undefined, current: number | null | undefined, elapsedMs: number): number | null {
  if (previous == null || current == null || !(elapsedMs > 0)) return null
  const delta = current - previous
  if (delta < 0) return null
  return (delta / elapsedMs) * 1000
}

function emptyCpuInfo(): FastFrame['cpu'] {
  return {
    percent: null,
    perCore: null,
    logicalCount: null,
    physicalCount: null,
    frequencyMhz: null,
    temperatureC: null,
    powerW: null,
  }
}
