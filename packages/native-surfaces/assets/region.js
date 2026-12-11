/* 选区覆盖层：框选、标注与截图回传。
 * 同一份文件有两处拷贝：@enest/native-surfaces 的 assets/ 是共享包源，屏幕助手插件的
 * public/assets/vendor/screen-assistant/ 由壳构建时复制。两边必须逐字一致，
 * 所以这里不导入同目录的其它模块，几何换算与底图转换都内联在本文件。 */
const api = window.enestAux
const context = await api.getContext()
const data = context.data || {}
/**
 * 屏幕助手先 open 再发 attached，用它确认主页面已装好处理器后再报 ready；
 * 共享包的 selectRegion 不发这条消息、也不需要 ready 握手，所以只在带 action 时等，
 * 并留一个超时兜底，避免任何一侧漏发时选区停在空白页。
 */
const ownerAttached = new Promise(resolve => {
  if (!data.action) { resolve(); return }
  const timer = setTimeout(done, 3000)
  function done () {
    clearTimeout(timer)
    detach()
    resolve()
  }
  const detach = api.onMessage(message => { if (message?.type === 'attached') done() })
})
// 目标屏与内容区都以宿主返回的为准；data.display 只是调用方透传的副本，不能当坐标来源。
const display = context.display
let content = context.viewportBounds
const mode = data.action === 'longshot' || data.action === 'record' ? data.action : 'image'
// 只有调用方显式声明了动作才用「微信式」工具栏；共享包的 selectRegion 只要一块矩形，
// 保持原来「确认 / 取消」两步，不多给保存、钉图、标注这些它不处理的动作。
const explicitAction = data.action === 'image' || data.action === 'longshot' || data.action === 'record'
const imageSurface = explicitAction && mode === 'image'
const withAudio = mode === 'record' && data.withAudio === true

const background = document.getElementById('background')
const selection = document.getElementById('selection')
const liveBox = document.getElementById('selection-live')
const live = document.getElementById('live')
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

/* 这些区域内的按下属于覆盖层自身，不能当成重新框选。 */
const CONTROLS = '#tools, #tools-confirm, #text-input'
const MIN_SIZE = 5
/** 8 个手柄对应的缩放光标：让用户一眼看出这里可以拉。 */
const HANDLE_CURSOR = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' }
/** 画一笔至少要有这么大，避免误点留下看不见的标注。 */
const MIN_MARK = 4
const INK_COLOR = '#f2483f'
const INK_WIDTH = 3
/** 马赛克块边长（选区内 CSS 像素）：8 太细、16 太糊，12 在两种缩放上都看得出块。 */
const MOSAIC_BLOCK = 12
const CHUNK = 768 * 1024
const CHUNK_WINDOW_BYTES = 7 * 1024 * 1024

/** 底图 dataURL 转本地 Blob URL：不在 DOM 里长期留一份长 base64。 */
async function surfaceUrl(value) {
  const source = String(value || '')
  if (source.length > 32 * 1024 * 1024 || !/^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(source)) throw new Error('选区底图不可用')
  return URL.createObjectURL(await (await fetch(source)).blob())
}

/** 底图既是最初的画面，也是没有实时流时的裁剪来源。
 *  插件侧不开实时流时压根不传底图，此时隐藏元素，避免空 img 出现在覆盖层里。 */
let objectUrl = ''
let stillReady = false
if (data.dataUrl) {
  try {
    objectUrl = await surfaceUrl(data.dataUrl)
    background.src = objectUrl
    await background.decode()
    stillReady = true
  } catch { stillReady = false }
}
background.hidden = !stillReady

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
let stream = null
let frames = false
let settling = 0
let hintTimer = 0
/** 画布后备像素与选区 CSS 像素的比值：2 倍屏上标注要按设备像素画才不发虚。 */
let inkScale = 1

/* ---------- 候选窗口 ---------- */
/** 宿主枚举到的桌面窗口：坐标是「相对目标屏左上角的 DIP」，宽高已按可见性过滤。
 *  没有这个字段（selectRegion、录屏、长截图）时既不画候选框，也不做任何多余的事。 */
