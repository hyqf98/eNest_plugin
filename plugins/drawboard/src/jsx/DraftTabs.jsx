/** 页签只切换草稿。删除入口集中在草稿列表的单行菜单。 */
import { useEffect, useRef } from 'react'
import { Button } from '../ui/index.jsx'

export function DraftTabs({ drafts, activeId, onSelect, onCreate, draftsOpen, onToggleDrafts, children }) {
  const stripRef = useRef(null)

  useEffect(() => {
    stripRef.current?.querySelector('.db-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeId, drafts.length])

  return (
    <div className="db-tabs">
      <div className="db-draft-tools">
        <Button className="db-action" aria-expanded={draftsOpen} onClick={onToggleDrafts}>草稿列表</Button>
        <div className="db-tab-strip" role="tablist" aria-label="草稿页" ref={stripRef}>
          {drafts.map((draft, index) => (
            <button
              key={draft.id} type="button" role="tab" tabIndex={draft.id === activeId ? 0 : -1}
              aria-selected={draft.id === activeId} className={draft.id === activeId ? "db-tab active" : "db-tab"} title={draft.name}
              onClick={() => onSelect(draft.id)}
              onKeyDown={event => {
                if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return
                event.preventDefault()
                const offset = event.key === 'ArrowRight' ? 1 : -1
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? drafts.length - 1 : (index + offset + drafts.length) % drafts.length
                onSelect(drafts[next].id)
                stripRef.current?.children[next]?.focus()
              }}
            >
              <span className="db-tab-name">{draft.name}</span>
            </button>
          ))}
        </div>
        {!draftsOpen && <Button className="db-action db-wide-control" onClick={onCreate}>新建</Button>}
        {children}
      </div>
    </div>
  )
}
