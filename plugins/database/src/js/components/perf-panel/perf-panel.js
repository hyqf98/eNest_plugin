/**
 * perf-panel.js — 右侧性能浮层的内容：采样历史、折线图卡片、分类切换、空态。
 * 每个连接 × 每个分类各留一条历史（最多 60 个点，5 秒一采 = 5 分钟），换连接自动切到那条连接的历史。
 * 图例与游标复用同一份样本，刷新调度由工作台维护。
 */

import { INSPECT_TABS } from '../../constants.js'
import { svg } from '../../icons.js'
import { sparkline, paletteFor, helpFor, escapeText as esc } from './sparkline.js'

export const PERF_HISTORY_LIMIT = 60
const history = new Map()
let autoRefresh = true

const key = (connectionId, kind) => `${connectionId || '-'}|${kind}`

/** 当前分类在某个连接下的采样序列 */
export function seriesFor(connectionId, kind) {
  return history.get(key(connectionId, kind)) || { samples: [], labels: [] }
}

/** 常见指标的中文名；表里没给 unit 时用它补单位 */
const METRIC_LABELS = { total: ['总数', ''], active: ['活跃', ''], idle: ['空闲', ''], waiting: ['等待', ''], wait: ['等待', ''], running: ['运行中', ''], threads_running: ['运行线程', ''], threads_connected: ['已连接线程', ''], slow_queries: ['慢查询', ''], innodb_buffer_pool_wait: ['缓冲池等待', ''], 'active queries': ['活跃查询', ''] }
const STATUS_LABELS = { active: '活跃', idle: '空闲', sleep: '睡眠', running: '运行中', queued: '排队', granted: '已授予', waiting: '等待中', busy: '忙', free: '空闲', ok: '正常', error: '出错', done: '完成', completed: '已完成', failed: '失败', pending: '待处理', query: '查询中' }
const STATUS_TONES = {
  active: ['active', 'running', 'executing', 'granted', 'busy', 'Query', 'running'],
  idle: ['idle', 'sleep', 'waiting', 'queued', 'free', 'Sleep'],
}

const numeric = (value) => {
  if (value === null || value === undefined || value === '') return NaN
  if (typeof value === 'number') return value
  const text = String(value).trim()
  const m = text.match(/^-?[\d.,]+\s*([kKmMgGtT]?i?[bB]?|ms|s|%)?$/)
  if (!m) return NaN
  const n = Number.parseFloat(text.replace(/,/g, ''))
  if (!Number.isFinite(n)) return NaN
  const unit = (m[1] || '').toLowerCase()
  const factor = { k: 1e3, m: 1e6, g: 1e9, t: 1e12, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 }[unit] ?? 1
  return n * factor
}

/**
 * 从一次 inspect 结果里提出「可以画折线」的指标：[{ label, value, unit, text }]。
 * 三种表形态各走一条路：
 *  1. 长表（metric/value 两列，一行一个指标）→ 每个数值行一个指标
 *  2. 宽表（一行多列）→ 每个数值列一个指标
 *  3. 实体表（会话 / 查询 / 锁 / 任务，多行）→ 按状态列计数，没有状态列就记行数
 */
