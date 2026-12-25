/**
 * macOS 平台实现：把指标、进程、系统、写操作四个文件拼成统一的 PlatformCollector。
 * 速率和瞬时占用不在这里算，只把累计值交给调度器。
 * 快档一帧起 5 个进程：vm_stat、sysctl、ioreg（磁盘）、netstat、ioreg（显卡）；电池 30 秒才取一次。
 */
import { uptime } from 'node:os'
import type { FastReading, PlatformCollector, RawProcess, SystemCounts } from '../../src/shared/contracts.ts'
import { readBattery, readCpuSnapshot, readDiskSnapshot, readGpu, readMemoryAndCounts, readNetworkSnapshot } from './macMetrics.ts'
import { readOneProcess, readProcesses } from './macProcesses.ts'
import { findFileLocks, killProcess, removeStartupItem, serviceAction, setServiceStartKind, setStartupEnabled } from './macActions.ts'
import { readConnections, readHardware, readServices, readStartupItems } from './macSystem.ts'

export class MacCollector implements PlatformCollector {
  readonly platform = 'darwin' as const
  /** macOS 没有开放断开单条连接的办法，入口据此回复「此平台不支持」 */
  readonly canDisconnect = false
  private hardwareCache: Awaited<ReturnType<PlatformCollector['readHardware']>> | null = null

  async readFast(): Promise<FastReading> {
    const unsupported: FastReading['unsupported'] = []
    const [cpu, memoryAndCounts, diskTotalBytes, networkTotalBytes, gpu, battery] = await Promise.all([
      readCpuSnapshot(unsupported),
      readMemoryAndCounts(),
      readDiskSnapshot(),
      readNetworkSnapshot(),
      readGpu(unsupported),
      readBattery(),
    ])
    if (!diskTotalBytes) unsupported.push({ key: 'disk.rate', reason: '磁盘累计计数器不可读' })
    if (!networkTotalBytes) unsupported.push({ key: 'network.rate', reason: '网络累计计数器不可读' })
    // 进程数由中档的进程列表给出，这里不重复取
    const counts: SystemCounts = {
      processCount: null,
      threadCount: memoryAndCounts.threadCount,
      handleCount: memoryAndCounts.handleCount,
      uptimeSec: Math.floor(uptime()),
    }
    return { cpu, memory: memoryAndCounts.memory, diskTotalBytes, networkTotalBytes, gpu, battery, counts, unsupported }
  }

  async readProcesses(): Promise<RawProcess[]> {
    return readProcesses()
  }

  async readProcess(pid: number): Promise<RawProcess | null> {
    // 进程号可能被复用，身份串由调用方比对
    return readOneProcess(pid)
  }

  readServices = readServices
  readStartupItems = readStartupItems
  readConnections = readConnections

  async readHardware(): Promise<Awaited<ReturnType<PlatformCollector['readHardware']>>> {
    // 硬件信息基本不变，只读一次；读失败会抛错，不缓存，下次再试
    if (!this.hardwareCache) this.hardwareCache = await readHardware()
    return this.hardwareCache
  }

  async isElevated(): Promise<boolean> {
    return process.getuid?.() === 0
  }

  killProcess = killProcess
  serviceAction = serviceAction
  setServiceStartKind = setServiceStartKind
  setStartupEnabled = setStartupEnabled
  removeStartupItem = removeStartupItem

  async disconnect(): Promise<void> {
    throw new Error('macOS 不支持断开单个网络连接')
  }

  findFileLocks = findFileLocks
}
