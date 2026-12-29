/** 首页以当前服务为单位展示流量。未连接时，主图仅回放一个服务的最近快照。 */
import { dashButton, dashEmpty, gauge, trendChart, heatmap } from '@enest/plugin-kit/dashboard'
import { descriptorOf, kindLabel, kindList, driverCatalogIssue } from '@mw/kinds.js'
import { escapeHtml as esc, fmt } from '@mw/components.js'
import { ENV_OPTIONS } from '@mw/constants.js'
import { DETAIL, HOUR, issues } from './metrics.js'

const value = n => Number.isFinite(n) ? fmt.compact(n) : '—'
const stamp = at => at ? fmt.datetime(at).slice(5, 16) : ''
const time = at => at ? fmt.datetime(at).slice(11) : ''
const envName = connection => ENV_OPTIONS.find(option => option.value === connection.env)?.label.split(' ')[0] || '未分组'
const teal = 'var(--mw-home-teal)'
const purple = 'var(--dash-accent)'
const scale = { nodes: '节点', topics: '主题', queues: '队列', consumers: '消费者', clients: '客户端', subscriptions: '订阅', exchanges: '交换机', tenants: '租户', unacked: '未确认' }
const resources = point => Object.entries(scale).filter(([key]) => Number.isFinite(point?.[key]))

// 连接地址只显示主机和端口，省略协议中的认证字段、路径和查询串。
function address(connection) {
  const raw = {
    kafka: connection.bootstrapServers, rabbitmq: connection.managementUrl, mqtt: connection.brokerUrl,
    rocketmq: connection.dashboardUrl, pulsar: connection.serviceUrl, activemq: connection.jolokiaUrl
  }[connection.kind]
  if (!raw) return ''
  try {
    const [first, ...others] = connection.kind === 'kafka' ? raw.split(',') : [raw]
    const host = new URL(first.includes('://') ? first : 'tcp://' + first.trim()).host
    return host + (others.length ? ` +${others.length}` : '')
  } catch { return '' }
}

// 六种协议沿用各自的图形特征和色彩，第三方驱动使用堆栈轮廓。
const marks = {
  kafka: '<circle cx="9" cy="12" r="3.4"/><circle cx="9" cy="3.5" r="2.1"/><circle cx="9" cy="20.5" r="2.1"/><circle cx="18" cy="7" r="2.1"/><circle cx="18" cy="17" r="2.1"/><path d="M9 6v2m0 8v2m3-8 4-2m-4 6 4 2"/>',
  rabbitmq: '<path stroke="none" fill="currentColor" fill-rule="evenodd" d="M2 2h4v7h4V2h4v7h6a2 2 0 0 1 2 2v10H2Zm12 11v4h4v-4Z"/>',
  rocketmq: '<path d="M7 14C7 10 14 3 21 3c0 7-7 14-11 14ZM7 14l-5-1 4-4 4-1m0 9 1 5 4-4 1-4M6 18l-3 3"/><circle cx="15" cy="9" r="2"/>',
  pulsar: '<path d="M1 13h5l3-9 5 16 3-9h6M5 6a10 10 0 0 1 15 1M4 18a10 10 0 0 0 15 0"/>',
  activemq: '<path d="M3 20 10 4h4l7 16M7 13h10M5 17h14"/>',
  mqtt: '<path d="M3 15a6 6 0 0 1 6 6M3 9a12 12 0 0 1 12 12M3 3a18 18 0 0 1 18 18"/><circle cx="4" cy="20" r="1"/>',
  stack: '<path d="M2 7l10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5"/>'
}
function mark(kind) {
  const icon = Object.hasOwn(marks, kind) ? kind : 'stack'
  return `<span class="mw-protocol" data-kind="${icon}"><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${marks[icon]}</svg></span>`
}

