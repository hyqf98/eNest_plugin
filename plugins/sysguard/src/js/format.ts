/**
 * 取色与格式化。
 * 界面配色分两层：
 * 1. 背景、边框、文字、强调色读宿主注入的主题变量，跟随明暗与主题切换。
 * 2. 五条指标曲线各有固定色相（CPU 蓝、内存 紫、磁盘 橙、网络 绿、显卡 粉），
 *    明暗两套值分别贴近宿主配色，避免五条线全用强调色分不清。
 */
export interface MetricColors {
  cpu: string
  mem: string
  disk: string
  /** 磁盘次要线（写入） */
  diskAlt: string
  net: string
  /** 网络次要线（发送） */
  netAlt: string
  gpu: string
  app: string
  background: string
  windows: string
  heat: string
}

const LIGHT: MetricColors = {
  cpu: '#337f9c',
  mem: '#7763ae',
  disk: '#a36d31',
  diskAlt: '#cd9158',
  net: '#34826c',
  netAlt: '#5b9b9b',
  gpu: '#a55670',
  app: '#1a6fb5',
  background: '#b0457a',
  windows: '#5c6e82',
  heat: '240 160 30',
}

const DARK: MetricColors = {
  cpu: '#74bfd8',
  mem: '#b4a4ef',
  disk: '#deb276',
  diskAlt: '#f3cb84',
  net: '#7dceb3',
  netAlt: '#8fdcb2',
  gpu: '#e097b0',
  app: '#5aabe8',
  background: '#e88cb4',
  windows: '#9aabbf',
  heat: '244 170 60',
}

/** 从根元素读当前是不是深色；宿主把模式写在 data-theme 上 */
export function isDark(): boolean {
  const root = document.documentElement
  return root.dataset.theme === 'dark' || root.dataset.scheme === 'dark' || root.dataset.paper === 'dark'
}

export function metricColors(): MetricColors {
  return isDark() ? DARK : LIGHT
}

/** 读宿主注入的主题变量，读不到时用兜底值 */
export function themeVar(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

/* ------------------------------------------------------------------ */
/* 数值格式化                                                           */
/* ------------------------------------------------------------------ */

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']

/** 字节数 → 「12.3 GB」。kilo 为真时按 1000 进制，否则 1024 */
export function formatBytes(bytes: number | null, options: { kilo?: boolean; digits?: number } = {}): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '—'
  const base = options.kilo ? 1000 : 1024
  let value = bytes
  let unit = 0
  while (value >= base && unit < UNITS.length - 1) {
    value /= base
    unit++
  }
  const digits = options.digits ?? (value >= 100 ? 0 : value >= 10 ? 1 : 2)
  return `${value.toFixed(unit === 0 ? 0 : digits)} ${UNITS[unit]}`
}

/** 速率 → 「7.1 MB/s」。bits 为真时按比特显示 */
export function formatRate(bytesPerSec: number | null, options: { kilo?: boolean; bits?: boolean } = {}): string {
  if (bytesPerSec == null || !Number.isFinite(bytesPerSec) || bytesPerSec < 0) return '—'
  // 0 直接显示 0，表格里不占「0.00 B/s」这么宽
  if (bytesPerSec === 0) return '0'
  if (options.bits) {
    // 比特按 1000 进制，字节先换比特再除 8 的约定与参考图一致
    const bits = bytesPerSec * 8
    if (bits < 1000) return `${bits.toFixed(0)} bps`
    if (bits < 1e6) return `${(bits / 1e3).toFixed(1)} Kbps`
    if (bits < 1e9) return `${(bits / 1e6).toFixed(1)} Mbps`
    return `${(bits / 1e9).toFixed(1)} Gbps`
  }
  const base = options.kilo ? 1000 : 1024
  const units = ['B/s', 'KB/s', 'MB/s', 'GB/s', 'TB/s']
  let value = bytesPerSec
  let unit = 0
  while (value >= base && unit < units.length - 1) {
    value /= base
    unit++
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[unit]}`
}

export function formatPercent(value: number | null, digits = 0): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return `${value.toFixed(digits)}%`
}

/** 频率 → 「3.94 GHz」 */
export function formatFrequency(mhz: number | null): string {
  if (mhz == null || !Number.isFinite(mhz) || mhz <= 0) return '—'
  return mhz >= 1000 ? `${(mhz / 1000).toFixed(2)} GHz` : `${Math.round(mhz)} MHz`
}

/** 运行时长 → 「5 天 14 小时」 */
export function formatUptime(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days} 天 ${hours} 小时`
  if (hours > 0) return `${hours} 小时 ${minutes} 分`
  return `${minutes} 分钟`
}

