/** 所有历史图只统计实际保留的本地记录。时间分布按本地时区聚合，缺失的耗时不计入性能分布。 */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { heatmap, trendChart } from '@enest/plugin-kit/dashboard'
import { state, getConnection } from '@db/store.js'
import { connectionColor } from '@db/palette.js'
import { card, stats, bars, number, duration, timestamp } from './cards.js'

const days = ['一', '二', '三', '四', '五', '六', '日']
const day = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' })
const calendar = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric' })
const time = item => {
  const value = item.ts || item.createdAt
  return new Date(Number(value) || value || NaN).getTime()
}
function sourceConnection(item) {
  const conn = getConnection(item.connectionId)
  if (conn?.targetChangedAt && !(time(item) >= conn.targetChangedAt)) return null
  return conn
}

function name(item) {
  const conn = sourceConnection(item)
  if (conn) return conn.name || item.sessionName || '未命名连接'
  return item.sessionName ? item.sessionName + '（历史）' : '历史连接'
}
const timed = item => item.durationMs != null && item.durationMs !== '' && Number.isFinite(Number(item.durationMs)) && item.durationMs >= 0

function activity(history, dated, measured) {
  const failures = history.filter(h => h.error).length
  const overview = stats([['本地查询', number(history.length, ' 次')], ['成功率', number(100 * (1 - failures / history.length), '%')], ['失败', number(failures, ' 次'), failures > 0], ['平均耗时', measured.length ? duration(measured.reduce((total, h) => total + Number(h.durationMs), 0) / measured.length) : '—']])
  if (!dated.length) return card('activity', '查询记录', overview, { hero: true })
  const start = time(dated[0]), end = time(dated.at(-1))
  const hourly = calendar.format(start) === calendar.format(end)
  const range = hourly ? calendar.format(end) : calendar.format(start) + ' 至 ' + calendar.format(end)
  // 最近活跃日按小时展开。跨天时按天汇总，避免跨年记录产生数千个空点。
  const span = new Date(end).setHours(0, 0, 0, 0) - new Date(start).setHours(0, 0, 0, 0)
  const count = hourly ? new Date(end).getHours() + 1 : Math.min(30, Math.round(span / 86400000) + 1)
  const buckets = Array.from({ length: count }, (_, i) => {
    const date = new Date(end)
    if (!hourly) date.setDate(date.getDate() + i + 1 - count)
    date.setHours(hourly ? i : 0, 0, 0, 0)
    return { at: date.getTime(), label: hourly ? i + ' 时' : day.format(date), success: 0, failed: 0 }
  })
  for (const entry of dated) {
    const index = buckets.findLastIndex(b => b.at <= time(entry))
    if (index >= 0) buckets[index][entry.error ? 'failed' : 'success']++
  }
  const chart = trendChart([
    { label: '成功', values: buckets.map(b => b.success), color: 'var(--dash-accent)', unit: ' 次' },
    { label: '失败', values: buckets.map(b => b.failed), color: 'var(--dash-warn)', unit: ' 次' }
  ], { times: buckets.map(b => b.label), label: '本地查询活跃度', height: 94 })
  const note = buckets[0].at > start ? ' · 图示最近 30 天记录' : ''
  return card('activity', '本地查询趋势', `${overview}${chart}<div class="db-chart-foot dash-meta">${range}${note}<span><i></i>成功<i></i>失败</span></div>`, { hero: true, expandable: true })
}

function schedule(dated) {
  if (!dated.length) return ''
  const cells = Array.from({ length: 7 * 24 }, () => 0)
  for (const item of dated) {
    const date = new Date(time(item))
    cells[(date.getDay() + 6) % 7 * 24 + date.getHours()]++
  }
  const map = heatmap(cells.map((value, i) => ({ value, label: `周${days[Math.floor(i / 24)]} ${i % 24} 时 · ${value} 次查询` })), { columns: 24, label: '按星期与小时统计本地查询' })
  const peak = cells.indexOf(Math.max(...cells))
  const labels = days.map(value => `<span>${value}</span>`).join('')
  return card('heatmap', '查询时段', `<div class="db-heat"><div>${labels}</div>${map}</div>
    <div class="dash-axis db-hours"><span>0 时</span><span>6 时</span><span>12 时</span><span>18 时</span><span>23 时</span></div>
    <div class="dash-meta">高峰 · 周${days[Math.floor(peak / 24)]} ${peak % 24} 时，${cells[peak]} 次</div>`, { expandable: true })
}

