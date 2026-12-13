/**
 * 吸管覆盖层：铺满全屏的截图 + 跟随指针的十字准星与放大镜。
 * 取色直接从 <img> 的原始像素采样，按 naturalWidth/innerWidth 把 CSS 坐标换算成设备像素，
 * 保证在高分屏上取到的是真实物理像素而不是缩放后的插值。
 */
const api = window.enestAux
const shot = document.getElementById('shot')
const crosshair = document.getElementById('crosshair')
const loupe = document.getElementById('loupe')
const magnifier = document.getElementById('magnifier')
const loupeHex = document.getElementById('loupe-hex')
const loupeRgb = document.getElementById('loupe-rgb')
const cancelButton = document.getElementById('cancel')

/** 放大镜采样边长（设备像素），放大到 110×110 显示。 */
const SAMPLE = 11
const LOUPE_SIZE = 110

let finished = false
let imageReady = false
let objectUrl = ''
let lastPoint = null
let context = null
const ownerAttached = new Promise(resolve => {
  api.onMessage(message => {
    if (message?.type === 'attached') resolve()
    if (message?.type === 'enest:surface-changed' && message.state?.interaction === 'passthrough') cancel()
  })
})

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const toHex = (r, g, b) => '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('').toUpperCase()

try {
  context = await api.getContext()
  // 截图可能几 MB：转成 Blob URL，避免把整段 base64 再留一份在 DOM 上。
  objectUrl = URL.createObjectURL(await (await fetch(String(context?.data?.dataUrl || ''))).blob())
  shot.src = objectUrl
  await shot.decode()
  imageReady = shot.naturalWidth > 0 && shot.naturalHeight > 0
} catch {
  imageReady = false
}
if (!imageReady) {
  await api.close()
  throw new Error('取色底图不可用')
}

/** CSS 坐标 → 图像设备像素坐标。 */
function toPixel(clientX, clientY) {
  const x = clamp(Math.round(clientX * shot.naturalWidth / innerWidth), 0, shot.naturalWidth - 1)
  const y = clamp(Math.round(clientY * shot.naturalHeight / innerHeight), 0, shot.naturalHeight - 1)
  return { x, y }
}

/** 采样指针周围 SAMPLE×SAMPLE 的设备像素，返回中心像素颜色与放大镜画布数据。 */
const sampler = document.createElement('canvas')
sampler.width = SAMPLE
sampler.height = SAMPLE
const samplerCtx = sampler.getContext('2d', { willReadFrequently: true })

function sample(point) {
  // 边界处取不满 SAMPLE×SAMPLE 时，把源矩形整体内移；截图小于采样格时退化为 1×1。
  const size = Math.min(SAMPLE, shot.naturalWidth, shot.naturalHeight)
  const half = Math.floor(size / 2)
  const sx = clamp(point.x - half, 0, shot.naturalWidth - size)
  const sy = clamp(point.y - half, 0, shot.naturalHeight - size)
  samplerCtx.clearRect(0, 0, SAMPLE, SAMPLE)
  samplerCtx.drawImage(shot, sx, sy, size, size, 0, 0, size, size)
  const center = samplerCtx.getImageData(point.x - sx, point.y - sy, 1, 1).data
  const color = { r: center[0], g: center[1], b: center[2] }

  const drawing = magnifier.getContext('2d')
  drawing.imageSmoothingEnabled = false
  drawing.clearRect(0, 0, LOUPE_SIZE, LOUPE_SIZE)
  drawing.drawImage(sampler, 0, 0, size, size, 0, 0, LOUPE_SIZE, LOUPE_SIZE)
  // 中心格描边：标出真正会被取走的那一个像素。
  const cell = LOUPE_SIZE / size
  const mark = (point.x - sx) * cell
  const markY = (point.y - sy) * cell
  drawing.strokeStyle = 'rgba(255, 255, 255, .95)'
  drawing.lineWidth = 2
  drawing.strokeRect(mark - 1, markY - 1, cell + 2, cell + 2)
  drawing.strokeStyle = 'rgba(0, 0, 0, .85)'
  drawing.lineWidth = 1
  drawing.strokeRect(mark, markY, cell, cell)

  return { color, hex: toHex(color.r, color.g, color.b), rgb: `rgb(${color.r}, ${color.g}, ${color.b})` }
}

/** 放大镜跟随指针，靠近边缘时翻到另一侧，始终留在视口内。 */
function placeLoupe(clientX, clientY) {
  const gap = 20
  const box = loupe.getBoundingClientRect()
  let left = clientX + gap
  let top = clientY + gap
  if (left + box.width > innerWidth) left = clientX - gap - box.width
  if (top + box.height > innerHeight) top = clientY - gap - box.height
  loupe.style.transform = `translate(${Math.round(Math.max(0, left))}px, ${Math.round(Math.max(0, top))}px)`
}

function move(clientX, clientY) {
  if (finished || !imageReady) return
  const point = toPixel(clientX, clientY)
  const result = sample(point)
  lastPoint = { ...point, hex: result.hex }
  crosshair.style.transform = `translate(${clientX}px, ${clientY}px)`
  crosshair.hidden = false
  loupe.hidden = false
  loupeHex.textContent = result.hex
  loupeRgb.textContent = result.rgb
  placeLoupe(clientX, clientY)
}

function confirmPick() {
  if (finished || !lastPoint) return
  finished = true
  void api.post({ type: 'picked', hex: lastPoint.hex }).finally(() => api.close()).catch(() => {})
}

function cancel() {
  if (finished) return
  finished = true
  void api.close().catch(() => {})
}

cancelButton.addEventListener('click', cancel)
addEventListener('contextmenu', event => { event.preventDefault(); cancel() })
addEventListener('pointermove', (event) => move(event.clientX, event.clientY))
addEventListener('pointerdown', (event) => {
  if (event.button === 2) { event.preventDefault(); cancel(); return }
  if (event.button !== 0 || event.target === cancelButton) return
  // 按下位置可能还没触发过 pointermove（快速点击），先按当前位置采样再确认。
  move(event.clientX, event.clientY)
  confirmPick()
})
addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { event.preventDefault(); cancel() }
  else if (event.key === 'Enter' && event.target !== cancelButton) { event.preventDefault(); confirmPick() }
})
addEventListener('pagehide', () => {
  if (objectUrl) URL.revokeObjectURL(objectUrl)
  shot.removeAttribute('src')
}, { once: true })
void ownerAttached.then(() => { if (!finished) return api.post({ type: 'ready' }) }).catch(cancel)
