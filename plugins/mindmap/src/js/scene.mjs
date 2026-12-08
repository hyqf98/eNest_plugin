/**
 * scene.mjs —— 视图模型：把一张导图变成「可以画出来」的全部数据
 * 输入导图文档与强调色，输出可见节点（带坐标、尺寸、行、分支色）、连线与整图范围。
 * 界面、导出图片、MCP 截图都用这一个函数，三处看到的几何与颜色完全一致。
 * 纯函数，不碰 DOM：文字尺寸由调用方通过 measure 提供默认实现。
 */

import { layoutMindmap, layoutOutline } from './layout.mjs'
import { buildEdges, edgeWidth, boundsOf } from './edges.js'
import { deriveBranchColors, deriveRootColor, toHex, mixRgb, parseHex, inkOn, contrastRatio } from './palette.mjs'
import { flattenTree } from './model.mjs'
import { measureNode } from './measure.mjs'

/* 节点内边距之外到连线的留白：连线从盒子边缘出发，文字不贴着线。 */
export const SCENE_PADDING = 24

/**
 * 一级分支 → 分支色的序号。
 * 按一级分支在树里的出现顺序取模，同一张图里位置稳定；折叠与展开不会让颜色跳。
 */
export function branchColorIndex(root) {
  const order = new Map()
  root.children.forEach((child, i) => order.set(child.id, i))
  return id => order.get(id) ?? 0
}

/**
 * 生成视图模型。
 * @param doc          导图文档 { layout, root }
 * @param options
 *   accent   壳的强调色（任意可解析的 CSS 颜色）
 *   dark     是否深色模式
 *   measure  可选，替换默认的文字尺寸函数（测试或导出时用）
 * @returns {{ nodes, edges, bounds, colors, layout }}
 */
export function buildScene(doc, { accent, dark = false, measure } = {}) {
  const layout = doc.layout === 'outline' ? 'outline' : 'mindmap'
  /* 每个节点只量一次：结果按「节点对象 + 深度」记下来，布局与后续渲染共用。 */
  const measured = new Map()
  const sizeOf = (node, depth) => {
    const key = `${depth}:${node.id}`
    let detail = measured.get(key)
    if (!detail) {
      detail = measure ? { ...measure(node, depth), lines: [node.text], fontSize: 13, padX: 6, padY: 4, lineHeight: 18, markerWidth: 0 } : measureNode(node, depth)
      measured.set(key, detail)
    }
    return { w: detail.w, h: detail.h }
  }
  const result = layout === 'outline' ? layoutOutline(doc.root, sizeOf) : layoutMindmap(doc.root, sizeOf)
  const edges = buildEdges(result.nodes)

  const colors = deriveBranchColors(accent, { dark })
  const indexOf = branchColorIndex(doc.root)
  // 根节点是实心色块：色块用单独的一档明度（见 deriveRootColor），文字取对比度更高的墨色。
  const rootColor = deriveRootColor(accent, { dark })
  const rootInk = toHex(inkOn(parseHex(rootColor)))

  const nodes = result.nodes.map(item => {
    const color = item.depth === 0 ? rootColor : colors[indexOf(item.branch) % colors.length]
    return {
      ...item,
      ...measured.get(`${item.depth}:${item.id}`),
      /* 分支色：连线、胶囊底、文字都从它派生 */
      color,
      ink: item.depth === 0 ? rootInk : null,
      /* 各类内容的有无。右侧要画哪些图标另见 markList（量宽时算好的数组）。 */
      flags: {
        fold: item.node.children.length > 0,
        note: Boolean(item.node.note),
        link: Boolean(item.node.link),
        priority: item.node.priority !== 'none',
        tags: item.node.tags.length > 0,
      },
    }
  })

  const bounds = boundsOf(nodes.map(node => ({ x: node.x, y: node.y, w: node.w, h: node.h })), SCENE_PADDING)
  return { nodes, edges, bounds, colors, layout, rootColor }
}

/**
 * 场景统计，给状态栏与 MCP 的摘要用。
 * 一次遍历算完：total 是全部节点，visible 是没被折叠遮住的节点，
 * maxDepth 按全部节点算（折叠不会让「这张图有几层」变少）。
 */
export function sceneStats(doc) {
  let total = 0, visible = 0, withNote = 0, withLink = 0, maxDepth = 0
  // 栈里每项是 [节点, 深度, 是否可见]；节点进入折叠的子树后就不再可见。
  const stack = [[doc.root, 0, true]]
  while (stack.length) {
    const [node, depth, shown] = stack.pop()
    total += 1
    if (shown) visible += 1
    maxDepth = Math.max(maxDepth, depth)
    if (node.note) withNote += 1
    if (node.link) withLink += 1
    const childShown = shown && !node.collapsed
    for (const child of node.children) stack.push([child, depth + 1, childShown])
  }
  return { total, visible, withNote, withLink, maxDepth }
}

/**
 * 一级分支胶囊底的淡色：分支色与背景按比例混合。
 * 背景色由调用方传入（随深浅色变化），不在这里写死。
 */
export function branchTint(color, background, amount = 0.14) {
  return toHex(mixRgb(parseHex(background), parseHex(color), amount))
}

/** 选中态、焦点环用的分支色加强版：浅色模式往深里调，深色模式往亮里调，保证在背景上看得见。 */
export function deepen(color, dark = false, amount = 0.18) {
  return toHex(mixRgb(parseHex(color), dark ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 }, amount))
}
