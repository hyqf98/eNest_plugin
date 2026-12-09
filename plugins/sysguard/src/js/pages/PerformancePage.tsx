/**
 * 性能页：左侧设备栏（CPU、内存、磁盘、网络、GPU），右侧大图与读数。
 * CPU 视图带每核小图网格，内存视图带组成条，磁盘与网络各画读写/收发两条线。
 */
import { useEffect, useRef, useState } from 'react'
import { MetricChart } from '../chart'
import { formatBytes, formatPercent, formatRate, metricColors, rateCeiling, rateCeilingLabel } from '../format'
import { useThemeMode } from '../useThemeMode'
import type { CurveHistory } from '../useSamples'
import type { FastFrame, HardwareInfo } from '../../shared/contracts'

interface PerformancePageProps {
  fast: FastFrame | null
  curve: CurveHistory
  hardware: HardwareInfo | null
}

type Device = 'cpu' | 'memory' | 'disk' | 'network' | 'gpu'

export function PerformancePage({ fast, curve, hardware }: PerformancePageProps) {
  const [device, setDevice] = useState<Device>('cpu')
  const colors = metricColors()
  const devices: { key: Device; label: string; color: string }[] = [
    { key: 'cpu', label: '处理器', color: colors.cpu },
    { key: 'memory', label: '内存', color: colors.mem },
    { key: 'disk', label: '磁盘', color: colors.disk },
    { key: 'network', label: '网络', color: colors.net },
    { key: 'gpu', label: '显卡', color: colors.gpu },
  ]

  return (
    <div className="tm-perf-layout">
      <aside className="tm-card tm-device-rail">
        {devices.map(item => (
          <button
            key={item.key}
            type="button"
            className={`tm-device${device === item.key ? ' active' : ''}`}
            onClick={() => setDevice(item.key)}
          >
            <span className="tm-device-dot" style={{ background: item.color }} />
            {item.label}
          </button>
        ))}
      </aside>
      <section className="tm-card tm-perf-main">
        {device === 'cpu' ? <CpuView fast={fast} curve={curve} hardware={hardware} /> : null}
        {device === 'memory' ? <MemoryView fast={fast} curve={curve} hardware={hardware} /> : null}
        {device === 'disk' ? <DiskView fast={fast} curve={curve} /> : null}
        {device === 'network' ? <NetworkView fast={fast} curve={curve} /> : null}
        {device === 'gpu' ? <GpuView fast={fast} curve={curve} /> : null}
      </section>
    </div>
  )
}

function CpuView({ fast, curve, hardware }: { fast: FastFrame | null; curve: CurveHistory; hardware: HardwareInfo | null }) {
  const colors = metricColors()
  const cores = fast?.cpu.perCore ?? []
  return (
    <>
      <div className="tm-perf-title">
        <h2>处理器</h2>
        <span className="tm-perf-sub">{hardware?.cpu.name ?? fast?.cpu.logicalCount ? `${fast?.cpu.logicalCount ?? ''} 个逻辑处理器` : ''}</span>
      </div>
      <div className="tm-perf-chart">
        <LineChart series={[{ name: 'CPU', color: colors.cpu, points: pairs(curve.at, curve.cpu), area: true }]} max={100} unit="%" />
      </div>
      <div className="tm-perf-stats">
        <Stat label="占用" value={formatPercent(fast?.cpu.percent ?? null, 1)} />
        {fast?.cpu.frequencyMhz != null ? <Stat label="频率" value={`${(fast.cpu.frequencyMhz / 1000).toFixed(2)} GHz`} /> : null}
        {fast?.cpu.temperatureC != null ? <Stat label="温度" value={`${Math.round(fast.cpu.temperatureC)} °C`} /> : null}
        {fast?.cpu.powerW != null ? <Stat label="功耗" value={`${Math.round(fast.cpu.powerW)} W`} /> : null}
        <Stat label="进程 / 线程" value={`${fast?.counts.processCount ?? '—'} / ${fast?.counts.threadCount ?? '—'}`} />
      </div>
      {cores.length ? (
        <div className="tm-core-grid">
          {cores.map((percent, index) => (
            <CoreMini key={index} index={index} percent={percent} color={colors.cpu} />
          ))}
        </div>
      ) : null}
    </>
  )
}

