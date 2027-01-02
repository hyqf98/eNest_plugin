import { displayRectInViewport, projectRect, rasterSize, sameDisplay, toolbarPosition, viewportRectOnDisplay, visibleWorkArea } from './geometry.js'
import { pluginErrorMessage } from '../native-surfaces/plugin-error-message.js'

const api = window.enestAux
const ownerAttached = new Promise(resolve => {
  const detach = api.onMessage(message => {
    if (message?.type !== 'attached') return
    detach()
    resolve()
  })
})
const context = await api.getContext()
const data = context.data || {}
const display = { ...context.display, workArea: data.display?.workArea }
let content = context.viewportBounds
const mode = data.action
const imageSurface = mode === 'image'

const background = document.getElementById('background')
const selection = document.getElementById('selection')
const ink = document.getElementById('ink')
const textInput = document.getElementById('text-input')
const badge = document.getElementById('badge')
const tools = document.getElementById('tools')
const confirmTools = document.getElementById('tools-confirm')
const confirmLabel = document.getElementById('confirm-label')
const undoButton = tools.querySelector('[data-act="undo"]')
const textColors = document.getElementById('text-colors')
const toolTip = document.getElementById('tool-tip')
const hint = document.getElementById('hint')
const hintText = document.getElementById('hint-text')
const exitButton = document.getElementById('exit')

/* 这些区域内的按下属于覆盖层自身，不能当成重新框选。 */
const CONTROLS = '#tools, #tools-confirm, #text-input, #hint'
const MIN_SIZE = 5
/** 画一笔至少要有这么大，避免误点留下看不见的标注。 */
const MIN_MARK = 4
const INK_COLOR = '#f2483f'
const INK_WIDTH = 3
/** 马赛克块边长（选区内 CSS 像素）：8 太细、16 太糊，12 在两种缩放上都看得出块。 */
const MOSAIC_BLOCK = 12
const FRAME_INITIAL = 30 * 1024 * 1024
const CHUNK = 768 * 1024
const CHUNK_WINDOW_BYTES = 7 * 1024 * 1024

let objectUrl = ''
let lastChunkAt = 0
let incomingBytes = 0

/** 大图只传 PNG 字节；先核对文件头，再按偏移和总长度接收余下分片。 */
async function receivePng() {
  const png = data.png
  if (!(png instanceof ArrayBuffer) || data.bytes < 8 || data.bytes > 168 * 1024 * 1024
    || png.byteLength !== Math.min(data.bytes, FRAME_INITIAL)) {
    throw new Error('未收到完整的截图，请重新截图')
  }
  const header = new DataView(png)
  if (header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a) throw new Error('截图格式无效，请重新截图')
  const parts = [png]
  let received = png.byteLength
  if (received < data.bytes) {
    await ownerAttached
    await new Promise((resolve, reject) => {
      const detach = api.onMessage(message => {
        if (message?.type === 'frame-end') { detach(); resolve(); return }
        if (message?.type !== 'frame-chunk') return
        if (message.offset !== received || received >= data.bytes || !(message.data instanceof ArrayBuffer)
          || message.data.byteLength !== Math.min(CHUNK, data.bytes - received)) {
          detach()
          reject(new Error('截图底图传输中断，请重新截图'))
          return
        }
        const now = performance.now()
        if (now - lastChunkAt >= 1000) incomingBytes = 0
        lastChunkAt = now
        incomingBytes += message.data.byteLength
        received += message.data.byteLength
        parts.push(message.data)
      })
      api.post({ type: 'request-frame' }).catch(error => { detach(); reject(error) })
    })
  }
  if (received !== data.bytes) throw new Error('截图底图不完整，请重新截图')
  return new Blob(parts, { type: 'image/png' })
}

async function loadStill() {
  if (!Number.isSafeInteger(data.bytes)) throw new Error('截图长度无效，请重新截图')
  if (data.png) {
    objectUrl = URL.createObjectURL(await receivePng())
    background.src = objectUrl
  } else {
    if (data.bytes > FRAME_INITIAL || data.dataUrl?.length !== data.bytes || !data.dataUrl.startsWith('data:image/png;base64,')) {
      throw new Error('未收到完整的截图，请重新截图')
    }
    background.src = data.dataUrl
  }
  await background.decode()
  if (background.naturalWidth !== data.width || background.naturalHeight !== data.height) throw new Error('截图尺寸已变化，请重新截图')
  background.hidden = false
}

let rect = null
let gesture = null
let tool = 'select'
let draftArrow = null
let draftShape = null
let marks = []
let draftText = null
let ready = false
let handoff = false
let working = false
let frameBounds = null
let frameTimer = 0
let hintTimer = 0
/** 画布后备像素与选区 CSS 像素的比值：2 倍屏上标注要按设备像素画才不发虚。 */
let inkScale = 1

