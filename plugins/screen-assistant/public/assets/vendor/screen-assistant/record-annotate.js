/* 录屏标注覆盖层：在正在录制的选区上绘制箭头、形状、文字和马赛克。
 * 标注坐标按选区宽高归一化存储，控制条按当前画面尺寸合成进录屏，回放时不会因缩放错位。 */
import { displayRectInViewport, sameDisplay, toolbarPosition, visibleWorkArea } from './geometry.js'

const api = window.enestAux
const selection = document.getElementById('selection')
const ink = document.getElementById('ink')
const textInput = document.getElementById('text-input')
const tools = document.getElementById('tools')
const notice = document.getElementById('notice')
const textColors = document.getElementById('text-colors')
const undoButton = tools.querySelector('[data-act="undo"]')
const pauseButton = document.getElementById('toggle-pause')
const stopButton = document.getElementById('stop-record')
const doneButton = document.getElementById('done-annotate')

const INK_COLOR = '#f2483f'
const MARK_WIDTH = 3
const PEN_WIDTH = 4
const MOSAIC_BLOCK = 12
const TEXT_SIZE = 16
const MIN_MARK = 4
const MARK_LIMIT = 60
const PEN_POINTS = 200
const FONT_STACK = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif'
const TOOL_NAMES = new Set(['rect', 'ellipse', 'arrow', 'pen', 'mosaic', 'text'])
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
const round4 = value => Math.round(value * 10000) / 10000
const finite = value => typeof value === 'number' && Number.isFinite(value)

const scratch = document.createElement('canvas')
let ready = false
let finished = false
let closing = false
let attachedResolve
const ownerAttached = new Promise(resolve => { attachedResolve = resolve })
const earlyMessages = []
let context = null
let data = {}
let display = null
let content = null
let rect = null
let inkScale = 1
let marks = []
let tool = 'arrow'
let gesture = null
let draftArrow = null
let draftShape = null
let draftPen = null
let textColor = INK_COLOR
let textSize = TEXT_SIZE
let draftText = null
let editingText = null
let previewImage = null
let previewUrl = ''
let paused = false
let marksChain = Promise.resolve()
let paintFrame = 0
let noticeTimer = 0

api.onMessage(message => {
  if (!message || typeof message !== 'object') return
  if (message.type === 'attached') { attachedResolve(); return }
  if (!ready) { earlyMessages.push(message); return }
  handleMessage(message)
})

function showNotice(text) {
  notice.textContent = String(text || '')
  notice.hidden = false
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { notice.hidden = true }, 1800)
}

function viewport() { return { width: innerWidth, height: innerHeight } }

function layoutInk() {
  if (!rect) return
  const ratio = clamp(devicePixelRatio || 1, 1, 2)
  const width = Math.max(1, Math.round(rect.width * ratio))
  const height = Math.max(1, Math.round(rect.height * ratio))
  if (ink.width !== width || ink.height !== height) { ink.width = width; ink.height = height }
  inkScale = width / Math.max(1, rect.width)
}

function placeTools() {
  if (!rect) return
  const area = visibleWorkArea(display, content, viewport())
  tools.style.maxWidth = `${Math.max(0, area.width - 16)}px`
  const position = toolbarPosition(rect, { width: tools.offsetWidth, height: tools.offsetHeight }, area)
  tools.style.left = `${position.x}px`
  tools.style.top = `${position.y}px`
}

function layout() {
  if (!display || !data.bounds) return
  const next = displayRectInViewport(data.bounds, display, content, viewport())
  if (![next.x, next.y, next.width, next.height].every(Number.isFinite) || next.width < 1 || next.height < 1) {
    void failStartup(new Error('录制区域无效，请重新选择范围'))
    return
  }
  rect = next
  selection.hidden = false
  selection.style.left = `${rect.x}px`
  selection.style.top = `${rect.y}px`
  selection.style.width = `${rect.width}px`
  selection.style.height = `${rect.height}px`
  layoutInk()
  placeTools()
  if (draftText) placeTextInput()
  requestPaint()
}

/* ---------- 绘制 ---------- */
function roundCssPoint(point) {
  return { x: point.x * rect.width, y: point.y * rect.height }
}

