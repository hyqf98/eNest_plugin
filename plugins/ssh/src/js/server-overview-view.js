// 服务器首页复用统计区和按档案标识索引的主机卡。只有数据变化时才更新对应区域。
import { dashButton, bindDashboard, dashEmpty, gauge, trendChart } from '@enest/plugin-kit/dashboard'
import { escapeHtml as esc, profileTitle, fmtRelTime } from './services/display.js'
import { alertLevel, bytesText, rateText, uptimeText } from './server-overview.js'
import { environment, overviewCharts } from './server-overview-charts.js'
import { icon } from './icons.js'

const PLATFORM = { linux: 'Linux', darwin: 'macOS', win32: 'Windows' }
const ACTION = { connect: '连接', retry: '重新连接', connecting: '正在连接', open: '打开终端' }
const STATUS = { connect: '未连接', retry: '连接失败', connecting: '连接中', open: '已连接' }
const timestamp = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const percent = value => Number.isFinite(value) ? Math.round(value * 10) / 10 + '%' : '—'
const levelColor = level => level ? 'var(--sov-' + level + ')' : 'var(--dash-accent)'

function identity(row) {
  const { profile, group, action } = row
  const name = esc(profileTitle(profile))
  const host = profile.host?.includes(':') ? '[' + profile.host + ']' : profile.host
  const address = esc((profile.username ? profile.username + '@' : '') + host + ':' + (profile.port || 22))
  const env = environment(profile.env)
  const tags = (profile.tags || []).map(tag => `<span title="${esc(tag)}">${esc(tag)}</span>`).join('')
  const status = STATUS[action] + (row.count > 1 ? ` · ${row.count} 个会话` : '')
  const last = profile.lastConnectedAt ? '上次连接 ' + timestamp.format(profile.lastConnectedAt) : '尚未连接过'
  return `<header class="sov-head">
    <span class="sov-machine" aria-hidden="true">${icon('connections', { size: 19 })}</span>
    <div><h3 class="dash-title" title="${name}">${profile.favorite ? '<span class="sov-star" aria-label="已收藏">★</span>' : ''}${name}</h3>
    <div class="sov-address-label" title="${address}">${address}</div></div>
  </header>
  <div class="sov-labels"><span class="sov-environment" data-env="${env.key}">${esc(env.name)}</span><span title="${esc(group)}">${esc(group)}</span>${tags}</div>
  <div class="sov-spread"><span class="sov-status">${status}</span><span class="dash-meta">${esc(last)}</span></div>
  ${row.error ? `<div class="sov-error" title="${esc(row.error)}">${esc(row.error)}</div>` : ''}`
}

function hardware(snapshot) {
  if (!snapshot?.at) return ''
  const specs = [
    [PLATFORM[snapshot.platform], '系统'],
    [snapshot.cpuCores && snapshot.cpuCores + ' 核', '处理器'],
    [snapshot.memTotal && bytesText(snapshot.memTotal), '内存'],
    ...(snapshot.disks || []).map(disk => [bytesText(disk.total), '磁盘 ' + disk.mount]),
  ]
  const items = specs.filter(([value]) => value).map(([value, label]) =>
    `<div><strong>${esc(value)}</strong><span title="${esc(label)}">${esc(label)}</span></div>`).join('')
  return `<div class="sov-hardware"><div class="dash-meta">上次硬件记录 · ${timestamp.format(snapshot.at)}</div><div class="sov-specs">${items}</div></div>`
}

function meter(value, limits) {
  if (!Number.isFinite(value)) return ''
  return `<span class="sov-meter" data-level="${alertLevel(value, limits)}"><i style="width:${Math.max(0, Math.min(100, value))}%"></i></span>`
}

function overviewGauge(label, value, detail, limits) {
  const level = alertLevel(value, limits)
  const ring = gauge(value, { size: 60, color: levelColor(level) })
  return `<div class="sov-ring" data-level="${level}">${ring}<div><strong>${esc(label)}</strong><span class="dash-meta">${esc(detail)}</span></div></div>`
}

function diskUsage(disk, limits) {
  const { used, total, usedPercent, mount } = disk
  return `<div class="sov-disk">
    <div class="sov-spread"><strong title="${esc(mount)}">磁盘 ${esc(mount)}</strong><b data-level="${alertLevel(usedPercent, limits)}">${percent(usedPercent)}</b></div>
    ${meter(usedPercent, limits)}<div class="dash-meta">已用 ${bytesText(used)} / 总量 ${bytesText(total)}</div>
  </div>`
}

