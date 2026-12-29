/**
 * InspectorPanel —— 右侧详情：编辑选中节点的备注、链接、优先级与标签
 * 输入框里是一份草稿：打字只改草稿，失焦或按回车才一次性提交到数据层。
 * 这样一个字段连续输入只产生一条撤销记录，光标也不会因为重渲染跳动。
 * 没有选中节点、或选中的是被折叠遮住的节点时，显示空态。不直接改数据。
 */
import { useRef, useState } from 'react'
import { Select } from '../ui/index.jsx'
import { NoteIcon, LinkIcon, PriorityIcon, TagIcon, CloseIcon, MindmapIcon } from './icons.jsx'

const PRIORITIES = [
  { value: 'none', label: '不设优先级' },
  { value: 'high', label: '高' },
  { value: 'medium', label: '中' },
  { value: 'low', label: '低' },
]

const PRIORITY_COLOR = { high: 'var(--danger, #c54f46)', medium: 'var(--accent, #bd542b)', low: 'var(--ok, #318469)' }

/** 从节点取一份草稿。节点换了就重新取。 */
const draftOf = node => ({ note: node.note || '', link: node.link || '', priority: node.priority || 'none', tags: (node.tags || []).join(', ') })

function Field({ icon: Icon, label, children }) {
  return (
    <label className="mm-field">
      <span className="mm-field-label"><Icon size={12} /> {label}</span>
      {children}
    </label>
  )
}

/**
 * @param node       选中的节点（数据节点，不是场景节点）
 * @param color      这个节点所属分支的色
 * @param onChange(nodeId, patch)  提交一组字段
 * @param onClose()
 */
export function InspectorPanel({ node, color, depth, onChange, onClose }) {
  // 草稿带着它对应的是哪个节点：换节点时靠它判断手里的草稿是不是旧的。
  const [state, setState] = useState(() => ({ id: node?.id ?? null, draft: node ? draftOf(node) : null, source: node || null }))
  // 正在输入的字段：它的草稿由用户掌控，外部更新不覆盖它。
  const focusedField = useRef(null)

  // 渲染期间发现草稿对不上当前节点（换了节点、或撤销重做与 MCP 改了它），
  // 就在渲染时直接更新状态并立刻重渲染。不能用 useEffect：它要等这一帧画完才跑，
  // 从「没有选中」变成「有选中」时那一帧手里的草稿还是 null，读 .priority 会直接崩。
  // 数据层每次变更都返回新对象，所以按对象比较就能发现外部改动。
  if (node && state.id !== node.id) {
    setState({ id: node.id, draft: draftOf(node), source: node })
    focusedField.current = null
  } else if (node && state.draft && state.source !== node) {
    // 同一个节点的内容被外部改了：有焦点的字段保留用户正在输入的，其余跟随外部。
    const next = draftOf(node)
    const held = focusedField.current
    setState({ id: node.id, draft: held ? { ...next, [held]: state.draft[held] } : next, source: node })
  }

  const draft = node ? (state.draft || draftOf(node)) : null

  // 正在输入的字段失去焦点时提交：只提交有变化的字段。
  const commit = () => {
    if (!node || !draft) return
    const before = draftOf(node)
    const patch = {}
    if (draft.note !== before.note) patch.note = draft.note
    if (draft.link !== before.link) patch.link = draft.link
    if (draft.tags !== before.tags) patch.tags = draft.tags.split(/[,，]/).map(tag => tag.trim()).filter(Boolean)
    if (Object.keys(patch).length) onChange?.(node.id, patch)
  }

  if (!node) {
    return (
      <aside className="mm-inspector" aria-label="详情">
        <div className="mm-inspector-empty pk-empty-state is-compact">
          <MindmapIcon size={22} />
          <span>选中一个主题后，在这里编辑备注、链接与优先级</span>
        </div>
      </aside>
    )
  }

  const priorityColor = PRIORITY_COLOR[draft.priority] || 'var(--faint)'

  return (
    <aside className="mm-inspector" aria-label="详情" style={{ '--mm-color': color }}>
      <div className="mm-inspector-head">
        <span className="mm-inspector-swatch" aria-hidden="true" />
        <span className="mm-inspector-title" title={node.text}>{depth === 0 ? '中心主题' : node.text}</span>
        <button type="button" className="pk-btn pk-btn-sm pk-btn-ghost mm-inspector-close" onClick={onClose} aria-label="关闭详情" title="关闭详情"><CloseIcon size={14} /></button>
      </div>
      <div className="mm-inspector-body">
        <Field icon={PriorityIcon} label="优先级">
          <Select
            value={draft.priority}
            options={PRIORITIES}
            ariaLabel="优先级"
            onChange={value => { setState(prev => ({ ...prev, draft: { ...prev.draft, priority: value }, source: node })); onChange?.(node.id, { priority: value }) }}
          />
          <span className="mm-field-note" style={{ color: priorityColor }}>
            {draft.priority === 'none' ? '不标记，节点右侧不显示优先级图标' : '节点右侧会显示优先级图标'}
          </span>
        </Field>

        <Field icon={NoteIcon} label="备注">
          <textarea
            className="mm-textarea"
            value={draft.note}
            placeholder="补充说明、想法或资料，最多 4000 字"
            rows={5}
            onFocus={() => { focusedField.current = 'note' }}
            onChange={event => setState(prev => ({ ...prev, draft: { ...prev.draft, note: event.target.value }, source: node }))}
            onBlur={() => { focusedField.current = null; commit() }}
            onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); commit(); event.currentTarget.blur() } }}
          />
        </Field>

        <Field icon={LinkIcon} label="链接">
          <input
            className="pk-input"
            type="url"
            value={draft.link}
            placeholder="https://"
            spellCheck={false}
            onFocus={() => { focusedField.current = 'link' }}
            onChange={event => setState(prev => ({ ...prev, draft: { ...prev.draft, link: event.target.value }, source: node }))}
            onBlur={() => { focusedField.current = null; commit() }}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); event.currentTarget.blur() } }}
          />
          <span className="mm-field-note">只接受 http(s) 地址，其它写法会被忽略</span>
        </Field>

        <Field icon={TagIcon} label="标签">
          <input
            className="pk-input"
            type="text"
            value={draft.tags}
            placeholder="用逗号分隔，最多 8 个"
            spellCheck={false}
            onFocus={() => { focusedField.current = 'tags' }}
            onChange={event => setState(prev => ({ ...prev, draft: { ...prev.draft, tags: event.target.value }, source: node }))}
            onBlur={() => { focusedField.current = null; commit() }}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); event.currentTarget.blur() } }}
          />
        </Field>
      </div>
    </aside>
  )
}
