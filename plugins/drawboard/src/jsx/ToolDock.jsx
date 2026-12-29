/** 桌面常驻工具，小窗展开后复用同一组绘制入口。 */
import { Button, MoreMenu } from '../ui/index.jsx'
import { TOOLS } from '../js/toolset.mjs'
import '../css/toolDock.css'

const shapes = new Set(['rect', 'ellipse', 'line', 'arrow'])

export function ToolDock({ open, tool, onSelect, onImage, viewControls }) {
  const shapeItems = TOOLS.filter(([key]) => shapes.has(key)).map(([key, label, hint]) => ({
    key, label, hint, as: 'check', checked: tool === key, onCheckedChange: () => onSelect(key),
  }))
  return (
    <div className={open ? 'db-tool-dock db-tool-dock-open' : 'db-tool-dock'} role="group" aria-label="绘图工具">
      {TOOLS.filter(([key]) => !shapes.has(key)).map(([key, label, hint]) => (
        <Button key={key} className="db-action" title={hint} aria-keyshortcuts={hint}
          pressed={key === 'image' ? undefined : tool === key || (tool === 'eraser-partial' && key === 'eraser')}
          onClick={key === 'image' ? onImage : () => onSelect(key)}>{key === 'image' ? '插图' : label}</Button>
      ))}
      <MoreMenu label="图形" ariaLabel="选择图形" buttonClassName="db-action db-shapes" items={shapeItems} />
      <div className="db-narrow-control db-view-controls">{viewControls}</div>
    </div>
  )
}
