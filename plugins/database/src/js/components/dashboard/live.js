/** 各驱动只展现能从本次工作会话读到的指标，累计值与每秒速率使用不同标签。 */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { trendChart, gauge } from '@enest/plugin-kit/dashboard'
import { driverLabel } from '@db/components/side-panel/treeModel.js'
import { card, stats, list, number, bytes, timestamp } from './cards.js'
import { percent } from './metrics.js'

const readings = {
  mysql: ['查询吞吐', '次/秒'], postgres: ['事务吞吐', '次/秒'], redis: ['命令吞吐', '次/秒'],
  mongodb: ['操作吞吐', '次/秒'], sqlite: ['文件大小', 'MB'], tdengine: ['当前会话', '个']
}
const states = {
  'permission-denied': '缺少监控权限', 'not-configured': '服务端未启用采集',
  busy: '会话忙，稍后更新', loading: '正在读取', unsupported: '驱动未提供此项', error: '读取失败'
}
const status = state => states[state] || '暂无读数'
const timeLabel = seconds => seconds >= 86400 ? number(seconds / 86400, ' 天') : seconds >= 3600 ? number(seconds / 3600, ' 小时') : number(Math.floor(seconds / 60), ' 分钟')
const limited = (count, limit, truncated = count >= limit) => Number.isFinite(count) ? number(count) + (truncated ? '+' : '') : '—'

export function attention(record) {
  if (!record) return ''
  const current = record.points.at(-1)
  if (current?.blocked > 0) return '阻塞客户端 ' + number(current.blocked)
  if (record.detail?.count > 0 && ['mysql', 'postgres'].includes(record.driver)) return '锁等待 ' + limited(record.detail.count, record.driver === 'mysql' ? 200 : 500, record.detail.truncated)
  if (current?.rowLimit != null) return '采样上限 ' + number(current.rowLimit, ' 行')
  if (['permission-denied', 'error'].includes(record.state)) return status(record.state)
  return ''
}

function currentChart(record, point, options) {
  const { driver, points } = record
  const [title, unit] = readings[driver] || ['运行状态', '']
  const values = points.map(p => p.value)
  const samples = values.filter(Number.isFinite)
  const summary = [['当前' + title, driver === 'tdengine' ? limited(point.value, 200) : number(point.value)]]
  if (samples.length > 1) {
    summary.push(['本段峰值', number(Math.max(...samples))], ['本段平均', number(samples.reduce((a, b) => a + b, 0) / samples.length)])
  } else if (Number.isFinite(point.counter)) summary.push(['累计次数', number(point.counter)])
  const notice = point.rowLimit != null ? '已达 ' + number(point.rowLimit, ' 行采样上限，无法统计全实例指标') : status(record.state)
  const missing = Number.isFinite(point.counter) ? '等待下一次采样计算速率' : notice
  const chart = samples.length ? trendChart([{ label: title, values, unit }], { times: points.map(p => p.time), height: 94, label: title }) : `<div class="db-sample-state">${esc(missing)}</div>`
  const info = [driverLabel(driver), point.version, unit, point.uptime != null ? '已运行 ' + timeLabel(point.uptime) : ''].filter(Boolean).join(' · ')
  const stamp = record.state === 'available' && point.rowLimit == null ? '采样于 ' + timestamp(point.time) : samples.length ? notice : ''
  const metrics = samples.length || Number.isFinite(point.counter) ? stats(summary) : ''
  return card('workload', title, metrics + chart + `<div class="db-chart-foot dash-meta">${esc(info)}<span>${esc(stamp)}</span></div>`, { ...options, hero: true, expandable: samples.length > 0 })
}

