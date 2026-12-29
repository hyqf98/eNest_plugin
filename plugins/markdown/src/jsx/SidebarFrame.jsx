// 文档导航始终浮在编辑区上方，关闭时保留文件树、检索状态和目录授权。
import { useEffect, useLayoutEffect, useRef } from 'react'
import { Sidebar } from './Sidebar.jsx'

const widthKey = 'md.sidebarWidth'
const minWidth = 180
const maxWidth = 480

function storage() { return (window.enest || window.zapi)?.storage }

export function SidebarFrame({ open, onClose, ...props }) {
  const panelRef = useRef(null)
  const dragRef = useRef(null)
  const clickTimer = useRef(0)
  const changed = useRef(false)
  const ignoreClick = useRef(false)

  useEffect(() => {
    let active = true
    Promise.resolve().then(() => storage()?.get?.(widthKey)).then(value => {
      const width = Number(value)
      if (active && !changed.current && width >= minWidth && width <= maxWidth) {
        document.documentElement.style.setProperty('--md-sidebar-width', `${Math.round(width)}px`)
      }
    }).catch(() => {})
    return () => { active = false }
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    const panel = panelRef.current
    panel.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true })
    return () => {
      clearTimeout(clickTimer.current)
      document.body.classList.remove('md-sidebar-resizing')
      panel.style.removeProperty('--md-sidebar-width')
      dragRef.current = null
    }
  }, [open])

  const saveWidth = width => {
    changed.current = true
    if (width == null) {
      document.documentElement.style.removeProperty('--md-sidebar-width')
      Promise.resolve().then(() => storage()?.remove?.(widthKey)).catch(() => {})
      return
    }
    document.documentElement.style.setProperty('--md-sidebar-width', `${width}px`)
    Promise.resolve().then(() => storage()?.set?.(widthKey, width)).catch(() => {})
  }

  const start = event => {
    if (event.button !== 0 || !event.isPrimary) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const width = panelRef.current.getBoundingClientRect().width
    dragRef.current = { pointer: event.pointerId, start: event.clientX, width, next: width }
    ignoreClick.current = false
  }

  const move = event => {
    const drag = dragRef.current
    if (event.pointerId !== drag?.pointer) return
    const distance = event.clientX - drag.start
    if (!ignoreClick.current && Math.abs(distance) <= 3) return
    clearTimeout(clickTimer.current)
    ignoreClick.current = true
    document.body.classList.add('md-sidebar-resizing')
    drag.next = Math.max(minWidth, Math.min(maxWidth, window.innerWidth - 32, Math.round(drag.width + distance)))
    panelRef.current.style.setProperty('--md-sidebar-width', `${drag.next}px`)
  }

  const finish = event => {
    const drag = dragRef.current
    if (event.pointerId !== drag?.pointer) return
    dragRef.current = null
    document.body.classList.remove('md-sidebar-resizing')
    panelRef.current.style.removeProperty('--md-sidebar-width')
    if (ignoreClick.current && event.type === 'pointerup') saveWidth(drag.next)
  }

  return (
    <div className="md-sidebar-frame" ref={panelRef} id="md-sidebar-panel" hidden={!open}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.defaultPrevented || event.target.closest('[role="listbox"]')) return
        if (event.key !== 'Escape' && !((event.metaKey || event.ctrlKey) && event.key === '\\')) return
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}>
      <Sidebar {...props} open={open} onClose={onClose} />
      <button type="button" className="md-sidebar-handle" aria-controls="md-sidebar-panel" aria-expanded={open}
        aria-label="收起侧栏（拖动可调宽，双击恢复默认宽度）" title="收起侧栏 · 拖动调宽 · 双击复位"
        onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
        onClick={event => {
          if (event.detail === 0) { onClose(); return }
          if (ignoreClick.current) return
          clearTimeout(clickTimer.current)
          clickTimer.current = setTimeout(onClose, 240)
        }}
        onDoubleClick={() => { clearTimeout(clickTimer.current); saveWidth(null) }}
      />
    </div>
  )
}
