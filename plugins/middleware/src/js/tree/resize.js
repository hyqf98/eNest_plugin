/**
 * resize.js — 连接列宽度调整：#resizer-tree 指针拖拽 + 键盘（方向键 / Home / End）
 * 把手是连接列卡右缘的一条 10px 透明竖带（和卡间距同宽），拖它只改连接列，竖条卡不受影响。
 * Pointer capture 保证指针移出把手仍能拖动；Escape 还原起始宽度。宽度持久化到 store.ui.treeWidth。
 * applyTreeWidth 由 workbench.applyMode 调用，负责首绘/模式切换时把 store 里的宽度写到 --mw-side-width；
 * 变量写在 .app 上，网格列宽（连接列）和卡本身都从它取值。
 */
import store from '@mw/store.js'
import { nav, MIN_TREE_WIDTH, MAX_TREE_WIDTH, DEFAULT_TREE_WIDTH, clampTreeWidth, isCompact } from './state.js'
import { updateNavigation } from './navigation.js'

/** Pointer capture keeps the splitter under the pointer; Escape restores its start width. */
export function bindTreeResize() {
  if (nav.resizeBound) return
  const handle = document.getElementById('resizer-tree')
  const side = document.getElementById('mw-side')
  const app = document.getElementById('app')
  if (!handle || !side || !app) return
  nav.resizeBound = true
  let drag = null
  const apply = width => {
    const value = clampTreeWidth(width)
    app.style.setProperty('--mw-side-width', `${value}px`)
    handle.setAttribute('aria-valuenow', String(value))
    return value
  }
  handle.setAttribute('aria-valuemin', String(MIN_TREE_WIDTH))
  handle.setAttribute('aria-valuemax', String(MAX_TREE_WIDTH))
  handle.addEventListener('pointerdown', event => {
    if (isCompact() || event.button !== 0) return
    drag = { x: event.clientX, width: side.getBoundingClientRect().width, id: event.pointerId }
    handle.setPointerCapture(event.pointerId)
    handle.classList.add('active')
    // 拖动过程中列宽要跟手，关掉 220ms 的收起/展开过渡
    app.classList.add('is-resizing')
    event.preventDefault()
  })
  handle.addEventListener('pointermove', event => { if (drag) apply(drag.width + event.clientX - drag.x) })
  const end = cancelled => {
    if (!drag) return
    const current = drag
    drag = null
    if (cancelled || isCompact() || side.closest('.navigation-hidden')) apply(current.width)
    else store.setUi('treeWidth', side.getBoundingClientRect().width)
    handle.classList.remove('active')
    app.classList.remove('is-resizing')
    if (handle.hasPointerCapture(current.id)) handle.releasePointerCapture(current.id)
  }
  handle.addEventListener('pointerup', () => end(false))
  handle.addEventListener('pointercancel', () => end(true))
  handle.addEventListener('lostpointercapture', () => end(true))
  document.addEventListener('keydown', event => { if (drag && event.key === 'Escape') { event.preventDefault(); end(true) } })
  handle.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const width = event.key === 'Home' ? MIN_TREE_WIDTH : event.key === 'End' ? MAX_TREE_WIDTH : side.getBoundingClientRect().width + (event.key === 'ArrowRight' ? 10 : -10)
    store.setUi('treeWidth', apply(width))
  })
}

export function applyTreeWidth(mode) {
  nav.navigationMode = mode
  const app = document.getElementById('app')
  const side = document.getElementById('mw-side')
  if (!app || !side) return
  const width = clampTreeWidth(Number(store.ui.treeWidth) || DEFAULT_TREE_WIDTH)
  app.style.setProperty('--mw-side-width', `${width}px`)
  document.getElementById('resizer-tree')?.setAttribute('aria-valuenow', String(width))
  document.getElementById('open-shell').hidden = mode !== 'quick'
  updateNavigation()
}