const candidateWindows = Array.isArray(data.windows)
  ? data.windows.filter(item => item && ['x', 'y', 'width', 'height'].every(key => Number.isFinite(item[key]))
    && item.width >= 2 && item.height >= 2)
  : []
const candidateLayer = document.createElement('div')
candidateLayer.className = 'window-hints'
candidateLayer.hidden = true
document.body.append(candidateLayer)
let candidateBoxes = []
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

/** 选区坐标的参考系：优先用调用方给的实际画面像素（共享包会传 data.width/height），
 *  没有时按目标屏 DIP × 缩放换算。两者都是「整屏设备像素」。 */
const screenPixels = Number(data.width) > 0 && Number(data.height) > 0
  ? { width: Math.round(Number(data.width)), height: Math.round(Number(data.height)) }
  : display
    ? { width: Math.max(1, Math.round(display.width * display.scaleFactor)), height: Math.max(1, Math.round(display.height * display.scaleFactor)) }
    : { width: innerWidth, height: innerHeight }

/** 选区在页面 CSS 像素里的矩形换算成整屏设备像素（宿主校验与裁剪共用这套坐标）。 */
function pixelBounds() {
  if (!rect || !rect.width || !rect.height) return null
  // viewportBounds 是实际内容区在桌面上的 DIP 矩形；缺省时内容区就是整屏。
  const area = content || display
  if (!area || !display) return null
  // 先换到显示器内的 DIP，再按「画面像素 / 显示器 DIP」换算：系统给的画面可能比整屏小。
  const scaleX = screenPixels.width / Math.max(1, display.width)
  const scaleY = screenPixels.height / Math.max(1, display.height)
  const dipX = area.x + rect.x * (area.width / innerWidth) - display.x
  const dipY = area.y + rect.y * (area.height / innerHeight) - display.y
  const x = clamp(Math.round(dipX * scaleX), 0, screenPixels.width - 1)
  const y = clamp(Math.round(dipY * scaleY), 0, screenPixels.height - 1)
  return {
    x, y,
    width: clamp(Math.round(rect.width * (area.width / innerWidth) * scaleX), 1, screenPixels.width - x),
    height: clamp(Math.round(rect.height * (area.height / innerHeight) * scaleY), 1, screenPixels.height - y)
  }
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
  const screen = display || { x: 0, y: 0, width: innerWidth, height: innerHeight, scaleFactor: 1 }
  const area = content || screen
  // DIP → 屏内 DIP 偏移 → 内容区 CSS 像素。
  const left = item.x + screen.x - area.x
  const top = item.y + screen.y - area.y
  return {
    x: clamp(left * innerWidth / Math.max(1, area.width), 0, innerWidth),
    y: clamp(top * innerHeight / Math.max(1, area.height), 0, innerHeight),
    width: clamp(item.width * innerWidth / Math.max(1, area.width), 1, innerWidth),
    height: clamp(item.height * innerHeight / Math.max(1, area.height), 1, innerHeight)
  }
}

/** 候选框只画描边：虚线浅色 + 悬停变绿加粗，中间不填色，底图一点不受影响。
 *  只在「还没框选出有效区域」时出现：一旦有了真实选区，虚线框就和选框抢注意力，直接收起。
 *  按 MIN_SIZE 判断而不是按 rect 是否存在——按下瞬间的 0 尺寸 rect 不该把提示闪没。 */