function strokeArrow(ctx, from, to, width) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x)
  const head = Math.max(10, width * 3.2)
  ctx.strokeStyle = INK_COLOR
  ctx.fillStyle = INK_COLOR
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(from.x, from.y)
  ctx.lineTo(to.x, to.y)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(to.x, to.y)
  ctx.lineTo(to.x - head * Math.cos(angle - Math.PI / 7), to.y - head * Math.sin(angle - Math.PI / 7))
  ctx.lineTo(to.x - head * Math.cos(angle + Math.PI / 7), to.y - head * Math.sin(angle + Math.PI / 7))
  ctx.closePath()
  ctx.fill()
}

function strokePen(ctx, points, width) {
  if (points.length < 2) return
  ctx.strokeStyle = INK_COLOR
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(points[0].x, points[0].y)
  for (const point of points.slice(1)) ctx.lineTo(point.x, point.y)
  ctx.stroke()
}

function strokeOutline(ctx, item) {
  const x = clamp(Number(item.x) || 0, 0, 1) * rect.width
  const y = clamp(Number(item.y) || 0, 0, 1) * rect.height
  const width = clamp(Number(item.width) || 0, 0, 1) * rect.width
  const height = clamp(Number(item.height) || 0, 0, 1) * rect.height
  const stroke = Math.max(1, (finite(item.strokeWidth) ? item.strokeWidth : MARK_WIDTH / rect.height) * rect.height)
  const inset = stroke / 2
  const w = Math.max(0, width - stroke)
  const h = Math.max(0, height - stroke)
  ctx.strokeStyle = INK_COLOR
  ctx.lineWidth = stroke
  ctx.lineJoin = 'round'
  ctx.beginPath()
  if (item.type === 'rect') ctx.rect(x + inset, y + inset, w, h)
  else ctx.ellipse(x + width / 2, y + height / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
  ctx.stroke()
}

function paintMosaic(ctx, item) {
  const nx = clamp(Number(item.x) || 0, 0, 1)
  const ny = clamp(Number(item.y) || 0, 0, 1)
  const nw = clamp(Number(item.width) || 0, 0, 1 - nx)
  const nh = clamp(Number(item.height) || 0, 0, 1 - ny)
  const x = nx * rect.width, y = ny * rect.height
  const width = nw * rect.width, height = nh * rect.height
  if (width < 1 || height < 1) return
  const block = Math.max(3, (finite(item.block) ? item.block : MOSAIC_BLOCK / rect.height) * rect.height)
  const bw = Math.max(1, Math.round(width / block))
  const bh = Math.max(1, Math.round(height / block))
  scratch.width = bw
  scratch.height = bh
  const small = scratch.getContext('2d')
  if (!small) return
  if (previewImage && previewImage.naturalWidth && previewImage.naturalHeight) {
    small.drawImage(
      previewImage,
      nx * previewImage.naturalWidth, ny * previewImage.naturalHeight,
      nw * previewImage.naturalWidth, nh * previewImage.naturalHeight,
      0, 0, bw, bh
    )
  } else {
    small.fillStyle = 'rgb(122 128 138 / .85)'
    small.fillRect(0, 0, bw, bh)
    small.fillStyle = 'rgb(255 255 255 / .22)'
    for (let col = 0; col < bw; col += 2) small.fillRect(col, 0, 1, bh)
    for (let row = 0; row < bh; row += 2) small.fillRect(0, row, bw, 1)
  }
  ctx.save()
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(scratch, 0, 0, bw, bh, x, y, width, height)
  ctx.restore()
}

function paintText(ctx, item) {
  const value = String(item.text || '')
  if (!value) return
  const size = Math.max(8, (finite(item.size) ? item.size : TEXT_SIZE / rect.height) * rect.height)
  const color = /^#[0-9a-f]{3,8}$/i.test(String(item.color || '')) ? String(item.color) : INK_COLOR
  ctx.font = `600 ${size}px ${FONT_STACK}`
  ctx.textBaseline = 'top'
  ctx.lineWidth = Math.max(2, size / 6)
  ctx.strokeStyle = 'rgba(0, 0, 0, .45)'
  ctx.fillStyle = color
  const x = clamp(Number(item.x) || 0, 0, 1) * rect.width
  const y = clamp(Number(item.y) || 0, 0, 1) * rect.height
  String(value).slice(0, 200).split(/\r?\n/).forEach((line, index) => {
    const lineY = y + index * size * 1.35
    ctx.strokeText(line, x, lineY)
    ctx.fillText(line, x, lineY)
  })
}

function paintMark(ctx, item) {
  if (!item || typeof item !== 'object' || !rect) return
  if (item.type === 'arrow') {
    const from = item.from, to = item.to
    if (!from || !to) return
    const width = Math.max(1, (finite(item.width) ? item.width : MARK_WIDTH / rect.height) * rect.height)
    strokeArrow(ctx, roundCssPoint(from), roundCssPoint(to), width)
  } else if (item.type === 'pen') {
    if (!Array.isArray(item.points) || item.points.length < 2) return
    const width = Math.max(1, (finite(item.width) ? item.width : PEN_WIDTH / rect.height) * rect.height)
    strokePen(ctx, item.points.slice(0, PEN_POINTS).map(roundCssPoint), width)
  } else if (item.type === 'rect' || item.type === 'ellipse') strokeOutline(ctx, item)
  else if (item.type === 'mosaic') paintMosaic(ctx, item)
  else if (item.type === 'text') paintText(ctx, item)
}

function spanOf(from, to) {
  return {
    x: round4(Math.min(from.x, to.x)), y: round4(Math.min(from.y, to.y)),
    width: round4(Math.abs(to.x - from.x)), height: round4(Math.abs(to.y - from.y))
  }
}

function paintInk() {
  if (!rect) return
  const ctx = ink.getContext('2d')
  if (!ctx) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, ink.width, ink.height)
  ctx.setTransform(inkScale, 0, 0, inkScale, 0, 0)
  for (const item of marks) if (item !== editingText) paintMark(ctx, item)
  if (draftShape) {
    const area = spanOf(draftShape.from, draftShape.to)
    paintMark(ctx, draftShape.type === 'mosaic'
      ? { type: 'mosaic', ...area, block: round4(MOSAIC_BLOCK / rect.height) }
      : { type: draftShape.type, ...area, strokeWidth: round4(MARK_WIDTH / rect.height) })
  }
  if (draftArrow) paintMark(ctx, draftArrow)
  if (draftPen) paintMark(ctx, draftPen)
  undoButton.disabled = !marks.length && !draftArrow && !draftShape && !draftPen
}

