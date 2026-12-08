/**
 * layout.mjs —— 思维导图布局算法（纯函数，不碰 DOM）
 * 输入「带尺寸的树」，输出每个节点的坐标与整图范围。两种方向共用同一套排布：
 *   mindmap  根在中间，一级分支左右分列
 *   outline  根在顶上，逐层向下展开
 * 堆叠方向用经典的整洁树布局（Reingold–Tilford）：后序遍历，相邻子树按轮廓
 * 逐深度推开后取最小间距，父节点居中于首末子节点。每个节点高度可以不同
 * （文字会折行），所以轮廓按各自的真实边界计算。
 * 推进方向（离根多远）单独算：每个深度取该层最大宽度做前缀和，深一层就整体推进。
 */

export const LAYOUT_DEFAULTS = {
  /* 同级相邻节点在堆叠方向上的间距 */
  siblingGap: 10,
  /* 相邻两层之间的推进间距 */
  levelGap: 44,
  /* 根节点两侧额外留出的空隙 */
  rootGap: 20,
}

/* ---------- 排布节点 ---------- */
/* y 是相对本子树的堆叠坐标；mod 是「本子树整体再下移多少」，最后先序累加一次。
   lower[d] / upper[d] 是本子树在「相对本节点第 d 层」的下边界与上边界。 */

function measureTree(node, depth, measure, parentBranch, parentId = null) {
  const size = measure(node, depth)
  const children = node.collapsed ? [] : node.children
  // 根与一级分支各自是一个「分支」；更深的节点沿用所属一级分支。
  // 这个值原样传给子节点，否则二级以后会错拿成根的 id。
  const branch = depth <= 1 ? node.id : parentBranch
  return {
    node, depth, parentId, branch,
    side: null,
    w: size.w, h: size.h,
    y: 0, mod: 0, s: 0, t: 0,
    children: children.map(child => measureTree(child, depth + 1, measure, branch, node.id)),
    lower: [], upper: [],
  }
}

/** 相邻两棵已排好的子树之间至少要推开多少：逐深度比较前者的下边界与后者的上边界。 */
function separation(prev, cur, gap) {
  const depthCount = Math.min(prev.lower.length, cur.upper.length)
  let push = -Infinity
  for (let d = 0; d < depthCount; d += 1) {
    const need = prev.mod + prev.lower[d] + gap - (cur.mod + cur.upper[d])
    if (need > push) push = need
  }
  return push === -Infinity ? 0 : push
}

/** 后序排布一棵子树，返回它的轮廓。折叠或没有子节点时就是单独一个节点。 */
function tidy(v, gap) {
  if (!v.children.length) {
    v.lower = [v.h / 2]
    v.upper = [-v.h / 2]
    return v
  }
  for (const child of v.children) tidy(child, gap)
  for (let i = 1; i < v.children.length; i += 1) {
    v.children[i].mod += separation(v.children[i - 1], v.children[i], gap)
  }
  const first = v.children[0]
  const last = v.children[v.children.length - 1]
  v.y = (first.y + first.mod + last.y + last.mod) / 2

  const deepest = Math.max(...v.children.map(child => child.lower.length))
  const lower = new Array(deepest).fill(-Infinity)
  const upper = new Array(deepest).fill(Infinity)
  for (const child of v.children) {
    for (let d = 0; d < child.lower.length; d += 1) {
      const low = child.mod + child.lower[d]
      const up = child.mod + child.upper[d]
      if (low > lower[d]) lower[d] = low
      if (up < upper[d]) upper[d] = up
    }
  }
  v.lower = [v.y + v.h / 2, ...lower]
  v.upper = [v.y - v.h / 2, ...upper]
  return v
}

/** 把若干棵已各自排好的树从上到下排成一列，后一棵推到前一棵下方。 */
function tidyColumn(list, gap) {
  for (let i = 1; i < list.length; i += 1) {
    list[i].mod += separation(list[i - 1], list[i], gap)
  }
}

/** 先序累加 mod，得到堆叠方向上的最终坐标 s（迭代实现，深树不占调用栈）。 */
function settle(roots) {
  const stack = roots.map(root => [root, 0])
  while (stack.length) {
    const [v, acc] = stack.pop()
    v.s = v.y + v.mod + acc
    for (let i = v.children.length - 1; i >= 0; i -= 1) stack.push([v.children[i], v.mod + acc])
  }
}

function collect(roots) {
  const out = []
  const stack = roots.slice().reverse()
  while (stack.length) {
    const v = stack.pop()
    out.push(v)
    for (let i = v.children.length - 1; i >= 0; i -= 1) stack.push(v.children[i])
  }
  return out
}