function paintCandidates(visible = true) {
  const settled = !!rect && rect.width >= MIN_SIZE && rect.height >= MIN_SIZE
  if (!visible || settled || !candidateWindows.length || !imageSurface) { candidateLayer.hidden = true; return }
  if (candidateBoxes.length !== candidateWindows.length) {
    candidateLayer.replaceChildren()
    candidateBoxes = candidateWindows.map((item, index) => {
      const node = document.createElement('div')
      node.className = 'window-hint'
      node.dataset.index = String(index)
      if (item.name) node.title = String(item.name).slice(0, 120)
      candidateLayer.append(node)
      return node
    })
  }
  candidateLayer.hidden = false
  candidateWindows.forEach((item, index) => {
    const box = candidateRect(item)
    const node = candidateBoxes[index]
    if (!node) return
    Object.assign(node.style, {
      left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`
    })
    node.classList.toggle('is-hot', index === hoveredCandidate)
  })
}

/** 指针落在哪个候选窗里：面积最小的优先，避免被父窗口整块盖住选不到里面的小窗。 */
function candidateAt(pos) {
  if (!candidateWindows.length || !imageSurface) return -1
  let best = -1, area = Infinity
  for (let index = 0; index < candidateWindows.length; index++) {
    const box = candidateRect(candidateWindows[index])
    if (pos.x < box.x || pos.x > box.x + box.width || pos.y < box.y || pos.y > box.y + box.height) continue
    const size = box.width * box.height
    if (size < area) { area = size; best = index }
  }
  return best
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

/* ---------- 实时取帧 ---------- */
/** 真实手势里拉起整屏实时流：getDisplayMedia 只认 genuine gesture，宿主已限定本屏 source。 */
async function startLive() {
  if (stream || frames || !context.capture) return
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { width: { max: 4096 }, height: { max: 4096 }, frameRate: { max: 30 } }, audio: false })
    for (const track of stream.getTracks()) track.addEventListener('ended', stopLive, { once: true })
    live.srcObject = stream
    await live.play()
    await new Promise(resolve => { if (live.readyState >= 2 && live.videoWidth) return resolve(); live.addEventListener('loadeddata', resolve, { once: true }); setTimeout(resolve, 800) })
    if (!live.videoWidth || handoff) { stopLive(); return }
    frames = true
    draw()
  } catch { stopLive() }
}

function stopLive() {
  frames = false
  liveBox.hidden = true
  if (stream) { stream.getTracks().forEach(track => track.stop()); stream = null }
  live.srcObject = null
}

/* ---------- 绘制 ---------- */
/** 画标注时的底图来源：有实时帧用视频，没有就用静态底图；两者都没有时马赛克只能画半透明块。 */
function currentView() {
  if (frames && live.videoWidth > 0) return { source: live, width: live.videoWidth, height: live.videoHeight }
  if (stillReady && background.naturalWidth > 0) return { source: background, width: background.naturalWidth, height: background.naturalHeight }
  return null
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
  if (!view || !rect || !bounds || !bounds.width || !bounds.height) {
    // 没有底图（宿主未传静态画面）时只留半透明底，至少让用户看见框选区域。
    ctx.fillStyle = 'rgb(0 0 0 / .18)'
    ctx.fillRect(item.x, item.y, item.width, item.height)
    return
  }
  // 选区内的 CSS 像素 → 整屏设备像素 → 底图像素。
  const sx = (bounds.x + item.x * bounds.width / rect.width) * view.width / screenPixels.width
  const sy = (bounds.y + item.y * bounds.height / rect.height) * view.height / screenPixels.height
  const sw = item.width * bounds.width / rect.width * view.width / screenPixels.width
  const sh = item.height * bounds.height / rect.height * view.height / screenPixels.height
  const bw = Math.max(1, Math.round(item.width / block))
  const bh = Math.max(1, Math.round(item.height / block))
  scratch.width = bw
  scratch.height = bh
  const small = scratch.getContext('2d')
  if (!small) return
  try { small.drawImage(view.source, sx, sy, sw, sh, 0, 0, bw, bh) } catch { return }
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
  for (const item of marks) paintMark(ctx, item, view)
  if (draftShape) paintMark(ctx, { ...draftShape, ...spanOf(draftShape.from, draftShape.to) }, view)
  if (draftArrow) strokeArrow(ctx, draftArrow.from, draftArrow.to, draftArrow.width)
  undoButton.disabled = marks.length === 0
}

function draw() {
  const active = !!rect && rect.width >= 1 && rect.height >= 1
  selection.style.display = active ? 'block' : 'none'
  badge.hidden = !active
  tools.hidden = !active || !imageSurface
  confirmTools.hidden = !active || imageSurface
  hint.classList.toggle('is-hidden', active)
  // 一开始拖拽就收起候选框，避免虚线框和选框叠在一起看不清边界。
  paintCandidates(!gesture)
  if (!active) {
    liveBox.hidden = true
    return
  }
  Object.assign(selection.style, {
    left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px`
  })
  layoutInk()
  const bounds = pixelBounds()
  if (bounds) badge.textContent = `${bounds.width} × ${bounds.height}`
  placeBadge()
  placeBar()
  // 松手后选框里露出实时画面，确认取帧即所见；拖拽中不露，避免逐帧叠加本窗口自身的绘制。
  if (!frames || gesture) { liveBox.hidden = true; return }
  liveBox.hidden = false
  liveBox.style.transform = `translate(${-rect.x}px, ${-rect.y}px)`
}

/** 尺寸胶囊贴在选区左上角外侧；上方没空间时落到选区内侧，始终留在视口里。 */
function placeBadge() {
  const width = badge.offsetWidth, height = badge.offsetHeight
  badge.style.left = `${clamp(rect.x, 6, Math.max(6, innerWidth - width - 6))}px`
  const above = rect.y - height - 6
  badge.style.top = `${above >= 6 ? above : clamp(rect.y + 6, 6, Math.max(6, innerHeight - height - 6))}px`
}

/** 工具栏优先放选区下沿，放不下再放上沿，最后钳进视口。 */
function placeBar() {
  const edge = 8
  const element = imageSurface ? tools : confirmTools
  const width = element.offsetWidth, height = element.offsetHeight
  const below = rect.y + rect.height + edge, above = rect.y - height - edge
  const top = below + height <= innerHeight - edge ? below : above >= edge ? above : clamp(rect.y + rect.height - height - edge, edge, innerHeight - height - edge)
  element.style.left = `${clamp(rect.x + rect.width - width, edge, innerWidth - width - edge)}px`
  element.style.top = `${top}px`
}

/* ---------- 指针交互 ---------- */
function begin(event) {
  if (!ready || handoff || working || event.button !== 0) return
  if (event.target.closest?.(CONTROLS)) return
  // 第一次按下就申请整屏流：宿主只认真实手势，晚一步就被拒。
  void startLive()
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
  if (rect && insideRect(pos) && !handle) gesture = { kind: 'move', origin: { ...rect }, start: pos }
  else {
    // 还没有选区时，点在候选窗里先记下来：松手没拖动才吸附，拖动则当普通框选。
    const candidate = !rect ? candidateAt(pos) : -1
    gesture = { kind: 'new', handle, origin: rect ? { ...rect } : null, start: pos, candidate }
    if (!handle) {
      // 重新框选等于换一张图，旧标注还按上一块区域记坐标，留着只会错位。
      rect = { x: pos.x, y: pos.y, width: 0, height: 0 }
      if (marks.length) { marks = []; ink.width = 1; ink.height = 1; paintInk() }
    }
  }
  document.body.setPointerCapture?.(event.pointerId)
  draw()
  event.preventDefault()
}

function move(event) {
  if (!gesture) {
    // 没有拖拽时按位置换光标：手柄上显示对应方向的缩放光标，框内显示移动光标，
    // 框外仍是整页十字。光标全交给 CSS 的话，选框内永远是一根十字，看不出这里能拖、能拉。
    if (!imageSurface) return
    const pos = pointOf(event)
    const handle = handleAt(pos)
    // 文字工具整页是文本光标（由样式表的 data-tool 控制），这里不插手。
    document.body.style.cursor = tool === 'text' ? ''
      : handle ? HANDLE_CURSOR[handle]
        : rect && insideRect(pos) ? (tool === 'select' ? 'move' : 'crosshair') : 'crosshair'
    // 悬停高亮候选窗只在没有选区时做，避免和已选框抢视觉。
    if (!candidateWindows.length) return
    const next = candidateAt(pos)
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
      x: clamp(gesture.origin.x + pos.x - gesture.start.x, 0, innerWidth - gesture.origin.width),
      y: clamp(gesture.origin.y + pos.y - gesture.start.y, 0, innerHeight - gesture.origin.height)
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
  // 手势结束交回 CSS 默认光标，下一次 move() 会按指针位置重新给。
  document.body.style.cursor = ''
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
/** 等流稳定几帧再取：首帧常是启动前的残影（光标位置、动画相位都会旧）。
 *  不可见的 video 可能不再产出帧回调，因此每一步都带超时，等不到就直接用当前帧。 */
async function settleFrames() {
  settling++
  const token = settling
  for (let i = 0; i < 5; i++) {
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 120)
      if (!live.requestVideoFrameCallback) return
      live.requestVideoFrameCallback(() => { clearTimeout(timer); resolve() })
    })
    if (handoff || token !== settling) return false
  }
  return true
}

/** 把选区内的标注按裁剪比例画进结果画布；标注坐标是选区内的 CSS 像素。 */
function paintMarks(ctx, bounds, view) {
  if (!marks.length || !rect || !rect.width) return
  ctx.save()
  ctx.scale(bounds.width / rect.width, bounds.height / rect.height)
  for (const item of marks) paintMark(ctx, item, view)
  ctx.restore()
}

/** WYSIWYG 裁剪：从当前视频帧裁出选区，并盖上标注。 */
function cropFromLive(bounds) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bounds.width))
  canvas.height = Math.max(1, Math.round(bounds.height))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const sx = bounds.x * live.videoWidth / screenPixels.width
  const sy = bounds.y * live.videoHeight / screenPixels.height
  const sw = bounds.width * live.videoWidth / screenPixels.width
  const sh = bounds.height * live.videoHeight / screenPixels.height
  ctx.drawImage(live, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
  paintMarks(ctx, bounds, { source: live, width: live.videoWidth, height: live.videoHeight })
  return canvas
}

