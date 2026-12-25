/** 进程和性能共用五项概览，每张卡片直接打开对应设备的详细曲线。 */
import { memo, type CSSProperties } from 'react'
import { LiveChart } from './LiveChart'
import { CpuIcon, DiskIcon, MemoryIcon, NetworkIcon, GpuIcon } from './icons'
import { metricColors, formatBytes, formatRate, rateCeiling } from './format'
import type { CurveHistory } from './useSamples'
import type { FastFrame } from '../shared/contracts'

const icons = { cpu: CpuIcon, memory: MemoryIcon, disk: DiskIcon, network: NetworkIcon, gpu: GpuIcon }
export type Device = keyof typeof icons

interface VitalsProps {
  fast: FastFrame | null
  curve: CurveHistory
  active?: Device
  dark: boolean
  onSelect: (device: Device) => void
}

export const Vitals = memo(function Vitals({ fast, curve, active, onSelect }: VitalsProps) {
  const colors = metricColors()
  const memoryPercent = fast?.memory.totalBytes && fast.memory.usedBytes != null
    ? (fast.memory.usedBytes / fast.memory.totalBytes) * 100
    : null
  const diskTotal = fast?.disk.readBytesPerSec != null || fast?.disk.writeBytesPerSec != null
    ? (fast.disk.readBytesPerSec ?? 0) + (fast.disk.writeBytesPerSec ?? 0)
    : null
  const netTotal = fast?.network.receivedBytesPerSec != null || fast?.network.sentBytesPerSec != null
    ? (fast.network.receivedBytesPerSec ?? 0) + (fast.network.sentBytesPerSec ?? 0)
    : null

  const diskSeries = sumPairs(curve.disk)
  const netSeries = sumPairs(curve.net)
  const diskCeiling = rateCeiling(peak(diskSeries), 'disk')
  const netCeiling = rateCeiling(peak(netSeries), 'network')
  const [diskFigure, diskUnit = ''] = formatRate(diskTotal).split(' ')
  const [netFigure, netUnit = ''] = formatRate(netTotal).split(' ')
  const shortCeiling = (bytes: number) => formatBytes(bytes, { digits: 0 }) + '/s'

  const navigation = { active, onSelect }
  return (
    <div className="tm-vitals">
      <VitalCard
        device="cpu"
        name="处理器"
        color={colors.cpu}
        ceiling="100%"
        figure={fast?.cpu.percent != null ? String(Math.round(fast.cpu.percent)) : '—'}
        unit={fast?.cpu.percent != null ? '%' : ''}
        sub={cpuSub(fast)}
        points={curve.cpu}
        at={curve.at}
        max={100}
        {...navigation}
      />
      <VitalCard
        device="memory"
        name="内存"
        color={colors.mem}
        ceiling={fast?.memory.totalBytes ? formatBytes(fast.memory.totalBytes) : '—'}
        figure={fast?.memory.usedBytes != null ? formatBytes(fast.memory.usedBytes).split(' ')[0] : '—'}
        unit={fast?.memory.usedBytes != null ? ` ${formatBytes(fast.memory.usedBytes).split(' ')[1]}` : ''}
        sub={memoryPercent != null ? `${memoryPercent.toFixed(0)}%` : '—'}
        points={curve.memPercent}
        at={curve.at}
        max={100}
        {...navigation}
      />
      <VitalCard
        device="disk"
        name="磁盘"
        color={colors.disk}
        ceiling={shortCeiling(diskCeiling)}
        figure={diskFigure}
        unit={diskUnit}
        sub={diskSub(fast)}
        points={diskSeries}
        at={curve.at}
        max={diskCeiling}
        {...navigation}
      />
      <VitalCard
        device="network"
        name="网络"
        color={colors.net}
        ceiling={shortCeiling(netCeiling)}
        figure={netFigure}
        unit={netUnit}
        sub={netSub(fast)}
        points={netSeries}
        at={curve.at}
        max={netCeiling}
        {...navigation}
      />
      <VitalCard
        device="gpu"
        name="显卡"
        color={colors.gpu}
        ceiling="100%"
        figure={fast?.gpu.percent != null ? String(Math.round(fast.gpu.percent)) : '—'}
        unit={fast?.gpu.percent != null ? '%' : ''}
        sub={gpuSub(fast)}
        points={curve.gpu}
        at={curve.at}
        max={100}
        {...navigation}
      />
    </div>
  )
})

