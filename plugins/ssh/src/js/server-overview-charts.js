// 首页概况只汇总保存的档案和真实会话。放大时沿用同一组节点、时段和排名数据。
import { heatmap } from '@enest/plugin-kit/dashboard'
import { escapeHtml as esc, profileTitle } from './services/display.js'
import { alertLevel, networkTotal, rateText } from './server-overview.js'
import { icon } from './icons.js'

const envNames = new Map([['prod', '生产'], ['staging', '预发'], ['test', '测试'], ['dev', '开发']])
const dayTime = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', hourCycle: 'h23' })
const recentTime = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export function environment(value) {
  return { key: envNames.has(value) ? value : 'other', name: envNames.get(value) || value || '未设置' }
}

function route(row) {
  const { profile, group } = row
  const jumps = profile.jumps?.length ? profile.jumps : profile.jump?.host ? [profile.jump] : []
  const hops = []
  if (profile.proxy?.host) hops.push('代理 ' + profile.proxy.host + (profile.proxy.port ? ':' + profile.proxy.port : ''))
  for (const hop of jumps) hops.push('跳板 ' + hop.host + ':' + (hop.port || 22))
  if (hops.length) return { name: hops.join(' → '), routed: true }
  const direct = profile.env ? environment(profile.env).name : '直连'
  return { name: profile.groupId ? group : direct, routed: false }
}

// 左端为本机，中间按代理及跳板链归并。直连仅按分组排列，虚线框表示分组。
function topology(rows, groups) {
  const routes = new Map()
  for (const row of rows) {
    const path = route(row)
    const key = JSON.stringify(path)
    if (!routes.has(key)) routes.set(key, { ...path, items: [] })
    routes.get(key).items.push(row)
  }
  const count = rows.filter(row => row.session).length
  const sessions = rows.reduce((total, row) => total + row.count, 0)
  const favorite = rows.filter(row => row.profile.favorite).length
  const height = Math.max(110, rows.length * 31 + (routes.size - 1) * 10 + 10)
  let top = (height - (rows.length - 1) * 31 - (routes.size - 1) * 10) / 2
  const lines = [], labels = []
  for (const path of routes.values()) {
    const mid = top + (path.items.length - 1) * 31 / 2
    const live = path.items.some(row => row.session)
    const branch = esc(path.name)
    lines.push(`<path class="${live ? 'is-online' : ''}" d="M17 ${height / 2}C39 ${height / 2},27 ${mid},64 ${mid}"/>`)
    labels.push(`<span class="sov-branch" data-routed="${path.routed}" data-live="${live}" style="top:${mid / height * 100}%" title="${branch}">${branch}</span>`)
    for (const row of path.items) {
      const name = esc(profileTitle(row.profile))
      const y = top / height * 100
      lines.push(`<path class="${row.session ? 'is-online' : ''}" d="M81 ${mid}C119 ${mid},105 ${top},133 ${top}"/>`)
      labels.push(`<span class="sov-leaf" data-state="${row.action}" data-level="${row.alert?.level || ''}" style="top:${y}%" title="${name}">${name}</span>`)
      top += 31
    }
    top += 10
  }
  return `<div class="sov-total"><strong class="dash-value">${count}</strong><span> / ${rows.length} 台已连接</span><span>${sessions} 个会话</span></div>
    <div class="sov-map"><div class="sov-tree" style="--tree-height:${height}px">
      <svg aria-hidden="true" viewBox="0 0 260 ${height}" preserveAspectRatio="none" fill="none">${lines.join('')}</svg>
      <span class="sov-origin" title="本机">${icon('terminal', { size: 15 })}</span>${labels.join('')}
    </div></div>
    <div class="sov-totals"><span>${rows.length} 台主机</span><span>${favorite} 台收藏</span><span>${groups} 个分组</span></div>`
}

function distribution(rows) {
  const counts = new Map()
  for (const row of rows) {
    const { key, name } = environment(row.profile.env)
    if (!counts.has(name)) counts.set(name, { key, name, value: 0 })
    counts.get(name).value++
  }
  const segments = [...counts.values()].sort((a, b) => b.value - a.value)
  const bars = segments.map(item => `<i data-env="${item.key}" style="flex:${item.value}" title="${esc(item.name)} · ${item.value} 台"></i>`).join('')
  const labels = segments.map(item => `<span data-env="${item.key}"><i></i>${esc(item.name)}<b>${item.value}</b></span>`).join('')
  return `<div class="sov-segments">${bars}</div><div class="sov-legend">${labels}</div>`
}

