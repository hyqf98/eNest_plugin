/**
 * SessionRail — 左侧会话栏：会话列表 + 新建；折叠态由 App 控制（data-rail-collapsed）。
 * 重命名走内联输入框：window.prompt 在 Electron 渲染进程里不可用（直接返回 null），
 * 原先的「重命名」点了没有任何反应。
 */
import { useEffect, useRef, useState } from 'react'
import { MoreMenu } from '../ui/index.jsx'
import { GalleryIcon, LightbulbIcon, MessageIcon, PanelLeftIcon } from '../ui/icons.jsx'

const views = [
  { id: 'chat', label: '会话', Icon: MessageIcon },
  { id: 'inspiration', label: '灵感', Icon: LightbulbIcon },
  { id: 'library', label: '预览库', Icon: GalleryIcon },
]

/** 在三个视图之间保留同一组可聚焦的工具，历史列表独立开合。 */
export function StudioNav({ view, onView, railCollapsed, onToggleRail, onSettings }) {
  const railLabel = railCollapsed ? '展开会话列表' : '收起会话列表'
  return (
    <nav className="ig-studio-nav" aria-label="创作工具">
      <button type="button" className="ig-icon-btn pk-iconbtn" title={railLabel} aria-label={railLabel}
        aria-expanded={!railCollapsed} aria-controls="ig-session-rail" onClick={onToggleRail}>
        <PanelLeftIcon size={17} />
      </button>
      <div className="ig-studio-tools" role="group" aria-label="视图">
        {views.map(({ id, label, Icon }) => (
          <button key={id} type="button" className="ig-studio-page" title={label} aria-label={label}
            aria-pressed={view === id} onClick={() => onView(id)}>
            <Icon size={19} />
            <span>{label}</span>
          </button>
        ))}
      </div>
      <button type="button" className="ig-studio-page" title="设置" aria-label="打开设置" onClick={onSettings}>
        设置
      </button>
    </nav>
  )
}

function timeLabel(at) {
  if (!at) return ''
  const d = new Date(at)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  return `${d.getMonth() + 1}/${d.getDate()}`
}

function RenameInput({ value, onCommit, onCancel }) {
  const ref = useRef(null)
  const [text, setText] = useState(value ?? '')
  const doneRef = useRef(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    el.select()
  }, [])

  const commit = () => {
    if (doneRef.current) return
    doneRef.current = true
    onCommit(text)
  }
  const cancel = () => {
    if (doneRef.current) return
    doneRef.current = true
    onCancel()
  }

  return (
    <input
      ref={ref}
      className="ig-rail-rename"
      value={text}
      aria-label="会话名称"
      onChange={e => setText(e.target.value)}
      onBlur={commit}
      onClick={e => e.stopPropagation()}
      onKeyDown={e => {
        e.stopPropagation()
        if (e.key === 'Enter') { e.preventDefault(); commit() }
        else if (e.key === 'Escape') { e.preventDefault(); cancel() }
      }}
    />
  )
}

export function SessionRail({ sessions, activeId, onSelect, onNew, onDelete, onRename }) {
  const [renamingId, setRenamingId] = useState('')

  return (
    <aside id="ig-session-rail" className="ig-rail" aria-label="会话列表">
      <div className="ig-rail-head">
        <span className="ig-rail-title">历史会话</span>
        <button type="button" className="pk-btn" title="新建会话" aria-label="新建会话" onClick={onNew}>
          新建会话
        </button>
      </div>
      <div className="ig-rail-list">
        {sessions.length === 0 && (
          <div className="pk-empty-state is-compact" role="status"><span>暂无会话</span></div>
        )}
        {sessions.map(s => (
          <div key={s.id} className={`ig-rail-item ${s.id === activeId ? 'active' : ''}`}
            role="button" tabIndex={0}
            onClick={() => { if (renamingId !== s.id) onSelect(s.id) }}
            onKeyDown={e => { if (e.key === 'Enter' && renamingId !== s.id) onSelect(s.id) }}>
            {renamingId === s.id ? (
              <RenameInput value={s.title}
                onCommit={text => { setRenamingId(''); if (text?.trim()) onRename(s.id, text) }}
                onCancel={() => setRenamingId('')} />
            ) : (
              <>
                <span className="ig-rail-item-title" title={s.title}>{s.title}</span>
                <span className="ig-rail-item-time">{timeLabel(s.updatedAt)}</span>
                <span className="ig-rail-more">
                  <MoreMenu
                    ariaLabel="会话操作"
                    buttonClassName="ig-act-btn ig-act-icon pk-btn-sm"
                    items={[
                      { key: 'rename', label: '重命名', onSelect: () => setRenamingId(s.id) },
                      { key: 'delete', label: '删除会话', danger: true, onSelect: () => onDelete(s.id) }
                    ]}
                  />
                </span>
              </>
            )}
          </div>
        ))}
      </div>
    </aside>
  )
}
