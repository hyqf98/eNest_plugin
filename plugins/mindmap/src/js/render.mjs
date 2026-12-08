/**
 * render.mjs —— 把视图模型画成图片（PNG / JPEG / SVG）
 * 界面的「导出图片」和 MCP 的截图工具共用这一个模块，两处看到的完全一致。
 * 不把屏幕上的 SVG 转成图片：节点文字放在 foreignObject 里，canvas 画 SVG 时
 * 那部分 HTML 内容经常画不出来（字体、外部资源都受限）。这里用 Canvas 2D 的
 * 文字与曲线接口自己重画一遍，坐标、折行、颜色都取自同一个视图模型。
 * 全程不依赖窗口可见：MCP 冷启动的页面是隐藏的，截图必须能离屏完成。
 */

import { edgePath, edgeWidth } from './edges.js'
import { parseHex, toHex, inkOn } from './palette.mjs'
import { branchTint, deepen, SCENE_PADDING } from './scene.mjs'
import { strokeGlyph, glyphSvg, GLYPH_STROKE } from './glyphs.js'

export const EDGE_ALPHA = [1, 0.92, 0.82, 0.72, 0.66]
/* 导出时四周至少留这么多空白（世界坐标） */
export const EXPORT_PADDING = 48
/* 单张导出图最长边的上限：再大内存和体积都不划算 */
export const MAX_DIM = 4000

/** 主题色：界面导出时传当前主题，MCP 截图默认浅色。 */
export const LIGHT_THEME = { surface: '#ffffff', text: '#292c2e', text2: '#666c70', dark: false }
export const DARK_THEME = { surface: '#17191b', text: '#eef0f3', text2: '#c3c8d0', dark: true }

const rgba = (rgb, alpha = 1) => `rgba(${Math.round(rgb.r)}, ${Math.round(rgb.g)}, ${Math.round(rgb.b)}, ${alpha})`

/** 解析 SVG 路径里的一条三次贝塞尔曲线，返回四个点（供 canvas 用）。 */
function parseEdge(d) {
  const nums = d.match(/-?[\d.]+/g).map(Number)
  return { p0: { x: nums[0], y: nums[1] }, c1: { x: nums[2], y: nums[3] }, c2: { x: nums[4], y: nums[5] }, p1: { x: nums[6], y: nums[7] } }
}

const escXml = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * 计算导出画布的范围：场景范围再外扩一圈。
 * @returns {{ x, y, w, h, scale }}  scale 是把最长边限制在 maxDim 内的缩放比例
 */
export function exportBounds(scene, { maxDim = MAX_DIM, scale = 2 } = {}) {
  const b = scene.bounds
  const w = Math.max(1, b.w + (EXPORT_PADDING - SCENE_PADDING) * 2)
  const h = Math.max(1, b.h + (EXPORT_PADDING - SCENE_PADDING) * 2)
  const k = Math.min(scale, maxDim / Math.max(w, h))
  return { x: b.x - (EXPORT_PADDING - SCENE_PADDING), y: b.y - (EXPORT_PADDING - SCENE_PADDING), w, h, scale: k }
}

/**
 * 把场景画到一个 canvas 的 2D 上下文上。
 * @param ctx       canvas 的 2D 上下文（已按 scale 放大）
 * @param scene     buildScene 的结果
 * @param theme     { surface, text, text2, dark }
 * @param options   { fontFamily, background }  背景默认取主题的面板色，透明背景传 null
 */