export function extractMetrics(columns, rows) {
  const cols = (columns || []).map((column, index) => ({ name: String(column?.name ?? column ?? ''), unit: column?.unit || '', index }))
  const list = rows || []
  const nameCol = cols.find((c) => /metric|name|indicator|指标/i.test(c.name))
  const valueCol = cols.find((c) => /value|val|current|值/i.test(c.name))
  const isLong = !!nameCol && !!valueCol && list.length > 1
  if (isLong) {
    return list.flatMap((row) => {
      const label = String(row[nameCol.index] ?? '').trim()
      const raw = row[valueCol.index]
      const n = numeric(raw)
      if (!label || !Number.isFinite(n)) return []
      const [zh, unit] = METRIC_LABELS[label.toLowerCase()] || [label, valueCol.unit]
      return [{ label: zh, value: n, unit, text: String(raw) }]
    }).slice(0, 8)
  }
  if (list.length === 1) {
    return cols.flatMap((c) => {
      if (c === nameCol) return []
      const n = numeric(list[0][c.index])
      if (!Number.isFinite(n)) return []
      const [zh, unit] = METRIC_LABELS[c.name.toLowerCase()] || [c.name, c.unit]
      return [{ label: zh, value: n, unit, text: String(list[0][c.index]) }]
    }).slice(0, 8)
  }
  // 实体表（会话 / 查询 / 锁 / 任务）：按状态列里实际出现的值分组计数，一种状态一张卡。
  // 不猜「活跃 / 空闲」：锁表是 granted / waiting，任务表是 running / queued，各画各的才对。
  const stateCol = cols.find((c) => /state|status|状态/i.test(c.name)) || cols.find((c) => /command|type|模式/i.test(c.name))
  const timeCol = cols.find((c) => /time|duration|耗时/i.test(c.name))
  const longest = timeCol ? Math.max(0, ...list.map((row) => numeric(row[timeCol.index]) || 0)) : 0
  const longestMetric = timeCol ? [{ label: '最长耗时', value: longest, unit: timeCol.unit, text: String(longest) }] : []
  if (stateCol) {
    const groups = new Map()
    for (const row of list) {
      const v = String(row[stateCol.index] ?? '').trim() || '未知'
      const k = v.toLowerCase()
      groups.set(k, (groups.get(k) || 0) + 1)
    }
    const metrics = [...groups.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => {
      const label = STATUS_LABELS[k] || k
      return { label, value: n, unit: '', text: String(n) }
    })
    return [...metrics, ...longestMetric].slice(0, 4)
  }
  return [{ label: '记录数', value: list.length, unit: '行', text: String(list.length) }, ...longestMetric]
}

/** 把一次 inspect 结果追加进历史；返回更新后的序列 */
export function recordSample(connectionId, kind, columns, rows) {
  const k = key(connectionId, kind)
  const prev = history.get(k) || { samples: [], labels: [] }
  const metrics = extractMetrics(columns, rows)
  if (!metrics.length) return prev
  const sample = { t: Date.now(), values: metrics.map((m) => m.value) }
  // 各状态按数量排序，刷新时顺序会变化。历史值按指标和单位对齐，避免把空闲画成活跃。
  const order = metrics.map(m => prev.labels.findIndex(old => old.label === m.label && old.unit === m.unit))
  const prior = order.includes(-1) ? [] : prev.samples.map(point => ({ t: point.t, values: order.map(i => point.values[i]) }))
  const samples = [...prior, sample].slice(-PERF_HISTORY_LIMIT)
  const next = { samples, labels: metrics.map((m) => ({ label: m.label, unit: m.unit, raw: m.text })) }
  history.set(k, next)
  return next
}

export function setPerfAutoRefresh(value) { autoRefresh = !!value }
export function perfAutoRefresh() { return autoRefresh }
export function clearPerfHistory(connectionId) {
  if (!connectionId) { history.clear(); return }
  for (const k of [...history.keys()]) if (k.startsWith(`${connectionId}|`)) history.delete(k)
}

function formatNumber(value) {
  if (!Number.isFinite(value)) return '—'
  if (Math.abs(value) >= 1e6) return `${(value / 1e6).toFixed(1)}M`
  if (Math.abs(value) >= 1e3) return `${(value / 1e3).toFixed(1)}k`
  return Number.isInteger(value) ? String(value) : value.toFixed(2)
}

/**
 * 一个分区 = 一张聚合图 + 一列指标。
 * 同一分类里的所有指标画在同一张图上（每条曲线一种颜色，颜色按指标名固定），
 * 不再每个指标单独拉一张卡；右侧列表用色点对上曲线，hover 显示说明。
 */
