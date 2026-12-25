/** 工作台分屏。树只保存标签 ID、方向和比例，具体页面及会话的所有权留在插件。 */
const edges = ['left', 'right', 'top', 'bottom']
const gap = 6

export function paneIds(tree) {
  const ids = []
  function visit(node) {
    if (typeof node === 'string') ids.push(node)
    else if (node) {
      visit(node.first)
      visit(node.second)
    }
  }
  visit(tree)
  return ids
}

/** 恢复时只接受当前工作区的标签，关闭或重复的叶子自动收拢。 */
export function normalizePanes(tree, allowedIds) {
  const allowed = new Set(allowedIds)
  const visited = new Set()
  function read(node) {
    if (typeof node === 'string') return node && allowed.delete(node) ? node : null
    if (!node || visited.has(node) || !['horizontal', 'vertical'].includes(node.axis)) return null
    visited.add(node)
    const first = read(node.first)
    const second = read(node.second)
    if (!first || !second) return first || second
    const ratio = Number.isFinite(node.ratio) && node.ratio > 0 && node.ratio < 1 ? node.ratio : 0.5
    return { axis: node.axis, ratio, first, second }
  }
  return read(tree)
}

export function replacePane(tree, oldId, newId) {
  if (!tree || typeof tree === 'string') return tree === oldId ? newId : tree
  const first = replacePane(tree.first, oldId, newId)
  const second = replacePane(tree.second, oldId, newId)
  if (!first || !second) return first || second
  if (first === tree.first && second === tree.second) return tree
  return { ...tree, first, second }
}

export function splitPane(tree, targetId, sourceId, edge) {
  if (!targetId || !sourceId || targetId === sourceId || !edges.includes(edge)) return tree
  const base = tree || targetId
  if (!paneIds(base).includes(targetId)) return tree
  const before = edge === 'left' || edge === 'top'
  return replacePane(replacePane(base, sourceId, null), targetId, {
    axis: edge === 'left' || edge === 'right' ? 'horizontal' : 'vertical',
    ratio: 0.5,
    first: before ? sourceId : targetId,
    second: before ? targetId : sourceId
  })
}

// 绝对定位只改变现有节点的边界。拖分隔线不会重新挂载终端、编辑器或消息订阅。
function position(element, x, y, width, height) {
  element.style.setProperty('--wb-pane-x', x + 'px')
  element.style.setProperty('--wb-pane-y', y + 'px')
  element.style.setProperty('--wb-pane-w', width + 'px')
  element.style.setProperty('--wb-pane-h', height + 'px')
}

function clearPosition(element) {
  element.classList.remove('wb-pane-leaf')
  for (const key of ['x', 'y', 'w', 'h']) element.style.removeProperty('--wb-pane-' + key)
}

