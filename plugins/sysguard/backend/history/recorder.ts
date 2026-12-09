/**
 * 历史记录器：决定多久落一次盘、每帧记录什么。
 * 内存约束：不缓存帧，到点就把这一帧写盘然后丢掉；写入失败只跳过这一帧。
 * 记录间隔固定 5 秒（不跟页面刷新频率走），页面隐藏时照常记录，历史才连续。
 */
import type { FastFrame, MediumFrame } from '../../src/shared/contracts.ts'
import { HistoryStore, type HistoryFrame } from './store.ts'

const RECORD_INTERVAL_MS = 5_000
/** 每帧记录最忙的多少个进程 */
const TOP_LIMIT = 20
const MINUTE_MS = 60_000

export interface HistoryConfig {
  enabled: boolean
  keepDays: number
  maxBytes: number
}

export const DEFAULT_HISTORY_CONFIG: HistoryConfig = {
  enabled: true,
  keepDays: 7,
  maxBytes: 200 * 1024 * 1024,
}

export class HistoryRecorder {
  private config: HistoryConfig = { ...DEFAULT_HISTORY_CONFIG }
  private lastFast: FastFrame | null = null
  private lastTop: HistoryFrame['top'] = []
  private lastRecordAt = 0
  private lastPruneAt = 0

  constructor(private readonly store: HistoryStore) {}

  configure(config: Partial<HistoryConfig>): void {
    this.config = { ...this.config, ...config }
  }

  configValue(): HistoryConfig {
    return { ...this.config }
  }

  /** 调度器每出一帧就调一次。快档更新指标，中档更新最忙进程 */
  onFrame(frame: FastFrame | MediumFrame): void {
    if (frame.tier === 'fast') {
      this.lastFast = frame
    } else {
      this.lastTop = topProcesses(frame.processes)
    }
    if (frame.tier === 'fast') this.maybeRecord(frame.at)
  }

  /** 关闭前把最后一帧落盘，避免丢掉最后不到 5 秒的数据 */
  async flush(): Promise<void> {
    if (!this.config.enabled || !this.lastFast) return
    await this.store.append(this.toFrame(this.lastFast))
    this.lastRecordAt = this.lastFast.at
  }

  private maybeRecord(now: number): void {
    if (!this.config.enabled || now - this.lastRecordAt < RECORD_INTERVAL_MS) return
    const frame = this.lastFast
    if (!frame) return
    this.lastRecordAt = now
    // 不等写盘完成，也不保留这一帧的引用
    void this.store.append(this.toFrame(frame))
    // 每 10 分钟清理一次过期文件，不每帧都去查目录
    if (now - this.lastPruneAt > 10 * MINUTE_MS) {
      this.lastPruneAt = now
      void this.store.prune(this.config.keepDays, this.config.maxBytes)
    }
  }

  private toFrame(frame: FastFrame): HistoryFrame {
    return {
      at: frame.at,
      cpu: frame.cpu.percent,
      memUsed: frame.memory.usedBytes,
      memTotal: frame.memory.totalBytes,
      diskR: frame.disk.readBytesPerSec,
      diskW: frame.disk.writeBytesPerSec,
      netRx: frame.network.receivedBytesPerSec,
      netTx: frame.network.sentBytesPerSec,
      gpu: frame.gpu.percent,
      top: this.lastTop,
    }
  }
}

/** 最忙的进程：先按占用降序，占用为空的（新出现的进程）排最后 */
export function topProcesses(processes: MediumFrame['processes'], limit = TOP_LIMIT): HistoryFrame['top'] {
  return processes
    .filter(item => item.cpuPercent != null)
    .sort((a, b) => (b.cpuPercent ?? 0) - (a.cpuPercent ?? 0))
    .slice(0, limit)
    .map(item => ({ pid: item.pid, name: item.name, cpu: round1(item.cpuPercent), mem: item.memoryBytes ?? 0 }))
}

function round1(value: number | null): number {
  return value == null ? 0 : Math.round(value * 10) / 10
}
