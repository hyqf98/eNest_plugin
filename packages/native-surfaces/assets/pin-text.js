import { surfaceImageUrl } from './image.js'
import { copyTarget, createPinBar, openPinMenu } from './pin-bar.js'
const api = window.enestAux
const image = document.getElementById('image')
const layer = document.getElementById('text')
const menu = document.getElementById('menu')
const status = document.getElementById('status')
const statusText = document.getElementById('status-text')
const body = document.body
const context = await api.getContext()
let objectUrl
try { objectUrl = await surfaceImageUrl(context.data); image.src = objectUrl }
catch (error) { await api.close(); throw error }
document.title = context.data.title || '贴图'

/**
 * 文字层由所有者页面识别后提供；坐标为原图像素，这里按图像实际显示尺寸等比换算。
 * 贴图一打开就要显示图片，OCR 慢（首次要加载 20 MB 模型）时不能再把整张图压着等：
 * 先按图片打开，文字层随后由所有者页面用 `text` 消息补进来。
 */
let lines = Array.isArray(context.data.text?.lines) ? context.data.text.lines : []
let allText = textOf(lines)
let ocrPending = context.data.ocrPending === true

function textOf(value) {
  return value.map(line => line.map(item => item.text).join('')).join('\n')
}

image.onload = () => { if (image.naturalWidth * image.naturalHeight > 40_000_000) void api.close() }
image.onerror = () => { void api.close() }

let scale = 1
// 没有可取的文字时自动退回拖动模式，否则窗口既选不了字也拖不动。
let selecting = lines.length > 0

/** 文字层与图像共用同一变换：透明文本叠在原图对应位置，拖选得到的就是图上的字。 */
function layout() {
  const box = image.getBoundingClientRect()
  const unit = layer.style
  unit.left = `${box.left}px`; unit.top = `${box.top}px`; unit.width = `${box.width}px`; unit.height = `${box.height}px`
  unit.transform = `scale(${scale})`
  const sx = box.width / (image.naturalWidth || 1), sy = box.height / (image.naturalHeight || 1)
  for (const span of layer.children) {
    const [x, y, w, h] = span.dataset.box.split(',').map(Number)
    span.style.left = `${x * sx}px`; span.style.top = `${y * sy}px`
    span.style.width = `${w * sx}px`; span.style.height = `${h * sy}px`
    span.style.fontSize = `${Math.max(6, h * sy * 0.82)}px`; span.style.lineHeight = `${h * sy}px`
  }
}

/** 用一组行数据重建文字层；换行层与进度提示都由它收口，初次与异步补入走同一条路径。 */
function renderLines(next) {
  lines = Array.isArray(next) ? next : []
  allText = textOf(lines)
  layer.replaceChildren()
  for (const line of lines) {
    const row = document.createElement('div')
    row.className = 'pin-line'
    for (const item of line) {
      const span = document.createElement('span')
      span.className = 'pin-word'
      span.dataset.box = `${item.x},${item.y},${item.width},${item.height}`
      span.textContent = item.text
      row.appendChild(span)
    }
    layer.appendChild(row)
  }
  // 文字层补进来后保持用户当前模式；原本没文字（拖动中）且这次有了，切到取字。
  if (lines.length > 0 && !selecting) selecting = true
  ocrPending = false
  status.hidden = true
  layout()
  render()
}

status.hidden = lines.length > 0
if (!status.hidden) statusText.textContent = ocrPending ? '正在识别文字…' : '未识别到文字'
addEventListener('load', layout, { once: true })
new ResizeObserver(layout).observe(image)

function render() {
  body.dataset.selecting = String(selecting)
  updateBar('mode', { label: selecting ? '取字' : '拖动', title: modeTitle(), hidden: lines.length === 0 })
  updateBar('copy-text', { hidden: !allText })
}
const modeTitle = () => selecting ? '取字中：拖选文字后 Ctrl+C 复制文字，按住 Alt 拖动窗口' : '拖动中：点此切回取字'
function setSelecting(value) { selecting = value; menu.hidden = true; render() }
const selected = () => String(getSelection()?.toString() || '')

/** 辅助页没有剪贴板桥，复制请求回传所有者页面，由它写入系统剪贴板。 */
async function post(data) {
  try { await api.post(data); return true } catch { return false }
}
const copyText = text => post({ type: 'copy', kind: 'text', text: String(text || '') })
const copyImage = () => post({ type: 'copy', kind: 'image' })

