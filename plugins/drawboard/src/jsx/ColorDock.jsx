/**
 * 从底部笔色按钮展开当前纸张的色板。
 * 色板取当前纸感主题的 palette；「自动」恢复跟随主题墨色。
 */
import { useRef, useState } from 'react'

export function ColorDock({ palette, color, current, onChange }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef(null)
  const pick = value => {
    onChange(value)
    trigger.current?.focus()
    setOpen(false)
  }
  return (
    <div className="db-colordock"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !open) return
        event.preventDefault()
        trigger.current?.focus()
        setOpen(false)
      }}>
      <button type="button" ref={trigger} className="pk-btn db-action db-colordock-trigger" aria-label="笔色" style={{ '--swatch': current }}
        aria-expanded={open} aria-controls="db-colors" onClick={() => setOpen(value => !value)}>
        笔色
      </button>
      <div id="db-colors" className="db-colordock-panel" role="group" aria-label="墨色" aria-hidden={!open}>
        <button
          type="button"
          className={`db-colordock-auto${color ? '' : ' active'}`}
          title="跟随主题墨色"
          aria-pressed={!color}
          tabIndex={open ? 0 : -1}
          onClick={() => pick(null)}
        >自动</button>
        {palette.map(swatch => (
          <button
            key={swatch}
            type="button"
            className={`db-colordock-swatch${swatch === color ? ' active' : ''}`}
            style={{ background: swatch }}
            title={swatch}
            aria-label={`墨色 ${swatch}`}
            aria-pressed={swatch === color}
            tabIndex={open ? 0 : -1}
            onClick={() => pick(swatch)}
          />
        ))}
      </div>
    </div>
  )
}
