/** 服务器总览按保存的连接复用卡片，采样只刷新可见且有变化的读数。 */
import { bytesText, rateText, uptimeText, networkTotal, rootDisk, sumGpu, manualText } from './server-overview.js'
import { icon as baseIcon } from './icons.js'

const PAGE_SIZE = 12
const RECENT_LIMIT = 6
const PLATFORM_NAME = { linux: 'Linux', darwin: 'macOS', win32: 'Windows' }
const ENV_NAME = { prod: '生产', staging: '预发', dev: '开发', test: '测试' }
/** 指标图标沿用 .sov-icon 类，尺寸与透明度仍由 server-overview.css 决定 */
const icon = (name, options) => baseIcon(name, { className: 'sov-icon', ...options })

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]))
const pct = value => Number.isFinite(value) ? `${Math.round(value)}%` : '—'

/**
 * Card tint: the environment decides the hue, the group name only breaks ties inside one
 * environment, so production reads red everywhere and development reads blue. Unknown groups
 * hash into the palette instead of all landing on grey.
 */
const TINTS = ['rose', 'amber', 'sky', 'violet', 'teal', 'lime', 'indigo', 'fuchsia']
const ENV_TINT = { prod: 'rose', staging: 'amber', dev: 'sky', test: 'teal' }
function tintOf(profile) {
  if (ENV_TINT[profile.env]) return ENV_TINT[profile.env]
  const key = String(profile.group || profile.name || profile.host || '')
  let hash = 0
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  return TINTS[hash % TINTS.length]
}

/** A different silhouette per kind of server so the icon block is scannable before the name is read. */
function shapeOf(profile) {
  const hay = `${profile.group || ''} ${profile.name || ''} ${profile.host || ''}`.toLowerCase()
  if (/db|数据库|主库|从库|redis|cache|缓存|mysql|postgres|pg|mongo|es\b|elastic/.test(hay)) return 'database'
  if (/gw|gateway|网关|jump|跳板|vpn|proxy|nginx|lb\b|load/.test(hay)) return 'gateway'
  if (/log|日志|monitor|监控|metric|trace|es\b/.test(hay)) return 'logs'
  if (/cache|redis/.test(hay)) return 'cache'
  if (/win|windows/.test(hay)) return 'windows'
  return 'server'
}

const SHAPE_PATH = {
  server: '<rect x="3" y="4" width="18" height="7" rx="2.2"/><rect x="3" y="13" width="18" height="7" rx="2.2"/><path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6"/>',
  database: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.66 3.58 3 8 3s8-1.34 8-3V6M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/>',
  gateway: '<path d="M4 6h16M4 18h16"/><circle cx="9" cy="6" r="2.4"/><circle cx="15" cy="18" r="2.4"/><path d="M9 8.4V15a3 3 0 0 0 3 3"/>',
  logs: '<path d="M4 5h16M4 10h16M4 15h10M4 20h7"/>',
  cache: '<path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
  windows: '<path d="M4 6.5 11 5.4v6.1H4zM12.5 5.2 20 4v7.5h-7.5zM4 13h7v6.1L4 18zM12.5 13H20v7l-7.5-1.1z"/>',
}

function ringHtml(kind, label) {
  // Ring geometry: r=19 in a 48px box, circumference ≈ 119.4. The dash offset is written by paintRow.
  return `<div class="sov-ring" data-metric="${kind}"><svg viewBox="0 0 48 48" aria-hidden="true"><circle class="sov-ring-track" cx="24" cy="24" r="19"/><circle class="sov-ring-fill" cx="24" cy="24" r="19"/></svg><strong class="sov-ring-value">—</strong><span class="sov-ring-label">${label}</span><small class="sov-ring-detail"></small></div>`
}