function distribution(measured) {
  if (!measured.length) return ''
  const thresholds = [100, 500, 1000, 5000, Infinity]
  const buckets = ['< 100 毫秒', '100–499 毫秒', '0.5–1 秒', '1–5 秒', '≥ 5 秒'].map(label => ({ label, value: 0 }))
  for (const item of measured) buckets[thresholds.findIndex(n => item.durationMs < n)].value++
  buckets.at(-1).color = 'var(--dash-warn)'
  return card('distribution', '查询耗时分布', bars(buckets) + `<div class="dash-meta">${measured.length} 条计时记录 · 最长 ${duration(Number(measured[0].durationMs))}</div>`, { expandable: true })
}

function ranking(history, performance) {
  const groups = new Map()
  for (const item of history) {
    const connection = sourceConnection(item)
    const id = connection || item.connectionId || item.sessionName
    if (!groups.has(id)) groups.set(id, { label: name(item), value: 0, count: 0, color: connectionColor(connection) })
    const group = groups.get(id)
    group.value += performance ? Number(item.durationMs) : 1
    group.count++
  }
  const ranks = [...groups.values()]
  if (performance) for (const row of ranks) { row.value /= row.count; row.text = duration(row.value) }
  ranks.sort((a, b) => b.value - a.value)
  const foot = performance ? '按平均耗时降序' : `${ranks.length} 个连接 · 共 ${history.length} 次查询`
  return card(performance ? 'performance' : 'rank', performance ? '连接平均耗时' : '常用连接', bars(ranks.slice(0, 5)) + `<div class="dash-meta">${foot}</div>`, { expandable: true })
}

function slowest(measured) {
  const rows = measured.slice(0, 4).map(item => {
    // 仅显示语句类型，不把参数、注释或完整查询带到首页或弹框。
    const operation = String(item.sql || '').trim().match(/^(select|insert|update|delete|show|with|explain|alter|create|drop)\b/i)?.[0].toUpperCase() || '查询'
    const title = name(item) + ' · ' + operation
    return `<div><span title="${esc(title)}">${esc(title)}</span><strong>${duration(Number(item.durationMs))}</strong><small class="dash-meta">${timestamp(time(item))}${item.error ? ' · 失败' : ''}</small></div>`
  }).join('')
  return card('slowest', '耗时最长的查询', `<div class="db-longest">${rows}</div>`)
}

export function historyCards() {
  const history = state.queryHistory.filter(item => item && typeof item === 'object')
  if (!history.length) return null
  const dated = history.filter(item => Number.isFinite(time(item))).sort((a, b) => time(a) - time(b))
  const measured = history.filter(timed).sort((a, b) => b.durationMs - a.durationMs)
  const usage = new Map()
  for (const item of history) {
    if (!sourceConnection(item)) continue
    const counts = usage.get(item.connectionId) || { total: 0, failed: 0 }
    counts.total++
    if (item.error) counts.failed++
    usage.set(item.connectionId, counts)
  }
  const recent = dated.filter(timed).slice(-60)
  const trend = recent.length ? trendChart([{ label: '耗时', values: recent.map(item => Number(item.durationMs)), unit: ' 毫秒' }], { times: recent.map(time), label: '本地查询耗时变化', height: 115 }) : ''
  return {
    usage, hero: activity(history, dated, measured), heat: schedule(dated), distribution: distribution(measured), ranking: ranking(history, false),
    timing: trend ? card('latency', '最近查询耗时', trend + `<div class="dash-meta">最近 ${recent.length} 次 · 单位为毫秒</div>`, { expandable: true }) : '',
    average: measured.length ? ranking(measured, true) : '', slow: measured.length ? slowest(measured) : ''
  }
}