interface VitalCardProps {
  device: Device
  active?: Device
  onSelect: (device: Device) => void
  name: string
  color: string
  ceiling: string
  figure: string
  unit: string
  sub: string
  points: (number | null)[]
  at: number[]
  max: number
}

function VitalCard({ name, color, ceiling, figure, unit, sub, points, at, max, device, active, onSelect }: VitalCardProps) {
  const Icon = icons[device]
  return (
    <button type="button" className="tm-vital" aria-pressed={active === device} onClick={() => onSelect(device)}
      style={{ '--metric': color } as CSSProperties}>
      <div className="tm-vital-head">
        <span className="tm-metric-icon"><Icon size={18} /></span>
        <span className="tm-vital-name">{name}</span>
        <span className="tm-vital-ceiling">{ceiling}</span>
      </div>
      <div className="tm-vital-value">
        <span className="tm-vital-figure mono">{figure}</span>
        {unit ? <span className="tm-vital-unit">{unit.trim()}</span> : null}
      </div>
      <div className="tm-vital-sub" title={sub}>{sub.split(' · ').map(part => <span key={part}>{part}</span>)}</div>
      <div className="tm-vital-chart">
        <LiveChart at={at} lines={[{ name, color, values: points }]} max={max} rate={device === 'disk' || device === 'network'} />
      </div>
    </button>
  )
}

/** 读写、收发两分量合成合计，供卡片曲线与量程使用 */
function sumPairs(values: ([number | null, number | null] | null)[]): (number | null)[] {
  return values.map(pair => (pair ? (pair[0] ?? 0) + (pair[1] ?? 0) : null))
}

function peak(values: (number | null)[]): number | null {
  let max: number | null = null
  for (const value of values) {
    if (value == null) continue
    if (max == null || value > max) max = value
  }
  return max
}

function cpuSub(fast: FastFrame | null): string {
  if (!fast) return '等待采样'
  const parts: string[] = []
  if (fast.cpu.frequencyMhz != null) parts.push(`${(fast.cpu.frequencyMhz / 1000).toFixed(2)} GHz`)
  if (fast.cpu.temperatureC != null) parts.push(`${Math.round(fast.cpu.temperatureC)} °C`)
  if (fast.cpu.powerW != null) parts.push(`${Math.round(fast.cpu.powerW)} W`)
  // 频率、温度、功率都取不到时（如 Apple 芯片）显示核心数，不空成破折号
  if (!parts.length && fast.cpu.logicalCount) parts.push(`${fast.cpu.logicalCount} 核心`)
  return parts.length ? parts.join('  ') : '—'
}

function diskSub(fast: FastFrame | null): string {
  if (!fast) return '正在采样…'
  const read = fast.disk.readBytesPerSec
  const write = fast.disk.writeBytesPerSec
  if (read == null && write == null) return '等待读写数据'
  return `读 ${formatRate(read)} · 写 ${formatRate(write)}`
}

function netSub(fast: FastFrame | null): string {
  if (!fast) return '正在采样…'
  const rx = fast.network.receivedBytesPerSec
  const tx = fast.network.sentBytesPerSec
  if (rx == null && tx == null) return '等待收发数据'
  return `收 ${formatRate(rx)} · 发 ${formatRate(tx)}`
}

function gpuSub(fast: FastFrame | null): string {
  if (!fast) return '正在采样…'
  const parts: string[] = []
  if (fast.gpu.temperatureC != null) parts.push(`${Math.round(fast.gpu.temperatureC)} °C`)
  if (fast.gpu.dedicatedUsedBytes != null) parts.push(formatBytes(fast.gpu.dedicatedUsedBytes))
  return parts.length ? parts.join('  ') : (fast.gpu.percent == null ? '此平台不支持' : '—')
}