export function createPaneLayout({
  host, tabBar, tabSelector, getTabId, paneHandle, onDrop, onSplitSelf, onReorder, onResizeEnd,
  minWidth = 200, minHeight = 120
}) {
  const events = new AbortController()
  const { signal } = events
  const dividers = []
  let panes = new Map()
  let tree = null
  let drag = null
  let resize = null
  let frame = 0
  host.classList.add('wb-pane-host')

  function addDivider() {
    const bar = document.createElement('div')
    bar.className = 'wb-pane-divider'
    bar.setAttribute('role', 'separator')
    bar.tabIndex = 0
    const divider = { bar }
    bar.addEventListener('pointerdown', event => {
      if (event.button !== 0 || resize) return
      event.preventDefault()
      bar.setPointerCapture(event.pointerId)
      resize = {
        divider, id: event.pointerId, ratio: divider.node.ratio, size: divider.size,
        start: divider.horizontal ? event.clientX + host.scrollLeft : event.clientY + host.scrollTop
      }
      bar.classList.add('is-resizing')
    })
    bar.addEventListener('pointermove', event => {
      if (resize?.id !== event.pointerId || resize.divider !== divider) return
      const point = divider.horizontal ? event.clientX + host.scrollLeft : event.clientY + host.scrollTop
      changeSize(divider, resize.size + point - resize.start)
      scheduleLayout()
    })
    function finish(event) {
      if (resize?.id !== event.pointerId || resize.divider !== divider) return
      if (event.type === 'pointerup') {
        const point = divider.horizontal ? event.clientX + host.scrollLeft : event.clientY + host.scrollTop
        changeSize(divider, resize.size + point - resize.start)
      } else divider.node.ratio = resize.ratio
      resize = null
      bar.classList.remove('is-resizing')
      layout()
      if (event.type === 'pointerup') onResizeEnd?.(tree)
    }
    bar.addEventListener('pointerup', finish)
    bar.addEventListener('pointercancel', finish)
    bar.addEventListener('lostpointercapture', finish)
    bar.addEventListener('dblclick', () => {
      divider.node.ratio = 0.5
      layout()
      onResizeEnd?.(tree)
    })
    bar.addEventListener('keydown', event => {
      const keys = divider.horizontal ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
      const index = keys.indexOf(event.key)
      if (index < 0 && event.key !== 'Home' && event.key !== 'End') return
      event.preventDefault()
      event.stopPropagation()
      const step = event.shiftKey ? 40 : 12
      const size = event.key === 'Home' ? 0 : event.key === 'End' ? divider.available : divider.size + (index ? step : -step)
      changeSize(divider, size)
      layout()
      onResizeEnd?.(tree)
    })
    dividers.push(divider)
    return divider
  }

  function changeSize(divider, value) {
    const { min, max, available } = divider
    divider.node.ratio = Math.max(min, Math.min(max, value)) / available
  }

  // 逐层汇总最小可用尺寸，装不下时仅工作区滚动，继续分屏仍能操作每个窗格。
  const minimum = new Map()
  function measure(node) {
    if (typeof node === 'string') return { width: minWidth, height: minHeight }
    const a = measure(node.first)
    const b = measure(node.second)
    const horizontal = node.axis === 'horizontal'
    const size = {
      width: horizontal ? a.width + b.width + gap : Math.max(a.width, b.width),
      height: horizontal ? Math.max(a.height, b.height) : a.height + b.height + gap
    }
    minimum.set(node, size)
    return size
  }

  function layout() {
    cancelAnimationFrame(frame)
    frame = 0
    if (!tree || typeof tree === 'string' || signal.aborted) return
    let index = 0
    function place(node, x, y, width, height) {
      if (typeof node === 'string') {
        const element = panes.get(node)
        element.classList.add('wb-pane-leaf')
        position(element, x, y, width, height)
        return
      }
      const horizontal = node.axis === 'horizontal'
      const dimension = horizontal ? 'width' : 'height'
      const available = (horizontal ? width : height) - gap
      const min = minimum.get(node.first)?.[dimension] ?? (horizontal ? minWidth : minHeight)
      const max = available - (minimum.get(node.second)?.[dimension] ?? (horizontal ? minWidth : minHeight))
      const size = Math.max(min, Math.min(max, Math.round(available * node.ratio)))
      const divider = dividers[index++] || addDivider()
      Object.assign(divider, { node, horizontal, available, size, min, max })
      const { bar } = divider
      if (bar.parentNode !== host) host.append(bar)
      bar.setAttribute('aria-orientation', horizontal ? 'vertical' : 'horizontal')
      bar.setAttribute('aria-label', horizontal ? '调整分屏宽度' : '调整分屏高度')
      bar.setAttribute('aria-valuemin', String(min))
      bar.setAttribute('aria-valuemax', String(max))
      bar.setAttribute('aria-valuenow', String(size))
      if (horizontal) {
        position(bar, x + size, y, gap, height)
        place(node.first, x, y, size, height)
        place(node.second, x + size + gap, y, available - size, height)
      } else {
        position(bar, x, y + size, width, gap)
        place(node.first, x, y, width, size)
        place(node.second, x, y + size + gap, width, available - size)
      }
    }
    const extent = minimum.get(tree)
    place(tree, 0, 0, Math.max(host.clientWidth, extent.width), Math.max(host.clientHeight, extent.height))
  }
  function scheduleLayout() {
    if (!frame && tree) frame = requestAnimationFrame(layout)
  }
  const observer = new ResizeObserver(scheduleLayout)
  observer.observe(host)

  const preview = document.createElement('div')
  preview.className = 'wb-pane-preview'
  preview.setAttribute('aria-hidden', 'true')
  // 只接管从本工作台标签或窗格标题开始的指针手势。浏览器拖放会合并跨行事件，
  // 快速越过终端时可能没有最后一次 dragover，松手必须重新核对命中位置。
  tabBar.classList.add('wb-pane-tabs')
  function clearDrag() {
    if (!drag) return
    drag.tab.classList.remove('wb-pane-source')
    if (tabBar.hasPointerCapture(drag.pointer)) tabBar.releasePointerCapture(drag.pointer)
    drag = null
    preview.remove()
  }
  function startDrag(event) {
    if (event.button !== 0 || !event.isPrimary || event.target.closest('button, input, a')) return
    const inPanel = event.currentTarget === host
    const tab = event.target.closest(inPanel ? paneHandle : tabSelector)
    if (!tab) return
    const id = inPanel ? [...panes].find(([, el]) => el.contains(tab))?.[0] : getTabId(tab)
    if (!id) return
    clearDrag()
    drag = { id, tab, pointer: event.pointerId, x: event.clientX, y: event.clientY, moving: false }
  }
  tabBar.addEventListener('pointerdown', startDrag, { signal })
  if (paneHandle) host.addEventListener('pointerdown', startDrag, { signal })
  tabBar.addEventListener('dragstart', event => {
    if (drag) event.preventDefault()
  }, { signal })
  function pointAt(event) {
    const hit = document.elementFromPoint(event.clientX, event.clientY)
    if (!hit) return null
    if (onReorder && tabBar.contains(hit)) {
      const tab = hit.closest(tabSelector)
      const id = tab && getTabId(tab)
      return id && id !== drag.id ? { reorder: id } : null
    }
    if (!host.contains(hit)) return null
    for (const [id, element] of panes) {
      if (!element.contains(hit) || (id === drag.id && !onSplitSelf)) continue
      const rect = element.getBoundingClientRect()
      const x = (event.clientX - rect.left) / rect.width
      const y = (event.clientY - rect.top) / rect.height
      const distances = [x, 1 - x, y, 1 - y]
      const nearest = Math.min(...distances)
      if (nearest > 0.35 || nearest < 0) return null
      return { id, rect, edge: edges[distances.indexOf(nearest)] }
    }
    return null
  }
  document.addEventListener('pointermove', event => {
    if (drag?.pointer !== event.pointerId) return
    if (!drag.moving) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return
      drag.moving = true
      tabBar.setPointerCapture(event.pointerId)
      drag.tab.classList.add('wb-pane-source')
    }
    const target = pointAt(event)
    if (!target?.edge) { preview.remove(); return }
    const { rect, edge } = target
    const bounds = host.getBoundingClientRect()
    const x = rect.left - bounds.left - host.clientLeft + host.scrollLeft
    const y = rect.top - bounds.top - host.clientTop + host.scrollTop
    const width = rect.width / (edge === 'left' || edge === 'right' ? 2 : 1)
    const height = rect.height / (edge === 'top' || edge === 'bottom' ? 2 : 1)
    position(preview, x + (edge === 'right' ? width : 0), y + (edge === 'bottom' ? height : 0), width, height)
    if (!preview.isConnected) host.append(preview)
  }, { capture: true, signal })
  document.addEventListener('pointerup', event => {
    if (drag?.pointer !== event.pointerId) return
    const source = drag.id
    const target = drag.moving && drag.tab.isConnected ? pointAt(event) : null
    clearDrag()
    if (target?.edge && source === target.id) onSplitSelf?.(source, target.edge)
    else if (target?.edge) onDrop(source, target.id, target.edge)
    else if (target?.reorder) onReorder(source, target.reorder)
  }, { capture: true, signal })
  document.addEventListener('pointercancel', event => {
    if (drag?.pointer === event.pointerId) clearDrag()
  }, { capture: true, signal })
  window.addEventListener('blur', clearDrag, { signal })
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !drag?.moving) return
    event.preventDefault()
    event.stopPropagation()
    clearDrag()
  }, { capture: true, signal })

  function render(next, nodes) {
    if (signal.aborted) return
    const normalized = normalizePanes(next, nodes.keys())
    const ids = paneIds(normalized)
    const active = new Map(ids.map(id => [id, nodes.get(id)]))
    const split = ids.length > 1
    for (const [id, element] of panes) {
      if (!split || active.get(id) !== element) clearPosition(element)
    }
    if (resize) {
      resize.divider.bar.classList.remove('is-resizing')
      resize = null
    }
    panes = active
    tree = normalized
    minimum.clear()
    if (split) measure(tree)
    host.classList.toggle('wb-panes-active', split)
    while (dividers.length > Math.max(0, ids.length - 1)) dividers.pop().bar.remove()
    layout()
  }
  function destroy() {
    render(null, new Map())
    events.abort()
    observer.disconnect()
    clearDrag()
    host.classList.remove('wb-pane-host')
    tabBar.classList.remove('wb-pane-tabs')
  }
  return { render, destroy }
}
