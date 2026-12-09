/**
 * 顶部五张指标卡：CPU、内存、磁盘、网络、GPU。
 * 每张卡结构照参考图：左上圆点 + 名称、右上量程、大数字 + 单位、下方小字、底部迷你曲线。
 * 曲线用 MetricChart，数据来自最近 60 个采样点。
 */
import { useEffect, useRef } from 'react'
import { MetricChart } from './chart'
import { metricColors, formatBytes, formatRate, rateCeiling } from './format'
import { useThemeMode } from './useThemeMode'
import type { CurveHistory } from './useSamples'
import type { FastFrame } from '../shared/contracts'

interface VitalsProps {
  fast: FastFrame | null
  curve: CurveHistory
}

export function Vitals({ fast, curve }: VitalsProps) {
  const colors = metricColors()
  const dark = useThemeMode()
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
  const shortCeiling = (bytes: number) => formatBytes(bytes, { digits: 0 })

  return (
    <div className="tm-vitals">
      <VitalCard
        name="CPU"
        color={colors.cpu}
        ceiling="100%"
        figure={fast?.cpu.percent != null ? String(Math.round(fast.cpu.percent)) : '—'}
        unit={fast?.cpu.percent != null ? '%' : ''}
        sub={cpuSub(fast)}
        points={curve.cpu}
        at={curve.at}
        max={100}
        dark={dark}
      />
      <VitalCard
        name="内存"
        color={colors.mem}
        ceiling={fast?.memory.totalBytes ? formatBytes(fast.memory.totalBytes) : '—'}
        figure={fast?.memory.usedBytes != null ? formatBytes(fast.memory.usedBytes).split(' ')[0] : '—'}
        unit={fast?.memory.usedBytes != null ? ` ${formatBytes(fast.memory.usedBytes).split(' ')[1]}` : ''}
        sub={memoryPercent != null ? `${memoryPercent.toFixed(0)}%` : '—'}
        points={curve.memPercent}
        at={curve.at}
        max={100}
        dark={dark}
      />
      <VitalCard
        name="磁盘"
        color={colors.disk}
        ceiling={shortCeiling(diskCeiling)}
        figure={diskTotal != null ? formatRate(diskTotal).split(' ')[0] : '—'}
        unit={diskTotal != null ? ` ${formatRate(diskTotal).split(' ')[1]}` : ''}
        sub={diskSub(fast)}
        points={diskSeries}
        at={curve.at}
        max={diskCeiling}
        dark={dark}
      />
      <VitalCard
        name="网络"
        color={colors.net}
        ceiling={shortCeiling(netCeiling)}
        figure={netTotal != null ? formatRate(netTotal).split(' ')[0] : '—'}
        unit={netTotal != null ? ` ${formatRate(netTotal).split(' ')[1]}` : ''}
        sub={netSub(fast)}
        points={netSeries}
        at={curve.at}
        max={netCeiling}
        dark={dark}
      />
      <VitalCard
        name="GPU"
        color={colors.gpu}
        ceiling="100%"
        figure={fast?.gpu.percent != null ? String(Math.round(fast.gpu.percent)) : '—'}
        unit={fast?.gpu.percent != null ? '%' : ''}
        sub={gpuSub(fast)}
        points={curve.gpu}
        at={curve.at}
        max={100}
        dark={dark}
      />
    </div>
  )
}

interface VitalCardProps {
  name: string
  color: string
  ceiling: string
  figure: string
  unit: string
  sub: string
  points: (number | null)[]
  at: number[]
  max: number
  dark: boolean
}

function VitalCard({ name, color, ceiling, figure, unit, sub, points, at, max, dark }: VitalCardProps) {
  const chartRef = useRef<HTMLDivElement>(null)
  const chartInstance = useRef<MetricChart | null>(null)

  useEffect(() => {
    const element = chartRef.current
    if (!element) return
    const chart = new MetricChart(element)
    chartInstance.current = chart
    return () => { chart.dispose(); chartInstance.current = null }
  }, [])

  useEffect(() => {
    const chart = chartInstance.current
    if (!chart) return
    const series = points.map((value, index) => ({ at: at[index] ?? 0, value }))
    void chart.render([{ name, color, points: series, area: true }], { max, splitNumber: 0 })
  }, [name, color, points, at, max, dark])

  return (
    <article className="tm-vital">
      <div className="tm-vital-head">
        <span className="tm-vital-dot" style={{ background: color }} />
        <span className="tm-vital-name">{name}</span>
        <span className="tm-vital-ceiling">{ceiling}</span>
      </div>
      <div className="tm-vital-value">
        <span className="tm-vital-figure mono">{figure}</span>
        {unit ? <span className="tm-vital-unit">{unit.trim()}</span> : null}
      </div>
      <div className="tm-vital-sub">{sub}</div>
      <div className="tm-vital-chart" ref={chartRef} />
    </article>
  )
}

/** 读写、收发两分量合成合计，供卡片曲线与量程使用 */
function sumPairs(values: ([number, number] | null)[]): (number | null)[] {
  return values.map(pair => (pair ? pair[0] + pair[1] : null))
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
  if (!fast) return '—'
  const read = fast.disk.readBytesPerSec
  const write = fast.disk.writeBytesPerSec
  if (read == null && write == null) return '—'
  return `读 ${formatRate(read)} · 写 ${formatRate(write)}`
}

function netSub(fast: FastFrame | null): string {
  if (!fast) return '—'
  const rx = fast.network.receivedBytesPerSec
  const tx = fast.network.sentBytesPerSec
  if (rx == null && tx == null) return '—'
  return `收 ${formatRate(rx)} · 发 ${formatRate(tx)}`
}

function gpuSub(fast: FastFrame | null): string {
  if (!fast) return '—'
  const parts: string[] = []
  if (fast.gpu.temperatureC != null) parts.push(`${Math.round(fast.gpu.temperatureC)} °C`)
  if (fast.gpu.dedicatedUsedBytes != null) parts.push(formatBytes(fast.gpu.dedicatedUsedBytes))
  return parts.length ? parts.join('  ') : (fast.gpu.percent == null ? '此平台不支持' : '—')
}