/** 底图裁剪：没有实时流时用宿主事先截好的画面。 */
function cropFromStill(bounds) {
  if (!stillReady) return null
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bounds.width))
  canvas.height = Math.max(1, Math.round(bounds.height))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(background, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, canvas.width, canvas.height)
  paintMarks(ctx, bounds, { source: background, width: background.naturalWidth, height: background.naturalHeight })
  return canvas
}

async function finalImage(bounds) {
  if (frames && await settleFrames()) {
    try { const canvas = cropFromLive(bounds); if (canvas) return canvas.toDataURL('image/png') } catch { /* 退回底图 */ }
  }
  try { const canvas = cropFromStill(bounds); if (canvas) return canvas.toDataURL('image/png') } catch { return null }
  return null
}

/** 单条消息上限 1 MB、秒级流量 8 MB：dataUrl 分块并按墙钟限速发送，宿主端拼接。 */
async function postConfirm(bounds, action, sticky, dataUrl) {
  const header = {
    type: 'confirm', bounds, width: bounds.width, height: bounds.height,
    ...(action ? { action } : {}),
    ...(sticky ? { sticky: true } : {})
  }
  if (!dataUrl) { await api.post(header); return }
  const pieces = []
  for (let offset = 0; offset < dataUrl.length; offset += CHUNK) pieces.push(dataUrl.slice(offset, offset + CHUNK))
  try {
    await api.post({ ...header, type: 'confirm-frame', pieces: pieces.length, bytes: dataUrl.length })
    let windowStart = Date.now(), windowBytes = 0
    for (let index = 0; index < pieces.length; index++) {
      if (windowBytes + pieces[index].length > CHUNK_WINDOW_BYTES) {
        const wait = 1050 - (Date.now() - windowStart)
        if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
        windowStart = Date.now(); windowBytes = 0
      }
      windowBytes += pieces[index].length
      await api.post({ type: 'confirm-frame-chunk', index, data: pieces[index] })
    }
  } catch {
    // 分块传输被打断（取消/关闭/限速拒绝）：退回普通确认，宿主按 bounds 二次截屏兜底。
    try { await api.post(header) } catch { /* 窗口已不可用 */ }
  }
}

