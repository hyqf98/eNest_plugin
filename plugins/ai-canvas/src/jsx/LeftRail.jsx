/**
 * LeftRail — 左缘浮动图标轨道（overlay，不占画布布局宽度）。
 * 窄条常驻：节点库（仅悬停该按钮浮出面板）/ 添加节点 / 图片素材 / 设置。
 * 节点库的提示显示在按钮上方，让开右侧列表；悬停其他按钮时节点库面板收起。
 */
import { useEffect, useRef, useState } from 'react'
import { listNodeDefs, groupNodeDefs } from '../js/nodeRegistry.mjs'
import { ToolButton } from './Toolbar.jsx'

export function LeftRail({ onAddNode, onOpenAddMenu, onOpenGallery, onOpenSettings, view, locked }) {
  const [peek, setPeek] = useState(false)
  const closeTimer = useRef(0)
  const hovered = useRef(false)
  useEffect(() => () => window.clearTimeout(closeTimer.current), [])
  const groups = groupNodeDefs(listNodeDefs())

  // 移出轨道时留一点宽限：滑到浮层要跨过间隙，立即关闭会"够不着"
  const scheduleClose = () => {
    window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => setPeek(false), 180)
  }
  const cancelClose = () => {
    window.clearTimeout(closeTimer.current)
    setPeek(true)
  }
  const closeNow = () => {
    window.clearTimeout(closeTimer.current)
    setPeek(false)
  }

  return (
    <div className={`ac-rail ${peek ? 'ac-rail-peek' : ''}`}
      onMouseLeave={scheduleClose}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) closeNow() }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !peek) return
        event.stopPropagation()
        event.currentTarget.querySelector('[aria-expanded]')?.focus()
        closeNow()
      }}>
      <div className="ac-rail-strip ac-float" role="group" aria-label="画布工具">
        <ToolButton className="ac-rail-btn" icon="library" label="节点库" side="top" aria-expanded={peek} disabled={locked}
          onMouseEnter={() => { hovered.current = !peek; cancelClose() }}
          onClick={() => {
            if (!peek || hovered.current) cancelClose()
            else closeNow()
            hovered.current = false
          }} />
        <ToolButton className="ac-rail-btn" icon="plus" label="添加节点" side="right" disabled={locked} onMouseEnter={closeNow} onClick={onOpenAddMenu} />
        <ToolButton className="ac-rail-btn" icon="image" label="图片素材" side="right" aria-pressed={view === 'gallery'}
          onMouseEnter={closeNow} onClick={onOpenGallery} />
        <span className="ac-tool-divider" />
        <ToolButton className="ac-rail-btn" icon="settings" label="设置" side="right" onMouseEnter={closeNow} onClick={onOpenSettings} />
      </div>
      {peek && !locked && (
        <aside className="ac-rail-panel" onMouseEnter={cancelClose}>
          {groups.map(group => (
            <div key={group.category} className="ac-rail-group">
              <div className="ac-rail-group-title">{group.category}</div>
              {group.defs.map(def => (
                <button type="button" key={def.type} className="ac-rail-item" draggable
                  title={def.description || def.title}
                  onDragStart={e => { e.dataTransfer.setData('application/x-ai-canvas-node', def.type); e.dataTransfer.effectAllowed = 'move' }}
                  onClick={e => { onAddNode(def.type, e.detail ? { x: e.clientX, y: e.clientY } : undefined); closeNow() }}>
                  <span className="ac-glyph" aria-hidden>{def.glyph}</span>
                  <span className="ac-rail-item-title">{def.title}</span>
                </button>
              ))}
            </div>
          ))}
        </aside>
      )}
    </div>
  )
}
