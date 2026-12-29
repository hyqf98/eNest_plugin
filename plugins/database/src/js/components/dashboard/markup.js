/** 首页按已连接、仅本地历史和首次配置选主图，连接卡始终保留同一套入口。 */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { dashButton, dashEmpty, gauge } from '@enest/plugin-kit/dashboard'
import { state, getConnectionGroup } from '@db/store.js'
import { rt } from '@db/runtime.js'
import { connectionIcon } from '@db/icons.js'
import { connectionColor } from '@db/palette.js'
import { driverDescriptor } from '@db/driverDirectory.js'
import { driverLabel } from '@db/components/side-panel/treeModel.js'
import { card, list, stats, timestamp } from './cards.js'
import { attention, liveCards } from './live.js'
import { historyCards } from './history.js'

function firstRun(dashboard) {
  if (state.runtime.driverError) return dashEmpty('db', '无法读取数据库驱动', state.runtime.driverError,
    dashboard.wb.retryingDriverDirectory ? 'connecting' : 'retry', '重新读取驱动目录')
  return state.runtime.dialects.length
    ? dashEmpty('db', '连接第一个数据库', '保存连接后，可以在这里查看连接状态和查询趋势。')
    : dashEmpty('db', '添加数据库驱动', '在驱动市场安装或启用数据库驱动。', 'market', '打开驱动市场')
}

function engineCounts() {
  const counts = new Map()
  for (const conn of state.connections) counts.set(conn.driver, (counts.get(conn.driver) || 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])
}

function engines(drivers) {
  const colors = ['#70b5ff', '#55dbc7', '#ac9afa', '#ffc56b', '#fc9085', '#96cafa']
  const names = drivers.map(([driver, count], index) => `<span style="--db-ink:${colors[index % colors.length]}">${connectionIcon(driver)}${esc(driverLabel(driver))}<strong>${count}</strong></span>`)
  const strip = drivers.map(([, count], index) => `<i style="--db-portion:${count};--db-ink:${colors[index % colors.length]}"></i>`).join('')
  const total = stats([['已保存连接', state.connections.length], ['数据库类型', drivers.length], ['连接分组', state.connectionGroups.length]])
  return card('drivers', '数据库分布', `${total}<div class="db-strip">${strip}</div><div class="db-brands">${names.join('')}</div>`, { hero: true, expandable: true })
}

function actionState(conn, dashboard) {
  const id = conn.id
  const record = dashboard.records.get(id)
  if (record) {
    const warning = attention(record)
    return { action: 'open', label: '打开', status: warning || '已连接', warning: !!warning }
  }
  const connecting = dashboard.pending.has(id) || state.sessions.some(s => s.connectionId === id && s.origin !== 'quick' && rt.connectingConsoles.has(s.id))
  if (connecting) return { action: 'connecting', label: '正在连接', status: '连接中', connecting: true }
  if (state.runtime.driverError) {
    if (dashboard.wb.retryingDriverDirectory) return { action: 'connecting', label: '正在读取驱动目录', status: '正在读取驱动' }
    return { action: 'retry', label: '重新读取驱动目录', status: '驱动读取失败', warning: true }
  }
  if (!driverDescriptor(conn.driver)) return { action: 'market', label: '打开驱动市场', status: '驱动不可用', warning: true }
  if (dashboard.failures.has(id)) return { action: 'retry', label: '重新连接', status: dashboard.failures.get(id), warning: true }
  return { action: 'connect', label: '连接', status: '未连接' }
}

function overview(counts, total, drivers, showTypes) {
  const installed = state.connections.filter(conn => driverDescriptor(conn.driver)).length
  const readOnly = state.connections.filter(conn => conn.readOnly).length
  const active = counts.open > 0 || counts.connecting > 0 || !!state.runtime.driverError
  const count = active ? counts.open : installed
  const ratio = gauge(count / total * 100, { size: 92, label: active ? '已连接' : '驱动就绪', text: count + ' / ' + total })
  const details = active ? [['未连接', total - counts.open - counts.connecting], ['连接中', counts.connecting]] : [['未连接', total], ['只读连接', readOnly]]
  details.push(['需关注', counts.warn, counts.warn > 0])
  const types = showTypes ? drivers.map(([driver, count]) =>
    `<span>${connectionIcon(driver)}${esc(driverLabel(driver))}<strong>${count}</strong></span>`).join('') : ''
  return `<section class="dash-card db-overview"><div class="dash-title">连接概览</div>
    <div class="db-ring">${ratio}${list(details)}</div>
    ${state.runtime.driverError ? `<p class="dash-meta db-warn">${esc(state.runtime.driverError)}</p>` : ''}
    ${types ? `<div class="db-brands dash-meta">${types}</div>` : ''}
    <div class="db-summary dash-meta"><span>${drivers.length} 种数据库</span><span>${state.connectionGroups.length} 个分组</span>${active ? `<span>${readOnly} 个只读</span>` : ''}</div></section>`
}