function cardHtml(profile) {
  const name = profile.name || profile.host
  const port = Number(profile.port) || 22
  const envName = ENV_NAME[profile.env] || profile.env
  const tint = tintOf(profile)
  const shape = shapeOf(profile)
  // `data-server`, not `data-profile`: the connection list in the sidebar already uses the latter.
  return `<article class="sov-card" data-server="${escapeHtml(profile.id)}" data-tint="${tint}" tabindex="0" aria-label="${escapeHtml(name + '，按 Enter 打开终端')}">
    <header class="sov-card-head">
      <span class="sov-mark" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${SHAPE_PATH[shape]}</svg></span>
      <div class="sov-identity">
        <div class="sov-name-row"><strong class="sov-name" title="${escapeHtml(name)}">${escapeHtml(name)}</strong><span class="sov-env" data-env="${escapeHtml(profile.env || '')}">${escapeHtml(envName)}</span></div>
        <div class="sov-target" title="${escapeHtml(profile.username + '@' + profile.host + (port !== 22 ? ':' + port : ''))}"><span class="sov-target-user">${escapeHtml(profile.username)}</span><span class="sov-at">@</span><span class="sov-target-host">${escapeHtml(profile.host)}</span>${port !== 22 ? `<span class="sov-at">:</span><span class="sov-target-port">${port}</span>` : ''}</div>
      </div>
      <p class="sov-note" role="status"></p>
      <button type="button" class="sov-monitor" data-act="monitor" role="switch" aria-checked="true" title="关闭这台服务器的实时性能"><i class="sov-monitor-dot" aria-hidden="true"></i><span class="sov-monitor-text">监控中</span></button>
      <div class="sov-actions">
        <button type="button" class="sov-btn" data-act="retry" hidden>重试监控</button>
        <button type="button" class="sov-btn sov-btn-primary" data-act="terminal" title="打开终端">${icon('terminal')}<span>打开终端</span></button>
      </div>
    </header>
    <div class="sov-rings">${ringHtml('cpu', 'CPU')}${ringHtml('memory', '内存')}${ringHtml('disk', '磁盘')}</div>
    <div class="sov-volumes"></div>
    <dl class="sov-foot">
      <div data-foot="load"><dt>平均负载 · 1 分钟</dt><dd>—</dd></div>
      <div data-foot="net"><dt>网络收发</dt><dd>—</dd></div>
      <div data-foot="gpu"><dt>显卡使用率</dt><dd>—</dd></div>
      <div data-foot="uptime"><dt>运行时间</dt><dd>—</dd></div>
    </dl>
  </article>`
}

/** Levels mirror the plugin's warn/danger thresholds; a level never lowers a stronger one on the same row. */
function levelOf(value, warn, danger) {
  if (!Number.isFinite(value)) return ''
  if (value >= danger) return 'danger'
  if (value >= warn) return 'warn'
  return ''
}

