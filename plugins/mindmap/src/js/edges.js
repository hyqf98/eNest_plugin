/**
 * edges.js —— 连线几何（纯函数，不碰 DOM）
 * 连线是导图的主角：从父节点靠子节点一侧的边缘中点出发，用三次贝塞尔曲线
 * 到子节点靠父节点一侧的边缘中点。横向导图里控制点水平拉开，向下展开时垂直拉开。
 * 线宽随深度递减，越靠外越细，整棵子树读起来像一条逐渐分叉的枝。
 */

/* 每个深度对应的线宽；超出范围的沿用最后一个。 */
export const EDGE_WIDTH = [3, 2.25, 1.5, 1.25, 1.25]

export const edgeWidth = depth => EDGE_WIDTH[Math.min(depth, EDGE_WIDTH.length - 1)]

/**
 * 计算一条连线的起点、终点与两个控制点。
 * @param parent { x, y, w, h }  父节点盒子（左上角 + 尺寸）
 * @param child  同上
 * @param dir    'right' | 'left' | 'down'
 */
export function edgeGeometry(parent, child, dir) {
  if (dir === 'down') {
    const x0 = parent.x + parent.w / 2
    const y0 = parent.y + parent.h
    const x1 = child.x + child.w / 2
    const y1 = child.y
    // 控制点在两点之间的中线上垂直拉开，曲线先竖直离开父节点、再竖直进入子节点。
    const bend = (y1 - y0) * 0.5
    return { x0, y0, x1, y1, c1x: x0, c1y: y0 + bend, c2x: x1, c2y: y1 - bend }
  }
  const toRight = dir === 'right'
  const x0 = toRight ? parent.x + parent.w : parent.x
  const y0 = parent.y + parent.h / 2
  const x1 = toRight ? child.x : child.x + child.w
  const y1 = child.y + child.h / 2
  // 控制点水平拉开：间距的一半，保证曲线在两端都是水平切线，和节点边缘垂直相接。
  const bend = Math.max(18, Math.abs(x1 - x0) * 0.5)
  return { x0, y0, x1, y1, c1x: x0 + (toRight ? bend : -bend), c1y: y0, c2x: x1 - (toRight ? bend : -bend), c2y: y1 }
}

/** 把几何转成 SVG 的 path 描写。 */
export function edgePath(geo) {
  const f = n => Math.round(n * 100) / 100
  return `M${f(geo.x0)} ${f(geo.y0)}C${f(geo.c1x)} ${f(geo.c1y)} ${f(geo.c2x)} ${f(geo.c2y)} ${f(geo.x1)} ${f(geo.y1)}`
}

/**
 * 由布局结果生成全部连线。
 * 布局节点自带 parentId 与 side（right / left / down），这里不猜父子关系与方向。
 * 折叠的节点没有可见子节点，自然不会有连线。
 * @param nodes  layout.mjs 输出的节点数组
 */
export function buildEdges(nodes) {
  const byId = new Map(nodes.map(item => [item.id, item]))
  const edges = []
  for (const item of nodes) {
    // 先判有没有父节点：根节点没有，下面的方向推断要读父节点的位置。
    const parent = item.parentId ? byId.get(item.parentId) : null
    if (!parent) continue
    // side 缺失时（旧数据或自定义布局）按横向相对位置推断，保证还能画出连线。
    const side = item.side || (item.x + item.w / 2 >= parent.x + parent.w / 2 ? 'right' : 'left')
    if (!['right', 'left', 'down'].includes(side)) continue
    edges.push({
      id: `${parent.id}->${item.id}`,
      from: parent.id,
      to: item.id,
      depth: item.depth,
      branch: item.branch,
      geo: edgeGeometry(parent, item, side),
    })
  }
  return edges
}

/** 一组盒子的包围盒。 */
export function boundsOf(boxes, padding = 0) {
  if (!boxes.length) return null
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const box of boxes) {
    x0 = Math.min(x0, box.x)
    y0 = Math.min(y0, box.y)
    x1 = Math.max(x1, box.x + box.w)
    y1 = Math.max(y1, box.y + box.h)
  }
  return { x: x0 - padding, y: y0 - padding, w: x1 - x0 + padding * 2, h: y1 - y0 + padding * 2 }
}
