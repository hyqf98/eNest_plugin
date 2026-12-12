/**
 * TextEditOverlay —— 文字编辑：画布上定位 textarea，字号×zoom，失焦/⌘Enter 提交
 */
import { useEffect, useRef } from 'react'
import { worldToScreen } from '../js/viewport.mjs'

export function TextEditOverlay({ editing, vp, color, theme, onCommit, onCancel }) {
  const ref = useRef(null)

  useEffect(() => {
    if (editing && ref.current) {
      ref.current.focus({ preventScroll: true })
      ref.current.select()
    }
  }, [editing])

  if (!editing) return null
  const origin = worldToScreen(vp, editing.world.x, editing.world.y)
  const fontSize = (editing.existing?.size || editing.size || 24) * vp.zoom
  const value = editing.existing ? editing.existing.text : editing.draftText || ''
  const ink = editing.existing?.autoInk ? theme.ink : editing.existing?.color || color || theme.ink
  const commit = event => {
    const field = event.currentTarget
    const box = field.getBoundingClientRect()
    const stage = field.parentElement.getBoundingClientRect()
    onCommit(field.value, { x: box.left - stage.left - origin.x, y: box.top - stage.top - origin.y })
  }

  return (
    <textarea
      ref={ref}
      className="db-textedit"
      style={{
        '--edit-x': `${origin.x}px`, '--edit-y': `${origin.y}px`,
        '--edit-size': `${fontSize}px`,
        color: ink,
      }}
      defaultValue={value}
      placeholder="输入文字…"
      spellCheck={false}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') { e.preventDefault(); onCancel() }
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(e) }
      }}
    />
  )
}