function CoreMini({ index, percent, color }: { index: number; percent: number | null; color: string }) {
  return (
    <div className="tm-core">
      <div className="tm-core-head">
        <span>处理器 {index}</span>
        <span className="tm-core-value">{formatPercent(percent, 0)}</span>
      </div>
      <div className="tm-core-chart">
        <BarMini percent={percent ?? 0} color={color} />
      </div>
    </div>
  )
}

/** 每核用竖条表示，简单直观，不额外起一个图表实例 */
function BarMini({ percent, color }: { percent: number; color: string }) {
  return (
    <div style={{ height: '100%', display: 'flex', alignItems: 'flex-end', padding: '4px 0' }}>
      <div style={{ width: '100%', height: `${Math.max(2, Math.min(100, percent))}%`, background: color, opacity: 0.75, borderRadius: 2, transition: 'height 0.2s ease' }} />
    </div>
  )
}

function MemoryView({ fast, curve, hardware }: { fast: FastFrame | null; curve: CurveHistory; hardware: HardwareInfo | null }) {
  const colors = metricColors()
  const total = fast?.memory.totalBytes ?? hardware?.memory.totalBytes ?? null
  const used = fast?.memory.usedBytes ?? null
  const cached = fast?.memory.cachedBytes ?? 0
  const free = total != null && used != null ? Math.max(0, total - used - cached) : null
  const percentOf = (value: number | null) => (total && value != null ? (value / total) * 100 : 0)
  return (
    <>
      <div className="tm-perf-title"><h2>内存</h2><span className="tm-perf-sub">{total != null ? formatBytes(total) : ''}</span></div>
      <div className="tm-perf-chart">
        <LineChart series={[{ name: '内存', color: colors.mem, points: pairs(curve.at, curve.memPercent), area: true }]} max={100} unit="%" />
      </div>
      <div className="tm-memory-bar" aria-hidden="true">
        <div className="tm-memory-seg" style={{ width: `${percentOf(used)}%`, background: colors.mem }} />
        <div className="tm-memory-seg" style={{ width: `${percentOf(cached)}%`, background: 'color-mix(in srgb, currentColor 22%, transparent)' }} />
      </div>
      <div className="tm-perf-stats">
        <Stat label="已用" value={used != null ? formatBytes(used) : '—'} />
        <Stat label="可用" value={free != null ? formatBytes(free) : '—'} />
        <Stat label="缓存" value={formatBytes(cached)} />
        <Stat label="交换" value={fast?.memory.swapUsedBytes != null ? formatBytes(fast.memory.swapUsedBytes) : '—'} />
      </div>
    </>
  )
}

function DiskView({ fast, curve }: { fast: FastFrame | null; curve: CurveHistory }) {
  const colors = metricColors()
  const read = curve.disk.map(point => point?.[0] ?? null)
  const write = curve.disk.map(point => point?.[1] ?? null)
  const ceiling = rateCeiling(maxOf(read, write), 'disk')
  return (
    <>
      <div className="tm-perf-title">
        <h2>磁盘</h2>
        <span className="tm-perf-sub">满刻度 {rateCeilingLabel(ceiling)}</span>
      </div>
      <div className="tm-perf-chart">
        <LineChart
          max={ceiling}
          series={[
            { name: '读取', color: colors.disk, points: pairs(curve.at, read), area: true },
            { name: '写入', color: colors.diskAlt, points: pairs(curve.at, write), dashed: true },
          ]}
        />
      </div>
      <div className="tm-perf-stats">
        <Stat label="读取" value={formatRate(fast?.disk.readBytesPerSec ?? null)} />
        <Stat label="写入" value={formatRate(fast?.disk.writeBytesPerSec ?? null)} />
      </div>
    </>
  )
}

