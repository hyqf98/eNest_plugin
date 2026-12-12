/**
 * ColorDock —— 悬浮在画布右上角的墨色切换
 * 收起时只露一个墨点；鼠标移入或按下墨点向左展开色板，移出自动收起。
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
      onPointerEnter={event => { if (event.pointerType === 'mouse') setOpen(true) }}
      onPointerLeave={event => { if (!event.currentTarget.querySelector(':focus-visible')) setOpen(false) }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !open) return
        event.preventDefault()
        trigger.current?.focus()
        setOpen(false)
      }}>
      <button type="button" ref={trigger} className="db-colordock-trigger" title="墨色" aria-label="墨色"
        aria-expanded={open} aria-controls="db-colors" onClick={() => setOpen(true)}>
        <span className="db-colordock-dot" style={{ background: current }} />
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