/** 水滴上尖下圆。按水滴轮廓每 5% 面积对应的高度插值，避免高占用时水面挤到尖端。 */
const DROP_AIR_HEIGHT = [0, 18.6, 25.7, 31, 35.6, 39.7, 43.5, 47.1, 50.7, 54.1, 57.4, 60.8, 64.3, 67.7, 71.2, 74.8, 78.5, 82.5, 86.8, 91.8, 100]

export function waterSurface(percent: number | null): string {
  // 完全空、完全满时把波浪也移出裁剪区，不画出虚假的余量。
  if (percent == null || !Number.isFinite(percent) || percent <= 0) return '110%'
  if (percent >= 100) return '-12%'
  const position = (100 - percent) / 5
  const lower = Math.min(Math.floor(position), DROP_AIR_HEIGHT.length - 2)
  const start = DROP_AIR_HEIGHT[lower]
  return (start + (DROP_AIR_HEIGHT[lower + 1] - start) * (position - lower)).toFixed(2) + '%'
}

/** 时间戳 → 「14:32:05」 */
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
export function formatClock(at: number): string {
  return clock.format(at)
}

/** 时间戳 → 「12月9日 14:32」 */
export function formatDateTime(at: number): string {
  const date = new Date(at)
  return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/* ------------------------------------------------------------------ */
/* 量程选档                                                             */
/* ------------------------------------------------------------------ */

/** 磁盘速率档位（字节每秒）。先按千位，再按每级的 1/10/50/100/200/500 */
const DISK_STEPS = [100, 200, 500]
const COMMON_STEPS = [1, 10, 50, 100, 200, 500]
const NETWORK_STEPS = [100, 500]
const NETWORK_COMMON = [1, 5, 10, 50, 100, 500]

/**
 * 按峰值选量程：取第一个不小于峰值的档位。峰值无效或为负时取最低档。
 * 磁盘从 100 KB/s 起，网络从 100 KB/s 起，逐级升到 GB/s。
 */
export function rateCeiling(peak: number | null, kind: 'disk' | 'network', kilo = false): number {
  const value = peak != null && Number.isFinite(peak) && peak > 0 ? peak : 0
  const base = kilo ? 1000 : 1024
  const units = ['K', 'M', 'G', 'T', 'P', 'E']
  for (let level = 0; level < units.length; level++) {
    const size = base ** (level + 1)
    const steps = level === 0 ? (kind === 'disk' ? DISK_STEPS : NETWORK_STEPS) : (kind === 'disk' ? COMMON_STEPS : NETWORK_COMMON)
    for (const step of steps) {
      const top = step * size
      if (top >= value) return top
    }
  }
  return value
}

/** 量程标签 → 「100 MB」这种不带每秒的写法，放在卡片右上角 */
export function rateCeilingLabel(ceiling: number, kilo = false): string {
  return formatBytes(ceiling, { kilo }).replace(' ', ' ')
}

/* ------------------------------------------------------------------ */
/* 热度底色                                                             */
/* ------------------------------------------------------------------ */

/**
 * 高占用单元格的底色透明度。参考图的规则：
 * 百分比类 40% 封顶、内存类 2 GB 封顶、速率类按对数，最大不透明度 0.34。
 * 低于起点不着色。
 */
export function heatAlpha(value: number | null, kind: 'percent' | 'memory' | 'rate'): number {
  if (value == null || !Number.isFinite(value)) return 0
  const MAX = 0.34
  if (kind === 'percent') {
    if (value < 1) return 0
    return Math.min(value / 40, 1) * MAX
  }
  if (kind === 'memory') {
    const MIB = 1024 ** 2
    const GIB = 1024 ** 3
    if (value < 200 * MIB) return 0
    return Math.min(value / (2 * GIB), 1) * MAX
  }
  const MIB = 1024 ** 2
  if (value < MIB) return 0
  return Math.min(Math.log10(value / MIB + 1) / 2, 1) * MAX
}

/** 把热度透明度转成可直接用的底色 */
export function heatColor(value: number | null, kind: 'percent' | 'memory' | 'rate'): string {
  const alpha = heatAlpha(value, kind)
  if (alpha <= 0) return 'transparent'
  return `rgb(${metricColors().heat} / ${alpha.toFixed(3)})`
}
