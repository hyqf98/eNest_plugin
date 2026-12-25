/**
 * sparkline.js — 性能面板的流体折线图：纯 SVG、无依赖。
 * 一张图可以画多条曲线（同一分区里的同类指标聚合在一起），每条曲线一种颜色。
 * 鼠标在图上移动时显示一根竖向游标 + 该采样点各曲线的值（范围提示），由 perf-panel.js 绑定事件。
 * 只负责把数据画成 SVG 字符串，不管采样和 DOM。
 */

/** 同名指标在任何分区、任何连接下都是同一个颜色：按名字哈希到固定的一个 */
const PALETTE = ['#f97316', '#0ea5e9', '#10b981', '#a855f7', '#ec4899', '#eab308', '#14b8a6', '#6366f1']

/** 常用指标固定颜色（跨分区、跨连接一致）；其余按名字哈希 */
const FIXED = { 总数: '#eab308', 活跃: '#f97316', 空闲: '#0ea5e9', 等待: '#ec4899', 运行线程: '#f97316', 已连接线程: '#0ea5e9', 缓冲池等待: '#a855f7', 慢查询: '#10b981', 运行中: '#0ea5e9', 排队: '#eab308', 已授予: '#10b981', 等待中: '#ec4899', 最长耗时: '#6366f1', 记录数: '#14b8a6', 空闲等待: '#0ea5e9' }

export function colorFor(name) {
  if (Object.hasOwn(FIXED, name)) return FIXED[name]
  let h = 0
  for (const ch of String(name || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0
  return PALETTE[h % PALETTE.length]
}

/** 一张图内保证每条曲线颜色不同：先取固定色，撞了就往后找没人用的 */
export function paletteFor(names) {
  const used = new Set()
  return names.map((name) => {
    if (used.size === PALETTE.length) used.clear()
    let color = colorFor(name)
    let i = PALETTE.indexOf(color)
    while (used.has(color)) { i = (i + 1) % PALETTE.length; color = PALETTE[i] }
    used.add(color)
    return color
  })
}

/** Catmull-Rom 转三次贝塞尔：折线变流体曲线，且曲线严格经过每个采样点 */
function smoothPath(points) {
  if (points.length < 2) return ''
  if (points.length === 2) return `M${points[0].x},${points[0].y} L${points[1].x},${points[1].y}`
  let d = `M${points[0].x},${points[0].y}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(points.length - 1, i + 2)]
    const tension = 0.18
    const c1x = p1.x + (p2.x - p0.x) * tension, c1y = p1.y + (p2.y - p0.y) * tension
    const c2x = p2.x - (p3.x - p1.x) * tension, c2y = p2.y - (p3.y - p1.y) * tension
    d += ` C${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${p2.x.toFixed(2)},${p2.y.toFixed(2)}`
  }
  return d
}

/**
 * 画一张多线图。
 * @param {{ lines: { name: string, values: number[], color?: string }[], width?: number, height?: number }} input
 * @returns {{ svg: string, points: { x: number, values: (number|null)[] }[], min: number, max: number }}
 *   points 是每个采样点在图上的 x 坐标和各曲线的值，给范围游标用。
 */
export function sparkline({ lines, width = 300, height = 56, times = [] }) {
  const live = lines.filter((l) => l.values.some((v) => Number.isFinite(v)))
  if (!live.length) return { svg: '', points: [], min: 0, max: 0 }
  const pad = { top: 6, right: 8, bottom: 4, left: 4 }
  const w = width - pad.left - pad.right, h = height - pad.top - pad.bottom
  const all = live.flatMap((l) => l.values.filter((v) => Number.isFinite(v)))
  const min = 0
  const max = Math.max(1, ...all) * 1.2
  const n = Math.max(...live.map((l) => l.values.length))
  const xAt = (i) => pad.left + (n === 1 ? 0.5 : i / (n - 1)) * w
  const yAt = (v) => pad.top + h - (Number.isFinite(v) ? v : 0) / max * h
  let body = ''
  live.forEach((line, li) => {
    const color = line.color || colorFor(line.name)
    const pts = line.values.map((v, i) => ({ x: xAt(i), y: yAt(v) }))
    if (pts.length === 1) {
      body += `<circle class="sl-dot" cx="${pts[0].x}" cy="${pts[0].y}" r="2.8" fill="${color}"/>`
      return
    }
    const d = smoothPath(pts)
    const last = pts[pts.length - 1]
    const gid = `sl-${li}-${color.slice(1)}`
    body += `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".26"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      <path d="${d} L${last.x.toFixed(2)},${(pad.top + h).toFixed(2)} L${pts[0].x.toFixed(2)},${(pad.top + h).toFixed(2)} Z" fill="url(#${gid})"/>
      <path class="sl-soft" d="${d}" fill="none" stroke="${color}" stroke-width="4.5" stroke-opacity=".18" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      <path class="sl-line" d="${d}" fill="none" stroke="${color}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      <circle class="sl-dot" cx="${last.x.toFixed(2)}" cy="${last.y.toFixed(2)}" r="2.6" fill="${color}" stroke="#fff" stroke-width="1.2"/>`
  })
  const points = Array.from({ length: n }, (_, i) => ({ x: +xAt(i).toFixed(2), t: times[i] || 0, values: lines.map((l) => Number.isFinite(l.values[i]) ? l.values[i] : null) }))
  const svg = `<svg class="perf-spark${n > 1 ? ' is-live' : ''}" viewBox="0 0 ${width} ${height}" width="100%" height="${height}" preserveAspectRatio="none" aria-hidden="true">${body}</svg>`
  return { svg, points, min, max }
}

/** 指标说明：hover 时显示「这是什么、怎么读」 */
const METRIC_HELP = [
  [/total|总数/, '连接池里当前的连接总数（活跃 + 空闲）。'],
  [/active|活跃/, '正在执行查询或被业务占用的数量。持续接近上限说明不够用。'],
  [/idle|空闲|sleep|睡眠/, '空闲等待复用的数量。'],
  [/wait|等待/, '在排队等待的数量。持续大于 0 要注意瓶颈或阻塞。'],
  [/threads_running|运行线程/, '数据库服务器上正在干活的线程数。持续偏高说明负载重。'],
  [/threads_connected|已连接线程/, '服务器当前接入的连接总数（不限于本插件）。'],
  [/slow|慢查询/, '累计慢查询数。曲线在涨说明有慢 SQL 进来。'],
  [/buffer|缓冲/, 'InnoDB 缓冲池等待。大于 0 说明内存不够。'],
  [/最长|longest/, '这一分类里耗时最长的那条记录。'],
  [/running|运行中/, '正在执行中的数量。'],
  [/queued|排队/, '排队等待执行的数量。'],
  [/granted|已授予/, '已拿到锁、正在持有的数量。'],
  [/records|记录数/, '这一分类当前的记录条数。'],
]

export function helpFor(label) {
  const key = String(label || '').toLowerCase()
  const hit = METRIC_HELP.find(([re]) => re.test(key))
  return hit ? hit[1] : '鼠标移到曲线上可以看每个采样点的值。'
}

export function escapeText(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