export function sectionMarkup({ kind, series, state, reason, tableHtml }) {
  const label = INSPECT_TABS[kind] || kind
  if (state !== 'available' || !series?.samples.length) {
    return `<section class="perf-section is-unavailable" data-perf-kind="${kind}">
      <header class="perf-section-head"><h3>${esc(label)}</h3></header>
      <p class="perf-section-note" role="status">${esc(stateNote(state, reason))}</p>
    </section>`
  }
  const count = series.samples.length
  const colors = paletteFor(series.labels.map((m) => m.label))
  const lines = series.labels.map((meta, i) => ({
    name: meta.label, color: colors[i], unit: meta.unit || '',
    values: series.samples.map((s) => s.values[i]),
  }))
  const { svg, points } = sparkline({ lines, times: series.samples.map((s) => s.t) })
  // 每条柱子只和同一指标的历史峰值比较，不用毫秒数作为连接数的分母。
  const bars = lines.map(line => {
    const last = line.values.at(-1)
    const peak = Math.max(0, ...line.values)
    const width = peak > 0 ? Math.max(0, last / peak * 100) : 0
    const value = esc(formatNumber(last) + line.unit)
    const maximum = esc(formatNumber(peak) + line.unit)
    return `<div class="perf-bar" title="${esc(line.name)}，当前 ${value}，峰值 ${maximum}">
      <span>${esc(line.name)}</span><i><b style="--bar-width:${width}%;--bar-color:${line.color}"></b></i><strong>${value} / ${maximum}</strong>
    </div>`
  }).join('')
  const legend = lines.map((line) => {
    const last = line.values[line.values.length - 1], prev = count > 1 ? line.values[line.values.length - 2] : last
    const trend = last - prev
    const cls = trend > 0 ? 'up' : trend < 0 ? 'down' : ''
    return `<li class="perf-legend-item${trend ? ' is-changed' : ''} ${cls}" data-line="${esc(line.name)}" title="${esc(helpFor(line.name))}">
      <i style="background:${line.color}"></i>
      <span class="perf-legend-name">${esc(line.name)}</span>
      <span class="perf-legend-trend ${cls}">${trend > 0 ? '↑' : trend < 0 ? '↓' : '·'}</span>
      <strong class="perf-legend-value">${esc(formatNumber(last))}${line.unit ? `<small>${esc(line.unit)}</small>` : ''}</strong>
    </li>`
  }).join('')
  return `<section class="perf-section" data-perf-kind="${kind}">
    <header class="perf-section-head"><h3>${esc(label)}</h3><span class="perf-section-live" aria-hidden="true"></span></header>
    <div class="perf-chart" data-points="${esc(JSON.stringify(points))}" data-lines="${esc(JSON.stringify(lines.map((l) => ({ name: l.name, color: l.color, unit: l.unit }))))}">
      ${svg}
      <div class="perf-cursor" aria-hidden="true"><div class="perf-cursor-tip"></div></div>
    </div>
    <div class="perf-bars">${bars}</div>
    <ul class="perf-legend">${legend}</ul>
    ${detailMarkup(kind, tableHtml)}
  </section>`
}

const stateNote = (state, reason) => ({
  idle: '连接后开始采样',
  loading: '正在读取…',
  'permission-denied': reason || '当前账号没有读取这项指标的权限',
  unsupported: reason || '当前驱动没有提供这项指标',
  'not-configured': reason || '数据库没有开启这项监控，或控制台正忙',
  error: reason || '读取失败，稍后重试',
}[state] || reason || '暂不可用')

/** 明细：默认收起，点开才显示表格 */
function detailMarkup(kind, tableHtml) {
  if (!tableHtml) return ''
  return `<details class="perf-detail"><summary>明细</summary>${tableHtml}</details>`
}

