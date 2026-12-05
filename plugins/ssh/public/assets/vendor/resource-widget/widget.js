/** 隔离辅助页只展示已投影的数据，并回传选择键或尺寸；不接触 SSH、设置或文件接口。 */
const bridge = window.enestAux
const server = document.querySelector('#server')
const summary = document.querySelector('#status')
const statusLabel = document.querySelector('#status-label')
const statusDetail = document.querySelector('#status-detail')
const sampleTime = document.querySelector('#sample-time')
const period = document.querySelector('.period')
const template = document.querySelector('#metric-template')
const metrics = document.querySelector('#metrics')
const corner = document.querySelector('#resize')
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const formatNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })
const formatTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
const WINDOW_MS = 120_000
const messages = {
  choose: ['选择服务器', '从上方菜单选择要查看的连接'],
  empty: ['暂无服务器', '先在 SSH 工作台保存一个连接'],
  removed: ['连接已删除', '请从上方菜单重新选择'],
  'profiles-error': ['连接读取失败', '请检查 SSH 工作台的连接资料'],
  offline: ['未连接', '请在 SSH 工作台登录此服务器'],
  manual: ['需登录或授权', '请到 SSH 工作台登录、授权或确认指纹'],
  route: ['需先连接', '此连接使用跳板或代理，请在 SSH 工作台连接'],
  limit: ['监控已满', '请关闭不需要的监控后重新选择'],
  changed: ['连接已变更', '请从上方菜单重新选择'],
  waiting: ['等待采样', '正在等待服务器返回数据'],
  stale: ['暂无新数据', '此服务器近期没有可用采样'],
  unsupported: ['不支持采集', '此服务器不能提供资源采样'],
  unavailable: ['采集不可用', '请在 SSH 工作台检查连接'],
  detached: ['小窗不可用', '请关闭后重新打开'],
}
const cards = [['处理器', 'CPU'], ['内存', '内存'], ['磁盘', '磁盘'], ['网络', '网络']].map(([name, shortName]) => {
  const node = template.content.firstElementChild.cloneNode(true)
  const label = node.querySelector('.metric-name')
  label.textContent = shortName
  node.setAttribute('aria-label', name)
  metrics.append(node)
  return { value: node.querySelector('.metric-value'), unit: node.querySelector('.metric-unit'), graph: node.querySelector('.trend'), path: node.querySelector('.series') }
})

function setText(node, text) { if (node.textContent !== text) node.textContent = text }

function showStatus(key, timestamp) {
  const live = key === 'live'
  metrics.hidden = !live
  summary.hidden = live
  period.hidden = !live
  setText(sampleTime, live ? formatTime.format(timestamp) : '')
  sampleTime.title = live ? `采样于 ${sampleTime.textContent}` : ''
  if (live) return
  const [label, detail] = messages[key] ?? messages.unavailable
  setText(statusLabel, label)
  setText(statusDetail, detail)
  summary.title = `${label}：${detail}`
}

function metricReading(value, column) {
  if (!Number.isFinite(value)) return ['—', '']
  if (column < 4) return [formatNumber.format(value), '%']
  const units = ['KB/s', 'MB/s', 'GB/s', 'TB/s', 'PB/s']
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) { value /= 1024; unit++ }
  return [value >= 1000 ? value.toExponential(0) : formatNumber.format(value), units[unit]]
}

function lineOf(points, column, interval, now) {
  const start = now - WINDOW_MS
  const values = points.filter(point => point[0] >= start && point[0] <= now)
  const maximum = column === 4 ? Math.max(1, ...values.map(point => point[column] ?? 0)) : 100
  const gapLimit = Math.min(WINDOW_MS, interval * 2.1)
  let previous = null, drewSegment = false
  const commands = values.flatMap(point => {
    if (!Number.isFinite(point[column])) { previous = null; return [] }
    const consecutive = previous != null && point[0] - previous <= gapLimit
    const x = (point[0] - start) * 120 / WINDOW_MS
    const y = 26 - point[column] * 24 / maximum
    previous = point[0]
    drewSegment ||= consecutive
    return `${consecutive ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`
  })
  return drewSegment ? commands.join(' ') : ''
}

let revision = 0, previousStream = -1, previousSampleAt = 0, previousOptions = '', previousDraw = 0
const animations = new Map()

function cancelMotion() {
  for (const animation of animations.values()) animation.cancel()
  animations.clear()
}
reducedMotion.addEventListener('change', cancelMotion)