/* ---------- 候选窗口 ---------- */
/** 宿主枚举到的桌面窗口：坐标是「相对目标屏左上角的 DIP」，宽高已按可见性过滤，
 *  数组按叠放顺序从前到后排列（最上层在前）。只高亮鼠标位置最上层的那一扇；
 *  没有这个字段（selectRegion、录屏、长截图）时既不画候选框，也不做任何多余的事。 */
let candidateWindows = []
let hoverPoint = null
const candidateLayer = document.createElement('div')
candidateLayer.className = 'window-hints'
candidateLayer.hidden = true
document.body.append(candidateLayer)
let candidateNode = null
let hoveredCandidate = -1

/* ---------- 几何 ---------- */
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
const pointOf = event => ({ x: clamp(event.clientX, 0, innerWidth), y: clamp(event.clientY, 0, innerHeight) })
const insideRect = value => !!rect && value.x >= rect.x && value.x <= rect.x + rect.width && value.y >= rect.y && value.y <= rect.y + rect.height
const localOf = value => ({ x: value.x - rect.x, y: value.y - rect.y })
/** 两点围出的正矩形：拖拽方向任意，坐标一律落成左上角 + 宽高。 */
const spanOf = (from, to) => ({
  x: Math.min(from.x, to.x), y: Math.min(from.y, to.y),
  width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y)
})