function ranking(entries, format, limits) {
  const sorted = entries.filter(item => Number.isFinite(item.value)).sort((a, b) => b.value - a.value)
  if (!sorted.length) return ''
  const max = limits ? 100 : sorted[0].value || 1
  return `<div class="sov-rank-list">${sorted.map(({ row, value }) => {
    const name = esc(profileTitle(row.profile))
    const percent = Math.max(0, Math.min(100, value / max * 100))
    return `<div data-level="${limits ? alertLevel(value, limits) : ''}"><span title="${name}">${name}</span>
      <span class="sov-meter"><i style="width:${percent}%"></i></span><b>${format(value)}</b></div>`
  }).join('')}</div>`
}

function activity(rows) {
  const hours = new Map()
  const entries = []
  for (const row of rows) {
    let value = 0
    for (const point of row.history.hours) {
      if (!Number.isSafeInteger(point.count) || point.count <= 0) continue
      value += point.count
      hours.set(point.at, (hours.get(point.at) || 0) + point.count)
    }
    if (value) entries.push({ row, value })
  }
  // 旧档案只有最后一次连接时间，不把它补成按小时的计数。
  if (!entries.length) {
    const latest = rows.map(row => row.profile).filter(profile => Number.isFinite(profile.lastConnectedAt) && profile.lastConnectedAt > 0)
      .sort((a, b) => b.lastConnectedAt - a.lastConnectedAt)
    const recent = latest.slice(0, 3).map(profile => {
      const name = esc(profileTitle(profile))
      return '<div class="sov-spread"><span title="' + name + '">' + name + '</span><span class="dash-meta">' + recentTime.format(profile.lastConnectedAt) + '</span></div>'
    }).join('')
    const note = latest.length ? '暂无按小时统计的连接次数' : '首次连接后显示按小时统计的连接次数'
    return { title: latest.length ? '最近连接' : '连接活跃度', content: recent + '<span class="dash-meta">' + note + '</span>', expand: false }
  }
  const now = new Date()
  const cells = Array.from({ length: 7 * 24 }, (_, index) => {
    const at = new Date(now).setHours(index - 6 * 24, 0, 0, 0)
    const value = hours.get(Math.floor(at / 3600000) * 3600000) || 0
    if (at > now) return { value: null, label: dayTime.format(at) + ' · 未到该时段' }
    return { value, label: dayTime.format(at) + ' · 连接 ' + value + ' 次' }
  })
  const sum = entries.reduce((total, item) => total + item.value, 0)
  return { expand: true, content: `<div class="sov-spread dash-meta"><span>近 7 天 · 按小时</span><span>00 → 23 时</span></div>
    ${heatmap(cells, { label: '近 7 天成功连接次数', columns: 24 })}
    <div class="sov-spread"><strong>近 30 天</strong><span>${sum} 次</span></div>${ranking(entries, value => value + ' 次')}` }
}

function diskPeak(sample) {
  const values = (sample.disks || []).map(disk => disk.usedPercent).filter(Number.isFinite)
  return values.length ? Math.max(...values) : undefined
}

function resourceRanks(rows, limits) {
  const percent = value => value.toFixed(1) + '%'
  const metrics = [
    ['处理器', sample => sample.cpuPercent, percent], ['内存', sample => sample.memPercent, percent],
    ['磁盘最高占用', diskPeak, percent], ['网络总速率', networkTotal, rateText],
  ]
  return metrics.map(([name, measure, format]) => {
    const entries = rows.map(row => ({ row, value: measure(row.sample) }))
    const list = ranking(entries, format, format === percent ? limits : null)
    return list ? `<div><strong>${name}</strong>${list}</div>` : ''
  }).join('')
}

export function overviewCharts(rows, groups, limits) {
  const panels = [{ key: 'topology', title: '主机拓扑', content: topology(rows, groups), expand: true }]
  const alerts = rows.filter(row => row.alert)
  if (alerts.length) {
    const items = alerts.map(({ profile, alert }) => `<div class="sov-spread"><strong>${esc(profileTitle(profile))}</strong>
      <b data-level="${alert.level}">${esc(alert.label)} ${alert.value.toFixed(1)}%</b></div>`).join('')
    panels.push({ key: 'alerts', title: '资源告警', content: items + `<div class="dash-meta">预警 ${limits.warn}% · 严重 ${limits.danger}%</div>` })
  }
  const samples = rows.filter(row => row.sample)
  if (samples.length > 1) {
    const content = resourceRanks(samples, limits)
    if (content) panels.push({ key: 'resources', title: '实时资源排行', content, expand: true })
  }
  panels.push({ key: 'distribution', title: '环境分布', content: distribution(rows), expand: true })
  panels.push({ key: 'activity', title: '连接活跃度', ...activity(rows) })
  return panels
}