function requestPaint() {
  if (paintFrame) return
  paintFrame = requestAnimationFrame(() => { paintFrame = 0; paintInk() })
}

function cloneMarks() {
  return marks.map(item => item.type === 'pen'
    ? { ...item, points: item.points.map(point => ({ x: point.x, y: point.y })) }
    : { ...item })
}

function syncMarks() {
  requestPaint()
  if (finished) return
  const snapshot = cloneMarks()
  marksChain = marksChain.then(() => {
    if (finished) return null
    return api.post({ type: 'annotations', marks: snapshot })
  }).catch(() => {})
}

/* ---------- 指针交互 ---------- */
function normalizedPoint(event) {
  return {
    x: round4(clamp((event.clientX - rect.x) / rect.width, 0, 1)),
    y: round4(clamp((event.clientY - rect.y) / rect.height, 0, 1))
  }
}

function textAt(point) {
  if (!rect) return null
  const ctx = ink.getContext('2d')
  if (!ctx) return null
  const px = point.x * rect.width, py = point.y * rect.height
  for (let index = marks.length - 1; index >= 0; index -= 1) {
    const item = marks[index]
    if (item.type !== 'text') continue
    const size = Math.max(8, (finite(item.size) ? item.size : TEXT_SIZE / rect.height) * rect.height)
    ctx.font = `600 ${size}px ${FONT_STACK}`
    const lines = String(item.text || '').slice(0, 200).split(/\r?\n/)
    const width = Math.max(0, ...lines.map(line => ctx.measureText(line).width))
    const height = lines.length * size * 1.35
    const x = clamp(Number(item.x) || 0, 0, 1) * rect.width
    const y = clamp(Number(item.y) || 0, 0, 1) * rect.height
    if (px >= x - 4 && px <= x + width + 4 && py >= y - 2 && py <= y + height + 2) return item
  }
  return null
}

function clearDraft() {
  draftArrow = null
  draftShape = null
  draftPen = null
  gesture = null
}

