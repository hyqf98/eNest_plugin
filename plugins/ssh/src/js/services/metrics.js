/**
 * services/metrics.js — 资源监控的纯计算：宿主采样规整、数值格式化、阈值分级
 *
 * 无 DOM。宿主返回的 metrics 字段名有多套历史别名（cpu/cpuPercent、mem/memory、disk/disks…），
 * normalizeMetrics 统一收敛成一份稳定形状供 renderMetrics / server-overview 消费。
 */

/** 宿主采样 → 统一形状（cpu / memUsed / memTotal / memPercent / load1 / disks / net / uptime / top / error） */
export function normalizeMetrics(m) {
  if (!m || typeof m !== 'object') return { cpu: 0, memPercent: 0 }
  const mem = m.mem || m.memory || {}
  return {
    cpu: Number(m.cpu ?? m.cpuPercent ?? 0),
    memUsed: Number(mem.used ?? m.memUsed ?? 0),
    memTotal: Number(mem.total ?? m.memTotal ?? 0),
    memPercent: Number(mem.percent ?? m.memPercent ?? 0),
    load1: Number(m.load1 ?? m.load ?? 0),
    disks: Array.isArray(m.disks)
      ? m.disks
      : Array.isArray(m.disk)
        ? m.disk.map((d) => ({
            mount: d.mount || d.filesystem || '',
            usedPercent: Number(d.usedPercent ?? d.usedPct ?? d.usePercent ?? 0),
            used: d.used,
            total: d.total,
          }))
        : [],
    net: Array.isArray(m.net)
      ? m.net
      : m.net && typeof m.net === 'object'
        ? m.net
        : {},
    uptime: m.uptime ?? m.uptimeSec,
    top: Array.isArray(m.top)
      ? m.top
      : Array.isArray(m.topProcesses)
        ? m.topProcesses.map((p) => ({
            pid: p.pid,
            user: p.user,
            cpu: Number(p.cpu ?? p.cpuPercent ?? 0),
            memPercent: Number(p.memPercent ?? p.mem ?? 0),
            cmd: p.cmd || p.command || '',
          }))
        : [],
    error: m.error || m.sampleError || null,
  }
}

/** 百分比 ≥ danger → 'danger'，≥ warn → 'warn'，否则空串 */
export function levelClass(pct, warn, danger) {
  if (pct >= danger) return 'danger'
  if (pct >= warn) return 'warn'
  return ''
}

export function fmtNum(v) {
  if (v == null || v === '') return '—'
  return String(v)
}

/** 字节数 → 人读单位（G/M/K），0 或空显示 '—' */
export function fmtBytes(n) {
  if (n == null || n === 0) return '—'
  const num = Number(n)
  if (!isFinite(num)) return String(n)
  if (num > 1024 * 1024 * 1024) return (num / 1024 / 1024 / 1024).toFixed(1) + 'G'
  if (num > 1024 * 1024) return (num / 1024 / 1024).toFixed(1) + 'M'
  if (num > 1024) return (num / 1024).toFixed(1) + 'K'
  return String(num)
}

/** 从一批采样里抽出 CPU / 内存百分比序列，供迷你走势图使用 */
export function sparkSeries(metrics) {
  return {
    cpus: metrics.map((m) => Number(m.cpu) || 0),
    mems: metrics.map((m) => Number(m.memPercent) || 0),
  }
}

/** 网络收发合计（KB/s）：兼容数组（多网卡求和）与单对象两种形状 */
export function netTotals(netRaw) {
  let rx = '—'
  let tx = '—'
  if (Array.isArray(netRaw) && netRaw.length) {
    rx = fmtNum(netRaw.reduce((a, n) => a + (Number(n.rxKbps ?? n.rx) || 0), 0))
    tx = fmtNum(netRaw.reduce((a, n) => a + (Number(n.txKbps ?? n.tx) || 0), 0))
  } else if (netRaw && typeof netRaw === 'object') {
    rx = fmtNum(netRaw.rxKbps ?? netRaw.rx)
    tx = fmtNum(netRaw.txKbps ?? netRaw.tx)
  }
  return { rx, tx }
}