/** 面板骨架：头部（标题 / 自动刷新 / 关闭）→ 分区列表 */
export function perfPanelMarkup({ connectionName, sections = [], auto, canConnect, chart = 'trend' }) {
  const idle = sections.every((s) => s.state === 'idle')
  const loading = sections.every((s) => s.state === 'loading')
  return `<div class="perf-panel${loading ? ' is-loading' : ''}" data-perf-panel data-chart="${chart}">
    <div class="perf-head">
      <div class="perf-head-copy"><strong>性能</strong><span>${esc(connectionName || '未选择连接')}</span></div>
      <label class="perf-auto" title="每 5 秒自动采样一次"><input type="checkbox" data-perf-auto ${auto ? 'checked' : ''}><span>自动刷新</span></label>
      <button type="button" class="ide-tool-btn perf-close" data-perf-close title="收起" aria-label="收起性能面板">${svg('close')}</button>
    </div>
    ${idle ? '' : `<div class="perf-modes" role="group" aria-label="指标图表">
      <button type="button" data-perf-mode="trend" aria-pressed="${chart === 'trend'}">采样趋势</button>
      <button type="button" data-perf-mode="peak" aria-pressed="${chart === 'peak'}">当前值 / 峰值</button>
    </div>`}
    ${idle || loading ? perfEmptyMarkup({ state: idle ? 'idle' : 'loading', canConnect }) : `<div class="perf-sections">${sections.map(sectionMarkup).join('')}</div>`}
  </div>`
}

/**
 * 给图绑范围游标：鼠标在图上左右移动时，竖线跟着走，浮层显示该采样点的时间和各曲线的值。
 * 每次重绘都要重新绑（innerHTML 整体替换）。
 */
export function bindRangeCursor(host) {
  host.querySelectorAll('.perf-chart').forEach((chart) => {
    const points = JSON.parse(chart.dataset.points || '[]')
    const lines = JSON.parse(chart.dataset.lines || '[]')
    const cursor = chart.querySelector('.perf-cursor')
    const tip = cursor?.querySelector('.perf-cursor-tip')
    if (!cursor || !tip || !points.length) return
    let lastIndex = -1
    const move = (event) => {
      const rect = chart.getBoundingClientRect()
      const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
      const index = Math.round(ratio * (points.length - 1))
      cursor.classList.add('is-active')
      if (lastIndex === index) return
      lastIndex = index
      const point = points[index]
      const xPercent = (point.x / 300) * 100
      cursor.style.left = `${xPercent}%`
      cursor.dataset.flip = String(xPercent > 55)
      const time = point.t ? new Date(point.t).toLocaleTimeString('zh-CN', { hour12: false }) : ''
      tip.innerHTML = `${time ? `<span class="perf-cursor-time">${esc(time)}</span>` : ''}${lines.map((line, i) => `<span class="perf-cursor-row"><i style="background:${line.color}"></i><span>${esc(line.name)}</span><strong>${point.values[i] == null ? '—' : esc(formatNumber(point.values[i]))}${esc(line.unit || '')}</strong></span>`).join('')}`
    }
    chart.addEventListener('pointermove', move)
    chart.addEventListener('pointerleave', () => cursor.classList.remove('is-active'))
  })
}

/** 空态：图标、标题、说明、动作全部居中堆叠 */
export function perfEmptyMarkup({ state: stateText, reason, canConnect }) {
  if (stateText === 'loading') return '<div class="pk-loading-state" role="status">正在读取指标…</div>'
  const map = {
    'permission-denied': ['key', '权限不足', reason || '当前账号没有读取服务器指标的权限。'],
    unsupported: ['layers', '驱动不支持', reason || '当前数据库驱动没有提供这一类指标。'],
    'not-configured': ['settings', '指标不可用', reason || '数据库没有开启这项监控，或控制台正忙。'],
    error: ['trigger', '读取失败', reason || '无法读取这一类指标，稍后重试。'],
    idle: ['connection', '尚未连接数据库', '连接后这里会每 5 秒采样一次，画出连接池、会话和查询的走势。'],
  }
  const [icon, title, desc] = map[stateText] || map.idle
  return `<div class="perf-empty">
    <span class="perf-empty-icon">${svg(icon)}</span>
    <strong>${esc(title)}</strong>
    <p>${esc(desc)}</p>
    ${stateText === 'idle' ? `<div class="perf-empty-actions">${canConnect ? '<button type="button" class="btn primary" data-observe-connect>连接并读取</button>' : '<button type="button" class="btn" data-observe-connect>打开连接</button>'}</div>` : ''}
  </div>`
}