const screenPixels = rasterSize(display)
const fullBounds = { x: 0, y: 0, ...screenPixels }
const viewport = () => ({ width: innerWidth, height: innerHeight })
const onScreen = bounds => displayRectInViewport(bounds, display, content, viewport())
const setBox = (element, box) => Object.assign(element.style, {
  left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`
})

/** 选区在页面 CSS 像素里的矩形换算成整屏设备像素（宿主校验与裁剪共用这套坐标）。 */
function pixelBounds() {
  if (!rect || !rect.width || !rect.height) return null
  return viewportRectOnDisplay(rect, display, content, viewport())
}

/** 8 个缩放手柄按坐标命中；手柄元素只做视觉提示，不单独接收指针。 */
function handleAt(pos) {
  if (!rect) return ''
  const zones = [
    ['nw', rect.x, rect.y], ['n', rect.x + rect.width / 2, rect.y], ['ne', rect.x + rect.width, rect.y],
    ['w', rect.x, rect.y + rect.height / 2], ['e', rect.x + rect.width, rect.y + rect.height / 2],
    ['sw', rect.x, rect.y + rect.height], ['s', rect.x + rect.width / 2, rect.y + rect.height], ['se', rect.x + rect.width, rect.y + rect.height]
  ]
  const hit = zones.find(([, x, y]) => Math.abs(pos.x - x) <= 7 && Math.abs(pos.y - y) <= 7)
  return hit ? hit[0] : ''
}

/** 窗口 DIP 矩形换成本页 CSS 矩形：pixelBounds 的逆运算。
 *  宿主给的是「相对目标屏左上角的 DIP」，内容区可能只占屏幕一部分（顶部栏、悬浮条），
 *  所以要先减去内容区在屏内的偏移，再按内容区尺寸等比放大。 */
function candidateRect(item) {
  return onScreen(projectRect(item, display, screenPixels, true))
}

/** 只画鼠标位置最上层那扇候选窗的绿色描边，中间不填色，底图不受影响。
 *  只在「还没框选出有效区域」且指针命中了某个候选窗时出现；
 *  按 MIN_SIZE 判断而不是按 rect 是否存在——按下瞬间的 0 尺寸 rect 不该把提示闪没。 */
function paintCandidates(visible = true) {
  const settled = !!rect && rect.width >= MIN_SIZE && rect.height >= MIN_SIZE
  const item = candidateWindows[hoveredCandidate]
  if (!visible || settled || !item || !imageSurface) { candidateLayer.hidden = true; return }
  if (!candidateNode) {
    candidateNode = document.createElement('div')
    candidateNode.className = 'window-hint is-hot'
    candidateLayer.append(candidateNode)
  }
  const box = candidateRect(item)
  setBox(candidateNode, box)
  candidateNode.title = item.name ? String(item.name).slice(0, 120) : ''
  candidateLayer.hidden = false
}

/** 指针位置命中的第一个候选窗：宿主按叠放顺序从前到后返回，第一个命中的就是最上层窗口。 */
function candidateAt(pos) {
  if (!candidateWindows.length || !imageSurface) return -1
  for (let index = 0; index < candidateWindows.length; index++) {
    const box = candidateRect(candidateWindows[index])
    if (pos.x < box.x || pos.x > box.x + box.width || pos.y < box.y || pos.y > box.y + box.height) continue
    return index
  }
  return -1
}

/** 点中候选窗：rect 直接落到那扇窗上，之后仍可拖动或拉伸。 */
function adoptCandidate(index) {
  const item = candidateWindows[index]
  if (!item) return
  rect = candidateRect(item)
  hoveredCandidate = -1
  if (draftText) commitText()
  draw()
}

/* ---------- 绘制 ---------- */
function currentView() {
  return { source: background, width: background.naturalWidth, height: background.naturalHeight }
}

function layoutInk() {
  if (!rect) return
  const ratio = clamp(devicePixelRatio || 1, 1, 2)
  const width = Math.max(1, Math.round(rect.width * ratio))
  const height = Math.max(1, Math.round(rect.height * ratio))
  if (ink.width !== width || ink.height !== height) { ink.width = width; ink.height = height }
  inkScale = width / Math.max(1, rect.width)
  paintInk()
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

/** 空心矩形 / 空心椭圆：和画笔同色同粗细，不需要填充。
 *  描边粗细单独存 strokeWidth：item.width 是形状宽度，两者同名会被覆盖。 */
function strokeOutline(ctx, item) {
  const stroke = Math.max(1, Number(item.strokeWidth) || INK_WIDTH)
  const inset = stroke / 2
  ctx.strokeStyle = INK_COLOR
  ctx.lineWidth = stroke
  ctx.lineJoin = 'round'
  const x = item.x + inset, y = item.y + inset
  const width = Math.max(0, item.width - stroke), height = Math.max(0, item.height - stroke)
  ctx.beginPath()
  if (item.type === 'rect') ctx.rect(x, y, width, height)
  else ctx.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2)
  ctx.stroke()
}

/* 像素化用的临时画布：缩到块数量级再放大回去，两次 drawImage 就是最省的马赛克。 */
const scratch = document.createElement('canvas')

/**
 * 马赛克：从底图对应区域取像素求平均色，再按块铺回来。
 * 采样坐标要走和裁剪同一套换算（先由 pixelBounds 求出选区在整屏设备像素里的位置，
 * 再按底图实际像素宽高缩放），否则底图和选区缩放不一致时马赛克会错位。
 */
function paintMosaic(ctx, item, view) {
  if (item.width < 1 || item.height < 1) return
  const block = Math.max(4, Math.round(item.block || MOSAIC_BLOCK))
  const bounds = rect ? pixelBounds() : null
  if (!bounds || !bounds.width || !bounds.height) return
  const crop = projectRect(bounds, screenPixels, view, true)
  const sx = crop.x + item.x * crop.width / rect.width
  const sy = crop.y + item.y * crop.height / rect.height
  const sw = item.width * crop.width / rect.width
  const sh = item.height * crop.height / rect.height
  const bw = Math.max(1, Math.round(item.width / block))
  const bh = Math.max(1, Math.round(item.height / block))
  scratch.width = bw
  scratch.height = bh
  const small = scratch.getContext('2d')
  if (!small) throw new Error('马赛克未能绘制，请重新标注')
  small.drawImage(view.source, sx, sy, sw, sh, 0, 0, bw, bh)
  ctx.save()
  // 关掉插值再放大，块才是硬边；save/restore 会把开关还原，不影响后面的文字抗锯齿。
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(scratch, 0, 0, bw, bh, item.x, item.y, item.width, item.height)
  ctx.restore()
}

function paintText(ctx, item) {
  const size = item.size
  ctx.font = `600 ${size}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`
  ctx.textBaseline = 'top'
  ctx.lineWidth = Math.max(2, size / 6)
  // 深色描边保证浅色桌面与浅色文字都读得清；颜色由标注自己的 color 决定。
  ctx.strokeStyle = 'rgba(0, 0, 0, .45)'
  ctx.fillStyle = item.color || INK_COLOR
  ctx.strokeText(item.text, item.x, item.y)
  ctx.fillText(item.text, item.x, item.y)
}

function paintMark(ctx, item, view) {
  if (item.type === 'arrow') strokeArrow(ctx, item.from, item.to, item.width)
  else if (item.type === 'pen') strokePen(ctx, item.points, item.width)
  else if (item.type === 'rect' || item.type === 'ellipse') strokeOutline(ctx, item)
  else if (item.type === 'mosaic') paintMosaic(ctx, item, view)
  else paintText(ctx, item)
}

/** 在选区画布上重画全部标注；正在拖的形状和箭头用同一套画法预览。 */
function paintInk() {
  const ctx = ink.getContext('2d')
  if (!ctx) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, ink.width, ink.height)
  ctx.setTransform(inkScale, 0, 0, inkScale, 0, 0)
  const view = currentView()
  for (const item of marks) if (item !== editingText) paintMark(ctx, item, view)
  if (draftShape) paintMark(ctx, { ...draftShape, ...spanOf(draftShape.from, draftShape.to) }, view)
  if (draftArrow) strokeArrow(ctx, draftArrow.from, draftArrow.to, draftArrow.width)
  undoButton.disabled = marks.length === 0
}

function draw() {
  if (frameBounds) { setBox(selection, onScreen(frameBounds)); return }
  const active = !!rect && rect.width >= 1 && rect.height >= 1
  selection.style.display = active ? 'block' : 'none'
  badge.hidden = !active
  tools.hidden = !active || !imageSurface || !!gesture
  confirmTools.hidden = !active || imageSurface || !!gesture
  hint.classList.toggle('is-hidden', active)
  exitButton.hidden = active
  // 一开始拖拽就收起候选框，避免虚线框和选框叠在一起看不清边界。
  paintCandidates(!gesture)
  if (!active) return
  setBox(selection, rect)
  if (imageSurface && !gesture) layoutInk()
  const bounds = pixelBounds()
  if (bounds) badge.textContent = `${bounds.width} × ${bounds.height}`
  placeBadge()
  if (!gesture) placeBar()
}

/** 尺寸胶囊贴在选区左上角外侧；上方没空间时落到选区内侧，始终留在视口里。 */
function placeBadge() {
  const area = visibleWorkArea(display, content, viewport())
  const width = badge.offsetWidth, height = badge.offsetHeight
  badge.style.left = `${clamp(rect.x, area.x + 6, area.x + area.width - width - 6)}px`
  const above = rect.y - height - 6
  badge.style.top = `${clamp(above >= area.y + 6 ? above : rect.y + 6, area.y + 6, area.y + area.height - height - 6)}px`
}

/** 工具栏优先放选区下沿，放不下再放上沿，最后钳进视口。 */
function placeBar() {
  const element = imageSurface ? tools : confirmTools
  if (!rect || element.hidden) return
  const area = visibleWorkArea(display, content, viewport())
  element.style.maxWidth = `${Math.max(0, area.width - 16)}px`
  const position = toolbarPosition(rect, { width: element.offsetWidth, height: element.offsetHeight }, area)
  element.style.left = `${position.x}px`
  element.style.top = `${position.y}px`
}

/* ---------- 指针交互 ---------- */
function begin(event) {
  if (!ready || handoff || working || event.button !== 0) return
  if (event.target.closest?.(CONTROLS)) return
  const pos = pointOf(event)
  if (draftText) commitText()
  if (tool !== 'select' && insideRect(pos)) {
    const local = localOf(pos)
    if (tool === 'text') {
      // 点到已有文字就编辑它，点到空白处新建；双击缩放交给 move() 里的缩放判定。
      const existing = textAt(local)
      if (existing) { openTextInput({ x: existing.x, y: existing.y }, existing); event.preventDefault(); return }
      openTextInput(local)
      event.preventDefault()
      return
    }
    if (tool === 'arrow') {
      draftArrow = { from: local, to: local, width: INK_WIDTH }
      gesture = { kind: 'arrow' }
    } else if (tool === 'rect' || tool === 'ellipse' || tool === 'mosaic') {
      draftShape = { type: tool, from: local, to: local }
      gesture = { kind: 'shape' }
    } else gesture = { kind: 'pen', points: [local], width: 4 }
    document.body.setPointerCapture?.(event.pointerId)
    event.preventDefault()
    return
  }
  const handle = handleAt(pos)
  // 选择工具下点中文字：按住拖动改字号（上下拖），松手后双击可改文字内容。
  if (tool === 'select' && insideRect(pos)) {
    const hit = textAt(localOf(pos))
    if (hit) {
      gesture = { kind: 'textScale', item: hit, start: pos, size: hit.size }
      document.body.setPointerCapture?.(event.pointerId)
      event.preventDefault()
      return
    }
  }
  if (marks.length) {
    if (handle || !insideRect(pos)) showHint('要重新框选，请先撤销标注')
    return
  }
  if (rect && insideRect(pos) && !handle) gesture = { kind: 'move', origin: { ...rect }, start: pos }
  else {
    // 还没有选区时，点在候选窗里先记下来：松手没拖动才吸附，拖动则当普通框选。
    const candidate = !rect ? candidateAt(pos) : -1
    gesture = { kind: 'new', handle, origin: rect ? { ...rect } : null, start: pos, candidate }
    if (!handle) {
      rect = { x: pos.x, y: pos.y, width: 0, height: 0 }
    }
  }
  document.body.setPointerCapture?.(event.pointerId)
  draw()
  event.preventDefault()
}

function move(event) {
  if (!ready || handoff || working) return
  if (!gesture) {
    // 没有拖拽时只做悬停高亮：鼠标压在哪扇候选窗上，就把那扇窗描边点亮。
    if (!imageSurface) return
    hoverPoint = pointOf(event)
    if (!candidateWindows.length) return
    const next = candidateAt(hoverPoint)
    if (next !== hoveredCandidate) { hoveredCandidate = next; paintCandidates() }
    return
  }
  const pos = pointOf(event)
  if (gesture.kind === 'arrow') { draftArrow = { ...draftArrow, to: localOf(pos) }; paintInk(); return }
  if (gesture.kind === 'shape') { draftShape = { ...draftShape, to: localOf(pos) }; paintInk(); return }
  if (gesture.kind === 'pen') {
    gesture.points.push(localOf(pos))
    // 只补画新增的一段：整屏重画每一帧在 2 倍屏上会明显掉帧。
    const ctx = ink.getContext('2d')
    if (ctx) { ctx.setTransform(inkScale, 0, 0, inkScale, 0, 0); strokePen(ctx, gesture.points.slice(-2), gesture.width) }
    return
  }
  // 文字缩放：向上拖变大、向下拖变小，范围 10–120px。
  if (gesture.kind === 'textScale') {
    const delta = gesture.start.y - pos.y
    gesture.item.size = clamp(Math.round(gesture.size + delta * 0.25), 10, 120)
    paintInk()
    return
  }
  if (gesture.kind === 'new' && !gesture.handle) {
    rect = spanOf(gesture.start, pos)
  } else if (gesture.kind === 'move') {
    rect = {
      ...gesture.origin,
      x: gesture.origin.width >= innerWidth ? gesture.origin.x : clamp(gesture.origin.x + pos.x - gesture.start.x, 0, innerWidth - gesture.origin.width),
      y: gesture.origin.height >= innerHeight ? gesture.origin.y : clamp(gesture.origin.y + pos.y - gesture.start.y, 0, innerHeight - gesture.origin.height)
    }
  } else if (gesture.origin) {
    let left = gesture.origin.x, top = gesture.origin.y
    let right = gesture.origin.x + gesture.origin.width, bottom = gesture.origin.y + gesture.origin.height
    if (gesture.handle.includes('w')) left = clamp(pos.x, 0, right - MIN_SIZE)
    if (gesture.handle.includes('e')) right = clamp(pos.x, left + MIN_SIZE, innerWidth)
    if (gesture.handle.includes('n')) top = clamp(pos.y, 0, bottom - MIN_SIZE)
    if (gesture.handle.includes('s')) bottom = clamp(pos.y, top + MIN_SIZE, innerHeight)
    rect = { x: left, y: top, width: right - left, height: bottom - top }
  }
  draw()
}

function end(event) {
  if (!gesture) return
  try { document.body.releasePointerCapture?.(event.pointerId) } catch { /* 已释放 */ }
  const current = gesture
  gesture = null
  if (current.kind === 'arrow') {
    if (draftArrow && Math.hypot(draftArrow.to.x - draftArrow.from.x, draftArrow.to.y - draftArrow.from.y) >= MIN_MARK) {
      marks.push({ type: 'arrow', ...draftArrow })
    }
    draftArrow = null
    paintInk()
    return
  }
  if (current.kind === 'shape') {
    const draft = draftShape
    draftShape = null
    const area = draft ? spanOf(draft.from, draft.to) : null
    if (draft && area && area.width >= MIN_MARK && area.height >= MIN_MARK) {
      // 形状宽高已经在 area 里；描边粗细用 strokeWidth，不能再用 width 覆盖形状宽度。
      marks.push(draft.type === 'mosaic'
        ? { type: 'mosaic', ...area, block: MOSAIC_BLOCK }
        : { type: draft.type, ...area, strokeWidth: INK_WIDTH })
    }
    paintInk()
    return
  }
  if (current.kind === 'pen') {
    if (current.points.length > 1) marks.push({ type: 'pen', points: current.points, width: current.width })
    paintInk()
    return
  }
  if (current.kind === 'textScale') { paintInk(); return }
  // 点在候选窗上几乎没移动（MIN_SIZE 以内）就当「选中这扇窗」，而不是画了一个 1px 的框。
  if (Number.isInteger(current.candidate) && current.candidate >= 0
    && (!rect || rect.width < MIN_SIZE || rect.height < MIN_SIZE)) {
    adoptCandidate(current.candidate)
    return
  }
  if (rect && (rect.width < MIN_SIZE || rect.height < MIN_SIZE)) rect = null
  draw()
}

/* ---------- 文字标注 ---------- */
/** 当前文字颜色：工具栏色板选中的值，新文字与正在编辑的文字都用它。 */
let textColor = INK_COLOR
let textSize = 16
/** 正在编辑的文字：draft 存位置与初始值，editingId 指向要改的已有标注（null 表示新建）。 */
let editingText = null

function applyTextStyle() {
  textInput.style.color = textColor
  textInput.style.fontSize = `${textSize}px`
  textInput.style.lineHeight = '1.35'
}

function openTextInput(local, existing = null) {
  editingText = existing
  draftText = { x: local.x, y: local.y }
  textInput.hidden = false
  textInput.textContent = existing ? existing.text : ''
  textInput.style.left = `${clamp(local.x, 0, Math.max(0, rect.width - 8))}px`
  textInput.style.top = `${clamp(local.y, 0, Math.max(0, rect.height - 8))}px`
  if (existing) { textSize = existing.size; textColor = existing.color || INK_COLOR }
  syncSwatch()
  paintInk()
  applyTextStyle()
  growTextInput()
  textInput.focus()
  // 光标落到末尾，改已有文字时可以直接接着敲。
  const range = document.createRange()
  range.selectNodeContents(textInput)
  range.collapse(false)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

/** 输入框宽度跟着文字走：用 canvas 量真实排版宽度，避免 pre-wrap 下 scrollWidth 折行后量不准。
 *  右侧留一点余量给光标；超出选区剩余宽度才折行。 */
function growTextInput() {
  if (!draftText || !rect) return
  const value = textInput.textContent || ''
  const measure = ink.getContext('2d')
  let textWidth = 0
  if (measure) {
    measure.font = `600 ${textSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`
    textWidth = measure.measureText(value || ' ').width
  }
  const available = Math.max(40, rect.width - draftText.x - 4)
  textInput.style.width = `${Math.min(available, Math.max(24, Math.ceil(textWidth) + 6))}px`
  textInput.style.height = 'auto'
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
    // 清空已有文字等于删除它。
    if (editing) { marks = marks.filter(item => item !== editing); paintInk() }
    return
  }
  if (editing) {
    editing.text = value.slice(0, 200)
    editing.size = textSize
    editing.color = textColor
  } else {
    marks.push({ type: 'text', x: draft.x, y: draft.y, text: value.slice(0, 200), size: textSize, color: textColor })
  }
  paintInk()
}

/** 双击文字进入编辑：命中检测按文字包围盒判断，取最上面（最后画的）一条。 */
function textAt(local) {
  const ctx = ink.getContext('2d')
  if (!ctx) return null
  for (let index = marks.length - 1; index >= 0; index--) {
    const item = marks[index]
    if (item.type !== 'text') continue
    const size = item.size
    ctx.font = `600 ${size}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`
    const width = ctx.measureText(item.text).width
    const height = size * 1.35
    if (local.x >= item.x - 4 && local.x <= item.x + width + 4 && local.y >= item.y - 2 && local.y <= item.y + height) return item
  }
  return null
}

/* ---------- 撤销 ---------- */
/** 撤销只回退标注，不动选区：选区是用户框出来的，撤销键只该管自己画的笔画。 */
function undoMark() {
  if (draftShape || draftArrow) { draftShape = null; draftArrow = null; paintInk(); return }
  if (!marks.length) return
  marks.pop()
  paintInk()
}

/* ---------- 裁剪与回传 ---------- */
/** 把选区内的标注按裁剪比例画进结果画布；标注坐标是选区内的 CSS 像素。 */
function paintMarks(ctx, bounds, view) {
  if (!marks.length || !rect || !rect.width) return
  ctx.save()
  ctx.scale(bounds.width / rect.width, bounds.height / rect.height)
  for (const item of marks) paintMark(ctx, item, view)
  ctx.restore()
}

function cropFromStill(bounds, layer) {
  const view = currentView()
  const crop = projectRect(bounds, screenPixels, view, true)
  if (!crop.width || !crop.height) throw new Error('选区过小，请扩大范围')
  const canvas = document.createElement('canvas')
  canvas.width = crop.width
  canvas.height = crop.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法合成标注，请重试')
  try {
    if (!layer) ctx.drawImage(background, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height)
    paintMarks(ctx, crop, view)
    const dataUrl = canvas.toDataURL('image/png')
    if (!dataUrl.startsWith('data:image/png;base64,')) throw new Error('图片编码失败，请重试')
    return { dataUrl, width: crop.width, height: crop.height }
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

/** 单条消息上限 1 MB、秒级流量 8 MB：dataUrl 分块并按墙钟限速发送，宿主端拼接。 */
async function postConfirm(bounds, action) {
  if (!marks.length && bounds.width === screenPixels.width && bounds.height === screenPixels.height) {
    await api.post({ type: 'confirm-original', bounds, action })
    return
  }
  const crop = projectRect(bounds, screenPixels, currentView(), true)
  const layer = crop.width * crop.height > 1_200_000
  if (layer && !marks.length) {
    await api.post({ type: 'confirm-crop', bounds, action })
    return
  }
  const { dataUrl, width, height } = cropFromStill(bounds, layer)
  const pieces = Math.ceil(dataUrl.length / CHUNK)
  await api.post({ type: 'confirm-frame', bounds, width, height, layer, action, pieces, bytes: dataUrl.length })
  // 双向消息共用宿主配额。底图末批发完即可显示，只在用户马上回传大图时计入上一批流量。
  let sent = performance.now() - lastChunkAt < 1000 ? incomingBytes : 0
  for (let index = 0; index < pieces; index++) {
    const part = dataUrl.slice(index * CHUNK, (index + 1) * CHUNK)
    if (sent + part.length > CHUNK_WINDOW_BYTES) {
      showHint(`正在保存 ${Math.floor(index * 100 / pieces)}%`)
      await new Promise(resolve => setTimeout(resolve, 1050))
      sent = 0
    }
    if (handoff) return
    await api.post({ type: 'confirm-frame-chunk', index, data: part })
    sent += part.length
  }
}

function showFrame(bounds) {
  frameBounds = bounds
  document.body.dataset.frame = 'true'
  hint.classList.add('is-hidden')
  confirmTools.hidden = true
  badge.hidden = true
  setBox(selection, onScreen(bounds))
}

async function confirmMode() {
  if (!ready || imageSurface || handoff || !rect || gesture || working) return
  const bounds = pixelBounds()
  if (!bounds || bounds.width < MIN_SIZE || bounds.height < MIN_SIZE) return
  handoff = true
  showFrame(bounds)
  frameTimer = setTimeout(() => { void api.close().catch(() => {}) }, 4000)
  try {
    await api.post({ type: 'confirm', action: mode, bounds })
  } catch {
    clearTimeout(frameTimer)
    handoff = false
    frameBounds = null
    delete document.body.dataset.frame
    draw()
    showHint('未能开始采集，请重新确认')
  }
}

async function confirmImage(action) {
  if (!ready || !imageSurface || handoff || gesture) return
  if (action === 'close') { await leave(); return }
  if (working) return
  if (action === 'undo') { undoMark(); return }
  if (!rect) return
  if (draftText) commitText()
  if (draftArrow || draftShape) { draftArrow = null; draftShape = null; paintInk() }
  const bounds = pixelBounds()
  if (!bounds || bounds.width < MIN_SIZE || bounds.height < MIN_SIZE) return
  working = true
  try {
    await postConfirm(bounds, action)
    handoff = true
  } catch (error) {
    working = false
    showHint(pluginErrorMessage(error, '截图传输中断，请重新保存。'))
  }
}

function showHint(text) {
  clearTimeout(hintTimer)
  hintText.textContent = text
  hint.classList.remove('is-hidden')
  hintTimer = setTimeout(() => hint.classList.toggle('is-hidden', !!rect), 1800)
}

async function leave() {
  if (handoff) return
  handoff = true
  document.body.dataset.finished = 'true'
  try { await api.post({ type: 'cancel' }) } catch {} finally { await api.close().catch(() => {}) }
}

/* ---------- 工具栏 ---------- */
function syncTool() {
  for (const button of tools.querySelectorAll('[data-tool]')) button.setAttribute('aria-pressed', String(button.dataset.tool === tool))
  document.body.dataset.tool = tool
  // 色板只在文字工具下出现，其他工具时不占工具栏宽度。
  if (textColors) textColors.hidden = tool !== 'text'
  placeBar()
}

function chooseTool(next) {
  if (working || handoff) return
  if (draftText) commitText()
  tool = tool === next ? 'select' : next
  if (draftArrow || draftShape) { draftArrow = null; draftShape = null; paintInk() }
  syncTool()
}

function configure() {
  syncTool()
  if (imageSurface) {
    if (data.full === true) rect = onScreen(fullBounds)
    undoButton.disabled = marks.length === 0
    hintText.textContent = '拖动框选，松手后可标注'
    return
  }
  const label = mode === 'record' ? '录屏' : '长截图'
  confirmLabel.textContent = `开始${label}`
  hintText.textContent = mode === 'record' ? `拖动选择录屏范围 · ${data.withAudio ? '含系统声音' : '无声录制'}` : '拖动选择长截图范围'
}

/* ---------- 启动 ---------- */
async function prepareRegion() {
  try {
    if (!data.display || !sameDisplay(data.display, display)) throw new Error('显示器已变化，请重新选择')
    // 窗口还在等待宿主装好消息监听时就开始解码，回执仍须等监听就绪。
    await Promise.all([ownerAttached, imageSurface && loadStill()])
    if (imageSurface) setBox(background, onScreen(fullBounds))
    if (handoff) return
    configure()
    draw()
    ready = true
    document.body.dataset.ready = 'true'
    await api.post({ type: 'ready' })
  } catch (error) {
    handoff = true
    await ownerAttached
    try { await api.post({ type: 'failed', message: error.message || '选区不可用' }) } catch { /* owner 可能已关闭 */ }
    await api.close().catch(() => {})
  }
}
void prepareRegion()

/* ---------- 事件 ---------- */
addEventListener('pointerdown', begin)
addEventListener('pointermove', move)
addEventListener('pointerup', end)
addEventListener('pointercancel', end)
function layoutSurface() {
  if (!ready || handoff && !frameBounds) return
  if (imageSurface) setBox(background, onScreen(fullBounds))
  draw()
}
addEventListener('resize', layoutSurface)
addEventListener('dblclick', event => {
  if (handoff || working || event.target.closest?.(CONTROLS) || !insideRect({ x: event.clientX, y: event.clientY })) return
  // 双击落在文字上：进入改字，而不是确认整张图。
  if (tool === 'select') {
    const hit = textAt(localOf(pointOf(event)))
    if (hit) { openTextInput({ x: hit.x, y: hit.y }, hit); event.preventDefault(); return }
  }
  if (tool !== 'select') return
  if (imageSurface) void confirmImage('confirm')
  else void confirmMode()
})
addEventListener('keydown', event => {
  if (!ready || handoff || draftText || event.isComposing) return
  if (event.key === 'Escape') { event.preventDefault(); void leave() }
  else if (working || gesture) return
  else if (event.key === 'Enter') {
    event.preventDefault()
    if (imageSurface) void confirmImage('confirm')
    else void confirmMode()
  } else if (event.key === 'Delete' || event.key === 'Backspace') {
    // 先清标注，标注清空后再按一次才清选区。
    if (marks.length) { marks = []; paintInk(); return }
    rect = null
    draw()
  } else if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    undoMark()
  }
})

for (const button of tools.querySelectorAll('[data-act]')) button.addEventListener('click', () => { void confirmImage(button.dataset.act) })
for (const button of tools.querySelectorAll('[data-tool]')) button.addEventListener('click', () => chooseTool(button.dataset.tool))
document.getElementById('confirm').addEventListener('click', () => { void confirmMode() })
document.getElementById('cancel').addEventListener('click', event => { event.stopPropagation(); void leave() })
exitButton.addEventListener('click', () => { void leave() })

/* ---------- 文字颜色 ---------- */
function syncSwatch() {
  for (const button of textColors.querySelectorAll('[data-color]')) {
    button.setAttribute('aria-pressed', String(button.dataset.color.toLowerCase() === textColor.toLowerCase()))
  }
}
textColors.addEventListener('pointerdown', event => { event.preventDefault(); event.stopPropagation() })
textColors.addEventListener('click', event => {
  if (working || handoff) return
  const button = event.target.closest?.('[data-color]')
  if (!button) return
  event.stopPropagation()
  textColor = button.dataset.color
  syncSwatch()
  // 正在编辑的文字即时换色。
  if (draftText) { applyTextStyle(); growTextInput() }
})
syncSwatch()

/* ---------- 工具名提示 ---------- */
let tipTimer = 0
function hideTip() { clearTimeout(tipTimer); toolTip.hidden = true }
/** 悬停 260ms 就出名字；提示挂在 body 上并置于工具栏之上，不会被选区外的压暗遮罩盖住。 */
function bindTip(element) {
  const name = element.dataset.name
  if (!name) return
  element.addEventListener('pointerenter', () => {
    clearTimeout(tipTimer)
    tipTimer = setTimeout(() => {
      if (!element.isConnected) return
      const box = element.getBoundingClientRect()
      toolTip.textContent = name
      toolTip.hidden = false
      // 先显示再量宽度，才能正确钳进视口。
      const width = toolTip.offsetWidth, height = toolTip.offsetHeight
      const left = clamp(box.x + box.width / 2 - width / 2, 6, Math.max(6, innerWidth - width - 6))
      const above = box.y - height - 8
      toolTip.style.left = `${left}px`
      toolTip.style.top = `${above >= 6 ? above : box.bottom + 8}px`
    }, 260)
  })
  element.addEventListener('pointerleave', hideTip)
  element.addEventListener('pointerdown', hideTip)
}
for (const element of tools.querySelectorAll('[data-name]')) bindTip(element)

textInput.addEventListener('pointerdown', event => event.stopPropagation())
textInput.addEventListener('input', growTextInput)
textInput.addEventListener('keydown', event => {
  event.stopPropagation()
  if (event.isComposing) return
  if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); commitText() }
  else if (event.key === 'Escape') {
    event.preventDefault()
    draftText = null
    editingText = null
    textInput.hidden = true
    textInput.textContent = ''
    paintInk()
  }
})
textInput.addEventListener('blur', commitText)
for (const element of [tools, confirmTools]) element.addEventListener('pointerdown', event => event.stopPropagation())

api.onMessage(message => {
  if (!message || typeof message !== 'object') return
  if (message.type === 'windows' && imageSurface && !handoff && Array.isArray(message.windows)) {
    candidateWindows = message.windows.filter(item => item && ['x', 'y', 'width', 'height'].every(key => Number.isFinite(item[key]))
      && item.width >= 2 && item.height >= 2)
    // 晚到的吸附列表只更新悬停提示，保留用户已经按下或拖动出的选区。
    if (hoverPoint && !gesture && !rect) {
      hoveredCandidate = candidateAt(hoverPoint)
      paintCandidates()
    }
    return
  }
  if (message.type === 'pinning' && imageSurface && rect) {
    const box = onScreen(fullBounds)
    const top = rect.y - box.y, left = rect.x - box.x
    background.style.clipPath = `inset(${top}px ${box.width - left - rect.width}px ${box.height - top - rect.height}px ${left}px)`
    document.body.dataset.pinning = 'true'
    return
  }
  if (message.type === 'frame' && frameBounds) {
    clearTimeout(frameTimer)
    showFrame(message.bounds)
    return
  }
  if (message.type === 'state' && frameBounds) {
    document.body.dataset.recording = String(message.recording === true)
    return
  }
  if (message.type === 'enest:surface-changed') {
    const next = message.state?.display
    if (next && !sameDisplay(display, next)) {
      if (handoff) void api.close().catch(() => {})
      else void leave()
      return
    }
    if (!frameBounds && message.state?.interaction === 'passthrough') { void leave(); return }
    content = message.state?.viewportBounds ?? content
    layoutSurface()
  }
})

addEventListener('pagehide', () => {
  handoff = true
  clearTimeout(hintTimer)
  clearTimeout(frameTimer)
  background.removeAttribute('src')
  if (objectUrl) URL.revokeObjectURL(objectUrl)
}, { once: true })