function connectionCard(conn, info, selected, history) {
  const { action, label, status, warning } = info
  const name = conn.name || conn.id
  const group = getConnectionGroup(conn.groupId)?.name
  const current = selected?.connection.id === conn.id
  const address = conn.host ? [conn.host, conn.port].filter(Boolean).join(':') : conn.fileLabel || conn.database || ''
  const detail = [group, address, conn.readOnly ? '只读' : ''].filter(Boolean).join(' · ')
  const last = timestamp(conn.lastConnectedAt || conn.lastUsedAt)
  const usage = history ? history.total + ' 次查询' + (history.failed ? ' · 失败 ' + history.failed + ' 次' : '') : ''
  const extra = [driverLabel(conn.driver), usage].filter(Boolean).join(' · ')
  const select = action === 'open' ? `<button type="button" data-db-select aria-pressed="${current}" aria-label="查看${esc(name)}的运行数据" title="查看${esc(name)}的运行数据"></button>` : ''
  return `<article class="dash-card db-connection${current ? ' is-current' : ''}" data-db-id="${esc(conn.id)}" data-db-state="${action}" style="--db-engine:${esc(connectionColor(conn))}" tabindex="-1">
    ${select}${dashButton(action, label + ' · ' + name)}
    <div class="db-identity"><span>${connectionIcon(conn.driver, conn.icon)}</span><div>
      <strong title="${esc(name)}">${esc(name)}</strong><span class="dash-meta" title="${esc(extra)}">${esc(extra)}</span>
    </div></div>
    ${detail ? `<div class="db-address dash-meta" title="${esc(detail)}">${esc(detail)}</div>` : ''}
    <div class="db-foot dash-meta"><span class="db-status${warning ? ' db-warn' : ''}">${esc(status)}</span>${last ? `<time>上次连接 ${esc(last)}</time>` : ''}</div>
  </article>`
}

function historyFor(dashboard) {
  const rows = state.queryHistory
  // 查询记录通常原地追加，除了数组引用还要比较首尾和数量，避免每次采样重画本地图。
  const stamp = [rows, rows.length, rows[0], rows.at(-1), ...state.connections.flatMap(c => [c.id, c.name, c.targetChangedAt])]
  const cached = dashboard.history
  if (cached && cached.stamp.length === stamp.length && stamp.every((s, index) => s === cached.stamp[index])) return cached.cards
  const cards = historyCards()
  dashboard.history = { stamp, cards }
  return cards
}

const row = html => html ? `<div class="dash-grid db-row">${html}</div>` : ''
const pair = (primary, side) => `<div class="db-pair">${primary}${side}</div>`

export function dashboardSections(dashboard) {
  const parts = { top: '', detail: '', connections: '', activity: '', history: '' }
  if (!state.connections.length) { parts.top = firstRun(dashboard); return parts }
  const counts = { open: 0, connecting: 0, warn: 0 }
  const history = historyFor(dashboard)
  const entries = state.connections.map(conn => {
    const info = actionState(conn, dashboard)
    if (info.action === 'open') counts.open++
    if (info.connecting) counts.connecting++
    if (info.warning) counts.warn++
    return connectionCard(conn, info, dashboard.selected, history?.usage.get(conn.id))
  })
  const live = dashboard.selected ? liveCards(dashboard.selected) : null
  const drivers = engineCounts()
  const chart = live?.hero || history?.hero
  parts.top = pair(chart || engines(drivers), overview(counts, entries.length, drivers, !!chart))
  if (live) parts.detail = row(live.detail)
  parts.connections = `<div class="db-connections-title"><strong>数据库连接</strong><span class="dash-meta">${entries.length} 个</span></div><div class="dash-grid">${entries.join('')}</div>`
  if (history) {
    if (live) parts.activity = pair(history.hero, history.heat)
    else parts.detail = row(history.heat + history.distribution + history.ranking)
    parts.history = row((live ? history.distribution + history.ranking : '') + history.timing + history.average + history.slow)
  }
  return parts
}