function NetworkView({ fast, curve }: { fast: FastFrame | null; curve: CurveHistory }) {
  const colors = metricColors()
  const rx = curve.net.map(point => point?.[0] ?? null)
  const tx = curve.net.map(point => point?.[1] ?? null)
  const ceiling = rateCeiling(maxOf(rx, tx), 'network')
  return (
    <>
      <div className="tm-perf-title">
        <h2>网络</h2>
        <span className="tm-perf-sub">满刻度 {rateCeilingLabel(ceiling)}</span>
      </div>
      <div className="tm-perf-chart">
        <LineChart
          max={ceiling}
          series={[
            { name: '接收', color: colors.net, points: pairs(curve.at, rx), area: true },
            { name: '发送', color: colors.netAlt, points: pairs(curve.at, tx), dashed: true },
          ]}
        />
      </div>
      <div className="tm-perf-stats">
        <Stat label="接收" value={formatRate(fast?.network.receivedBytesPerSec ?? null)} />
        <Stat label="发送" value={formatRate(fast?.network.sentBytesPerSec ?? null)} />
      </div>
    </>
  )
}

function GpuView({ fast, curve }: { fast: FastFrame | null; curve: CurveHistory }) {
  const colors = metricColors()
  return (
    <>
      <div className="tm-perf-title"><h2>显卡</h2><span className="tm-perf-sub">{fast?.gpu.percent == null ? '此平台不支持' : ''}</span></div>
      <div className="tm-perf-chart">
        <LineChart series={[{ name: 'GPU', color: colors.gpu, points: pairs(curve.at, curve.gpu), area: true }]} max={100} unit="%" />
      </div>
      <div className="tm-perf-stats">
        <Stat label="占用" value={formatPercent(fast?.gpu.percent ?? null, 0)} />
        {fast?.gpu.dedicatedUsedBytes != null ? <Stat label="显存" value={formatBytes(fast.gpu.dedicatedUsedBytes)} /> : null}
        {fast?.gpu.temperatureC != null ? <Stat label="温度" value={`${Math.round(fast.gpu.temperatureC)} °C`} /> : null}
      </div>
      {fast?.gpu.engines?.length ? (
        <div className="tm-perf-stats">
          {fast.gpu.engines.map(engine => <Stat key={engine.name} label={engine.name} value={formatPercent(engine.percent, 0)} />)}
        </div>
      ) : null}
    </>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="tm-perf-stat-label">{label}</div>
      <div className="tm-perf-stat-value mono">{value}</div>
    </div>
  )
}

function pairs(at: number[], values: (number | null)[]): { at: number; value: number | null }[] {
  return values.map((value, index) => ({ at: at[index] ?? 0, value }))
}

/** 多条序列取最大峰值；全空时返回 null 让量程选最低档 */
function maxOf(...lists: (number | null)[][]): number | null {
  let max: number | null = null
  for (const list of lists) {
    for (const value of list) {
      if (value == null) continue
      if (max == null || value > max) max = value
    }
  }
  return max
}

interface LineChartProps {
  series: { name: string; color: string; points: { at: number; value: number | null }[]; area?: boolean; dashed?: boolean }[]
  max?: number
  unit?: string
}

function LineChart({ series, max, unit }: LineChartProps) {
  const ref = useRef<HTMLDivElement>(null)
  const instance = useRef<MetricChart | null>(null)
  const dark = useThemeMode()

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const chart = new MetricChart(element)
    instance.current = chart
    return () => { chart.dispose(); instance.current = null }
  }, [])

  useEffect(() => {
    const chart = instance.current
    if (!chart) return
    const from = series[0]?.points[0]?.at
    const to = series[0]?.points.at(-1)?.at
    void chart.render(series, { max, unit, windowFrom: from, windowTo: to, splitNumber: 4, axis: true })
  }, [series, max, unit, dark])

  return <div ref={ref} style={{ width: '100%', height: '100%' }} />
}