function begin(event) {
  if (!ready || closing || finished || event.button !== 0 || !rect) return
  if (event.target === textInput) return
  if (draftText) commitText()
  if (tool === 'text') {
    const point = normalizedPoint(event)
    const existing = textAt(point)
    event.preventDefault()
    if (existing) openTextInput({ x: existing.x, y: existing.y }, existing)
    else openTextInput(point)
    return
  }
  clearDraft()
  const start = normalizedPoint(event)
  if (tool === 'arrow') draftArrow = { type: 'arrow', from: start, to: start, width: round4(MARK_WIDTH / rect.height) }
  else if (tool === 'rect' || tool === 'ellipse' || tool === 'mosaic') draftShape = { type: tool, from: start, to: start }
  else if (tool === 'pen') draftPen = { type: 'pen', points: [start], width: round4(PEN_WIDTH / rect.height) }
  else return
  gesture = { kind: tool, pointerId: event.pointerId }
  try { selection.setPointerCapture(event.pointerId) } catch { /* 系统可能已回收指针 */ }
  event.preventDefault()
  requestPaint()
}

function move(event) {
  if (!gesture || !rect) return
  const point = normalizedPoint(event)
  if (gesture.kind === 'arrow' && draftArrow) draftArrow = { ...draftArrow, to: point }
  else if (gesture.kind === 'pen' && draftPen) {
    const last = draftPen.points[draftPen.points.length - 1]
    const dx = (point.x - last.x) * rect.width, dy = (point.y - last.y) * rect.height
    if (Math.hypot(dx, dy) >= 2 && draftPen.points.length < PEN_POINTS) {
      draftPen = { ...draftPen, points: [...draftPen.points, point] }
    }
  } else if (draftShape) draftShape = { ...draftShape, to: point }
  requestPaint()
}

function pushMark(mark) {
  if (marks.length >= MARK_LIMIT) { showNotice('标注数量已达上限'); requestPaint(); return }
  marks = [...marks, mark]
  syncMarks()
}

function end(event) {
  if (!gesture) return
  const current = gesture
  gesture = null
  try { selection.releasePointerCapture?.(current.pointerId) } catch { /* 已释放 */ }
  if (!rect) { clearDraft(); requestPaint(); return }
  if (current.kind === 'arrow') {
    const draft = draftArrow
    draftArrow = null
    if (draft) {
      const dx = (draft.to.x - draft.from.x) * rect.width, dy = (draft.to.y - draft.from.y) * rect.height
      if (Math.hypot(dx, dy) >= MIN_MARK) pushMark(draft)
    }
  } else if (current.kind === 'rect' || current.kind === 'ellipse' || current.kind === 'mosaic') {
    const draft = draftShape
    draftShape = null
    if (draft) {
      const area = spanOf(draft.from, draft.to)
      if (area.width * rect.width >= MIN_MARK && area.height * rect.height >= MIN_MARK) {
        pushMark(draft.type === 'mosaic'
          ? { type: 'mosaic', ...area, block: round4(MOSAIC_BLOCK / rect.height) }
          : { type: draft.type, ...area, strokeWidth: round4(MARK_WIDTH / rect.height) })
      }
    }
  } else if (current.kind === 'pen') {
    const draft = draftPen
    draftPen = null
    if (draft && draft.points.length > 1) pushMark(draft)
  }
  requestPaint()
}

/* ---------- 文字标注 ---------- */
function applyTextStyle() {
  if (!rect) return
  const size = Math.max(10, textSize * rect.height)
  textInput.style.color = textColor
  textInput.style.fontSize = `${size}px`
  textInput.style.lineHeight = '1.35'
}

function placeTextInput() {
  if (!draftText || !rect) return
  const x = clamp(draftText.x, 0, 1) * rect.width
  const y = clamp(draftText.y, 0, 1) * rect.height
  textInput.style.left = `${clamp(x, 0, Math.max(0, rect.width - 8))}px`
  textInput.style.top = `${clamp(y, 0, Math.max(0, rect.height - 8))}px`
}

function growTextInput() {
  if (!draftText || !rect) return
  const value = textInput.textContent || ''
  const ctx = ink.getContext('2d')
  let textWidth = 0
  if (ctx) {
    ctx.font = `600 ${Math.max(10, textSize * rect.height)}px ${FONT_STACK}`
    textWidth = ctx.measureText(value || ' ').width
  }
  const x = clamp(draftText.x, 0, 1) * rect.width
  const available = Math.max(40, rect.width - x - 4)
  textInput.style.width = `${Math.min(available, Math.max(24, Math.ceil(textWidth) + 6))}px`
  textInput.style.height = 'auto'
}

