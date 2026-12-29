/** 条目列表：单行结构（首字母圆标 + 标题/站点 + 标签 + 强度）；Quick 与 Shell 共用。 */
import { useState } from 'react'
import { Button, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, PromptDialog } from '../ui/index.jsx'

const STRENGTH_LABEL = { weak: '弱', fair: '中', strong: '强' }

export function relTime(ts) {
  const delta = Date.now() - Number(ts || 0)
  if (!Number.isFinite(delta) || delta < 0) return ''
  const minutes = Math.floor(delta / 60_000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} 天前`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months} 个月前`
  return `${Math.floor(months / 12)} 年前`
}

export function StrengthDot({ level }) {
  return <span className={`pb-dot strength-${level || 'weak'}`} title={`强度：${STRENGTH_LABEL[level] || '弱'}`} aria-label={`强度${STRENGTH_LABEL[level] || '弱'}`} />
}

/** 首字符做头像：中英文都取第一个字，取不到才退回占位点。 */
function initial(entry) {
  const text = String(entry.title || '').trim()
  const first = text.slice(0, 1)
  if (!first) return '·'
  return /[a-z]/i.test(first) ? first.toUpperCase() : first
}

/**
 * 列表。selectedId 高亮；onActivate 是「主操作」（Shell=打开抽屉，Quick=复制密码）。
 * 行内不再放编辑/删除按钮：Shell 的操作在抽屉里，Quick 不编辑。
 */
export function EntryList({ entries, selectedId, onActivate, onHoverIndex, onOptionKeyDown }) {
  if (!entries.length) return null
  return (
    <div className="pb-list" role="listbox" aria-label="密码条目">
      {entries.map((entry, index) => (
        <button
          type="button"
          key={entry.id}
          role="option"
          aria-selected={entry.id === selectedId}
          className={'pb-row' + (entry.id === selectedId ? ' active' : '')}
          onClick={() => onActivate(entry)}
          onKeyDown={onOptionKeyDown}
          onFocus={onHoverIndex ? () => onHoverIndex(index) : undefined}
          onPointerMove={onHoverIndex && entry.id !== selectedId ? () => onHoverIndex(index) : undefined}
          title={`${entry.title}${entry.site ? ` · ${entry.site}` : ''}`}
        >
          <span className="pb-row-avatar" aria-hidden="true">{initial(entry)}</span>
          <span className="pb-row-main">
            <span className="pb-row-title">{entry.title}</span>
            <span className="pb-row-sub">
              {entry.site ? <span className="pb-row-site">{entry.site}</span> : null}
              {entry.username ? <span className="pb-row-user">{entry.username}</span> : null}
            </span>
          </span>
          <span className="pb-row-side">
            {entry.tags.length > 0 && (
              <span className="pb-row-tags">
                {entry.tags.slice(0, 2).map(name => <span className="pb-chip-xs" key={name}>{name}</span>)}
              </span>
            )}
            <StrengthDot level={entry.strength} />
          </span>
        </button>
      ))}
    </div>
  )
}

/** 搜索范围由当前标签决定。新建标签沿用插件的输入对话框。 */
export function TagMenu({ tags, counts, total, active, onPick, onCreate }) {
  const [creating, setCreating] = useState(false)
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button className="pb-tag-trigger" variant="ghost" aria-label={'按标签筛选，当前为' + (active || '全部')} title={active || '全部密码'}>
            <span className="pb-tag-title">{active || '全部密码'}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="pb-tag-menu" align="start" aria-label="按标签筛选">
          <DropdownMenuCheckboxItem checked={active === null} onSelect={() => onPick(null)}>
            全部密码 <span className="pb-tag-count">{total}</span>
          </DropdownMenuCheckboxItem>
          {tags.map(tag => (
            <DropdownMenuCheckboxItem key={tag.id} checked={active === tag.name} onSelect={() => onPick(tag.name)}>
              {tag.name} <span className="pb-tag-count">{counts[tag.name] || 0}</span>
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setCreating(true)}>
            <span className="pk-menu-label">新建标签</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {creating && <PromptDialog title="新建标签" placeholder="标签名称" okText="创建"
        onCancel={() => setCreating(false)} onSubmit={name => {
          if (!name) return
          setCreating(false)
          void onCreate(name)
        }} />}
    </>
  )
}
