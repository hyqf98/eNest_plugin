/**
 * viewport.mjs —— 画布视口数学（纯函数，不碰 DOM）
 * 约定：世界坐标 = (屏幕坐标 - pan) / zoom；屏幕坐标 = 世界坐标 × zoom + pan。
 * 布局结果里根节点中心在原点，所以世界原点就是整图的视觉锚点。
 */

export const ZOOM_MIN = 0.2
export const ZOOM_MAX = 4
export const ZOOM_STEP = 1.1

export function makeViewport(width = 0, height = 0) {
  return { x: width / 2, y: height / 2, zoom: 1 }
}

export const screenToWorld = (vp, sx, sy) => ({ x: (sx - vp.x) / vp.zoom, y: (sy - vp.y) / vp.zoom })
export const worldToScreen = (vp, wx, wy) => ({ x: wx * vp.zoom + vp.x, y: wy * vp.zoom + vp.y })
export const panBy = (vp, dx, dy) => ({ ...vp, x: vp.x + dx, y: vp.y + dy })

const clampZoom = zoom => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom))

/** 以屏幕点 (cx, cy) 为锚缩放：该点下的世界内容保持不动。 */
export function zoomAt(vp, cx, cy, factor) {
  const zoom = clampZoom(vp.zoom * factor)
  const k = zoom / vp.zoom
  return { zoom, x: cx - (cx - vp.x) * k, y: cy - (cy - vp.y) * k }
}

/** 直接设一个缩放值（工具栏的加减号、缩放菜单用），以视口中心为锚。 */
export function zoomTo(vp, zoom, width, height) {
  return zoomAt(vp, width / 2, height / 2, clampZoom(zoom) / vp.zoom)
}

/**
 * 滚轮 → 新视口。
 *   ⌘/Ctrl + 滚轮，或 pinch（ctrlKey 为真的触控板双指捏合同样走这里）：缩放
 *   其余：平移（触控板双指滚动、鼠标滚轮都按平移处理；Shift 把纵向滚动转成横向）
 * 返回 null 表示这次事件不改变视口（例如已经缩放到头）。
 */
export function applyWheel(vp, event, { zoomStep = ZOOM_STEP } = {}) {
  if (event.ctrlKey || event.metaKey) {
    const next = zoomAt(vp, event.offsetX, event.offsetY, event.deltaY < 0 ? zoomStep : 1 / zoomStep)
    return next.zoom === vp.zoom ? null : next
  }
  const dx = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX
  const dy = event.shiftKey && !event.deltaX ? 0 : event.deltaY
  return panBy(vp, -dx, -dy)
}

/** 让一段世界坐标的范围居中并完整落进视口，四周留 padding。 */
export function fitToBounds(vp, bounds, width, height, { maxZoom = 1.5, padding = 48 } = {}) {
  if (!bounds || bounds.w <= 0 || bounds.h <= 0 || width <= 0 || height <= 0) return vp
  const zoom = clampZoom(Math.min(maxZoom, (width - padding * 2) / bounds.w, (height - padding * 2) / bounds.h))
  const cx = bounds.x + bounds.w / 2
  const cy = bounds.y + bounds.h / 2
  return { zoom, x: width / 2 - cx * zoom, y: height / 2 - cy * zoom }
}

/** 把一段世界坐标范围平移到视口中央，不改变缩放（搜索命中后居中用）。 */
export function centerOn(vp, point, width, height) {
  return { ...vp, x: width / 2 - point.x * vp.zoom, y: height / 2 - point.y * vp.zoom }
}