/** 确认选区。区域截图由工具栏按钮走 confirmImage；其余情况在这里按确认收尾：
 *  带 action 的（屏幕助手的录屏/长截图）只回选区范围，采集由主页面开始；
 *  不带 action 的（共享包 selectRegion 的纯矩形选择）连同裁好的画面一起回传。
 *
 *  录屏与长截图不立刻关窗：控制条要接手采集，主页面会在这边收到 handed 后关窗。
 *  先关再开会让选区框消失一下又出现，用户以为要重新框选。 */
async function confirmMode() {
  if (!ready || handoff || !rect || working) return
  const bounds = pixelBounds()
  if (!bounds || bounds.width < MIN_SIZE || bounds.height < MIN_SIZE) return
  if (!explicitAction) {
    working = true
    try {
      await postConfirm(bounds, '', false, await finalImage(bounds))
    } catch { await postConfirm(bounds, '', false, null) }
    working = false
    handoff = true
    document.body.dataset.finished = 'true'
    await api.close().catch(() => {})
    return
  }
  // 声音是否录制完全由设置决定（插件侧已按设置声明 withAudio），选区页不再传这个字段。
  await api.post({
    type: 'confirm', action: mode, bounds,
    width: bounds.width, height: bounds.height
  }).catch(() => {})
  if (mode === 'record' || mode === 'longshot') {
    // 等主页面把采集窗口接上来；期间保持选框与画面，避免闪空。
    // 主页面无论成功还是失败都会发 handed 或 cancel，这里兜一个超时防止永远停住。
    setConfirmBusy('正在开始…')
    await new Promise(resolve => {
      const timer = setTimeout(done, 6000)
      function done () { clearTimeout(timer); detach(); resolve() }
      const detach = api.onMessage(message => { if (message?.type === 'handed' || message?.type === 'cancel') done() })
    })
  }
  handoff = true
  document.body.dataset.finished = 'true'
  await api.close().catch(() => {})
}

