/** 悬浮工具只切换已有画板操作，保持画布坐标与桌面画板一致。 */
import { Button } from '../ui/index.jsx'
import { TOOLS, TOOL_ICONS } from '../js/toolset.mjs'
import '../css/toolDock.css'

export function ToolIcon({ name, size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={TOOL_ICONS[name]} />
    </svg>
  )
}

export function ToolButton({ name, label, hint, ...props }) {
  return (
    <Button className="db-tool-button" aria-label={label} title={hint ? `${label} (${hint})` : label} {...props}>
      <ToolIcon name={name} />
    </Button>
  )
}

export function ToolDock({ tool, onSelect, onImage }) {
  return (
    <div className="db-tool-dock" role="group" aria-label="绘图工具">
      {TOOLS.map(([name, label, hint]) => (
        <ToolButton key={name} name={name} label={label} hint={name === 'eraser' ? 'E，⇧E 局部擦除' : hint}
          aria-keyshortcuts={hint} pressed={name === 'image' ? undefined : tool === name || (tool === 'eraser-partial' && name === 'eraser')}
          onClick={name === 'image' ? onImage : () => onSelect(name)} />
      ))}
    </div>
  )
}
