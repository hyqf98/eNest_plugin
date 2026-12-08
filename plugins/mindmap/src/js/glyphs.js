/**
 * glyphs.js —— 标记图标的路径数据（纯数据，不依赖 React 或 DOM）
 * 节点右侧的优先级、标签、链接、备注四个标记，界面（SVG）和导出图片（Canvas / SVG）
 * 都要用。路径只在这里定义一次：界面用 React 画，导出用 Path2D 描，
 * 两边不会出现「界面上一个样、导出又一个样」。
 * 坐标是 24 网格，线宽 1.6，只用描边，与 icons.jsx 的线性图标一致。
 */

export const GLYPH_GRID = 24
export const GLYPH_STROKE = 1.6
/* 图标缩小时线宽不跟着按比例缩，而是落到这个下限（屏幕像素）。
   实测：标记位 11px 时按比例线宽只有 0.73，在 2 倍导出图上几乎没有实心像素，
   只剩一圈淡影；1.4 时四个图标都清楚可辨，1.7 起笔画之间开始发挤。 */
export const GLYPH_MIN_STROKE = 1.4

/** 图标显示为 size 像素时应有的线宽（屏幕像素）：按比例缩，但不低于下限。 */
export function glyphStrokeFor(size) {
  return Math.max(GLYPH_MIN_STROKE, GLYPH_STROKE * size / GLYPH_GRID)
}

/** 每个图标是一组指令：{ d } 是路径，{ cx, cy, r } 是圆。 */
export const MARK_GLYPHS = {
  priority: [
    { d: 'M6 17v-4' },
    { d: 'M12 17V9' },
    { d: 'M18 17V5' },
  ],
  tags: [
    { d: 'M3.5 11.2V5a1.5 1.5 0 0 1 1.5-1.5h6.2a2 2 0 0 1 1.4.6l7.3 7.3a2 2 0 0 1 0 2.8l-5.7 5.7a2 2 0 0 1-2.8 0l-7.3-7.3a2 2 0 0 1-.6-1.4Z' },
    { cx: 8, cy: 8, r: 1.3 },
  ],
  link: [
    { d: 'M10 14a4 4 0 0 0 5.7 0l3.3-3.3a4 4 0 0 0-5.7-5.7l-1.3 1.3' },
    { d: 'M14 10a4 4 0 0 0-5.7 0l-3.3 3.3a4 4 0 0 0 5.7 5.7l1.3-1.3' },
  ],
  note: [
    { d: 'M6.5 3.5h8L19 8v12.5h-12.5Z' },
    { d: 'M14 3.5V8h4.5' },
    { d: 'M9 12.5h6' },
    { d: 'M9 16h4' },
  ],
}

/**
 * 把一组指令画到 Canvas 上：按 24 网格缩放到 size，图标的中心落在原点。
 * 用 Path2D 解析 SVG 路径。浏览器里它是全局的；Node 的 canvas 实现把它挂在模块上，
 * 所以允许通过 pathType 传入。拿不到 Path2D 就不画这个标记——
 * 用直线近似弧线画出来的图标必然变形，不如不画。
 */
export function strokeGlyph(ctx, name, size, { pathType = globalThis.Path2D } = {}) {
  if (typeof pathType !== 'function') return false
  const k = size / GLYPH_GRID
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  // 把 24 网格整体缩放到 size，图标左上角落在 (-size/2, -size/2)，中心正好在原点。
  // 缩放交给上下文，路径坐标保持原始网格。线宽是「世界坐标里的一像素」：
  // 调用方按导出倍率放大了整个画布，这里用 k 抵消图标自身的缩放即可。
  ctx.translate(-size / 2, -size / 2)
  ctx.scale(k, k)
  ctx.lineWidth = glyphStrokeFor(size) / k
  for (const item of MARK_GLYPHS[name] || []) {
    ctx.beginPath()
    if (item.d) ctx.stroke(new pathType(item.d))
    else { ctx.arc(item.cx, item.cy, item.r, 0, Math.PI * 2); ctx.stroke() }
  }
  ctx.restore()
  return true
}

/** 一组指令的 SVG 片段（24 网格坐标，不缩放）。 */
export function glyphSvg(name, { stroke, strokeWidth = GLYPH_STROKE } = {}) {
  const out = []
  for (const item of MARK_GLYPHS[name] || []) {
    const common = `fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"`
    if (item.d) out.push(`<path d="${item.d}" ${common}/>`)
    else out.push(`<circle cx="${item.cx}" cy="${item.cy}" r="${item.r}" ${common}/>`)
  }
  return out.join('')
}
