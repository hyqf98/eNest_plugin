/**
 * render.mjs —— 画布全量渲染与导出合成
 * 单 <canvas> dpr 缩放；viewport 一次 setTransform；对象按数组序（z 序）绘制。
 * 荧光笔：先画到临时层再以固定透明度合成，避免单笔自叠加深。
 */

import { getStroke } from 'perfect-freehand'
import { drawShape } from './roughDraw.mjs'
import { objectBBox } from './objects.mjs'

const FONT_HAND = '"LXGW WenKai Lite", "Kaiti SC", "STKaiti", serif'

/** perfect-freehand outline → Path2D */
export function strokePath(points, size, { highlighter = false, thinning = 0.55, stylus = false } = {}) {
  const strokeOpts = highlighter
    ? { size, thinning: 0, smoothing: 0.6, streamline: 0.5, cap: 'round', easing: (t) => t }
    : { size, thinning, smoothing: 0.55, streamline: 0.45, cap: 'round', join: 'round' }
  const samples = stylus ? points.map(point => [point.x, point.y, point.p ?? .5]) : points
  const outline = getStroke(samples, { ...strokeOpts, last: true, simulatePressure: !stylus })
  const path = new Path2D()
  if (outline.length) {
    path.moveTo(outline[0][0], outline[0][1])
    for (let i = 1; i < outline.length; i++) path.lineTo(outline[i][0], outline[i][1])
    path.closePath()
  }
  return path
}

function drawTextObject(ctx, obj) {
  ctx.save()
  ctx.font = `${obj.size}px ${FONT_HAND}`
  ctx.fillStyle = obj.color
  ctx.textBaseline = 'top'
  ctx.lineJoin = 'round'
  const lines = String(obj.text || '').split('\n')
  lines.forEach((line, i) => {
    ctx.fillText(line, obj.x, obj.y + i * obj.size * 1.3)
  })
  ctx.restore()
}

/** 量测文字包围盒并回填 _w（渲染循环外调用） */
export function measureText(ctx, obj) {
  ctx.save()
  ctx.font = `${obj.size}px ${FONT_HAND}`
  const lines = String(obj.text || '').split('\n')
  let w = 0
  for (const line of lines) w = Math.max(w, ctx.measureText(line || ' ').width)
  ctx.restore()
  obj._w = w
  return { w, h: lines.length * obj.size * 1.3 }
}

function drawInkObject(ctx, obj) {
  const path = strokePath(obj.points, obj.size, { highlighter: obj.highlighter, stylus: obj.stylus })
  if (obj.highlighter) {
    // 荧光笔：临时层合成固定 alpha，整笔一次上色
    ctx.save()
    ctx.globalAlpha *= 0.4
    ctx.fillStyle = obj.color
    ctx.fill(path)
    ctx.restore()
  } else {
    ctx.fillStyle = obj.color
    ctx.fill(path)
  }
}

/** 新对象淡入时长（ms）；创建时打 _born 时间戳，渲染时按剩余时间渐显 */
export const BORN_FADE_MS = 150

function bornAlpha(obj, now = performance.now()) {
  if (!obj._born) return 1
  const t = (now - obj._born) / BORN_FADE_MS
  if (t >= 1) { delete obj._born; return 1 }
  return 1 - .25 * Math.pow(1 - Math.max(0, t), 3)
}

/** 橡皮擦除笔迹：把墨迹按像素挖除（destination-out），所见即所擦 */
function drawEraseObject(ctx, obj) {
  // 擦除半径存的是屏幕像素语义，换算回世界单位与 ghost 圈一致
  const path = strokePath(obj.points, obj.size, { highlighter: true, thinning: 0 })
  ctx.save()
  ctx.globalCompositeOperation = 'destination-out'
  ctx.fillStyle = '#000'
  ctx.fill(path)
  ctx.restore()
}

/** 在已设好变换的 ctx 上按 z 序绘制全部对象 */
export function renderObjects(ctx, canvas, objects, { images = new Map(), roughness = 1, now = performance.now(), hoverImage = null, ink, animate = true } = {}) {
  for (const obj of objects) {
    const display = obj.autoInk && ink ? { ...obj, color: ink } : obj
    const alpha = animate ? bornAlpha(obj, now) : 1
    if (alpha < 1) { ctx.save(); ctx.globalAlpha = alpha }
    if (obj.kind === 'ink') drawInkObject(ctx, display)
    else if (obj.kind === 'erase') drawEraseObject(ctx, obj)
    else if (obj.kind === 'shape') drawShape(ctx, canvas, display, roughness)
    else if (obj.kind === 'text') {
      measureText(ctx, obj)
      drawTextObject(ctx, display)
    } else if (obj.kind === 'image') {
      const img = images.get(obj.blobId) || images.get(`inline:${obj.id}`)
      if (img) {
        ctx.save()
        if (hoverImage === obj.id) {
          ctx.shadowColor = 'rgba(30, 36, 46, 0.22)'
          ctx.shadowBlur = 14
          ctx.shadowOffsetY = 3
        }
        ctx.drawImage(img, obj.x, obj.y, obj.w, obj.h)
        ctx.restore()
      }
    }
    if (alpha < 1) ctx.restore()
  }
}