export function paintScene(ctx, scene, theme, { fontFamily, background, scale = 1, pathType } = {}) {
  const { nodes, edges } = scene
  const box = exportBounds(scene)
  const s = scale
  ctx.save()
  // 清空并铺底
  ctx.clearRect(0, 0, Math.ceil(box.w * s), Math.ceil(box.h * s))
  if (background !== null) {
    ctx.fillStyle = background || theme.surface
    ctx.fillRect(0, 0, Math.ceil(box.w * s), Math.ceil(box.h * s))
  }
  // 世界坐标 → 画布：减去范围左上角，再乘缩放
  ctx.translate(-box.x * s, -box.y * s)
  ctx.scale(s, s)

  /* 连线 */
  const byId = new Map(nodes.map(node => [node.id, node]))
  for (const edge of edges) {
    const color = parseHex(byId.get(edge.to)?.color || scene.colors[0])
    const alpha = EDGE_ALPHA[Math.min(edge.depth, EDGE_ALPHA.length - 1)]
    const { p0, c1, c2, p1 } = parseEdge(edgePath(edge.geo))
    ctx.strokeStyle = rgba(color, alpha)
    ctx.lineWidth = edgeWidth(edge.depth)
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(p0.x, p0.y)
    ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p1.x, p1.y)
    ctx.stroke()
  }

  /* 节点 */
  const font = fontFamily || '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif'
  for (const node of nodes) {
    const { x, y, w, h, depth, color, lines, fontSize, padX, padY, lineHeight, ink } = node
    const isRoot = depth === 0
    const isBranch = depth === 1
    const rgb = parseHex(color)
    const radius = isRoot ? Math.min(14, h / 2) : isBranch ? h / 2 : 0

    if (isRoot || isBranch) {
      ctx.fillStyle = isRoot ? rgba(rgb) : rgba(parseHex(branchTint(color, theme.surface, theme.dark ? 0.26 : 0.16)))
      roundRect(ctx, x, y, w, h, radius)
      ctx.fill()
    }

    const weight = depth === 0 ? 650 : depth === 1 ? 600 : 450
    const textColor = isRoot ? rgba(parseHex(ink || toHex(inkOn(rgb)))) : isBranch ? rgba(parseHex(deepen(color, theme.dark, 0.22))) : theme.text2
    ctx.fillStyle = textColor
    // Canvas 不认 650 这种字重，会被当成无效字体而整条回退；落到常规的几档。
    const canvasWeight = weight >= 600 ? 'bold' : weight >= 500 ? '500' : 'normal'
    ctx.font = `${canvasWeight} ${fontSize}px ${font}`
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    lines.forEach((line, i) => {
      ctx.fillText(line, x + padX, y + padY + lineHeight * (i + 0.5))
    })

    /* 右侧标记 */
    if (node.markList?.length) {
      const size = 11, gap = 3
      const startX = x + w - node.markerWidth + gap + size / 2
      node.markList.forEach((mark, i) => {
        ctx.save()
        ctx.translate(startX + i * (size + gap), y + h / 2)
        ctx.strokeStyle = mark === 'priority' ? rgba(rgb) : textColor
        strokeGlyph(ctx, mark, size, { pathType })
        ctx.restore()
      })
    }
  }

  /* 折叠标记 */
  for (const node of nodes) {
    if (!node.flags?.fold) continue
    const side = node.side || 'right'
    const onRight = side === 'right' || side === 'down'
    const cx = side === 'down' ? node.x + node.w / 2 : onRight ? node.x + node.w : node.x
    const cy = side === 'down' ? node.y + node.h : node.y + node.h / 2
    ctx.beginPath(); ctx.arc(cx, cy, 5.5, 0, Math.PI * 2)
    ctx.fillStyle = theme.surface; ctx.fill()
    ctx.strokeStyle = rgba(parseHex(node.color), 0.6); ctx.lineWidth = 1.2; ctx.stroke()
    ctx.beginPath(); ctx.arc(cx, cy, 3, 0, Math.PI * 2)
    ctx.fillStyle = rgba(parseHex(node.color)); ctx.fill()
  }

  ctx.restore()
  return box
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

/* ---------- SVG ---------- */

/**
 * 生成 SVG 字符串。文字用 <text> 元素（矢量、可选中），折行后的每一行一个 tspan。
 * 不内嵌外部字体与资源，文件自包含。
 */