/** 确认按钮进入等待态：文字换成提示，避免用户以为没反应又点一次。 */
function setConfirmBusy(text) {
  if (!confirmTools) return
  for (const element of confirmTools.querySelectorAll('button')) element.disabled = true
  if (confirmLabel) confirmLabel.textContent = text
  showHint(text)
}

/**
 * 区域截图工具栏的四个动作：
 * - confirm：保存文件 + 复制到剪贴板（由主页面一次点击里完成两件事），然后关窗；
 * - save：只保存到文件，然后关窗；
 * - pin：钉到桌面原位置，然后关窗（贴图就压在选区原位置，选区框再留着只会挡住它）；
 * - close：整张取消。
 */
async function confirmImage(action) {
  if (!ready || handoff || working) return
  if (action === 'close') { await leave(); return }
  if (action === 'undo') { undoMark(); return }
  if (!rect) return
  if (draftText) commitText()
  if (draftArrow || draftShape) { draftArrow = null; draftShape = null; paintInk() }
  const bounds = pixelBounds()
  if (!bounds || bounds.width < MIN_SIZE || bounds.height < MIN_SIZE) return
  if (action === 'pin') {
    working = true
    try {
      // 不再带 sticky：贴图结果直接交给所有者页面处理，选区窗口随后自己关闭。
      await postConfirm(bounds, 'pin', false, await finalImage(bounds))
    } catch (error) {
      working = false
      showHint(error?.message || '钉图失败')
      return
    }
    // 钉图成功后关掉选区覆盖层：它是一整屏的置顶窗口、整页光标是十字，
    // 留在屏幕上会压住刚钉好的贴图，用户既点不到贴图也选不了里面的文字。
    handoff = true
    document.body.dataset.finished = 'true'
    await api.close().catch(() => {})
    return
  }
  working = true
  try {
    await postConfirm(bounds, action, false, await finalImage(bounds))
    handoff = true
    document.body.dataset.finished = 'true'
    await api.close().catch(() => {})
  } catch (error) {
    working = false
    showHint(error?.message || '操作失败')
  }
}

function showHint(text) {
  clearTimeout(hintTimer)
  hint.textContent = text
  hint.classList.remove('is-hidden')
  hintTimer = setTimeout(() => hint.classList.toggle('is-hidden', !!rect), 1800)
}

