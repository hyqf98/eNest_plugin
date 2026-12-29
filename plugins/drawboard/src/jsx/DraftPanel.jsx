/** 草稿列表按目标提供操作。改名仅在明确提交时生效。 */
import { useEffect, useRef, useState } from 'react'
import { Button, MoreMenu } from '../ui/index.jsx'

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
          <Button size="sm" onClick={() => { onCreate(); onClose() }}>新建</Button>
          <Button size="sm" onClick={onClose}>收起</Button>
        </div>
      </div>
      <ul className="db-draft-list">
        {drafts.map(draft => (
          <li key={draft.id} className={draft.id === activeId ? 'db-draft active' : 'db-draft'}>
            {renaming === draft.id ? (
              <form className="db-rename-form" onSubmit={event => {
                event.preventDefault()
                if (!name.trim()) return
                onRename(draft.id, name.trim())
                setRenaming(null)
              }}>
                <input ref={inputRef} className="pk-input db-rename" aria-label="草稿名称" value={name}
                  maxLength={60} onChange={event => setName(event.target.value)}
                  onKeyDown={event => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) {
                      event.stopPropagation()
                      if (event.key === 'Enter') event.preventDefault()
                    } else if (event.key === 'Escape') {
                      event.preventDefault()
                      setRenaming(null)
                    }
                  }} />
                <Button size="sm" onClick={() => setRenaming(null)}>取消</Button>
                <Button size="sm" type="submit" disabled={!name.trim()}>保存</Button>
              </form>
            ) : (
              <>
                <button type="button" className="db-draft-name" title={draft.name} onClick={() => { onSelect(draft.id); onClose() }}>{draft.name}</button>
                <span className="db-draft-meta">{draft.objects.filter(object => object.kind !== 'erase').length} 项</span>
                <MoreMenu label="更多" ariaLabel={draft.name + "的更多操作"} buttonClassName="db-draft-more" items={[
                  { key: 'rename', label: '重命名', onSelect: () => { setRenaming(draft.id); setName(draft.name) } },
                  { key: 'duplicate', label: '复制草稿', onSelect: () => onDuplicate(draft.id) },
                  { key: 'delete', label: '删除草稿', hint: drafts.length <= 1 ? '至少保留一份' : undefined, disabled: drafts.length <= 1, onSelect: () => onDelete(draft) },
                ]} />
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
