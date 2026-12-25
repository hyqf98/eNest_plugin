/** 性能详情与顶部设备卡联动。大图使用相同时间轴，读写、收发保留两条独立曲线。 */
import { LiveChart } from '../LiveChart'
import type { Device } from '../Vitals'
import { formatBytes, formatPercent, formatRate, metricColors, rateCeiling, rateCeilingLabel, waterSurface } from '../format'
import type { CurveHistory } from '../useSamples'
import type { FastFrame, HardwareInfo } from '../../shared/contracts'

interface PerformancePageProps {
  device: Device
  fast: FastFrame | null
  curve: CurveHistory
  hardware: HardwareInfo | null
}

export function PerformancePage({ fast, curve, hardware, device }: PerformancePageProps) {
  return (
    <section className="tm-card tm-perf-main">
      {device === 'cpu' ? <CpuView fast={fast} curve={curve} hardware={hardware} /> : null}
      {device === 'memory' ? <MemoryView fast={fast} curve={curve} hardware={hardware} /> : null}
      {device === 'disk' ? <DiskView fast={fast} curve={curve} /> : null}
      {device === 'network' ? <NetworkView fast={fast} curve={curve} /> : null}
      {device === 'gpu' ? <GpuView fast={fast} curve={curve} /> : null}
    </section>
  )
}

function CpuView({ fast, curve, hardware }: { fast: FastFrame | null; curve: CurveHistory; hardware: HardwareInfo | null }) {
  const colors = metricColors()
  const cores = fast?.cpu.perCore ?? []
  return (
    <>
      <div className="tm-perf-title">
        <h2>处理器</h2>
        <span className="tm-perf-sub">{hardware?.cpu.name ?? (fast?.cpu.logicalCount ? `${fast.cpu.logicalCount} 个逻辑处理器` : '')}</span>
      </div>
      <div className="tm-perf-chart">
        <LiveChart detailed at={curve.at} lines={[{ name: 'CPU', color: colors.cpu, values: curve.cpu }]} max={100} />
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
      <svg className="tm-core-ring" viewBox="0 0 36 36" aria-hidden="true" style={{ color }}>
        <circle cx="18" cy="18" r="14" opacity=".15" />
        {percent != null && <circle cx="18" cy="18" r="14" pathLength="100" strokeDasharray="100"
          strokeDashoffset={100 - percent} transform="rotate(-90 18 18)" />}
      </svg>
      <div className="tm-core-head">
        <span>核心 {index + 1}</span>
        <strong className="tm-core-value">{formatPercent(percent, 0)}</strong>
      </div>
    </div>
  )
}

function MemoryView({ fast, curve, hardware }: { fast: FastFrame | null; curve: CurveHistory; hardware: HardwareInfo | null }) {
  const colors = metricColors()
  const total = fast?.memory.totalBytes ?? hardware?.memory.totalBytes ?? null
  const used = fast?.memory.usedBytes ?? null
  const cached = fast?.memory.cachedBytes ?? null
  const free = total != null && used != null ? Math.max(0, total - used) : null
  const percent = total && used != null ? Math.max(0, Math.min(100, used / total * 100)) : null
  return (
    <>
      <div className="tm-perf-title"><h2>内存</h2><span className="tm-perf-sub">{total != null ? formatBytes(total) : ''}</span></div>
      <div className="tm-perf-chart">
        <LiveChart detailed at={curve.at} lines={[{ name: '内存', color: colors.mem, values: curve.memPercent }]} max={100} />
      </div>
      <div className="tm-perf-stats tm-memory-stats">
        <div className="tm-water" style={{ color: colors.mem }}>
          <span className="sg-water" aria-hidden="true">
            <span className="sg-water__glass">
              <span className="sg-water__level" style={{ transform: 'translateY(' + waterSurface(percent) + ')' }} />
            </span>
          </span>
          <Stat label="内存占用" value={formatPercent(percent, 0)} />
        </div>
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
        <span className="tm-perf-sub">满刻度 {rateCeilingLabel(ceiling)}/s</span>
      </div>
      <div className="tm-perf-chart">
        <LiveChart detailed at={curve.at}
          max={ceiling} rate
          lines={[
            { name: '读取', color: colors.disk, values: read },
            { name: '写入', color: colors.diskAlt, values: write },
          ]}
        />
      </div>
      <div className="tm-perf-stats">
        <Stat color={colors.disk} label="读取" value={formatRate(fast?.disk.readBytesPerSec ?? null)} />
        <Stat color={colors.diskAlt} dashed label="写入" value={formatRate(fast?.disk.writeBytesPerSec ?? null)} />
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
        <span className="tm-perf-sub">满刻度 {rateCeilingLabel(ceiling)}/s</span>
      </div>
      <div className="tm-perf-chart">
        <LiveChart detailed at={curve.at}
          max={ceiling} rate
          lines={[
            { name: '接收', color: colors.net, values: rx },
            { name: '发送', color: colors.netAlt, values: tx },
          ]}
        />
      </div>
      <div className="tm-perf-stats">
        <Stat color={colors.net} label="接收" value={formatRate(fast?.network.receivedBytesPerSec ?? null)} />
        <Stat color={colors.netAlt} dashed label="发送" value={formatRate(fast?.network.sentBytesPerSec ?? null)} />
      </div>
    </>
  )
}

function GpuView({ fast, curve }: { fast: FastFrame | null; curve: CurveHistory }) {
  const colors = metricColors()
  return (
    <>
      <div className="tm-perf-title"><h2>显卡</h2><span className="tm-perf-sub">{fast && fast.gpu.percent == null ? '暂时无法读取占用' : ''}</span></div>
      <div className="tm-perf-chart">
        <LiveChart detailed at={curve.at} lines={[{ name: 'GPU', color: colors.gpu, values: curve.gpu }]} max={100} />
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

function Stat({ label, value, color, dashed }: { label: string; value: string; color?: string; dashed?: boolean }) {
  return (
    <div>
      <div className="tm-perf-stat-label">{color && <i className={dashed ? 'dashed' : ''} style={{ color }} />}{label}</div>
      <div className="tm-perf-stat-value mono">{value}</div>
    </div>
  )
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