function draw(view) {
  const now = Date.now()
  const points = view.points.filter(point => point[0] >= now - WINDOW_MS)
  const latest = points.at(-1)
  const changedSource = view.stream !== previousStream
  const status = view.status === 'live' ? !latest ? 'stale' : latest.slice(1).some(Number.isFinite) ? 'live' : 'waiting' : view.status
  showStatus(status, latest?.[0])
  if (changedSource || status !== 'live' || reducedMotion.matches) cancelMotion()
  if (status !== 'live') {
    previousStream = view.stream
    previousSampleAt = 0
    previousDraw = 0
    return
  }
  const shellMotion = document.documentElement.dataset.anim
  const step = now - previousDraw
  const animate = !changedSource && !reducedMotion.matches && shellMotion !== 'low' && latest?.[0] > previousSampleAt
    && previousSampleAt > 0 && step > 0 && step <= 15_000
  for (const [index, card] of cards.entries()) {
    const column = index + 1
    const [value, unit] = metricReading(latest[column], column)
    setText(card.value, value)
    setText(card.unit, unit)
    const line = lineOf(points, column, view.interval, now)
    card.path.setAttribute('d', line)
    if (line && animate && card.graph.getClientRects().length) {
      animations.get(card)?.cancel()
      const offset = step * 100 / WINDOW_MS
      const animation = card.path.animate([{ transform: `translateX(${offset}%)` }, { transform: 'translateX(0)' }], { duration: 180, easing: 'ease-out' })
      animations.set(card, animation)
      animation.onfinish = () => { if (animations.get(card) === animation) animations.delete(card) }
    }
  }
  previousStream = view.stream
  previousSampleAt = latest?.[0] ?? 0
  previousDraw = now
}

function render(view) {
  if (view.revision < revision) return
  revision = view.revision
  const prompt = view.choices.length ? '选择服务器' : view.status === 'empty' ? '暂无服务器' : '未选服务器'
  const options = JSON.stringify([prompt, view.choices])
  if (options !== previousOptions) {
    server.replaceChildren(new Option(prompt, ''), ...view.choices.map(choice => new Option(choice.name, choice.key)))
    server.disabled = !view.choices.length
    previousOptions = options
  }
  server.value = view.key
  server.title = server.selectedOptions[0]?.textContent ?? '选择 SSH 服务器'
  draw(view)
}

const send = (data) => bridge?.post(data).catch(() => showStatus('detached'))
let drag, resizeTimer, nextSize, resizeSending = false

function resize(width, height, immediately = false) {
  nextSize = { type: 'resize', width: Math.round(width), height: Math.round(height) }
  if (resizeTimer || resizeSending) return
  const flush = async () => {
    resizeTimer = null
    const data = nextSize
    if (!data) return
    nextSize = null
    resizeSending = true
    try { await send(data) } finally { resizeSending = false }
    if (nextSize) resize(nextSize.width, nextSize.height)
  }
  if (immediately) void flush()
  else resizeTimer = setTimeout(() => { void flush() }, 32)
}

corner.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary) return
  drag = { id: event.pointerId, x: event.screenX, y: event.screenY, width: innerWidth, height: innerHeight }
  corner.setPointerCapture(event.pointerId)
  event.preventDefault()
})
function dragSize(event) {
  if (drag?.id !== event.pointerId) return
  resize(drag.width + event.screenX - drag.x, drag.height + event.screenY - drag.y, event.type === 'pointerup')
}
corner.addEventListener('pointermove', dragSize)
corner.addEventListener('pointerup', event => { dragSize(event); drag = null })
for (const type of ['pointercancel', 'lostpointercapture']) corner.addEventListener(type, () => { drag = null })
corner.addEventListener('keydown', event => {
  const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key]
  if (!direction || event.isComposing) return
  event.preventDefault()
  const step = event.shiftKey ? 24 : 8
  resize(innerWidth + direction[0] * step, innerHeight + direction[1] * step, true)
})

async function start() {
  if (!bridge) { showStatus('detached'); return }
  const off = bridge.onMessage(message => { if (message?.type === 'state') render(message) })
  window.addEventListener('pagehide', () => {
    off(); clearTimeout(resizeTimer); nextSize = null; drag = null
    reducedMotion.removeEventListener('change', cancelMotion)
    cancelMotion()
  }, { once: true })
  try { await bridge.getContext() } catch { showStatus('detached'); return }
  const close = () => { void bridge.close().catch(() => showStatus('detached')) }
  document.querySelector('#close').addEventListener('click', close)
  window.addEventListener('keydown', event => { if (event.key === 'Escape' && !event.isComposing && event.target !== server) close() })
  server.addEventListener('change', () => {
    const key = server.value
    const nextRevision = ++revision
    draw({ points: [], stream: -1, status: key ? 'waiting' : 'choose' })
    void send({ type: 'select', key, revision: nextRevision })
  })
}

void start()