const updateBar = createPinBar(document.getElementById('bar'), [
  { id: 'copy-image', label: '复制', title: '复制图片，到别处 Ctrl+V 粘贴（Ctrl+C）', onSelect: () => void copyImage().then(ok => flash(ok ? '已复制图片' : '复制失败')) },
  { id: 'copy-text', label: '复制文字', title: '复制图中全部文字', onSelect: () => void copyText(allText).then(ok => flash(ok ? '已复制文字' : '复制失败')) },
  { id: 'annotate', label: '标注', title: '在标注窗口中编辑这张图', onSelect: () => void post({ type: 'annotate' }) },
  { id: 'save', label: '保存', title: '保存为图片文件', onSelect: () => void post({ type: 'save' }) },
  { id: 'mode', label: '取字', title: '', onSelect: () => setSelecting(!selecting) },
  { id: 'close', label: '×', title: '关闭（Esc）', onSelect: () => void api.close() }
])

let flashTimer = 0
function flash(text) {
  if (status.hidden) status.hidden = false
  status.classList.add('is-note')
  statusText.textContent = text
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => { status.hidden = true; status.classList.remove('is-note') }, 1400)
}

// 所有者页面识别完文字后补发：`text` 消息带 lines；`text-failed` 表示没识别到，退回纯图片。
api.onMessage(message => {
  if (!message || typeof message !== 'object') return
  if (message.type === 'text' && Array.isArray(message.lines)) renderLines(message.lines)
  else if (message.type === 'text-failed') { ocrPending = false; if (!lines.length) status.hidden = true }
})

// 原生 copy 事件不会把文本送出这个窗口，这里改为自己回传，并保留默认行为以免影响可视反馈。
addEventListener('copy', event => {
  const text = selected()
  if (!selecting || !text) return
  event.preventDefault()
  void copyText(text).then(ok => flash(ok ? '已复制' : '复制失败'))
})
addEventListener('keydown', event => {
  if (event.key === 'Escape') { if (!menu.hidden) menu.hidden = true; else void api.close(); return }
  // Ctrl+C：选中了文字就复制文字，否则复制整张图片。
  if (event.key === 'c' && (event.ctrlKey || event.metaKey) && !event.repeat) {
    event.preventDefault()
    if (copyTarget(selecting, selected()) === 'text') void copyText(selected()).then(ok => flash(ok ? '已复制文字' : '复制失败'))
    else void copyImage().then(ok => flash(ok ? '已复制图片' : '复制失败'))
    return
  }
  if (event.key === 'a' && (event.ctrlKey || event.metaKey) && selecting) { event.preventDefault(); void copyText(allText).then(ok => flash(ok ? '已复制全部' : '复制失败')) }
  if (event.key === 'Alt') { event.preventDefault(); if (selecting) setSelecting(false) }
})
addEventListener('keyup', event => { if (event.key === 'Alt') setSelecting(lines.length > 0) })
addEventListener('blur', () => setSelecting(lines.length > 0))
addEventListener('contextmenu', event => {
  event.preventDefault()
  const has = selecting && Boolean(selected())
  openPinMenu(menu, event.clientX, event.clientY, [
    { label: '复制选中文字', hidden: !has, onSelect: () => void copyText(selected()).then(ok => flash(ok ? '已复制' : '复制失败')) },
    { label: '复制全部文字', hidden: !allText, onSelect: () => void copyText(allText).then(ok => flash(ok ? '已复制全部' : '复制失败')) },
    { label: '复制图片', onSelect: () => void copyImage().then(ok => flash(ok ? '已复制图片' : '复制失败')) },
    { label: '标注', onSelect: () => void post({ type: 'annotate' }) },
    { label: '保存', onSelect: () => void post({ type: 'save' }) },
    { label: selecting ? '切换为拖动' : '切换为取字', hidden: lines.length === 0, onSelect: () => setSelecting(!selecting) },
    { label: '关闭', onSelect: () => void api.close() }
  ])
})

// 缩放只在拖动模式下响应：取字时滚轮留给页面选择行为，避免误改大小。
addEventListener('wheel', event => {
  if (selecting) return
  event.preventDefault()
  scale = Math.min(4, Math.max(.2, scale * (event.deltaY > 0 ? .92 : 1.08)))
  image.style.transform = `scale(${scale})`
  layout()
}, { passive: false })

// 取字模式下顶部不作为拖动区（否则该区域的文字无法被选中）；该状态由样式表按 data-selecting 决定。
render()
addEventListener('pagehide', () => { image.removeAttribute('src'); URL.revokeObjectURL(objectUrl) }, { once: true })