function serviceCard({ connection, snapshot, live }, selected, currentId, quick) {
  const { id, name, kind } = connection
  const available = descriptorOf(kind)
  const online = !!available && live?.status === 'connected'
  const selectable = online || (!selected && snapshot?.at)
  const current = selectable && currentId === id
  const state = available ? live?.status || 'idle' : 'missing'
  const [text, action, label] = {
    idle: ['未连接', 'connect', '连接'], connecting: ['连接中', 'connecting', '正在连接'],
    connected: [live?.error || '已连接', 'open', '打开'], failed: [live?.error || '连接失败', 'retry', '重试连接'],
    missing: ['缺少驱动', 'market', '查找驱动']
  }[state]
  const last = snapshot?.connectedAt ? '上次连接 ' + stamp(snapshot.connectedAt) : '尚未连接过'
  const history = !online && snapshot?.at ? resources(snapshot).slice(0, 3).map(([key, label]) => label + ' ' + value(snapshot[key])).join(' · ') : ''
  const info = [kindLabel(kind), address(connection)].filter(Boolean).join(' · ')
  const meta = [envName(connection), quick || connection.readOnly ? '只读' : '', text].filter(Boolean)
  const control = selectable ? `<button type="button" class="mw-focus-service" aria-label="查看 ${esc(name)} 的${online ? '数据' : '历史'}" aria-pressed="${current}"></button>` : ''
  return `<article class="dash-card mw-service${current ? ' is-current' : ''}" data-mw-id="${esc(id)}" data-state="${live?.error ? 'failed' : state}">
    ${control}${dashButton(action, label + ' ' + name)}
    <div class="mw-service-info">${mark(kind)}<div><h3 class="dash-title" title="${esc(name)}">${esc(name)}</h3><p class="dash-meta" title="${esc(info)}">${esc(info)}</p></div></div>
    <div class="mw-tags dash-meta">${meta.map(item => `<span>${esc(item)}</span>`).join('')}</div>
    <p class="dash-meta">${online ? '本次连接 ' + fmt.datetime(live.connectedAt).slice(5) : last}</p>
    ${history ? `<p class="dash-meta" title="上次采样 ${stamp(snapshot.at)} · ${history}">上次 · ${history}</p>` : ''}
  </article>`
}

function chartCard(service, key, title, body, at, extra = '') {
  const name = service.connection.name
  const owner = service.live?.status === 'connected' ? service.live.token : 'history'
  return `<section class="dash-card ${extra}" data-dash-key="${key}" data-dash-title="${esc(name + ' · ' + title)}" data-dash-scope="${esc(service.connection.id)}-${owner}" data-dash-time="${stamp(at)}">
    ${dashButton('expand', '放大' + title)}<h3 class="dash-title">${esc(title)}</h3>${body}</section>`
}

// 三条光轨示意同一条传输方向。线上的亮点只代表有流量，速度按实测速率分级。
function stream(rate, running) {
  const speed = !running || !rate ? '' : rate >= 1000 ? ' fast' : rate >= 50 ? ' steady' : ' slow'
  const paths = ['M1 11C120 11 157 58 300 58', 'M1 58H300', 'M1 105C120 105 157 58 300 58']
  return `<svg class="mw-stream${speed}${rate == null ? ' missing' : ''}" aria-hidden="true" viewBox="0 0 302 116" preserveAspectRatio="none">
    ${paths.map(path => `<path d="${path}" pathLength="100"/><path class="mw-pulse" d="${path}" pathLength="100"/>`).join('')}
  </svg>`
}
function metric(label, n) {
  const text = value(n)
  return `<div><span class="dash-meta">${label}</span><strong class="dash-value${text.length > 6 ? ' small' : ''}">${text}</strong></div>`
}

