/** 单个上沿窗口展示整根绳。下拉取下与原生拖出副本是两种不同动作；Esc 可撤销下拉。 */
import { bridge, el, thumbnail } from './media.js'
import { layoutCord } from './cord.js'
import { clotheslineWind, hangerRegion } from './wind.js'

const byId = id => document.getElementById(id), scene = byId('scene'), reel = byId('reel'), knot = byId('knot'), items = byId('items'), empty = byId('empty'), zoom = byId('zoom'), notice = byId('notice')
let state, opened = false, fallback = false, inside = false, drag, hover, hideTimer, hoverTimer, noticeTimer, layoutFrame, draggingFiles = false, dropTimer, painted = ''
const cards = new Map()
let cordRegions = [], reelRevision = 0, openingMotion, dismissWindow = false
const wind = clotheslineWind(scene, regions)
const reelMotion = () => reel.getAnimations().find(motion => motion.transitionProperty === 'transform')
const post = data => bridge.post(data).catch(error => message(error.message))
function message(value) { notice.textContent = value; notice.hidden = !value; clearTimeout(noticeTimer); if (value) noticeTimer = setTimeout(() => { notice.hidden = true }, 4300) }
function clearHover() { clearTimeout(hoverTimer); if (hover) cards.get(hover.id)?.classList.remove('active'); hover = null; zoom.hidden = true; zoom.replaceChildren() }
function anchorZoom(face) {
  const rect = face.getBoundingClientRect(), center = (rect.left + rect.right) / 2
  zoom.style.setProperty('--zoom-center', `${center}px`)
  zoom.style.setProperty('--zoom-top', `${rect.bottom + 7}px`)
  zoom.style.setProperty('--zoom-span', `${Math.max(1, 2 * (Math.min(center, innerWidth - center) - 6))}px`)
}
function hoverItem(item, holder) {
  clearHover(); hover = item; holder.classList.add('active'); if (!state.prefs.hover || drag) return
  hoverTimer = setTimeout(async () => {
    if (openingMotion) await openingMotion.finished.catch(() => {})
    if (hover !== item || drag || !opened) return
    zoom.dataset.kind = item.kind
    const face = holder.querySelector('.face')
    zoom.style.setProperty('--zoom-ratio', holder.style.getPropertyValue('--media-ratio') || '1.5')
    const preview = thumbnail(item, ratio => {
      if (preview.parentNode === zoom) zoom.style.setProperty('--zoom-ratio', String(ratio))
    })
    zoom.replaceChildren(preview, el('span', 'caption', item.name)); anchorZoom(face); zoom.hidden = false
  }, 170)
}
function queueCollapse(force = false) {
  clearTimeout(hideTimer)
  if (!opened || openingMotion || !state?.prefs.autoHide || fallback || drag || draggingFiles || inside && !force) return
  hideTimer = setTimeout(() => { if (!drag && !draggingFiles && (!inside || force)) setOpen(false) }, state.prefs.delay)
}
function finishFold(revision) {
  if (opened || revision !== reelRevision) return
  reelRevision++; wind.set('off'); items.replaceChildren(); cards.clear(); painted = ''; empty.hidden = true
  if (dismissWindow) void post({ type: 'hide' })
}
function setOpen(value) {
  if (!state) return
  const next = !dismissWindow && (value || !state.prefs.autoHide || fallback), changed = opened !== next || !knot.hasAttribute('aria-expanded')
  clearTimeout(hideTimer); opened = next
  if (opened) render()
  if (opened || painted) wind.set(state.reduced ? 'off' : state.prefs.wind)
  if (!changed) return
  const revision = ++reelRevision, returnFocus = !opened && items.contains(document.activeElement)
  if (opened) reel.getBoundingClientRect()
  else clearHover()
  items.inert = !opened; knot.inert = opened; knot.setAttribute('aria-expanded', String(opened))
  document.body.classList.toggle('open', opened)
  openingMotion = opened ? reelMotion() : null
  if (openingMotion) {
    const settled = () => { if (revision === reelRevision) { openingMotion = null; queueCollapse() } }
    void openingMotion.finished.then(settled, settled)
  } else if (!opened) {
    if (returnFocus && !dismissWindow) knot.focus({ preventScroll: true })
    const motion = !document.hidden && reelMotion()
    // 收绳途中可以在当前位置反向；只有这次收起真正结束才释放缩略图、停风。
    if (motion) void motion.finished.then(() => finishFold(revision), () => finishFold(revision))
    else finishFold(revision)
  }
  regions()
}
function regions() {
  cancelAnimationFrame(layoutFrame); layoutFrame = requestAnimationFrame(() => {
    const values = []
    const add = (node, margin = 0) => { const rect = node.getBoundingClientRect(); values.push({ x: Math.floor(rect.x - margin), y: Math.floor(rect.y - margin), width: Math.ceil(rect.width + 2 * margin), height: Math.ceil(rect.height + 2 * margin) }) }
    if (!opened) add(knot)
    else {
      for (const holder of items.children) values.push(hangerRegion(holder, wind.strength))
      if (!empty.hidden) add(empty, 5 + wind.strength.lift)
      values.push(...cordRegions)
    }
    void bridge.setHitRegions(values).catch(error => message(error.message))
  })
}
function cancelDrag() {
  if (!drag) return
  const { face, pointer, slip } = drag; drag = null
  if (face.hasPointerCapture(pointer)) face.releasePointerCapture(pointer)
  slip.style.removeProperty('--dy'); slip.style.removeProperty('--dx'); document.body.classList.remove('removing'); message(''); clearHover(); queueCollapse()
}
function makeCard(item) {
  const holder = el('div', 'hanger'), arrival = el('div', 'arrival'), swing = el('div', 'swing'), slip = el('div', 'slip'), face = el('button', 'face')
  const peg = el('span', 'peg'); peg.setAttribute('aria-hidden', 'true')
  holder.dataset.kind = item.kind; face.type = 'button'; face.setAttribute('aria-label', `${item.fixed ? '已固定，' : ''}${item.name}，打开独立预览`)
  face.append(thumbnail(item, ratio => {
    holder.style.setProperty('--media-ratio', String(ratio))
    if (hover === item && !zoom.hidden && holder.isConnected) anchorZoom(face)
    regions()
  }), peg); slip.append(face); swing.append(slip); arrival.append(swing); holder.append(arrival)
  face.onpointerenter = () => hoverItem(item, holder); face.onpointerleave = () => { if (!drag) clearHover() }
  face.onfocus = () => hoverItem(item, holder); face.onblur = () => { if (!drag) clearHover() }
  face.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return
    cancelDrag(); clearHover(); holder.classList.add('active'); clearTimeout(hideTimer)
    drag = { face, slip, pointer: event.pointerId, x: event.clientX, y: event.clientY, down: 0, moved: false }; face.setPointerCapture(event.pointerId)
  }
  face.onpointermove = event => {
    if (!drag || drag.face !== face) return
    const delta = event.clientY - drag.y; drag.down = delta
    if (Math.hypot(event.clientX - drag.x, delta) < 5 && !drag.moved) return
    drag.moved = true; slip.style.setProperty('--dy', `${Math.max(-12, delta)}px`); slip.style.setProperty('--dx', `${event.clientX - drag.x}px`)
    document.body.classList.toggle('removing', delta >= 56); message(delta >= 56 ? '松手取下 · 原文件保留　Esc 取消' : '继续向下拉即可取下')
  }
  face.onpointerup = event => {
    if (!drag || drag.pointer !== event.pointerId) return
    const { moved, down } = drag; cancelDrag(); holder.classList.remove('active')
    if (down >= 56) void post({ type: 'remove', id: item.id }); else if (!moved) void post({ type: 'preview', id: item.id })
  }
  face.onlostpointercapture = face.onpointercancel = () => { if (drag?.face === face) cancelDrag(); holder.classList.remove('active') }
  face.onclick = event => { if (event.detail === 0) void post({ type: 'preview', id: item.id }) }
  return holder
}
function render() {
  if (!opened || !state) return
  const available = Math.max(1, innerWidth - 2 * Math.min(36, innerWidth * .035))
  const list = state.items.slice(0, Math.max(1, Math.floor(available / 126)))
  const space = Math.min(162, available / Math.max(1, list.length)), width = Math.max(1, Math.min(144, space - 11))
  const start = (innerWidth - list.length * space) / 2
  const key = JSON.stringify([list.map(item => [item.id, item.fixed, item.name]), state.total, innerWidth]); if (painted === key) return
  painted = key; cancelDrag(); clearHover(); empty.hidden = state.total > 0
  const positions = list.map((_, index) => start + (index + .5) * space), cord = layoutCord(innerWidth, positions)
  const depth = Math.max(1, cord.depthAt(innerWidth / 2)), cordStyle = scene.style
  const leftY = cord.heightAt(cord.left), rightY = cord.heightAt(cord.right)
  cordStyle.setProperty('--cord-depth', String(depth)); cordStyle.setProperty('--cord-height', `${Math.ceil(depth + Math.max(leftY, rightY) + 12)}px`)
  cordStyle.setProperty('--cord-origin', `${cord.left}px ${leftY}px`); cordStyle.setProperty('--cord-axis', `${Math.atan2(rightY - leftY, cord.right - cord.left)}rad`)
  byId('cord-path').setAttribute('d', cord.path); cordRegions = cord.regions
  byId('tie-left').setAttribute('transform', `translate(${cord.left} ${leftY})`)
  byId('tie-right').setAttribute('transform', `translate(${cord.right} ${rightY}) scale(-1 1)`)
  cordStyle.setProperty('--middle-y', `${cord.heightAt(innerWidth / 2)}px`)
  items.setAttribute('aria-label', state.total ? `绳上的挂件，共 ${state.total} 件` : '绳上还没有挂件，可拖入文件暂存')
  const next = new Map()
  for (const [index, item] of list.entries()) {
    const position = positions[index]
    let holder = cards.get(item.id)
    if (!holder || holder.dataset.fixed !== String(item.fixed)) holder = makeCard(item)
    holder.dataset.fixed = String(item.fixed); next.set(item.id, holder)
    const style = holder.style
    style.setProperty('--left', `${position}px`); style.setProperty('--pin-y', `${cord.heightAt(position)}px`); style.setProperty('--card-width', `${width}px`)
    style.setProperty('--peg-delay', `${Math.round(55 + 290 * Math.abs(position / innerWidth * 2 - 1))}ms`)
    style.setProperty('--rest', `${[-1.8, 1.1, -.7, 1.5, -1.2][index % 5]}deg`)
    style.setProperty('--sail', item.kind === 'text' ? '1.15' : item.kind === 'video' ? '.83' : '1')
    style.setProperty('--depth-share', String(cord.depthAt(position) / depth))
    style.setProperty('--sway-delay', `${Math.round(index * Math.min(space * 1.1, 1100 / Math.max(1, list.length - 1))) - 1400}ms`)
    if (items.children[index] !== holder) items.insertBefore(holder, items.children[index] || null)
  }
  for (const [id, node] of cards) if (next.get(id) !== node) node.remove()
  cards.clear(); for (const [id, node] of next) cards.set(id, node); regions()
}
function receive(data) {
  if (data?.type === 'line') {
    state = data; document.documentElement.style.setProperty('--cord', state.cord)
    document.body.classList.toggle('reduced', state.reduced === true); if (!state.prefs.hover) clearHover(); setOpen(opened); queueCollapse()
    if (data.handshake) void post({ type: 'line-ready' })
  } else if (data?.type === 'enest:edge-hover') { inside = data.inside; if (inside) setOpen(true); else { if (!drag) clearHover(); queueCollapse() } }
  else if (data?.type === 'notice') message(data.message)
  else if (data?.type === 'reveal') { dismissWindow = false; setOpen(true); queueCollapse() }
  else if (data?.type === 'enest:surface-changed') { render(); regions() }
}
bridge.onMessage(receive)
knot.onpointerenter = () => setOpen(true); knot.onclick = event => { setOpen(true); if (event.detail === 0) items.querySelector('button')?.focus() }
window.addEventListener('resize', () => { render(); regions() })
window.addEventListener('keydown', event => { if (event.key === 'Escape') { if (drag) cancelDrag(); else { dismissWindow = fallback; setOpen(false) } } })
document.addEventListener('visibilitychange', () => { if (document.hidden && !opened && painted) finishFold(reelRevision) })
window.addEventListener('blur', () => { if (drag) cancelDrag() })
window.addEventListener('dragover', event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; draggingFiles = true; setOpen(true); clearTimeout(dropTimer); dropTimer = setTimeout(() => { draggingFiles = false; queueCollapse() }, 700) })
window.addEventListener('drop', async event => {
  event.preventDefault(); draggingFiles = true; clearTimeout(hideTimer); clearTimeout(dropTimer)
  try {
    if (event.dataTransfer.files.length) {
      if (event.dataTransfer.files.length > 20) throw new Error('请每次最多拖入 20 个文件')
      const handles = await bridge.fromDrop(); if (handles.length) { message('正在挂起…'); await post({ type: 'files', handles }) }
    }
    else { const text = event.dataTransfer.getData('text/plain'); if (text) { if (new TextEncoder().encode(text).length > 256 * 1024) throw new Error('拖入文本最多 256 KiB'); await post({ type: 'text-drop', text }) } }
  } catch (error) { message(error.message) } finally { draggingFiles = false; queueCollapse() }
})
try {
  const context = await bridge.getContext(); fallback = context.edgeMode === 'window'; document.body.classList.toggle('window-mode', fallback)
  receive(context.data); regions()
} catch (error) { message(error.message) }