function network(record, point, options) {
  const { points } = record
  if (!points.some(item => Number.isFinite(item.sent) || Number.isFinite(item.received))) return ''
  const data = [{ label: '接收', key: 'download', color: 'var(--dash-accent)' }, { label: '发送', key: 'upload', color: '#23aa9e' }]
  const series = data.map(({ label, key, color }) => ({ label, unit: ' KB/秒', color, values: points.map(p => p[key] == null ? null : p[key] / 1024) }))
  const valid = series.some(entry => entry.values.some(Number.isFinite))
  if (!valid) {
    const totals = [['累计接收', bytes(point.received)], ['累计发送', bytes(point.sent)]]
    return card('network', '网络流量', list(totals), options)
  }
  const chart = trendChart(series, { times: points.map(p => p.time), height: 76, label: '服务端网络速率' })
  const labels = data.map(({ label, key, color }) => `<span style="--db-ink:${color}">${label} <strong>${point[key] == null ? '—' : bytes(point[key]) + '/秒'}</strong></span>`).join('')
  return card('network', '网络速率', `<div class="db-network">${labels}</div>${chart}`, { ...options, expandable: true })
}

function connections(record, point, options) {
  if (point.connections == null) return ''
  const ratio = percent(point.active, point.connections)
  const rows = [['总连接', number(point.connections)]]
  if (point.active != null) rows.push(['活跃', number(point.active)], ['空闲', number(point.connections - point.active)])
  if (point.blocked != null) rows.push(['阻塞客户端', number(point.blocked), point.blocked > 0])
  const chart = ratio != null ? gauge(ratio, { label: '活跃占比', size: 84 }) : trendChart([{ label: '连接数', values: record.points.map(p => p.connections), unit: ' 个' }], { times: record.points.map(p => p.time), height: 58, label: '服务端连接数' })
  const content = ratio != null ? `<div class="db-ring">${chart}${list(rows)}</div>` : list(rows) + chart
  return card('sessions', '服务端连接', content, { ...options, expandable: ratio == null })
}

function resources(record, point, options) {
  const { driver, detail } = record
  if (driver === 'sqlite' && point.pages != null) {
    const used = point.free == null ? null : point.pages - point.free
    const ratio = percent(used, point.pages)
    const rows = [['数据页', number(point.pages)], ['空闲页', number(point.free)], ['每页大小', bytes(point.pageSize)]]
    return card('pages', '文件空间', `<div class="db-ring">${gauge(ratio, { label: '已用页占比', size: 82 })}${list(rows)}</div>`, options)
  }
  const items = []
  if (point.memory != null) items.push([driver === 'mysql' ? '缓冲池数据' : '内存占用', bytes(point.memory)])
  if (point.hit != null) items.push(['缓存命中率', number(point.hit, '%')])
  if (point.deadlocks != null) items.push(['累计死锁', number(point.deadlocks)])
  if (point.slow != null) items.push(['累计慢查询', number(point.slow)])
  if (point.uptime != null && items.length < 2) items.push(['运行时长', timeLabel(point.uptime)])
  if (detail) {
    const caption = { redis: '慢日志条目', tdengine: '运行中查询' }[driver] || '锁等待'
    const limit = { redis: 100, postgres: 500 }[driver] || 200
    const value = detail.count == null ? status(detail.state) : limited(detail.count, limit, detail.truncated)
    items.push([caption, value, caption === '锁等待' && detail.count > 0])
  }
  if (!items.length) return ''
  return card('resource', '资源与等待', list(items), options)
}

function tuples(record, point, options) {
  if (point.returned == null && point.fetched == null) return ''
  return card('rows', '累计读取', list([['已返回行', number(point.returned)], ['已获取行', number(point.fetched)]]) + '<div class="dash-meta">服务端全部数据库</div>', options)
}

export function liveCards(record) {
  const point = record.points.at(-1) || {}
  const options = { name: record.connection.name || driverLabel(record.driver), scope: record.scope, time: point.time }
  // 低频刷新其他连接时复用主图，避免打断当前卡上的读数和键盘操作。
  const cached = record.display
  if (cached?.point === point && cached.state === record.state && cached.name === options.name && cached.detail === record.detail) return cached.cards
  const cards = {
    hero: currentChart(record, point, options),
    detail: record.state === 'available' ? connections(record, point, options) + network(record, point, options) + tuples(record, point, options) + resources(record, point, options) : ''
  }
  record.display = { point, state: record.state, name: options.name, detail: record.detail, cards }
  return cards
}
