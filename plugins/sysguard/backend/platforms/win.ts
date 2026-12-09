/**
 * Windows 平台实现：把指标、进程、写操作三个文件拼成统一的 PlatformCollector。
 * 本文件与它依赖的 winMetrics / winProcesses / winActions 均未经真实 Windows 机器实测，
 * 命令语法参照仓库里 ssh-backend 用过的 Windows 采集脚本，交付时按「未实测」标注。
 */
import type { FastReading, PlatformCollector, RawProcess } from '../../src/shared/contracts.ts'
import { readFast } from './winMetrics.ts'
import { readConnections, readOneProcess, readProcesses, readServices, readStartupItems } from './winProcesses.ts'
import {
  disconnect,
  findFileLocks,
  killProcess,
  readHardware,
  removeStartupItem,
  serviceAction,
  setServiceStartKind,
  setStartupEnabled,
} from './winActions.ts'

export class WindowsCollector implements PlatformCollector {
  readonly platform = 'win32' as const
  /** Windows 能用系统接口断开 IPv4 TCP 连接 */
  readonly canDisconnect = true
  private hardwareCache: Awaited<ReturnType<PlatformCollector['readHardware']>> | null = null

  async readFast(): Promise<FastReading> {
    const reading = await readFast([])
    return {
      cpu: reading.cpu,
      memory: reading.memory,
      diskTotalBytes: reading.diskTotalBytes,
      networkTotalBytes: reading.networkTotalBytes,
      gpu: reading.gpu,
      battery: reading.battery,
      counts: reading.counts,
      unsupported: reading.unsupported,
    }
  }

  async readProcesses(): Promise<RawProcess[]> {
    return readProcesses()
  }

  async readProcess(pid: number): Promise<RawProcess | null> {
    return readOneProcess(pid)
  }

  readServices = readServices
  readStartupItems = readStartupItems
  readConnections = readConnections

  async readHardware(): Promise<Awaited<ReturnType<PlatformCollector['readHardware']>>> {
    if (!this.hardwareCache) this.hardwareCache = await readHardware()
    return this.hardwareCache
  }

  async isElevated(): Promise<boolean> {
    // Windows 上用管理员令牌运行才能改系统服务
    const { run } = await import('./shared.ts')
    const { powershellPath } = await import('./winMetrics.ts')
    const result = await run(powershellPath(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)'], { timeoutMs: 4_000 })
    return result.ok && /true/i.test(result.stdout)
  }

  killProcess = killProcess
  serviceAction = serviceAction
  setServiceStartKind = setServiceStartKind
  setStartupEnabled = setStartupEnabled
  removeStartupItem = removeStartupItem
  disconnect = disconnect
  findFileLocks = findFileLocks
}