function openTextInput(point, existing = null) {
  if (!rect) return
  editingText = existing
  draftText = { x: existing ? existing.x : point.x, y: existing ? existing.y : point.y }
  if (existing) {
    textSize = finite(existing.size) ? existing.size : TEXT_SIZE / rect.height
    textColor = /^#[0-9a-f]{3,8}$/i.test(String(existing.color || '')) ? existing.color : INK_COLOR
  } else {
    textSize = TEXT_SIZE / rect.height
  }
  textInput.hidden = false
  textInput.textContent = existing ? existing.text : ''
  syncSwatch()
  applyTextStyle()
  placeTextInput()
  growTextInput()
  requestPaint()
  textInput.focus()
  const range = document.createRange()
  range.selectNodeContents(textInput)
  range.collapse(false)
  const selectionRange = window.getSelection()
  selectionRange?.removeAllRanges()
  selectionRange?.addRange(range)
}

function cancelTextInput() {
  draftText = null
  editingText = null
  textInput.hidden = true
  textInput.textContent = ''
  requestPaint()
}

function commitText() {
  if (!draftText) return
  const value = (textInput.textContent || '').replace(/\s+$/, '')
  const draft = draftText
  const editing = editingText
  draftText = null
  editingText = null
  textInput.hidden = true
  textInput.textContent = ''
  if (!value.trim()) {
    if (editing) {
      marks = marks.filter(item => item !== editing)
      syncMarks()
    } else requestPaint()
    return
  }
  if (editing) {
    marks = marks.map(item => item === editing
      ? { ...item, text: value.slice(0, 200), size: textSize, color: textColor }
      : item)
    syncMarks()
    return
  }
  if (marks.length >= MARK_LIMIT) { showNotice('标注数量已达上限'); requestPaint(); return }
  marks = [...marks, { type: 'text', x: draft.x, y: draft.y, text: value.slice(0, 200), size: textSize, color: textColor }]
  syncMarks()
}

/* ---------- 工具栏与消息 ---------- */
function syncSwatch() {
  for (const button of textColors.querySelectorAll('[data-color]')) {
    button.setAttribute('aria-pressed', String(button.dataset.color.toLowerCase() === textColor.toLowerCase()))
  }
}

function syncTool() {
  for (const button of tools.querySelectorAll('[data-tool]')) {
    button.setAttribute('aria-pressed', String(button.dataset.tool === tool))
  }
  document.body.dataset.tool = tool
  textColors.hidden = tool !== 'text'
  if (ready) placeTools()
}

function chooseTool(next) {
  if (closing || finished || !TOOL_NAMES.has(next)) return
  if (draftText) commitText()
  clearDraft()
  tool = next
  syncTool()
  requestPaint()
  if (tool === 'mosaic') requestPreview()
}

function requestPreview() {
  if (!ready || finished) return
  api.post({ type: 'preview-request' }).catch(() => {})
}

function undo() {
  if (closing || finished) return
  if (draftText) return
  if (draftArrow || draftShape || draftPen) { clearDraft(); requestPaint(); return }
  if (!marks.length) return
  marks = marks.slice(0, -1)
  syncMarks()
}

function updatePauseButton() {
  pauseButton.textContent = paused ? '继续' : '暂停'
  pauseButton.title = paused ? '继续录制' : '暂停录制'
}

function togglePauseRequest() {
  if (closing || finished) return
  const next = !paused
  paused = next
  updatePauseButton()
  void api.post({ type: 'control', action: next ? 'pause' : 'resume' }).catch(() => {
    paused = !next
    updatePauseButton()
    showNotice('暂停指令未送达')
  })
}

function setControlsDisabled(disabled) {
  for (const button of tools.querySelectorAll('button')) button.disabled = disabled
}

async function requestStop() {
  if (closing || finished) return
  if (draftText) commitText()
  closing = true
  setControlsDisabled(true)
  try { await marksChain } catch { /* 标注已发送，继续停止录制 */ }
  try {
    await api.post({ type: 'control', action: 'stop' })
  } catch {
    closing = false
    setControlsDisabled(false)
    showNotice('停止指令未送达')
  }
}

async function closeOverlay() {
  if (closing || finished) return
  if (draftText) commitText()
  closing = true
  try { await marksChain } catch { /* 标注已经逐条发送，失败不阻塞关闭 */ }
  try {
    await api.post({ type: 'annotate-close' })
    document.body.dataset.finished = 'true'
  } catch (error) {
    closing = false
    showNotice(error?.message || '无法关闭标注')
  }
}

