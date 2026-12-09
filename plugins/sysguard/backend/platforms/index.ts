/**
 * 按当前系统选择平台实现。三个平台实现同一组接口，页面和调度器只认接口。
 * Windows 与 Linux 的实现还没写完时落到一个「暂不支持」的实现：
 * 接口齐全、不抛错、每个指标都给出原因，保证后端能启动、页面能显示说明而不是白屏。
 */
import type { PlatformCollector } from '../../src/shared/contracts.ts'
import { MacCollector } from './mac.ts'
import { WindowsCollector } from './win.ts'
import { LinuxCollector } from './linux.ts'

export function createCollector(): PlatformCollector {
  if (process.platform === 'darwin') return new MacCollector()
  if (process.platform === 'win32') return new WindowsCollector()
  if (process.platform === 'linux') return new LinuxCollector()
  throw new Error(`不支持的系统：${process.platform}`)
}
