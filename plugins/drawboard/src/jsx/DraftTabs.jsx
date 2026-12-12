/**
 * DraftTabs —— 工具栏下方草稿 Tab 条：点击切换 / 双击重命名 / 中键或 × 关闭 / + 新建
 * 多于 8 个时可横向滚动；与侧栏草稿列表共用同一套草稿操作。
 */
import { useEffect, useRef, useState } from 'react'
import { ToolButton } from './ToolDock.jsx'
import { modLabel } from '@enest/plugin-kit/workbench'

export function DraftTabs({ drafts, activeId, onSelect, onCreate, onRename, onDelete, draftsOpen, onToggleDrafts, onUndo, onRedo, canUndo, canRedo }) {
  const [renaming, setRenaming] = useState(null)
  const [name, setName] = useState('')
  const inputRef = useRef(null)
  const stripRef = useRef(null)

  useEffect(() => {
    if (renaming && inputRef.current) { inputRef.current.focus(); inputRef.current.select() }
  }, [renaming])

  // 活跃 Tab 滚入视野
  useEffect(() => {
    const strip = stripRef.current
    const active = strip?.querySelector('.db-tab.active')
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeId, drafts.length])

  const closeTab = (e, id) => {
    e.stopPropagation()
    onDelete(id)
  }

  return (
    <div className="db-tabs">
      <ToolButton name="drafts" label="草稿列表" aria-expanded={draftsOpen} onClick={onToggleDrafts} />
      <div className="db-tab-strip" role="tablist" aria-label="草稿页" ref={stripRef}>
        {drafts.map((d) => (
          <div
            key={d.id}
            role="tab"
            tabIndex={d.id === activeId ? 0 : -1}
            aria-selected={d.id === activeId}
            className={`db-tab${d.id === activeId ? ' active' : ''}`}
            title={`${d.name}（双击重命名，中键关闭）`}
            onClick={() => onSelect(d.id)}
            onKeyDown={event => {
              if (event.target !== event.currentTarget) return
              if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              const index = drafts.indexOf(d)
              const offset = event.key === 'ArrowRight' ? 1 : -1
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? drafts.length - 1 : (index + offset + drafts.length) % drafts.length
              onSelect(drafts[next].id)
              stripRef.current?.children[next]?.focus()
            }}
            onDoubleClick={() => { setRenaming(d.id); setName(d.name) }}
            onAuxClick={(e) => { if (e.button === 1) closeTab(e, d.id) }}
          >
            {renaming === d.id ? (
              <input
                ref={inputRef}
                className="pk-input db-tab-rename"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Enter') { onRename(d.id, name.trim() || d.name); setRenaming(null) }
                  if (e.key === 'Escape') setRenaming(null)
                }}
                onBlur={() => { onRename(d.id, name.trim() || d.name); setRenaming(null) }}
              />
            ) : (
              <>
                <span className="db-tab-name">{d.name}</span>
                {drafts.length > 1 && (
                  <button
                    type="button"
                    className="db-tab-close"
                    aria-label={`关闭 ${d.name}`}
                    title="关闭草稿"
                    onClick={(e) => closeTab(e, d.id)}
                  >✕</button>
                )}
              </>
            )}
          </div>
        ))}
      </div>
      <button type="button" className="db-tab db-tab-new" aria-label="新建草稿" title="新建草稿" onClick={onCreate}>＋</button>
      <div className="db-history" role="group" aria-label="编辑历史">
        <ToolButton name="undo" label="撤销" hint={`${modLabel()}Z`} onClick={onUndo} disabled={!canUndo} />
        <ToolButton name="redo" label="重做" hint={`${modLabel()}⇧Z`} onClick={onRedo} disabled={!canRedo} />
      </div>
    </div>
  )
}