/**
 * 每个深度的最大宽度 → 每一层的推进起点前缀和。
 * 列里的深度不一定从 0 开始（横向导图的一级分支深度是 1），所以按「实际出现过的
 * 深度」排序后累加，不用稀疏数组的下标：空槽读出来是 undefined，相加就成了 NaN。
 */
function levelOffsets(nodes, levelGap, extra = 0) {
  const widthByDepth = new Map()
  for (const v of nodes) {
    if (!widthByDepth.has(v.depth) || v.w > widthByDepth.get(v.depth)) widthByDepth.set(v.depth, v.w)
  }
  const depths = [...widthByDepth.keys()].sort((a, b) => a - b)
  const offsets = new Map()
  let acc = extra
  for (const d of depths) {
    offsets.set(d, acc)
    acc += widthByDepth.get(d) + levelGap
  }
  return offsets
}

function extent(items) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const item of items) {
    x0 = Math.min(x0, item.x)
    y0 = Math.min(y0, item.y)
    x1 = Math.max(x1, item.x + item.w)
    y1 = Math.max(y1, item.y + item.h)
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

const toBox = v => ({ id: v.node.id, node: v.node, parentId: v.parentId, depth: v.depth, branch: v.branch, side: v.side, x: v.x, y: v.y, w: v.w, h: v.h })

/**
 * 横向导图：根在中间，一级分支左右分列（右侧先取，与常见导图软件一致）。
 * 输出坐标以根节点中心为原点：s 是纵向，x 是横向（x/y 均为节点左上角）。
 */
export function layoutMindmap(root, measure, options = {}) {
  const { siblingGap, levelGap, rootGap } = { ...LAYOUT_DEFAULTS, ...options }
  const tree = measureTree(root, 0, measure, root.id)
  const right = [], left = []
  tree.children.forEach((child, i) => (i % 2 === 0 ? right : left).push(child))

  const placeColumn = (list, dir) => {
    // 没有分支的一侧直接跳过：对空列表求上下边界会得到 Infinity，整列居中就变成 NaN。
    if (!list.length) return []
    for (const item of list) tidy(item, siblingGap)
    tidyColumn(list, siblingGap)
    settle(list)
    const items = collect(list)
    // 整列在纵向居中于根：以整列的中点为原点。
    let top = Infinity, bottom = -Infinity
    for (const v of items) {
      top = Math.min(top, v.s - v.h / 2)
      bottom = Math.max(bottom, v.s + v.h / 2)
    }
    const mid = (top + bottom) / 2
    const offsets = levelOffsets(items, levelGap, tree.w / 2 + rootGap)
    for (const v of items) {
      v.y = v.s - mid - v.h / 2
      // 右侧：节点左边缘贴在该层起点；左侧：节点右边缘贴在该层终点（整列镜像）。
      v.x = dir > 0 ? offsets.get(v.depth) : -(offsets.get(v.depth) + v.w)
      v.side = dir > 0 ? 'right' : 'left'
    }
    return items
  }

  const items = [...placeColumn(right, 1), ...placeColumn(left, -1)]
  tree.x = -tree.w / 2
  tree.y = -tree.h / 2
  tree.depth = 0
  tree.branch = root.id
  const all = [tree, ...items]
  return { nodes: all.map(toBox), extent: extent(all) }
}

/**
 * 向下展开：根在顶上。把同一套排布转 90 度——堆叠方向是横向，推进方向是纵向。
 * 横向堆叠时节点「宽度」各异，所以把 (w, h) 对调后交给同一个算法，出来再换回来。
 */
export function layoutOutline(root, measure, options = {}) {
  const { siblingGap, levelGap } = { ...LAYOUT_DEFAULTS, ...options }
  const swapped = (node, depth) => {
    const size = measure(node, depth)
    return { w: size.h, h: size.w }
  }
  const tree = measureTree(root, 0, swapped, root.id)
  tidy(tree, siblingGap)
  settle([tree])
  const items = collect([tree])
  const offsets = levelOffsets(items, levelGap, 0)

  const all = items.map(v => {
    // s 是横向中心；w/h 在这里换回真实尺寸。
    const w = v.h, h = v.w
    return {
      id: v.node.id, node: v.node, parentId: v.parentId, depth: v.depth, branch: v.branch, side: 'down',
      x: v.s - w / 2,
      y: offsets.get(v.depth),
      w, h,
    }
  })
  return { nodes: all, extent: extent(all) }
}