export function sceneToSvg(scene, theme = LIGHT_THEME, { fontFamily, withBackground = true } = {}) {
  const box = exportBounds(scene, { scale: 1 })
  const font = escXml(fontFamily || '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif')
  const byId = new Map(scene.nodes.map(node => [node.id, node]))
  const out = []
  const ox = -box.x, oy = -box.y

  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(box.w)}" height="${Math.ceil(box.h)}" viewBox="0 0 ${Math.ceil(box.w)} ${Math.ceil(box.h)}" role="img" aria-label="mindmap">`)
  if (withBackground) out.push(`  <rect width="100%" height="100%" fill="${escXml(theme.surface)}"/>`)
  out.push('  <g transform="translate(' + ox + ' ' + oy + ')" fill="none">')

  out.push('    <g class="edges">')
  for (const edge of scene.edges) {
    const color = byId.get(edge.to)?.color || scene.colors[0]
    const alpha = EDGE_ALPHA[Math.min(edge.depth, EDGE_ALPHA.length - 1)]
    const fill = alpha >= 1 ? color : `${color}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`
    out.push(`      <path d="${edgePath(edge.geo)}" stroke="${fill}" stroke-width="${edgeWidth(edge.depth)}" stroke-linecap="round"/>`)
  }
  out.push('    </g>')

  out.push('    <g class="nodes">')
  for (const node of scene.nodes) {
    const { x, y, w, h, depth, color, lines, fontSize, padX, padY, lineHeight, ink } = node
    const isRoot = depth === 0
    const isBranch = depth === 1
    const radius = isRoot ? Math.min(14, h / 2) : isBranch ? h / 2 : 0
    if (isRoot || isBranch) {
      const fill = isRoot ? color : branchTint(color, theme.surface, theme.dark ? 0.26 : 0.16)
      out.push(`      <rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" rx="${r2(radius)}" fill="${fill}"/>`)
    }
    const weight = depth === 0 ? 650 : depth === 1 ? 600 : 450
    const textColor = isRoot ? (ink || toHex(inkOn(parseHex(color)))) : isBranch ? deepen(color, theme.dark, 0.22) : theme.text2
    out.push(`      <text x="${r2(x + padX)}" y="${r2(y + padY)}" fill="${textColor}" font-family="${font}" font-size="${r2(fontSize)}" font-weight="${weight}">`)
    lines.forEach((line, i) => {
      const ly = y + padY + lineHeight * (i + 0.5)
      out.push(`        <tspan x="${r2(x + padX)}" y="${r2(ly)}" dominant-baseline="central">${escXml(line)}</tspan>`)
    })
    out.push('      </text>')
    // 标记：路径来自 glyphs.js，与界面上的图标是同一份
    for (const [i, mark] of (node.markList || []).entries()) {
      const size = 11, gap = 3
      const cx = x + w - node.markerWidth + gap + i * (size + gap)
      const cy = y + h / 2
      const stroke = mark === 'priority' ? color : textColor
      const k = size / 24
      out.push(`      <g transform="translate(${r2(cx)} ${r2(cy)}) scale(${k})">${glyphSvg(mark, { stroke })}</g>`)
    }
  }
  out.push('    </g>')

  out.push('    <g class="folds">')
  for (const node of scene.nodes) {
    if (!node.flags?.fold) continue
    const side = node.side || 'right'
    const onRight = side === 'right' || side === 'down'
    const cx = side === 'down' ? node.x + node.w / 2 : onRight ? node.x + node.w : node.x
    const cy = side === 'down' ? node.y + node.h : node.y + node.h / 2
    out.push(`      <circle cx="${r2(cx)}" cy="${r2(cy)}" r="5.5" fill="${theme.surface}" stroke="${node.color}" stroke-opacity="0.6" stroke-width="1.2"/>`)
    out.push(`      <circle cx="${r2(cx)}" cy="${r2(cy)}" r="3" fill="${node.color}"/>`)
  }
  out.push('    </g>')
  out.push('  </g>')
  out.push('</svg>')
  return out.join('\n') + '\n'
}

const r2 = n => Math.round(n * 100) / 100

/* ---------- 生成 data URL ---------- */

/**
 * 渲染成位图的 data URL。
 * @param scene
 * @param options { format: 'png' | 'jpeg', maxDim, scale, theme, fontFamily, background, canvasFactory }
 *   canvasFactory(width, height) 返回一个 canvas；页面里默认用 document.createElement，
 *   Node 测试或后台可以传 @napi-rs/canvas 的 createCanvas。
 * @returns {{ dataUrl, width, height, bytes }}
 */
export async function sceneToImage(scene, options = {}) {
  const { format = 'png', maxDim = 1600, scale = 2, theme = LIGHT_THEME, fontFamily, background } = options
  const makeCanvas = options.canvasFactory || defaultCanvasFactory
  const box = exportBounds(scene, { maxDim, scale })
  const width = Math.max(1, Math.ceil(box.w * box.scale))
  const height = Math.max(1, Math.ceil(box.h * box.scale))
  const canvas = await makeCanvas(width, height)
  const ctx = canvas.getContext('2d')
  // JPEG 没有透明通道：不铺底的话透明处会变成黑色。
  const fill = format === 'jpeg' ? (background || theme.surface) : background
  paintScene(ctx, scene, theme, { fontFamily, background: fill, scale: box.scale, pathType: options.pathType })
  const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png'
  const dataUrl = canvas.toDataURL(mime, 0.92)
  const data = dataUrl.slice(dataUrl.indexOf(',') + 1)
  return { dataUrl, data, mimeType: mime, width, height, bytes: Math.floor(data.length * 0.75) }
}

function defaultCanvasFactory(width, height) {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    return canvas
  }
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height)
  throw new Error('当前环境没有可用的画布')
}

/** 一段 base64 解码后有多少字节：每 4 个字符 3 个字节，结尾的填充不算。 */
export function base64Bytes(data) {
  const text = String(data ?? '')
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0
  return Math.floor(text.length * 0.75) - padding
}
