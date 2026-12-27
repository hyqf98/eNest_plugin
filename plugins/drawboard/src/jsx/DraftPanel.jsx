/**
 * DraftPanel —— 侧滑草稿列表：新建/重命名/复制/删除
 */
import { useEffect, useRef, useState } from 'react'
import { ToolIcon } from './ToolDock.jsx'

export function DraftPanel({ open, drafts, activeId, onSelect, onCreate, onRename, onDuplicate, onDelete, onClose }) {
  const [renaming, setRenaming] = useState(null)
  const [name, setName] = useState('')
  const inputRef = useRef(null)

  useEffect(() => {
    if (renaming && inputRef.current) { inputRef.current.focus(); inputRef.current.select() }
  }, [renaming])

  useEffect(() => { if (!open) setRenaming(null) }, [open])

  if (!open) return null

  return (
    <div className="db-aside" role="complementary" aria-label="草稿列表">
      <div className="db-aside-head">
        <span>草稿</span>
        <div className="db-aside-actions">
          <button type="button" className="pk-btn pk-btn-sm" onClick={() => { onCreate(); onClose() }}>新建</button>
          <button type="button" className="pk-iconbtn pk-iconbtn--sm db-aside-close" aria-label="关闭草稿列表" onClick={onClose}>✕</button>
        </div>
      </div>
      <ul className="db-draft-list">
        {drafts.map((d) => (
          <li
            key={d.id}
            className={`db-draft${d.id === activeId ? ' active' : ''}`}
          >
            {renaming === d.id ? (
              <input
                ref={inputRef}
                className="pk-input db-rename"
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
                <button type="button" className="db-draft-name" title={d.name} onClick={() => { onSelect(d.id); onClose() }}>{d.name}</button>
                <span className="db-draft-meta">{d.objects.filter(object => object.kind !== 'erase').length} 项</span>
                <span className="db-draft-ops">
                  <button type="button" aria-label="重命名" title="重命名" onClick={() => { setRenaming(d.id); setName(d.name) }}><ToolIcon name="pen" size={15} /></button>
                  <button type="button" aria-label="复制草稿" title="复制草稿" onClick={() => onDuplicate(d.id)}><ToolIcon name="duplicate" size={15} /></button>
                  <button type="button" aria-label="删除草稿" title="删除草稿" className="danger" disabled={drafts.length <= 1} onClick={() => onDelete(d.id)}><ToolIcon name="delete" size={15} /></button>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