function flow(services, service, selected, quick) {
  const count = services.length
  const last = selected?.points.findLast(row => row.at === selected.lastSample)
  const point = last || service.snapshot
  const running = last && !quick && !selected.error && Date.now() - last.at <= DETAIL
  const hasRate = point?.publish != null || point?.deliver != null
  const scaleRows = resources(point)
  const scope = point?.sampledTopics != null ? '采样 ' + point.sampledTopics + ' / ' + value(point.topics) + ' 个持久化主题' : ''
  const sampleTime = last ? time(last.at) : stamp(point?.at)
  const mode = point?.at ? (quick && last ? '单次采样 ' : '上次采样 ') + sampleTime : selected?.error ? '' : '正在读取'
  const local = !selected && !point?.at
  const missing = point?.at && !hasRate && !scaleRows.length ? '服务端未提供规模指标' : ''
  const status = local ? '尚无采样' : [service.connection.name, selected?.error, mode, scope, missing].filter(Boolean).join(' · ')
  const caption = local ? '消息服务' : hasRate ? '消息流转' : '集群规模'
  let sides
  if (local) {
    sides = [metric('已配置服务', count), metric('服务类型', new Set(services.map(item => item.connection.kind)).size)]
  } else if (hasRate) {
    sides = [metric('发布 · 条/秒', point.publish), metric('投递 · 条/秒', point.deliver)]
  } else {
    const primary = ['rabbitmq', 'activemq'].includes(service.connection.kind) ? 'queues' : 'topics'
    const keys = new Set([...scaleRows.map(([key]) => key), 'nodes', primary])
    sides = [...keys].slice(0, 2).map(key => metric(scale[key], point?.[key]))
  }
  const extra = scaleRows.slice(hasRate ? 0 : 2, 6).map(([k, label]) => `<span>${label} <b>${value(point[k])}</b></span>`)
  const middle = point?.backlog != null ? '待消费 ' + value(point.backlog) : selected || point?.at ? kindLabel(service.connection.kind) : '消息代理'
  const body = `<p class="dash-meta mw-scope" title="${esc(status)}">${esc(status)}</p><div class="mw-flow-plot">
    ${sides[0]}${stream(point?.publish, running)}<div class="mw-broker">${mark(selected || point?.at ? service.connection.kind : 'stack')}<span>${esc(middle)}</span></div>${stream(point?.deliver, running)}${sides[1]}
    </div>${extra.length ? `<div class="mw-facts">${extra.join('')}</div>` : ''}`
  if (hasRate) return chartCard(service, 'flow', caption, body, point.at, 'dash-hero mw-flow')
  return `<section class="dash-card dash-hero mw-flow"><h3 class="dash-title">${caption}</h3>${body}</section>`
}

function trends(service, selected) {
  const showLive = selected?.points.some(point => point.publish != null || point.deliver != null || point.backlog != null || point.unacked != null)
  const points = showLive ? selected.points : service.hours
  if (!points.length) return ''
  const scope = showLive ? '本次连接' : '近 30 天 · 小时均值'
  const last = points.at(-1).at
  const data = []
  for (const point of points) {
    if (!showLive && point.at - data.at(-1)?.at > HOUR) data.push({ at: point.at - HOUR })
    data.push(point)
  }
  function chart(key, title, specs, unit) {
    const series = specs.map(([field, label, color]) => ({ label, color, unit, values: data.map(row => row[field]) }))
      .filter(item => item.values.some(Number.isFinite))
    if (!series.length) return ''
    const covered = data.filter((_, i) => series.some(item => item.values[i] != null)).length
    const legend = series.map(item => `<span style="--mw-color:${item.color}">${item.label} <b>${value(item.values.at(-1))}</b></span>`).join('')
    const summary = `<p class="dash-meta">${scope} · ${covered} ${showLive ? '次采样' : '小时'} · ${unit}</p><div class="mw-legend">${legend}</div>`
    return chartCard(service, key, title, summary + trendChart(series, { times: data.map(p => p.at), label: title }), last)
  }
  return chart('rate', '消息吞吐', [['publish', '发布', purple], ['deliver', '投递', teal]], '条/秒') +
    chart('backlog', '消息积压', [['backlog', '待消费', purple], ['unacked', '未确认', teal]], '条')
}

function distribution(services, title, accessor) {
  const values = new Map()
  for (const service of services) {
    const key = accessor(service.connection)
    values.set(key, (values.get(key) || 0) + 1)
  }
  const rows = [...values].sort((a, b) => b[1] - a[1]).map(([name, count]) => {
    const width = count / services.length * 100
    return `<div class="mw-share"><span>${esc(name)}</span><i style="--mw-size:${width}%"></i><b>${count} · ${Math.round(width)}%</b></div>`
  })
  return `<section class="dash-card"><h3 class="dash-title">${title}</h3><div class="mw-share-list">${rows.join('')}</div></section>`
}