async function leave() {
  if (handoff) { await api.close().catch(() => {}); return }
  handoff = true
  document.body.dataset.finished = 'true'
  try { await api.post({ type: 'cancel' }) } finally { await api.close().catch(() => {}) }
}

/* ---------- 工具栏 ---------- */
function syncTool() {
  for (const button of tools.querySelectorAll('[data-tool]')) button.setAttribute('aria-pressed', String(button.dataset.tool === tool))
  document.body.dataset.tool = tool
  // 色板只在文字工具下出现，其他工具时不占工具栏宽度。
  if (textColors) textColors.hidden = tool !== 'text'
}

function chooseTool(next) {
  if (draftText) commitText()
  tool = tool === next ? 'select' : next
  if (draftArrow || draftShape) { draftArrow = null; draftShape = null; paintInk() }
  syncTool()
}

function configure() {
  syncTool()
  if (imageSurface) {
    tools.hidden = false
    confirmTools.hidden = true
    undoButton.disabled = marks.length === 0
    hint.textContent = '拖动框选 · 可拖动或拉伸调整 · Enter 确认 · Esc 取消'
    return
  }
  tools.hidden = true
  confirmTools.hidden = false
  const label = mode === 'record' ? '录屏' : mode === 'longshot' ? '长截图' : '截图'
  confirmLabel.textContent = label
  // 声音是否录制由设置决定，这里不再提供临时开关：少一个按钮，少一次选择。
  hint.textContent = `拖动选择区域 · Enter 开始${label} · Esc 取消`
}

/* ---------- 启动 ---------- */
void ownerAttached.then(async () => {
  try {
    if (!display) throw new Error('显示器信息不可用')
    if (handoff) return
    configure()
    draw()
    ready = true
    document.body.dataset.ready = 'true'
    await api.post({ type: 'ready' })
  } catch (error) {
    handoff = true
    try { await api.post({ type: 'failed', message: error.message || '选区不可用' }) } catch { /* owner 可能已关闭 */ }
    await api.close().catch(() => {})
  }
})

/* ---------- 事件 ---------- */
addEventListener('pointerdown', begin)
addEventListener('pointermove', move)
addEventListener('pointerup', end)
addEventListener('pointercancel', end)
addEventListener('resize', () => { if (!handoff) draw() })
addEventListener('dblclick', event => {
  if (event.target.closest?.(CONTROLS) || !insideRect({ x: event.clientX, y: event.clientY })) return
  // 双击落在文字上：进入改字，而不是确认整张图。
  if (tool === 'select') {
    const hit = textAt(localOf(pointOf(event)))
    if (hit) { openTextInput({ x: hit.x, y: hit.y }, hit); event.preventDefault(); return }
  }
  if (imageSurface) void confirmImage('confirm')
  else void confirmMode()
})
addEventListener('keydown', event => {
  if (draftText) return
  if (event.key === 'Escape') { event.preventDefault(); void leave() }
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

/* ---------- 文字颜色 ---------- */
function syncSwatch() {
  for (const button of textColors.querySelectorAll('[data-color]')) {
    button.setAttribute('aria-pressed', String(button.dataset.color.toLowerCase() === textColor.toLowerCase()))
  }
}
textColors.addEventListener('pointerdown', event => event.stopPropagation())
textColors.addEventListener('click', event => {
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
  if (!message || typeof message !== 'object' || handoff) return
  if (message.type === 'enest:surface-changed') {
    const next = message.state?.display
    if (next && display && (next.id !== display.id || next.scaleFactor !== display.scaleFactor)) { void leave(); return }
    if (message.state?.interaction === 'passthrough') { void leave(); return }
    content = message.state?.viewportBounds ?? content
    draw()
  } else if (message.type === 'enest:capture-failed') {
    showHint(message.message || '实时预览不可用，将直接截取所选区域')
  }
})

addEventListener('pagehide', () => {
  handoff = true
  clearTimeout(hintTimer)
  stopLive()
  background.removeAttribute('src')
  if (objectUrl) URL.revokeObjectURL(objectUrl)
}, { once: true })