function gpuUsage(gpu, limits) {
  const name = esc('显卡 ' + gpu.index + (gpu.name ? ' · ' + gpu.name : ''))
  const temperature = Number.isFinite(gpu.tempC) ? ' · ' + gpu.tempC + ' °C' : ''
  return `<div class="sov-gpu">
    <div class="sov-spread"><strong title="${name}">${name}</strong><b data-level="${alertLevel(gpu.utilPercent, limits)}">${percent(gpu.utilPercent)}${temperature}</b></div>
    ${meter(gpu.utilPercent, limits)}
    <div class="sov-spread dash-meta"><span>显存 ${bytesText(gpu.vramUsed)} / ${bytesText(gpu.vramTotal)}</span><b data-level="${alertLevel(gpu.memPercent, limits)}">${percent(gpu.memPercent)}</b></div>
    ${meter(gpu.memPercent, limits)}
  </div>`
}

function network(series) {
  const latest = series.at(-1)
  const trend = trendChart([
    { label: '下行', values: series.map(reading => reading.rx), unit: ' KB/s' },
    { label: '上行', values: series.map(reading => reading.tx), unit: ' KB/s', color: 'var(--sov-tx)' },
  ], { times: series.map(reading => reading.at), height: 65, label: '网络上下行速度' })
  return `<div class="sov-network"><div class="sov-spread"><strong>↓ ${rateText(latest?.rx)}</strong><strong>↑ ${rateText(latest?.tx)}</strong></div>${trend}</div>`
}

function readings(row, limits) {
  const { sample, series } = row
  if (!sample) {
    let status = ''
    if (row.session) status = row.monitorOff ? '首页资源采集已关闭' : row.stale ? '采集暂不可用，正在重试' : '正在读取主机资源…'
    return (status ? `<div role="status" class="dash-meta sov-reading-state">${status}</div>` : '') + hardware(row.history.snapshot)
  }
  const load = [sample.load1, sample.load5, sample.load15]
  const cpu = sample.cpuCores ? sample.cpuCores + ' 核' : ''
  const memory = bytesText(sample.memUsed) + ' / ' + bytesText(sample.memTotal)
  const disks = (sample.disks || []).map(disk => diskUsage(disk, limits)).join('')
  const gpus = (sample.gpus || []).map(gpu => gpuUsage(gpu, limits)).join('')
  const loadValues = load.map(value => Number.isFinite(value) ? value.toFixed(2) : '—').join(' / ')
  return `<div class="sov-live">
    <div class="sov-spread dash-meta"><span>${esc(PLATFORM[sample.platform] || '系统未知')} · 已运行 ${uptimeText(sample.uptimeSec)}</span><span>${esc(fmtRelTime(sample.ts))}更新</span></div>
    <div class="sov-rings">${overviewGauge('处理器', sample.cpuPercent, cpu, limits)}${overviewGauge('内存', sample.memPercent, memory, limits)}</div>
    ${load.some(Number.isFinite) ? `<div class="sov-spread dash-meta"><span>负载 · 1 / 5 / 15 分钟</span><strong>${loadValues}</strong></div>` : ''}
    ${disks}${gpus || (sample.gpuError ? '<span class="dash-meta">显卡数据暂不可用</span>' : '')}
    ${network(series)}
  </div>`
}

// 保留相同内容的节点、图表键盘焦点及拓扑滚动位置。
function update(element, html) {
  if (element.lastMarkup === html) return
  const focused = element.contains(document.activeElement) && document.activeElement
  const offset = element.querySelector('.sov-map')?.scrollTop
  element.innerHTML = html
  element.lastMarkup = html
  if (offset) element.querySelector('.sov-map').scrollTop = offset
  if (focused) {
    const next = element.querySelector('[role="slider"],button:not(:disabled)')
    if (next && focused.hasAttribute('aria-valuenow')) next.setAttribute('aria-valuenow', Math.min(Number(next.getAttribute('aria-valuemax')), Number(focused.getAttribute('aria-valuenow'))))
    next?.focus({ preventScroll: true })
  }
}

