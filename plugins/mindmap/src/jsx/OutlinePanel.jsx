/**
 * OutlinePanel —— 左侧大纲：把可见节点按先序列成缩进列表
 * 每行是对应节点在画布上的「影子」：点一行选中节点，点行首箭头折叠或展开。
 * 折叠的子树不列出。这里的颜色圆点取节点所属分支的色，和画布上的连线一致。
 * 不直接改数据，动作通过回调交给上层。
 */
import { useMemo } from 'react'
import { NoteIcon, LinkIcon, PriorityIcon, TagIcon } from './icons.jsx'

/* 每深一级缩进多少像素 */
const INDENT = 15

/** 先序列出可见节点：折叠的后代跳过。 */
export function visibleRows(root, branchOf) {
  const rows = []
  const stack = [{ node: root, depth: 0, branch: root.id }]
  while (stack.length) {
    const { node, depth, branch } = stack.pop()
    const own = depth <= 1 ? node.id : branch
    rows.push({ node, depth, branch: own })
    if (node.collapsed) continue
    // 逆序入栈，出栈顺序才与 children 一致。
    for (let i = node.children.length - 1; i >= 0; i -= 1) stack.push({ node: node.children[i], depth: depth + 1, branch: own })
  }
  return rows
}

/** 一个节点折叠时被藏起来的主题总数：全部后代，不只是直接子节点。 */
const countDescendants = node => node.children.reduce((sum, child) => sum + 1 + countDescendants(child), 0)

const MARKS = [
  ['priority', PriorityIcon],
  ['tags', TagIcon],
  ['link', LinkIcon],
  ['note', NoteIcon],
]

/**
 * @param root        当前导图的根节点
 * @param selectedId  选中的节点
 * @param colorOf     (branchId) => 分支色
 * @param onToggleFold(nodeId)
 */
export function OutlinePanel({ root, selectedId, colorOf, onSelect, onToggleFold, onEdit }) {
  const rows = useMemo(() => visibleRows(root), [root])
  return (
    <aside className="mm-outline" aria-label="大纲">
      <div className="mm-outline-head">
        <span className="mm-outline-title">大纲</span>
      </div>
      <ul className="mm-outline-list" role="tree" aria-label="导图大纲">
        {rows.map(({ node, depth, branch }) => {
          const hasChildren = node.children.length > 0
          const marks = MARKS.filter(([key]) => (key === 'priority' ? node.priority !== 'none' : key === 'tags' ? node.tags.length : Boolean(node[key])))
          return (
            <li
              key={node.id}
              role="treeitem"
              aria-level={depth + 1}
              aria-selected={node.id === selectedId}
              aria-expanded={hasChildren ? !node.collapsed : undefined}
              className={`mm-outline-item${node.id === selectedId ? ' is-active' : ''}${node.collapsed ? ' is-folded' : ''}`}
              style={{ paddingLeft: depth * INDENT + 4 }}
              data-id={node.id}
              tabIndex={0}
              // 鼠标：按下就选中，并阻止默认行为把焦点从画布抢走（按完还能直接用快捷键）。
              onMouseDown={event => { event.preventDefault(); onSelect?.(node.id) }}
              // 键盘与辅助技术走的是 click：回车、读屏的激活都落到这里。
              // 与 onMouseDown 不冲突，选中同一个节点是幂等的。
              onClick={() => onSelect?.(node.id)}
              onKeyDown={event => {
                if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect?.(node.id) }
                else if (event.key === 'F2') { event.preventDefault(); onEdit?.(node.id) }
              }}
              onDoubleClick={() => onEdit?.(node.id)}
            >
              <button
                type="button"
                className="mm-outline-gutter"
                tabIndex={-1}
                disabled={!hasChildren}
                aria-label={node.collapsed ? '展开' : '折叠'}
                onMouseDown={event => event.stopPropagation()}
                onClick={event => { event.stopPropagation(); onToggleFold?.(node.id) }}
              >
                {/* 展开时朝下、折叠时朝右：靠样式旋转 */}
                <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg>
              </button>
              <span className="mm-outline-swatch" style={{ background: colorOf?.(branch) }} aria-hidden="true" />
              <span className="mm-outline-text" title={node.text}>{node.text}</span>
              {/* 折叠时才显示被藏起来的主题数；展开时它们就在下面 */}
              {hasChildren && node.collapsed && (() => {
                const hidden = countDescendants(node)
                return <span className="mm-outline-kids" title={`折叠了 ${hidden} 个主题`}>{hidden}</span>
              })()}
              {marks.length > 0 && (
                <span className="mm-outline-marks" aria-hidden="true">
                  {marks.map(([key, Icon]) => <Icon key={key} size={11} />)}
                </span>
              )}
            </li>
          )
        })}
      </ul>

    </aside>
  )
}
