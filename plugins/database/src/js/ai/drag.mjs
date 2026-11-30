const DRAG_THRESHOLD = 6

export const EDGE = 8
export const clamp = (value, min, max) => Math.max(min, Math.min(value, max))

export function bindDrag(handle, { onMove, onDragStart, onDragEnd, onClick, onDoubleClick }) {
  let activePointer = null
  let startX = 0
  let startY = 0
  let moved = false
  let lastClickAt = 0

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || activePointer !== null) return
    const control = event.target.closest?.('button, input, select, textarea, a, [contenteditable]')
    if (control && control !== handle) return
    activePointer = event.pointerId
    moved = false
    startX = event.clientX
    startY = event.clientY
    handle.setPointerCapture(activePointer)
    onDragStart?.()
  })
  handle.addEventListener('pointermove', (event) => {
    if (event.pointerId !== activePointer) return
    const dx = event.clientX - startX
    const dy = event.clientY - startY
    if (!moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) moved = true
    if (moved) onMove({ dx, dy })
  })
  const end = (event) => {
    if (event.pointerId !== activePointer) return
    activePointer = null
    if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId)
    onDragEnd?.(moved)
    if (moved || event.type !== 'pointerup') return
    const now = Date.now()
    if (onDoubleClick && now - lastClickAt < 350) onDoubleClick()
    else onClick?.()
    lastClickAt = now
  }
  handle.addEventListener('pointerup', end)
  handle.addEventListener('pointercancel', end)
  handle.addEventListener('lostpointercapture', end)
}