function updateHost(card, row, limits) {
  const { profile, action } = row
  card.dataset.state = action
  card.dataset.alert = row.alert?.level || ''
  card.classList.toggle('is-current', row.active)
  update(card.querySelector('.sov-action'), dashButton(action, ACTION[action] + ' · ' + profileTitle(profile)))
  update(card.querySelector('.sov-identity'), identity(row))
  const details = card.querySelector('.sov-details')
  if (row.sample && details.lastSample === row.sample && details.limits === limits.warn + '/' + limits.danger) return
  details.lastSample = row.sample
  details.limits = limits.warn + '/' + limits.danger
  update(details, readings(row, limits))
}

export function createServerOverviewView(root, options) {
  let unbind, restoreScroll
  const cards = new Map()
  const charts = new Map()
  let summary, grid
  function handle(event) {
    const button = event.target.closest('[data-dash-action]')
    if (!button || button.disabled) return
    const action = button.dataset.dashAction
    if (action === 'add') return options.add()
    const card = button.closest('[data-server]')
    if (card) options.activate(card.dataset.server, action)
  }
  root.addEventListener('click', handle)

  function setVisible(visible) {
    root.inert = !visible
    if (visible) {
      unbind ??= bindDashboard(root)
    } else if (unbind) {
      // 在工作区覆盖首页前关闭放大图，避免旧弹框抢终端焦点。
      restoreScroll = root.scrollTop
      unbind()
      unbind = null
    }
  }

  function render(rows, limits, groups, returnHost) {
    if (!rows.length) {
      restoreScroll = null
      if (!root.querySelector('.dash-empty')) {
        cards.clear()
        charts.clear()
        grid = summary = null
        root.innerHTML = dashEmpty('ssh', '添加第一台服务器', '新建 SSH 连接后，可在这里查看主机分布和连接记录。', 'add', '新建 SSH 连接')
      }
      return
    }
    if (!grid) {
      root.innerHTML = '<div class="sov-layout"><aside class="sov-summary" aria-label="服务器概况"></aside><div class="sov-hosts"><div class="dash-grid" aria-label="全部主机"></div></div></div>'
      summary = root.querySelector('.sov-summary')
      grid = root.querySelector('.dash-grid')
    }
    const ids = new Set(rows.map(row => row.profile.id))
    for (const [id, card] of cards) {
      if (ids.has(id)) continue
      card.remove()
      cards.delete(id)
    }
    rows.forEach((row, index) => {
      const { id } = row.profile
      if (!cards.has(id)) {
        const card = document.createElement('article')
        card.dataset.server = id
        card.className = 'dash-card sov-card'
        card.innerHTML = '<div class="sov-action"></div><div class="sov-identity"></div><div class="sov-details"></div>'
        cards.set(id, card)
      }
      const card = cards.get(id)
      if (grid.children[index] !== card) grid.insertBefore(card, grid.children[index] || null)
      updateHost(card, row, limits)
    })
    const panels = overviewCharts(rows, groups, limits)
    for (const [key, panel] of charts) {
      if (panels.some(item => item.key === key)) continue
      panel.remove()
      charts.delete(key)
    }
    panels.forEach(({ key, title, content, expand }, index) => {
      if (!charts.has(key)) {
        const panel = document.createElement('section')
        panel.className = 'dash-card sov-panel sov-' + key + (key === 'topology' ? ' dash-hero' : '')
        panel.dataset.dashKey = key
        panel.dataset.dashScope = 'global'
        panel.innerHTML = '<div class="sov-action"></div><h3 class="dash-title"></h3><div class="sov-content"></div>'
        charts.set(key, panel)
      }
      const panel = charts.get(key)
      if (panel.dataset.dashTitle !== title) {
        panel.dataset.dashTitle = title
        panel.querySelector('h3').textContent = title
      }
      if (summary.children[index] !== panel) summary.insertBefore(panel, summary.children[index] || null)
      update(panel.querySelector('.sov-action'), expand ? dashButton('expand', '放大' + title) : '')
      update(panel.querySelector('.sov-content'), content)
    })
    if (restoreScroll != null) {
      root.scrollTop = restoreScroll
      restoreScroll = null
    }
    // 从主机卡进入终端后再回首页，恢复到同一档案当前可用的按钮，兼容会话已经结束。
    if (returnHost && !document.querySelector('dialog[open], .modal-root.show, #ctx-menu.show')) {
      const button = cards.get(returnHost)?.querySelector('button:not(:disabled)')
      button?.focus({ preventScroll: true })
      button?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }

  return { render, setVisible, destroy() { setVisible(false); root.removeEventListener('click', handle) } }
}
