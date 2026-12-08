/**
 * MindMapSvg —— 导图的纯渲染：把视图模型画成 SVG（节点、连线、折叠标记）
 * 这一层只负责「长什么样」，不处理选中、编辑、拖拽，也不碰视口。
 * 外层用 transform 缩放平移，这里画的始终是世界坐标。
 * 节点文字放在 foreignObject 里：折行、字体跟随壳、中英混排都交给 HTML 排版，
 * 自己用 SVG 的 text 逐字排会丢掉这些。连线画在节点下面。
 */
import { edgePath, edgeWidth } from '../js/edges.js'
import { branchTint, deepen } from '../js/scene.mjs'
import { FoldDot, NoteIcon, LinkIcon, PriorityIcon, TagIcon } from './icons.jsx'

/* 连线在每个深度上的透明度：越靠外越淡，和线宽一起形成「逐渐分叉」的层次。 */
const EDGE_ALPHA = [1, 0.92, 0.82, 0.72, 0.66]
/* 标记图标的尺寸与间距，与 measure.mjs 的 STYLE.markSize / markGap 相同。 */
const MARK_SIZE = 11
const MARK_GAP = 3

const cssColor = (hex, alpha = 1) => (alpha >= 1 ? hex : `${hex}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`)

/** 一个节点的 SVG 内容：底（根色块 / 一级胶囊）、文字、右侧标记。 */
function NodeShape({ node, theme, dimmed, editing }) {
  const { depth, color, ink, x, y, w, h, lines, fontSize, padX, padY, lineHeight, markerWidth, markList } = node
  const isRoot = depth === 0
  const isBranch = depth === 1
  const radius = isRoot ? Math.min(14, h / 2) : isBranch ? h / 2 : 6

  const background = isRoot ? color : isBranch ? branchTint(color, theme.surface, theme.dark ? 0.26 : 0.16) : 'transparent'
  const textColor = isRoot ? ink : isBranch ? deepen(color, theme.dark, 0.22) : theme.text


  return (
    <g
      className={`mm-node${isRoot ? ' is-root' : isBranch ? ' is-branch' : ''}${node.node.collapsed ? ' is-folded' : ''}${dimmed ? ' is-dimmed' : ''}${editing ? ' is-editing' : ''}`}
      data-id={node.id}
      transform={`translate(${x} ${y})`}
      style={{ '--mm-color': color }}
    >
      {/* 命中区域比可见盒子略大，方便点中细高的纯文字节点 */}
      <rect className="mm-node-hit" x={-6} y={-4} width={w + 12} height={h + 8} rx={radius + 4} />
      {(isRoot || isBranch) && (
        <rect className="mm-node-bg" x={0} y={0} width={w} height={h} rx={radius} ry={radius} fill={background} />
      )}
      <foreignObject x={0} y={0} width={w} height={h} className="mm-node-text-wrap">
        <div
          className="mm-node-text"
          xmlns="http://www.w3.org/1999/xhtml"
          style={{
            padding: `${padY}px ${padX}px`,
            fontSize: `${fontSize}px`,
            lineHeight: `${lineHeight}px`,
            color: textColor,
          }}
        >{lines.map((line, i) => <div key={i} className="mm-node-line">{line || '\u00a0'}</div>)}
        </div>
      </foreignObject>
      {/* 右侧标记：优先级、标签、链接、备注，各占固定宽度，从右往左排 */}
      {/* 右侧标记：顺序与宽度都来自量宽时的结果，位置和节点尺寸才对得上 */}
      {markList.length > 0 && (
        <g className="mm-node-marks" transform={`translate(${w - markerWidth + MARK_GAP} ${h / 2})`}>
          {markList.map((mark, i) => {
            const Icon = { priority: PriorityIcon, tags: TagIcon, link: LinkIcon, note: NoteIcon }[mark]
            return <g key={mark} className={`mm-mark mm-mark-${mark}`} transform={`translate(${i * (MARK_SIZE + MARK_GAP)} ${-MARK_SIZE / 2})`}><Icon size={MARK_SIZE} /></g>
          })}
        </g>
      )}
    </g>
  )
}

/** 折叠标记画在节点朝外一侧的边缘上，点它可以展开或收起。 */
function FoldBadge({ node, side }) {
  if (!node.flags?.fold) return null
  const onRight = side === 'right' || side === 'down'
  const cx = side === 'down' ? node.w / 2 : onRight ? node.w : 0
  const cy = side === 'down' ? node.h : node.h / 2
  return (
    <g className="mm-fold" data-id={node.id} transform={`translate(${cx} ${cy})`}>
      {/* 命中圆比可见的点大，容易点中 */}
      <circle className="mm-fold-hit" r={9} />
      <circle className="mm-fold-ring" r={5.5} />
      <g transform="translate(-5 -5)"><FoldDot size={10} open={false} /></g>
    </g>
  )
}

/**
 * @param scene     buildScene 的结果
 * @param theme     { surface, text, dark, border } 主题颜色，随深浅色变化
 * @param selectedId 选中的节点 id
 * @param editingId  正在编辑文字的节点 id（编辑时那个节点不画文字，让位给输入框）
 */
export function MindMapSvg({ scene, theme, selectedId = null, editingId = null, highlightIds = null }) {
  const { nodes, edges } = scene
  const byId = new Map(nodes.map(node => [node.id, node]))

  return (
    <svg className="mm-svg" xmlns="http://www.w3.org/2000/svg" data-layout={scene.layout}>
      <g className="mm-edges">
        {edges.map(edge => {
          const depth = Math.min(edge.depth, EDGE_ALPHA.length - 1)
          // 连线颜色取子节点所属分支的色：整棵子树一条色脉。
          const color = byId.get(edge.to)?.color || scene.colors[0]
          return (
            <path
              key={edge.id}
              className="mm-edge"
              data-from={edge.from}
              data-to={edge.to}
              d={edgePath(edge.geo)}
              stroke={cssColor(color, EDGE_ALPHA[depth])}
              strokeWidth={edgeWidth(edge.depth)}
              strokeLinecap="round"
              fill="none"
            />
          )
        })}
      </g>
      <g className="mm-nodes">
        {nodes.map(node => (
          <NodeShape
            key={node.id}
            node={node}
            theme={theme}
            dimmed={highlightIds ? !highlightIds.has(node.id) : false}
            editing={node.id === editingId}
          />
        ))}
      </g>
      {/* 折叠标记画在最上层，不被相邻节点盖住 */}
      <g className="mm-folds">
        {nodes.map(node => (
          <g key={node.id} transform={`translate(${node.x} ${node.y})`}>
            <FoldBadge node={node} side={node.side || 'right'} />
          </g>
        ))}
      </g>
      {selectedId && byId.has(selectedId) && (() => {
        const node = byId.get(selectedId)
        const color = deepen(node.color, theme.dark, 0.15)
        return (
          <rect
            className="mm-selection"
            x={node.x - 3}
            y={node.y - 3}
            width={node.w + 6}
            height={node.h + 6}
            rx={(node.depth <= 1 ? Math.min(14, node.h / 2) : 6) + 3}
            fill="none"
            stroke={color}
            strokeWidth={1.5}
          />
        )
      })()}
    </svg>
  )
}