export function createServerOverviewView(root, { thresholds, onTerminal, onRetry, onToggleMonitor }) {
  const cards = new Map()
  const painted = new WeakMap()
  let visible = 0, rows = [], allProfilesById = () => ({})
  const sentinel = document.createElement('div')
  sentinel.className = 'sov-sentinel'
  sentinel.setAttribute('aria-hidden', 'true')
  const scroller = root.querySelector('.sov-scroller')
  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting) && visible < rows.length) { visible = Math.min(rows.length, visible + PAGE_SIZE); paint() } }, { root: scroller, rootMargin: '240px' }) : null
  if (observer) observer.observe(sentinel)

  const RING_CIRCUMFERENCE = 2 * Math.PI * 19
  function paintRing(card, kind, { value, fill, level, has, label, detail }) {
    const ring = card.querySelector(`.sov-ring[data-metric="${kind}"]`)
    if (!ring) return
    ring.dataset.level = level
    ring.classList.toggle('is-empty', !has)
    const labelNode = ring.querySelector('.sov-ring-label')
    const detailNode = ring.querySelector('.sov-ring-detail')
    if (labelNode.textContent !== label) labelNode.textContent = label
    if (detailNode.textContent !== detail) detailNode.textContent = detail
    ring.title = [label, detail, value].filter(Boolean).join(' · ')
    const valueNode = ring.querySelector('.sov-ring-value')
    if (valueNode.textContent !== value) valueNode.textContent = value
    const fillNode = ring.querySelector('.sov-ring-fill')
    const ratio = Number.isFinite(fill) ? Math.max(0, Math.min(100, fill)) / 100 : 0
    const offset = (RING_CIRCUMFERENCE * (1 - ratio)).toFixed(2)
    if (fillNode.style.strokeDashoffset !== offset) fillNode.style.strokeDashoffset = offset
  }

  function paintRow(card, row) {
    const { warn, danger } = thresholds()
    const { sample, state, manualReason, error } = row
    const previous = painted.get(card)
    if (previous && previous.sample === sample && previous.state === state && previous.manualReason === manualReason
      && previous.error === error && previous.warn === warn && previous.danger === danger) return
    painted.set(card, { sample, state, manualReason, error, warn, danger })
    const off = row.monitorOff === true
    card.dataset.state = off ? 'off' : row.state
    const live = !off && row.state === 'live' && !!sample
    card.classList.toggle('is-live', live)
    card.classList.toggle('is-off', off)
    card.classList.toggle('is-stale', !off && row.state === 'stale')
    card.classList.toggle('is-failed', !off && row.state === 'failed')
    const platform = live && sample.platform ? PLATFORM_NAME[sample.platform] || '' : ''
    card.title = platform ? `${platform}` : ''

    const monitor = card.querySelector('[data-act="monitor"]')
    if (monitor) {
      monitor.setAttribute('aria-checked', String(!off))
      monitor.classList.toggle('is-off', off)
      const text = monitor.querySelector('.sov-monitor-text')
      const label = ({ off: '已关闭', live: '监控中', manual: '待登录', failed: '失败', stale: '已中断' })[state] || '采集中'
      if (text.textContent !== label) text.textContent = label
      const title = off ? '打开这台服务器的实时性能' : '关闭这台服务器的实时性能'
      if (monitor.title !== title) monitor.title = title
      monitor.setAttribute('aria-label', title)
    }

    const retry = card.querySelector('[data-act="retry"]')
    retry.hidden = !['failed', 'stale'].includes(state)
    const terminal = card.querySelector('[data-act="terminal"] span')
    const action = state === 'manual' ? '登录并打开终端' : '打开终端'
    if (terminal.textContent !== action) terminal.textContent = action
    const note = card.querySelector('.sov-note')
    const noteText = off ? '已暂停采集'
      : state === 'manual' ? manualText(manualReason)
      : state === 'failed' ? error || '连接失败'
      : state === 'stale' ? error || '连接中断'
      : live ? '' : '等待服务器返回资源数据…'
    const last = sample && !live ? ` · 上次 CPU ${pct(sample.cpuPercent)}，内存 ${pct(sample.memPercent)}` : ''
    if (note.textContent !== noteText + last) note.textContent = noteText + last
    if (!live) return

    const gpu = sumGpu(sample)
    const disk = rootDisk(sample)
    const net = networkTotal(sample)
    const capacity = (used, total) => `${bytesText(used)} / ${bytesText(total)}`
    const specs = [platform, sample.cpuCores && `${sample.cpuCores} 核`].filter(Boolean).join(' · ')
    const metrics = [
      ['cpu', 'CPU', sample.cpuPercent, specs],
      ['memory', '内存', sample.memPercent, capacity(sample.memUsed, sample.memTotal)],
      ['disk', disk?.mount ? `磁盘 ${disk.mount}` : '磁盘', disk?.usedPercent, capacity(disk?.used, disk?.total)],
    ]
    for (const [kind, label, value, detail] of metrics) {
      paintRing(card, kind, { value: pct(value), fill: value, level: levelOf(value, warn, danger), has: Number.isFinite(value), label, detail })
    }
    // 根分区与其他挂载点分别显示，避免把数据盘的告警误读成系统盘的占用率。
    const volumes = card.querySelector('.sov-volumes')
    const otherDisks = (sample.disks || []).filter(item => item !== disk)
    const volumeRows = otherDisks.map(item => {
      const value = item.usedPercent
      const width = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0
      const reading = Number.isFinite(value) ? `${value.toFixed(1)}%` : '—'
      const mount = escapeHtml(item.mount || '磁盘')
      return `<div class="sov-volume" data-level="${levelOf(value, warn, danger)}">
        <strong title="${mount}">${mount}</strong><span>${capacity(item.used, item.total)}</span>
        <i aria-hidden="true"><b style="width:${width}%"></b></i><strong>${reading}</strong>
      </div>`
    }).join('')
    if (volumeRows !== previous?.volumeRows) volumes.innerHTML = volumeRows
    painted.get(card).volumeRows = volumeRows
    const foot = (kind, text, title = text) => {
      const wrap = card.querySelector(`[data-foot="${kind}"]`)
      const node = wrap.querySelector('dd')
      if (node.textContent !== text) node.textContent = text
      if (wrap.title !== title) wrap.title = title
    }
    const load = [sample.load1, sample.load5, sample.load15].map(value => Number.isFinite(value) ? value.toFixed(2) : '—')
    foot('load', load[0], `1 / 5 / 15 分钟：${load.join(' / ')}`)
    foot('gpu', gpu ? pct(gpu.utilPercent) : '无', gpu ? `${gpu.name || 'GPU'}${gpu.tempC != null ? ' · ' + Math.round(gpu.tempC) + '°C' : ''}${gpu.vramTotal ? ' · ' + bytesText(gpu.vramUsed) + ' / ' + bytesText(gpu.vramTotal) : ''}` : '没有显卡数据')
    const traffic = sample.net?.map(item => `${item.name || item.iface || ''}  ↓${rateText(item.rxKbps)}  ↑${rateText(item.txKbps)}`).join('\n')
    foot('net', rateText(net), traffic || '暂无网络数据')
    foot('uptime', uptimeText(sample.uptimeSec), [platform, sample.cpuCores && `${sample.cpuCores} 核`, sample.processCount && `${sample.processCount} 个进程`].filter(Boolean).join(' · '))
  }

  function paintRecent() {
    const list = root.querySelector('.sov-recent-list')
    if (!list) return
    const recent = Object.values(allProfilesById())
      .filter(profile => profile && profile.id && profile.lastConnectedAt)
      .sort((a, b) => (b.lastConnectedAt || 0) - (a.lastConnectedAt || 0))
      .slice(0, RECENT_LIMIT)
    list.hidden = recent.length === 0
    const band = list.closest('.sov-recent')
    if (band) band.hidden = recent.length === 0
    const html = recent.map(profile => `<button type="button" class="sov-chip" data-server="${escapeHtml(profile.id)}" data-act="terminal" title="${escapeHtml((profile.username || '') + '@' + profile.host)}"><i class="sov-chip-dot" data-tint="${tintOf(profile)}" aria-hidden="true"></i><span>${escapeHtml(profile.name || profile.host)}</span><small>${relativeTime(profile.lastConnectedAt)}</small></button>`).join('')
    if (list.dataset.html !== html) { list.innerHTML = html; list.dataset.html = html }
  }

  function relativeTime(ts) {
    const diff = Math.max(0, Date.now() - ts)
    const minutes = Math.floor(diff / 60000)
    if (minutes < 1) return '刚刚'
    if (minutes < 60) return `${minutes} 分钟前`
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return `${hours} 小时前`
    return `${Math.floor(hours / 24)} 天前`
  }

  function paint() {
    if (!root) return
    const list = root.querySelector('.sov-list')
    if (!list) return
    let index = 0
    for (const row of rows) {
      const card = cards.get(row.profileId)
      if (!card) continue
      const show = index < visible
      if (card.hidden === show) card.hidden = !show
      if (show) paintRow(card, row)
      index++
    }
    const remaining = rows.length - visible
    sentinel.textContent = remaining > 0 ? `还有 ${remaining} 台，向下滚动查看` : ''
    const empty = root.querySelector('.sov-empty')
    if (empty) empty.hidden = rows.length > 0
    list.hidden = rows.length === 0
    paintRecent()
  }

  /** Rebuilds card elements only when the profile set itself changed; order follows `next`. */
  function render(next, profiles, allProfiles = () => []) {
    rows = next
    allProfilesById = allProfiles
    const list = root.querySelector('.sov-list')
    if (!list) return
    const order = next.map(row => row.profileId)
    // 集合与顺序都要一致才能复用旧卡：只比长度会让「3 台变 5 台」这种情况复用旧的 3 张卡，
    // 后两台永远渲染不出来。顺序变了也要重建，否则拖动排序后卡片不跟手。
    const sameSet = order.length === cards.size && order.every((id, index) => cards.get(id) === list.children[index])
    if (!sameSet) {
      const keep = new Map()
      for (const row of next) {
        let card = cards.get(row.profileId)
        if (!card) {
          const template = document.createElement('template')
          template.innerHTML = cardHtml(profiles(row.profileId) || { id: row.profileId }).trim()
          card = template.content.firstElementChild
        }
        keep.set(row.profileId, card)
      }
      list.replaceChildren(...keep.values(), sentinel)
      cards.clear()
      for (const [id, card] of keep) cards.set(id, card)
      visible = Math.min(PAGE_SIZE, next.length)
    }
    if (observer && sentinel.isConnected !== true) observer.observe(sentinel)
    paint()
  }

  return {
    render,
    resetPages() { visible = Math.min(PAGE_SIZE, rows.length); paint() },
    get visibleCount() { return visible },
    focusFirst() { for (const card of cards.values()) if (!card.hidden) { card.focus(); return } },
    handleAction(event) {
      const chip = event.target.closest('.sov-chip[data-act="terminal"]')
      if (chip) { onTerminal(chip.dataset.server); return true }
      const card = event.target.closest('[data-server]')
      if (!card) return false
      const action = event.target.closest('[data-act]')?.dataset.act
      if (action === 'terminal') { onTerminal(card.dataset.server); return true }
      if (action === 'retry') { onRetry?.(card.dataset.server); return true }
      if (action === 'monitor') { onToggleMonitor?.(card.dataset.server); return true }
      return false
    },
    /** Enter on a focused card opens its terminal; a double click anywhere on the card does the same. */
    activate(profileId) { onTerminal(profileId) },
    destroy() { observer?.disconnect(); cards.clear() },
  }
}