function activity(service) {
  // 热力图沿用当前选中服务的同一种速率，缺测小时保留空格，零速率也是有效观测。
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const start = today.getTime() - 6 * 24 * HOUR
  const hours = new Map(service.hours.filter(row => row.at >= start).map(row => [row.at, row]))
  const publish = [...hours.values()].some(row => Number.isFinite(row.publish))
  const key = publish ? 'publish' : 'deliver'
  const label = publish ? '发布' : '投递'
  const cells = Array.from({ length: 7 * 24 }, (_, index) => {
    const at = start + index * HOUR
    const hour = hours.get(at)
    const n = hour?.[key]
    const text = n == null ? '未采样' : `${label} ${value(n)} 条/秒 · ${hour[key + 'Count']} 次采样`
    return { label: stamp(at) + ' · ' + text, value: n }
  })
  const covered = cells.filter(cell => cell.value != null).length
  const title = '消息活跃时段'
  if (!covered) return `<section class="dash-card mw-history"><h3 class="dash-title">${title}</h3><p class="dash-no-samples">近 7 天暂无消息速率采样</p></section>`
  const body = `<p class="dash-meta">近 7 天 · ${label}均速（条/秒）· 覆盖 ${covered} 小时</p>
    ${heatmap(cells, { columns: 24, label: '每小时消息' + label + '均速' })}<div class="dash-axis"><span>0 时</span><span>12 时</span><span>23 时</span></div>`
  return chartCard(service, 'activity', title, body, service.hours.at(-1)?.at, 'mw-history')
}

function details(service, selected) {
  if (!selected) return ''
  const { details, nodes, usage, lastSample, lastDetails } = selected
  const warnings = [...issues(selected)]
  if (selected.error) warnings.push('概览' + selected.error)
  if (selected.detailError) warnings.push('消费数据' + selected.detailError)
  const cards = []
  if (warnings.length) cards.push(`<section class="dash-card mw-issues"><h3 class="dash-title">异常提示</h3>${warnings.map(text => `<p>${esc(text)}</p>`).join('')}</section>`)
  const gauges = [['memory', '内存'], ['store', '存储'], ['temp', '临时空间']].filter(([key]) => usage?.[key] != null)
  if (gauges.length) cards.push(`<section class="dash-card"><h3 class="dash-title">资源占用</h3><div class="mw-gauges">${gauges.map(([key, label]) => gauge(usage[key], { label })).join('')}</div></section>`)
  if (nodes?.length) {
    const rows = nodes.map(node => {
      const status = node.alive === false ? '离线' : node.alive === true ? '在线' : '状态未知'
      const meta = [node.memory == null ? '' : '内存 ' + fmt.bytes(node.memory), node.disk == null ? '' : '磁盘可用 ' + fmt.bytes(node.disk), node.clients == null ? '' : '连接 ' + value(node.clients)].filter(Boolean)
      return `<div class="mw-resource"><strong>${esc(node.name)}</strong><span>${status}</span>${meta.length ? `<p class="dash-meta">${meta.join(' · ')}</p>` : ''}</div>`
    })
    cards.push(`<section class="dash-card"><h3 class="dash-title">节点资源</h3><p class="dash-meta">${nodes.length} 个节点 · 上次采样 ${time(lastSample)}</p><div class="mw-resources">${rows.join('')}</div></section>`)
  }
  if (!details) return cards.join('')
  const top = details.rows.filter(row => row.lag != null).sort((a, b) => b.lag - a.lag).slice(0, 8)
  const note = `<p class="dash-meta">${esc(details.scope)} · 上次采样 ${time(lastDetails)}</p>`
  if (top.length) {
    const rows = top.map(row => `<div class="mw-share"><span title="${esc(row.name)}">${esc(row.name)}</span><i style="--mw-size:${100 * row.lag / (top[0].lag || 1)}%"></i><b>${value(row.lag)} 条</b></div>`)
    cards.push(chartCard(service, 'ranking', (details.queue ? '队列' : '消费组') + '积压排行', note + `<div class="mw-share-list">${rows.join('')}</div>`, lastDetails))
  }
  const rows = details.rows.slice(0, 8).map(row => {
    const fields = [row.state, row.coverage, row.issue, row.lag != null ? '待消费 ' + value(row.lag) : '', row.unacked != null ? '未确认 ' + value(row.unacked) : '', row.consume != null ? value(row.consume) + ' 条/秒' : ''].filter(Boolean)
    return `<div class="mw-resource"><strong>${esc(row.name)}</strong><span>消费者 ${value(row.members)}</span><p class="dash-meta">${esc(fields.join(' · '))}</p>
      ${row.progress == null ? '' : `<div class="mw-progress"><i style="--mw-size:${row.progress}%"></i>位点进度 ${row.progress.toFixed(1)}%</div>`}</div>`
  })
  const title = details.queue ? '队列消费' : '消费组进度'
  if (rows.length) cards.push(chartCard(service, 'progress', title, note + `<div class="mw-resources">${rows.join('')}</div>`, lastDetails))
  else cards.push(`<section class="dash-card"><h3 class="dash-title">${title}</h3>${note}<p class="dash-meta">暂无${details.queue ? '队列' : '消费组'}</p></section>`)
  return cards.join('')
}

