/**
 * 界面图标。内联 SVG、stroke 用 currentColor，随主题文字色自动变色，不引入图标库。
 * 尺寸统一 16，线宽 1.7，和参考图的细线风格一致。
 */
interface IconProps {
  size?: number
  className?: string
}

function Svg({ size = 16, className, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      {children}
    </svg>
  )
}

const stroke = { stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }

export function SearchIcon(props: IconProps) {
  return <Svg {...props}><circle cx="11" cy="11" r="7" {...stroke} /><path d="M20 20l-3.6-3.6" {...stroke} /></Svg>
}

export function CpuIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="7" y="7" width="10" height="10" rx="2" {...stroke} />
      <path d="M10 3v2M14 3v2M10 19v2M14 19v2M3 10h2M3 14h2M19 10h2M19 14h2" {...stroke} />
    </Svg>
  )
}

export function MemoryIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="7" width="18" height="10" rx="2" {...stroke} />
      <path d="M7 17v3M12 17v3M17 17v3M7 10v4M12 10v4M17 10v4" {...stroke} />
    </Svg>
  )
}

export function DiskIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="5" width="18" height="14" rx="2" {...stroke} />
      <circle cx="8" cy="15" r="1.4" {...stroke} />
      <path d="M13 15h5" {...stroke} />
    </Svg>
  )
}

export function NetworkIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 9a12 12 0 0 1 16 0M7 12.5a8 8 0 0 1 10 0M10 16a4 4 0 0 1 4 0" {...stroke} />
      <circle cx="12" cy="19" r="1.2" fill="currentColor" stroke="none" />
    </Svg>
  )
}

export function GpuIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="4" y="6" width="16" height="12" rx="2" {...stroke} />
      <circle cx="12" cy="12" r="3" {...stroke} />
      <path d="M8 18v3M16 18v3" {...stroke} />
    </Svg>
  )
}

export function MonitorIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3" y="5" width="18" height="12" rx="2" {...stroke} />
      <path d="M9 21h6M12 17v4" {...stroke} />
    </Svg>
  )
}

export function ChevronIcon(props: IconProps) {
  return <Svg {...props}><path d="M8 10l4 4 4-4" {...stroke} /></Svg>
}

export function RefreshIcon(props: IconProps) {
  return <Svg {...props}><path d="M4 12a8 8 0 0 1 13.7-5.6L20 9M20 4v5h-5M20 12a8 8 0 0 1-13.7 5.6L4 15M4 20v-5h5" {...stroke} /></Svg>
}

export function GridIcon(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="4" y="4" width="6" height="6" rx="1" {...stroke} />
      <rect x="14" y="4" width="6" height="6" rx="1" {...stroke} />
      <rect x="4" y="14" width="6" height="6" rx="1" {...stroke} />
      <rect x="14" y="14" width="6" height="6" rx="1" {...stroke} />
    </Svg>
  )
}

export function ListIcon(props: IconProps) {
  return <Svg {...props}><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" {...stroke} /></Svg>
}

export function TreeIcon(props: IconProps) {
  return <Svg {...props}><path d="M5 5v14M5 9h5M5 15h5M10 9h4a2 2 0 0 1 2 2v0a2 2 0 0 1-2 2h-4" {...stroke} /></Svg>
}

export function PauseIcon(props: IconProps) {
  return <Svg {...props}><path d="M9 5v14M15 5v14" {...stroke} /></Svg>
}

export function PlayIcon(props: IconProps) {
  return <Svg {...props}><path d="M7 5l12 7-12 7z" {...stroke} /></Svg>
}

export function PowerIcon(props: IconProps) {
  return <Svg {...props}><path d="M12 4v8M7.5 7a7 7 0 1 0 9 0" {...stroke} /></Svg>
}

export function FolderIcon(props: IconProps) {
  return <Svg {...props}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" {...stroke} /></Svg>
}

export function InfoIcon(props: IconProps) {
  return <Svg {...props}><circle cx="12" cy="12" r="8.5" {...stroke} /><path d="M12 11v5M12 8h.01" {...stroke} /></Svg>
}

export function MoreIcon(props: IconProps) {
  return <Svg {...props}><circle cx="6" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="18" cy="12" r="1.3" fill="currentColor" stroke="none" /></Svg>
}

/** 主导航共用圆角线框轮廓。 */
export function PulseIcon(props: IconProps) {
  return <Svg {...props}><path d="M2 12h5l3-8 4 16 3-8h5" {...stroke} /></Svg>
}

export function SettingsIcon(props: IconProps) {
  return <Svg {...props}><path d="M4 7h3m5 0h8M4 17h8m5 0h3" {...stroke} /><circle cx="9.5" cy="7" r="2.5" {...stroke} /><circle cx="14.5" cy="17" r="2.5" {...stroke} /></Svg>
}

export function HistoryIcon(props: IconProps) {
  return <Svg {...props}><path d="M3 5v5h5M4 9a8.5 8.5 0 1 1 .6 7M12 7v5l3 2" {...stroke} /></Svg>
}

/** 系统服务和后台进程使用统一轮廓，应用用名称首字标记。 */
export function ProcessGlyph({ name, kind }: { name: string; kind: 'app' | 'background' | 'system' }) {
  const letter = Array.from(name.trim())[0]?.toUpperCase() ?? '?'
  return (
    <span className={'tm-proc-icon ' + kind} aria-hidden="true">
      {kind === 'app' ? letter : kind === 'system' ? <CpuIcon size={14} /> : <GridIcon size={13} />}
    </span>
  )
}
