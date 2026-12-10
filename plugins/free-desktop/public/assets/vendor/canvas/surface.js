import { calculate } from './calculator.js'

const bridge = window.enestAux, get = id => document.getElementById(id)
const names = { clock: '时钟', note: '便签', tasks: '待办', timer: '番茄钟', calculator: '计算器', monitor: '进程概览' }
const inlineTitles = { note: '便签', tasks: '待办', monitor: '进程' }
const views = new Map(), changes = new Map(), samples = new Map()
let board, sequence = 0, nextRect, placementFrame, viewportBounds, ticker, statusTimer
const element = (tag, text, className) => {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (className) node.className = className
  return node
}
const button = (text, action, className) => {
  const node = element('button', text, className); node.type = 'button'; if (action) node.addEventListener('click', action); return node
}
const status = text => { clearTimeout(statusTimer); get('status').textContent = text; statusTimer = setTimeout(() => { get('status').textContent = '' }, 4500) }
const send = value => { void bridge.post(value).catch(error => status(error.message)) }
const size = (node, rect) => Object.assign(node.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` })
const cardById = id => board?.cards.find(item => item.id === id)
function edit(card, value) {
  card.data = value; const revision = ++sequence; changes.set(card.id, revision)
  send({ type: 'card.data', id: card.id, value, sequence: revision })
}

function drag(node, begin) {
  node.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return
    const gesture = begin(event)
    if (!gesture) return
    event.preventDefault(); event.stopPropagation(); node.setPointerCapture(event.pointerId)
    function move(next) { if (next.pointerId === event.pointerId) gesture.move(next) }
    function clean() {
      node.removeEventListener('pointermove', move); node.removeEventListener('pointerup', finish); node.removeEventListener('pointercancel', finish); node.removeEventListener('lostpointercapture', finish)
      window.removeEventListener('keydown', escape, true)
      if (node.hasPointerCapture(event.pointerId)) node.releasePointerCapture(event.pointerId)
    }
    function finish(next) {
      if (next.pointerId !== event.pointerId) return
      clean()
      if (next.type === 'pointerup') gesture.end(next); else gesture.cancel?.()
    }
    function escape(next) {
      if (next.key !== 'Escape') return
      clean(); gesture.cancel?.()
    }
    window.addEventListener('keydown', escape, true)
    node.addEventListener('pointermove', move); node.addEventListener('pointerup', finish); node.addEventListener('pointercancel', finish); node.addEventListener('lostpointercapture', finish)
  })
}

const clamp = (value, low, high) => Math.max(low, Math.min(high, value))
const rectangle = (left, top, right, bottom) => {
  const x = Math.round(left), y = Math.round(top)
  return { x, y, width: Math.round(right) - x, height: Math.round(bottom) - y }
}
const enough = (rect, minimum) => rect.width >= minimum.width && rect.height >= minimum.height
const MIN_CARD = { width: 140, height: 96 }

function draw(node, chosen, clip = node) {
  drag(node, start => {
    if (start.target !== node) return
    const original = node.getBoundingClientRect(), left = start.clientX - original.left, top = start.clientY - original.top
    const preview = element('div', null, 'outline'); node.append(preview)
    const rect = next => {
      const area = node.getBoundingClientRect(), visible = clip.getBoundingClientRect()
      const minX = Math.max(0, visible.left - area.left), minY = Math.max(0, visible.top - area.top)
      const maxX = Math.min(area.width, visible.left + clip.clientWidth - area.left), maxY = Math.min(area.height, visible.top + clip.clientHeight - area.top)
      const startX = clamp(left, minX, maxX), startY = clamp(top, minY, maxY)
      const endX = clamp(next.clientX - area.left, minX, maxX), endY = clamp(next.clientY - area.top, minY, maxY)
      return rectangle(Math.min(startX, endX), Math.min(startY, endY), Math.max(startX, endX), Math.max(startY, endY))
    }
    function previewAt(next) {
      const result = rect(next)
      size(preview, result)
      return result
    }
    previewAt(start)
    return { move: previewAt, end(next) { const result = previewAt(next); if (result.width > 8 && result.height > 8) chosen(result, preview); if (preview !== placementFrame) preview.remove() }, cancel: () => preview.remove() }
  })
}

function clientToHost(left, top, right, bottom, bounds = viewportBounds) {
  const scaleX = bounds?.width > 0 ? bounds.width / window.innerWidth : 1
  const scaleY = bounds?.height > 0 ? bounds.height / window.innerHeight : 1
  return rectangle(left * scaleX, top * scaleY, right * scaleX, bottom * scaleY)
}

function visiblePlacement(viewport, rect) {
  const space = get('space').getBoundingClientRect(), view = viewport.getBoundingClientRect()
  const clientWidth = window.innerWidth, clientHeight = window.innerHeight
  const left = Math.max(0, view.left, space.left + rect.x), top = Math.max(0, view.top, space.top + rect.y)
  const right = Math.min(clientWidth, view.left + viewport.clientWidth, space.left + rect.x + rect.width)
  const bottom = Math.min(clientHeight, view.top + viewport.clientHeight, space.top + rect.y + rect.height)
  return clientToHost(left, top, right, bottom)
}

function defaultCardRect(viewport, cards) {
  const gutter = 12
  const left = Math.ceil(viewport.scrollLeft), top = Math.ceil(viewport.scrollTop)
  const right = Math.floor(viewport.scrollLeft + viewport.clientWidth), bottom = Math.floor(viewport.scrollTop + viewport.clientHeight)
  const width = Math.min(right - left, Math.max(140, Math.min(260, right - left - gutter * 2)))
  const height = Math.min(bottom - top, Math.max(96, Math.min(150, bottom - top - gutter * 2)))
  const occupied = cards.map(card => card.rect)
  const positions = (start, end, edges) => [...new Set([start, ...edges, end])].filter(value => value >= start && value <= end).sort((first, second) => first - second)
  let fallback, leastOverlap = Infinity
  for (const [gapX, gapY] of [[gutter, gutter], [gutter, 0], [0, gutter], [0, 0]]) {
    const xs = positions(left + gapX, right - width - gapX, occupied.map(rect => Math.ceil(rect.x + rect.width + gapX)))
    const ys = positions(top + gapY, bottom - height - gapY, occupied.map(rect => Math.ceil(rect.y + rect.height + gapY)))
    for (const originY of ys) for (const originX of xs) {
      const rect = { x: originX, y: originY, width, height }
      const overlap = occupied.reduce((sum, card) => sum
        + Math.max(0, Math.min(originX + width + gapX, card.x + card.width) - Math.max(originX - gapX, card.x))
        * Math.max(0, Math.min(originY + height + gapY, card.y + card.height) - Math.max(originY - gapY, card.y)), 0)
      if (overlap === 0) return rect
      if (!gapX && !gapY && overlap < leastOverlap && !occupied.some(card => Math.abs(card.x - originX) < gutter && Math.abs(card.y - originY) < gutter)) {
        fallback = rect; leastOverlap = overlap
      }
    }
  }
  if (fallback) return fallback
  const offset = (occupied.length % 4 + 1) * gutter
  return { x: clamp(left + offset, left, right - width), y: clamp(top + offset, top, bottom - height), width, height }
}

// 组件不能拖出画布可见范围：拖到边上就停住，用户始终知道内容在自己框出的范围内。
// 用可见区域（clientWidth/clientHeight）而不是滚动内容尺寸，否则往右下拖会把画布一直撑大。
function cardArea() {
  const viewport = get('viewport')
  return { width: Math.max(MIN_CARD.width, viewport.clientWidth), height: Math.max(MIN_CARD.height, viewport.clientHeight) }
}
function placeCard(original, dx, dy) {
  const area = cardArea()
  return {
    ...original,
    x: clamp(original.x + dx, 0, Math.max(0, area.width - original.width)),
    y: clamp(original.y + dy, 0, Math.max(0, area.height - original.height)),
  }
}
function resizeCard(original, dx, dy) {
  const area = cardArea()
  return {
    ...original,
    width: clamp(original.width + dx, MIN_CARD.width, Math.max(MIN_CARD.width, area.width - original.x)),
    height: clamp(original.height + dy, MIN_CARD.height, Math.max(MIN_CARD.height, area.height - original.y)),
  }
}

function cardGesture(view, handle, resize) {
  handle.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown')
  handle.addEventListener('keydown', event => {
    const offsets = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }, offset = offsets[event.key]
    if (!offset || event.isComposing) return
    const card = cardById(view.id); if (!card) return
    event.preventDefault(); const delta = event.shiftKey ? 24 : 4
    const next = resize
      ? resizeCard(card.rect, offset[0] * delta, offset[1] * delta)
      : placeCard(card.rect, offset[0] * delta, offset[1] * delta)
    card.rect = next; size(view.root, next); send({ type: 'card.move', id: card.id, rect: next })
  })
  drag(handle, start => {
    const card = cardById(view.id); if (!card) return
    const original = { ...card.rect }
    const rect = next => {
      const dx = next.clientX - start.clientX, dy = next.clientY - start.clientY
      return resize ? resizeCard(original, dx, dy) : placeCard(original, dx, dy)
    }
    return { move: next => size(view.root, rect(next)), end(next) { card.rect = rect(next); size(view.root, card.rect); send({ type: 'card.move', id: card.id, rect: card.rect }) }, cancel: () => size(view.root, original) }
  })
}

function initFace(view, kind) {
  const face = view.face, current = () => cardById(view.id)
  if (kind === 'clock') {
    const time = element('time', '', 'clock'), date = element('span', '', 'caption'); face.append(time, date)
    view.tick = () => { const now = new Date(); time.textContent = now.toLocaleTimeString('zh-CN', { hour12: false }); date.textContent = now.toLocaleDateString('zh-CN', { weekday: 'long', month: 'long', day: 'numeric' }) }
  } else if (kind === 'note' || kind === 'calculator') {
    const note = kind === 'note', field = note ? 'text' : 'expression', input = element(note ? 'textarea' : 'input'), result = element('output')
    input.maxLength = note ? 4000 : 160; input.placeholder = note ? '写点什么…' : '例如 (12 + 8) × 3'; input.setAttribute('aria-label', note ? '便签内容' : '算式'); face.append(input)
    if (!note) face.append(result)
    const evaluate = () => { if (!note) result.textContent = calculate(input.value.replaceAll('×', '*').replaceAll('÷', '/')) }
    input.oninput = () => { edit(current(), { [field]: input.value }); evaluate() }
    view.update = () => { const value = current().data[field] || ''; if (input.value !== value) input.value = value; evaluate() }
  } else if (kind === 'timer') {
    const time = element('output'), row = element('div', null, 'row')
    const toggle = button('开始', () => {
      const card = current(), now = Date.now(), data = card.data
      if (data.end > now) edit(card, { end: 0, left: Math.max(0, data.end - now) })
      else { const left = data.end || !data.left ? 25 * 60000 : data.left; edit(card, { end: now + left, left }) }
      view.tick()
    })
    row.append(toggle, button('重置', () => { edit(current(), { end: 0, left: 25 * 60000 }); view.tick() })); face.append(time, row)
    view.tick = () => { const { end, left } = current().data; const seconds = Math.ceil(Math.max(0, end ? end - Date.now() : left) / 1000); time.textContent = `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`; toggle.textContent = end > Date.now() ? '暂停' : end ? '再来一次' : left < 25 * 60000 ? '继续' : '开始' }
  } else if (kind === 'tasks') {
    const rows = element('div'), form = element('form', null, 'row'), input = element('input'), add = element('button', '添加')
    input.maxLength = 200; input.placeholder = '新的待办'; input.setAttribute('aria-label', '新的待办'); form.append(input, add); face.append(form, rows)
    function write(updated) { edit(current(), { rows: updated }); view.update() }
    form.onsubmit = event => { event.preventDefault(); const text = input.value.trim(), items = current().data.rows; if (!text) return; if (items.length >= 32) { status('每个组件最多 32 条待办'); return } write([...items, { id: crypto.randomUUID(), text, done: false }]); input.value = '' }
    view.update = () => {
      const items = current().data.rows, signature = JSON.stringify(items); if (view.signature === signature) return; view.signature = signature
      rows.replaceChildren(...items.map(item => {
        const row = element('div', null, 'row'), label = element('label'), check = element('input'); check.type = 'checkbox'; check.checked = item.done
        check.onchange = () => write(current().data.rows.map(task => task.id === item.id ? { ...task, done: check.checked } : task))
        const remove = button('×', () => write(current().data.rows.filter(task => task.id !== item.id))); remove.setAttribute('aria-label', `删除待办 ${item.text}`)
        label.append(check, element('span', item.text)); row.append(label, remove); return row
      }))
    }
  } else if (kind === 'monitor') {
    const summary = element('span', '', 'caption'), sample = button('采样', () => send({ type: 'sample', id: view.id })); face.append(sample, summary)
    view.update = () => { summary.textContent = samples.get(view.id) || '只在点击时读取进程统计。' }
  }
}

function applyBoard(next, acknowledged, failed = false) {
  for (const card of next.cards) {
    const pending = changes.get(card.id), previous = cardById(card.id)
    if (pending != null && acknowledged === pending) changes.delete(card.id)
    else if (pending != null && previous) card.data = previous.data
  }
  board = next; get('title').textContent = board.title; get('hint').hidden = board.cards.length > 0
  const ids = new Set(board.cards.map(card => card.id))
  for (const [id, view] of views) if (!ids.has(id)) { view.root.remove(); views.delete(id); changes.delete(id); samples.delete(id) }
  for (const card of board.cards) {
    let view = views.get(card.id)
    if (!view) {
      const name = names[card.kind], root = element('article', null, 'card'), content = element('div', null, 'card-content'), face = element('div', null, 'face'), controls = element('div', null, 'card-controls')
      const handle = button('⠿', null, 'drag'), grip = button('◢', null, 'resize')
      for (const [control, label] of [[handle, `移动${name}`], [grip, `调整${name}大小`]]) {
        control.title = `${label}（拖动或使用方向键）`; control.setAttribute('aria-label', control.title)
      }
      const remove = button('×', () => { if (window.confirm(`移除「${name}」？`)) send({ type: 'card.remove', id: card.id }) }, 'remove')
      remove.title = `移除${name}`; remove.setAttribute('aria-label', remove.title)
      const toggle = button('⋯', () => handle.focus({ preventScroll: true }), 'controls-toggle')
      toggle.setAttribute('aria-label', `显示${name}编辑控件`)
      // 右下角常驻拉伸柄：不依赖 hover 才出现，鼠标和触摸都能直接抓到
      const resizeGrip = button('', null, 'card-resize')
      resizeGrip.title = `调整${name}大小（拖动或使用方向键）`
      resizeGrip.setAttribute('aria-label', resizeGrip.title)
      root.dataset.kind = card.kind; root.setAttribute('aria-label', name); view = { id: card.id, root, face }; views.set(card.id, view)
      if (inlineTitles[card.kind]) content.append(element('h2', inlineTitles[card.kind], 'card-label'))
      content.append(face); controls.append(handle, grip, remove); root.append(content, controls, resizeGrip, toggle); get('space').append(root)
      initFace(view, card.kind); cardGesture(view, handle, false); cardGesture(view, grip, true); cardGesture(view, resizeGrip, true)
    }
    size(view.root, card.rect); view.update?.(); view.tick?.()
  }
  get('space').style.width = `${Math.max(0, ...board.cards.map(card => card.rect.x + card.rect.width))}px`; get('space').style.height = `${Math.max(0, ...board.cards.map(card => card.rect.y + card.rect.height))}px`
  updateTicker()
  if (failed) status('保存失败，已恢复到已提交内容。')
}

function updateTicker() {
  const needed = !document.hidden && board?.cards.some(card => card.kind === 'clock' || card.kind === 'timer' && card.data.end > Date.now())
  if (!needed) { clearInterval(ticker); ticker = null; return }
  if (!ticker) ticker = setInterval(() => { for (const view of views.values()) view.tick?.(); updateTicker() }, 1000)
}

function setupBoard(initial, minRect, minWindow) {
  get('board').hidden = false
  const viewport = get('viewport'), space = get('space'), palette = get('palette'), pluginWidget = get('plugin-widget'), placementStatus = get('placement-status')
  const pluginMin = { width: 80, height: 60 }, widgetSupported = typeof bridge.placeWidget === 'function'
  let widgetPending = false
  function pick(rect = defaultCardRect(viewport, board.cards), frame = element('div', null, 'outline')) {
    nextRect = rect; placementFrame = frame
    if (!frame.isConnected) { size(frame, rect); space.append(frame) }
    const builtInFits = enough(rect, minRect), widgetFits = enough(visiblePlacement(viewport, rect), pluginMin)
    get('choices').hidden = !builtInFits
    pluginWidget.disabled = !widgetSupported || !widgetFits || widgetPending
    placementStatus.textContent = !builtInFits
      ? widgetSupported && widgetFits ? '内置组件至少需要 140 × 96；此区域仍可放置插件小组件。' : '区域太小，请取消后重新框选。'
      : widgetSupported && !widgetFits ? '插件小组件需要可见的 80 × 60 区域。请取消后重新框选。' : ''
    palette.showModal()
    const firstChoice = builtInFits ? get('choices').firstElementChild : pluginWidget.disabled ? get('cancel') : pluginWidget
    firstChoice?.focus()
  }
  draw(space, pick, viewport)
  for (const [kind, label] of Object.entries(names)) get('choices').append(button(label, () => {
    if (!nextRect || !enough(nextRect, minRect)) return
    send({ type: 'card.add', kind, rect: nextRect })
    palette.close()
  }))
  if (!widgetSupported) {
    pluginWidget.disabled = true
    get('plugin-widget-help').textContent = '当前 eNest 不支持从画布放置插件小组件；内置组件仍可用。'
  } else {
    pluginWidget.onclick = async () => {
      const selection = nextRect
      if (!selection || widgetPending) return
      const rect = visiblePlacement(viewport, selection)
      if (!enough(rect, pluginMin)) { placementStatus.textContent = '请取消后重新框选至少 80 × 60 的可见区域。'; return }
      try {
        const placement = bridge.placeWidget(rect)
        widgetPending = true; pluginWidget.disabled = true
        const result = await placement
        if (!palette.open || nextRect !== selection) return
        if (result === 'placed') palette.close()
        else if (result === 'unavailable') placementStatus.textContent = '没有可用的插件小组件，或当前桌面环境不支持。'
      } catch (error) {
        if (palette.open && nextRect === selection) placementStatus.textContent = error?.message || '未能放置插件小组件。'
      } finally {
        widgetPending = false
        if (palette.open && nextRect && enough(visiblePlacement(viewport, nextRect), pluginMin)) {
          pluginWidget.disabled = false
          if (nextRect === selection) pluginWidget.focus()
        }
      }
    }
  }
  palette.addEventListener('close', () => { nextRect = null; placementFrame?.remove(); placementFrame = undefined })
  get('cancel').onclick = () => palette.close(); get('add').onclick = () => pick(); get('close').onclick = () => send({ type: 'window.close' })
  drag(get('move'), start => {
    const original = { x: window.screenX, y: window.screenY, width: window.outerWidth, height: window.outerHeight }
    const rect = next => { const dx = next.screenX - start.screenX, dy = next.screenY - start.screenY; return { ...original, x: original.x + dx, y: original.y + dy } }
    return { move(next) { const current = rect(next); get('status').textContent = `${current.x}, ${current.y}` }, end(next) { get('status').textContent = ''; send({ type: 'window.bounds', rect: rect(next) }) }, cancel() { get('status').textContent = '' } }
  })
  // 画布窗口的边缘抓手：右侧拉宽、下侧拉高、右下角同时改宽高
  for (const grip of document.querySelectorAll('.board-grips i')) {
    const axis = grip.dataset.grip
    drag(grip, start => {
      const original = { x: window.screenX, y: window.screenY, width: window.outerWidth, height: window.outerHeight }
      const rect = next => {
        const dx = next.screenX - start.screenX, dy = next.screenY - start.screenY
        const width = axis === 's' ? original.width : Math.max(minWindow.width, original.width + dx)
        const height = axis === 'e' ? original.height : Math.max(minWindow.height, original.height + dy)
        return { x: original.x, y: original.y, width, height }
      }
      return { move(next) { const current = rect(next); get('status').textContent = `${current.width} × ${current.height}` }, end(next) { get('status').textContent = ''; send({ type: 'window.bounds', rect: rect(next) }) }, cancel() { get('status').textContent = '' } }
    })
  }
  applyBoard(initial)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) for (const view of views.values()) view.tick?.(); updateTicker() }); window.addEventListener('pagehide', () => clearInterval(ticker), { once: true })
}

async function boot() {
  const context = await bridge.getContext()
  viewportBounds = context.viewportBounds
  if (context.data.mode === 'select') {
    const { area, screen, minRect } = context.data, selectionArea = get('selection-area')
    Object.assign(selectionArea.style, { left: `${100 * area.x / screen.width}%`, top: `${100 * area.y / screen.height}%`, width: `${100 * area.width / screen.width}%`, height: `${100 * area.height / screen.height}%` })
    get('selector').hidden = false
    draw(selectionArea, selection => {
      const bounds = selectionArea.getBoundingClientRect(), left = bounds.left + selection.x, top = bounds.top + selection.y
      const rect = clientToHost(left, top, left + selection.width, top + selection.height, viewportBounds ?? screen)
      if (enough(rect, minRect)) send({ type: 'region', rect })
      else status('画布区域至少需要 240 × 160，请重新框选。')
    })
    bridge.onMessage(data => {
      if (data?.type === 'enest:surface-changed') viewportBounds = data.state?.viewportBounds
      if (data?.type === 'error') status(data.message || '无法创建画布')
    })
    document.addEventListener('keydown', event => { if (event.key === 'Escape') void bridge.close() }); return
  }
  setupBoard(context.data.board, context.data.minRect, context.data.minWindow)
  bridge.onMessage(data => {
    if (data?.type === 'enest:surface-changed') viewportBounds = data.state?.viewportBounds
    if (data?.type === 'board' || (data?.type === 'error' && data.board)) applyBoard(data.board, data.sequence, data.type === 'error')
    if (data?.type === 'error') status(data.message || '操作失败')
    if (data?.type === 'sample') { samples.set(data.id, `${data.count} 个进程 · CPU 合计 ${data.cpu.toFixed(1)}% · RSS 合计 ${(data.rss / 1024 / 1024).toFixed(2)} GiB`); views.get(data.id)?.update?.() }
  })
}
void boot().catch(error => status(error.message))
