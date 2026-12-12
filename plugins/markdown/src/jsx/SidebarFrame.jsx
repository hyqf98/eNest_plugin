import { useEffect, useRef } from 'react'
import { Sidebar } from './Sidebar.jsx'

const widthKey = 'md.sidebarWidth'
const defaultWidth = 232
const minWidth = 180
const maxWidth = 480

function storage() { return (window.enest || window.zapi)?.storage }

export function SidebarFrame({ open, toggle, triggerRef, ...props }) {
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

  useEffect(() => {
    if (!open) {
      const binding = window.PluginKit.bindHoverPanel(triggerRef.current, panelRef.current, { delay: 140, hideDelay: 260, handleClick: false })
      return () => binding.destroy()
    }
    const container = panelRef.current.parentElement
    return () => {
      clearTimeout(clickTimer.current)
      document.body.classList.remove('md-sidebar-resizing')
      container.style.removeProperty('--md-sidebar-width')
      dragRef.current = null
    }
  }, [open, triggerRef])

  const saveWidth = width => {
    changed.current = true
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
    drag.next = Math.max(minWidth, Math.min(maxWidth, window.innerWidth - 300, Math.round(drag.width + distance)))
    panelRef.current.parentElement.style.setProperty('--md-sidebar-width', `${drag.next}px`)
  }

  const finish = event => {
    const drag = dragRef.current
    if (event.pointerId !== drag?.pointer) return
    dragRef.current = null
    document.body.classList.remove('md-sidebar-resizing')
    panelRef.current.parentElement.style.removeProperty('--md-sidebar-width')
    if (ignoreClick.current && event.type === 'pointerup') saveWidth(drag.next)
  }

  return (
    <>
      <div className={open ? 'md-sidebar-docked' : 'md-sidebar-peek'} ref={panelRef} id="md-sidebar-panel">
        {!open && (
          <button type="button" className="md-sidebar-peek-expand" onClick={toggle} title="展开侧栏（常驻）" aria-label="展开侧栏">
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M3 9 9 3M9 3H4.8M9 3v4.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
        <Sidebar {...props} compact={!open} />
      </div>
      {open && (
        <button type="button" className="md-sidebar-handle" aria-controls="md-sidebar-panel" aria-expanded="true"
          aria-label="收起侧栏（拖动可调宽，双击恢复默认宽度）" title="收起侧栏 · 拖动调宽 · 双击复位"
          onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
          onClick={event => {
            if (event.detail === 0) { toggle(); return }
            if (ignoreClick.current) return
            clearTimeout(clickTimer.current)
            clickTimer.current = setTimeout(toggle, 240)
          }}
          onDoubleClick={() => { clearTimeout(clickTimer.current); saveWidth(defaultWidth) }}
        />
      )}
    </>
  )
}