/** 是否还有淡入中的对象（驱动动画帧继续） */
export function anyFading(objects, now = performance.now()) {
  return objects.some((obj) => obj._born && now - obj._born < BORN_FADE_MS)
}

/** 纸面纹理（世界坐标，随缩放平移）：横线 / 方格 / 点阵 */
export function renderGrid(ctx, vp, width, height, color, mode = 'dots') {
  if (mode === 'dots') {
    const spacing = 24
    const step = spacing * vp.zoom
    if (step < 6) return
    const startX = ((vp.x % step) + step) % step
    const startY = ((vp.y % step) + step) % step
    ctx.save()
    ctx.fillStyle = color
    for (let x = startX; x < width; x += step) {
      for (let y = startY; y < height; y += step) {
        ctx.beginPath()
        ctx.arc(x, y, 1.1, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.restore()
    return
  }
  // 横线 / 方格：草稿纸的横线间隔略大于点阵，缩得太小就隐去避免糊成一片
  const spacing = mode === 'squares' ? 28 : 32
  const step = spacing * vp.zoom
  if (step < 8) return
  const startX = ((vp.x % step) + step) % step
  const startY = ((vp.y % step) + step) % step
  ctx.save()
  ctx.strokeStyle = color
  ctx.globalAlpha = 0.85
  ctx.lineWidth = 1
  ctx.beginPath()
  for (let y = startY; y < height; y += step) {
    const py = Math.round(y) + 0.5
    ctx.moveTo(0, py)
    ctx.lineTo(width, py)
  }
  if (mode === 'squares') {
    for (let x = startX; x < width; x += step) {
      const px = Math.round(x) + 0.5
      ctx.moveTo(px, 0)
      ctx.lineTo(px, height)
    }
  }
  ctx.stroke()
  ctx.restore()
}

/** 墨迹层离屏画布复用（尺寸变化时重建） */
let inkLayerCanvas = null

/** 全帧渲染（视口画布） */
export function renderFrame(ctx, canvas, { vp, dpr, objects, images, theme, settings, hoverImage = null, transparent = false, animate = true }) {
  const { width, height } = canvas
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width / dpr, height / dpr)
  if (!transparent) {
    ctx.fillStyle = theme.paper
    ctx.fillRect(0, 0, width / dpr, height / dpr)
    if (settings.grid && settings.grid !== 'none') renderGrid(ctx, vp, width / dpr, height / dpr, theme.grid, settings.grid)
  }

  const options = { images, roughness: settings.roughness, hoverImage, ink: theme.ink, animate }
  const hasErase = objects.some((o) => o.kind === 'erase')
  if (hasErase) {
    // 墨迹 + 擦除画到独立层：destination-out 只挖墨迹，不伤纸底/网格
    if (!inkLayerCanvas) inkLayerCanvas = document.createElement('canvas')
    if (inkLayerCanvas.width !== width || inkLayerCanvas.height !== height) {
      inkLayerCanvas.width = width
      inkLayerCanvas.height = height
    }
    const ictx = inkLayerCanvas.getContext('2d')
    ictx.setTransform(1, 0, 0, 1, 0, 0)
    ictx.clearRect(0, 0, width, height)
    ictx.setTransform(dpr * vp.zoom, 0, 0, dpr * vp.zoom, dpr * vp.x, dpr * vp.y)
    renderObjects(ictx, inkLayerCanvas, objects.filter(object => object.kind === 'ink' || object.kind === 'erase'), options)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(inkLayerCanvas, 0, 0)
    objects = objects.filter(object => object.kind !== 'ink' && object.kind !== 'erase')
  }

  ctx.setTransform(dpr * vp.zoom, 0, 0, dpr * vp.zoom, dpr * vp.x, dpr * vp.y)
  renderObjects(ctx, canvas, objects, options)
}

/**
 * 导出合成：按内容包围盒（世界坐标）+ padding，zoom=1 重绘到离屏画布。
 * transparent=true 时不铺纸色。返回 { canvas, dataUrl(type) } 由调用方 toDataURL。
 */
export function composeExport(objects, { images = new Map(), roughness = 1, transparent = false, paper = '#fff', ink, padding = 24, maxDim = 8192 }) {
  // 计算内容 bbox（文字需量测：用临时 ctx）
  const probe = document.createElement('canvas').getContext('2d')
  for (const obj of objects) if (obj.kind === 'text') measureText(probe, obj)
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const obj of objects) {
    if (obj.kind === 'erase') continue
    const b = objectBBox(obj)
    minX = Math.min(minX, b.x); minY = Math.min(minY, b.y)
    maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h)
  }
  if (minX === Infinity) return null
  minX -= padding; minY -= padding; maxX += padding; maxY += padding
  let w = Math.ceil(maxX - minX), h = Math.ceil(maxY - minY)
  if (w < 1 || h < 1) return null
  const scale = Math.min(1, maxDim / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.ceil(w * scale))
  canvas.height = Math.max(1, Math.ceil(h * scale))
  const ctx = canvas.getContext('2d')
  renderFrame(ctx, canvas, { vp: { x: -minX * scale, y: -minY * scale, zoom: scale }, dpr: 1,
    objects, images, transparent, theme: { paper, ink }, settings: { roughness }, animate: false })
  return { canvas, offsetX: minX, offsetY: minY, scale }
}
