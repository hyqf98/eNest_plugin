/**
 * 本机配置卡：处理器、内存、存储、显卡、网络。
 * 数据来自后端的硬件信息接口，慢档读取一次后缓存，基本不变。
 */
import { CpuIcon, DiskIcon, GpuIcon, MemoryIcon, MonitorIcon, NetworkIcon } from './icons'
import { formatBytes, formatFrequency } from './format'
import type { HardwareInfo } from '../shared/contracts'

interface SpecsProps {
  hardware: HardwareInfo | null
}

export function Specs({ hardware }: SpecsProps) {
  if (!hardware) {
    return (
      <div className="tm-card" style={{ minHeight: 0 }}>
        <div className="tm-card-head"><span className="tm-card-title">本机配置</span></div>
        <div className="tm-card-body">
          <div className="tm-empty"><span className="tm-empty-title">正在读取硬件信息…</span></div>
        </div>
      </div>
    )
  }
  const { cpu, memory, disks, networks, gpus } = hardware
  return (
    <div className="tm-card" style={{ minHeight: 0 }}>
      <div className="tm-card-head">
        <MonitorIcon size={16} />
        <span className="tm-card-title">本机配置</span>
      </div>
      <div className="tm-card-body tm-scroll">
        <div className="tm-specs">
          <Spec
            icon={<CpuIcon size={16} />}
            label="处理器"
            value={cpu.name ?? '—'}
            detail={cpuDetail(hardware)}
          />
          <Spec
            icon={<MemoryIcon size={16} />}
            label="内存"
            value={memory.totalBytes != null ? formatBytes(memory.totalBytes) : '—'}
            detail={memoryDetail(hardware)}
          />
          {disks.map((disk, index) => (
            <Spec
              key={`disk-${index}`}
              icon={<DiskIcon size={16} />}
              label="存储"
              value={disk.name ?? '—'}
              detail={[disk.totalBytes != null ? formatBytes(disk.totalBytes) : null, disk.kind, disk.mount].filter(Boolean).join(' · ')}
            />
          ))}
          {gpus.map((gpu, index) => (
            <Spec
              key={`gpu-${index}`}
              icon={<GpuIcon size={16} />}
              label="显卡"
              value={gpu.name ?? '—'}
              detail={[gpu.dedicatedTotalBytes != null ? formatBytes(gpu.dedicatedTotalBytes) : null, gpu.driverVersion].filter(Boolean).join(' · ')}
            />
          ))}
          {networks.slice(0, 2).map((network, index) => (
            <Spec
              key={`net-${index}`}
              icon={<NetworkIcon size={16} />}
              label={network.kind ?? '网络'}
              value={network.name ?? network.interfaceName ?? '—'}
              detail={[network.linkSpeedMbps != null ? `${network.linkSpeedMbps} Mbps` : null, network.macAddress].filter(Boolean).join(' · ')}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

function Spec({ icon, label, value, detail }: { icon: React.ReactNode; label: string; value: string; detail: string }) {
  return (
    <div className="tm-spec">
      <span className="tm-spec-icon">{icon}</span>
      <div className="tm-spec-text">
        <div className="tm-spec-label">{label}</div>
        <div className="tm-spec-value">{value}</div>
        {detail ? <div className="tm-spec-detail">{detail}</div> : null}
      </div>
    </div>
  )
}

function cpuDetail(hardware: HardwareInfo): string {
  const { cpu } = hardware
  const parts: string[] = []
  if (cpu.physicalCount != null) {
    const perf = cpu.performanceCores
    const eff = cpu.efficiencyCores
    parts.push(perf != null && eff != null ? `${cpu.physicalCount} 核（${perf} 性能核 + ${eff} 能效核）` : `${cpu.physicalCount} 核`)
  }
  if (cpu.logicalCount != null) parts.push(`${cpu.logicalCount} 线程`)
  if (cpu.baseClockGhz != null) parts.push(formatFrequency(cpu.baseClockGhz * 1000))
  return parts.join(' · ')
}

function memoryDetail(hardware: HardwareInfo): string {
  const { memory } = hardware
  const parts: string[] = []
  if (memory.type) parts.push(memory.type)
  if (memory.speedMts != null) parts.push(`${memory.speedMts} MT/s`)
  if (memory.slotsUsed != null) parts.push(memory.slotsTotal != null ? `已用插槽 ${memory.slotsUsed} / ${memory.slotsTotal}` : `已用插槽 ${memory.slotsUsed}`)
  return parts.join(' · ')
}