function start(legacy, issue, missing) {
  let hero
  const routes = []
  if (issue) {
    hero = dashEmpty('mw', issue.title, issue.hint, 'retry', '重试读取')
    routes.push(['market', '驱动市场'])
  } else if (!kindList().length || missing) {
    hero = dashEmpty('mw', missing ? '已有连接需要启用驱动' : '连接消息服务', '从驱动市场选择消息协议，或导入本地驱动包。', 'market', '驱动市场')
    routes.push(['import', '导入本地包'], ['drivers', '管理已装驱动'])
  } else hero = dashEmpty('mw', '连接消息服务', '连接后可查看集群规模、消息吞吐和消费进度。', 'add', '新建连接')
  if (legacy) routes.push(['legacy', '迁移旧 Redis 连接'])
  return hero + `<div class="mw-driver-links">${routes.map(([route, caption]) => `<button type="button" data-mw-route="${route}">${caption}</button>`).join('')}</div>`
}

// 各分区独立替换，连接列表滚动位置和键盘焦点在采样期间保留。
function section(root, key, html) {
  let slot = root.querySelector('[data-mw-section="' + key + '"]')
  if (!slot) {
    slot = document.createElement('div')
    slot.dataset.mwSection = key
    if (key === 'insights') slot.className = 'dash-grid'
    root.append(slot)
  }
  if (slot.contentHtml === html) return
  const focus = document.activeElement
  const index = slot.contains(focus) ? [...slot.querySelectorAll('button, [role=slider]')].indexOf(focus) : -1
  const id = focus.closest('[data-mw-id]')?.dataset.mwId
  const previousTop = slot.scrollTop
  slot.contentHtml = html
  slot.innerHTML = html
  slot.scrollTop = previousTop
  slot.hidden = !html
  if (index < 0) return
  const card = [...slot.querySelectorAll('[data-mw-id]')].find(node => node.dataset.mwId === id)
  const selector = focus.matches('.mw-focus-service') ? '.mw-focus-service' : '[data-dash-action]'
  const target = card?.querySelector(selector) || slot.querySelectorAll('button, [role=slider]')[index]
  target?.focus({ preventScroll: true })
}

export function renderHome(root, { services, selected, historyId, historyIssue, quick }) {
  const legacy = services.some(item => item.connection.kind === 'redis')
  const all = services.filter(item => item.connection.kind !== 'redis')
  const available = all.filter(item => descriptorOf(item.connection.kind))
  const current = selected ? all.find(item => item.live === selected) :
    all.find(item => item.connection.id === historyId && item.snapshot?.at) || [...all].sort((a, b) => (b.snapshot?.at || 0) - (a.snapshot?.at || 0))[0]
  const issue = driverCatalogIssue()
  const hero = issue || (!available.length && !current?.snapshot?.at) ? start(legacy, issue, all.length) : flow(all, current, selected, quick)
  section(root, 'hero', hero)
  section(root, 'error', historyIssue ? '<p class="mw-home-warning" role="status">本机历史读写失败，统计可能不完整。</p>' : '')
  const online = available.filter(item => item.live?.status === 'connected').length
  const readOnly = all.filter(item => quick || item.connection.readOnly).length
  const heading = `<h3 class="dash-title">消息服务 · ${all.length}</h3><span class="dash-meta">已连接 ${online} · 只读 ${readOnly}</span>${dashButton('add', '新建连接')}`
  section(root, 'heading', all.length && kindList().length ? heading : '')
  section(root, 'services', all.map(item => serviceCard(item, selected, current.connection.id, quick)).join(''))
  const data = current ? trends(current, selected) + details(current, selected) + activity(current) +
    distribution(all, '环境分布', envName) + distribution(all, '协议分布', connection => kindLabel(connection.kind)) : ''
  section(root, 'insights', data)
  section(root, 'legacy', legacy && available.length ? '<button type="button" data-mw-route="legacy">迁移旧 Redis 连接</button>' : '')
}