function handlePreview(message) {
  const dataUrl = message.dataUrl
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/') || dataUrl.length > 900_000) return
  if (previewUrl === dataUrl) return
  previewUrl = dataUrl
  const image = new Image()
  image.onload = () => {
    if (finished) return
    previewImage = image
    if (tool === 'mosaic') requestPaint()
  }
  image.src = dataUrl
}

function handleSurfaceChanged(state) {
  if (!state || finished) return
  const nextDisplay = state.display
  if (nextDisplay && !sameDisplay(data.display, nextDisplay)) { void closeOverlay(); return }
  if (state.interaction === 'passthrough') { void closeOverlay(); return }
  if (state.viewportBounds) content = state.viewportBounds
  layout()
}

function handleMessage(message) {
  if (!message || typeof message !== 'object') return
  if (message.type === 'preview') { handlePreview(message); return }
  if (message.type === 'paused-state') {
    paused = message.paused === true
    updatePauseButton()
    return
  }
  if (message.type === 'enest:surface-changed') { handleSurfaceChanged(message.state); return }
}

function handleToolbarClick(event) {
  const colorButton = event.target.closest?.('[data-color]')
  if (colorButton) {
    textColor = colorButton.dataset.color
    syncSwatch()
    if (draftText) { applyTextStyle(); growTextInput(); requestPaint() }
    return
  }
  const toolButton = event.target.closest?.('[data-tool]')
  if (toolButton) { chooseTool(toolButton.dataset.tool); return }
  const actionButton = event.target.closest?.('[data-act]')
  if (actionButton?.dataset.act === 'undo') { undo(); return }
  if (event.target.closest?.('#toggle-pause')) { togglePauseRequest(); return }
  if (event.target.closest?.('#stop-record')) { void requestStop(); return }
  if (event.target.closest?.('#done-annotate')) { void closeOverlay() }
}

/* ---------- 启动与事件 ---------- */
selection.addEventListener('pointerdown', begin)
selection.addEventListener('pointermove', move)
selection.addEventListener('pointerup', end)
selection.addEventListener('pointercancel', end)
tools.addEventListener('pointerdown', event => event.stopPropagation())
tools.addEventListener('click', handleToolbarClick)
textColors.addEventListener('pointerdown', event => { event.preventDefault(); event.stopPropagation() })
textInput.addEventListener('pointerdown', event => event.stopPropagation())
textInput.addEventListener('input', growTextInput)
textInput.addEventListener('blur', commitText)
textInput.addEventListener('keydown', event => {
  event.stopPropagation()
  if (event.isComposing) return
  if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); commitText() }
  else if (event.key === 'Escape') { event.preventDefault(); cancelTextInput() }
})

addEventListener('keydown', event => {
  if (!ready || closing || finished || event.target === textInput || event.isComposing) return
  if (event.key === 'Escape') { event.preventDefault(); void closeOverlay(); return }
  if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
    event.preventDefault(); undo(); return
  }
  if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); undo() }
})

addEventListener('resize', () => { if (ready) layout() })

async function failStartup(error) {
  if (finished) return
  finished = true
  document.body.dataset.finished = 'true'
  try { await api.post({ type: 'failed', message: String(error?.message || error || '录屏标注不可用') }) } catch { /* 宿主会回收窗口 */ }
  await api.close().catch(() => {})
}

try {
  context = await api.getContext()
  data = context?.data || {}
  if (!data.bounds || !context?.display) throw new Error('录屏标注缺少选区信息')
  display = { ...context.display, ...(data.display?.workArea ? { workArea: data.display.workArea } : {}) }
  content = context.viewportBounds || null
  marks = Array.isArray(data.marks) ? data.marks.slice(0, MARK_LIMIT).filter(item => item && typeof item === 'object' && TOOL_NAMES.has(item.type)) : []
  paused = data.paused === true
  tools.hidden = false
  syncTool()
  syncSwatch()
  updatePauseButton()
  layout()
  ready = true
  document.body.dataset.ready = 'true'
  for (const message of earlyMessages.splice(0)) handleMessage(message)
  await ownerAttached
  if (!finished) requestPreview()
} catch (error) {
  await failStartup(error)
}

addEventListener('pagehide', () => {
  finished = true
  cancelAnimationFrame(paintFrame)
  clearTimeout(noticeTimer)
  if (previewUrl) previewUrl = ''
}, { once: true })
