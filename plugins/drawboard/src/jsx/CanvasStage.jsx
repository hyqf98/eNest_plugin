/**
 * CanvasStage —— 画布区：单 canvas 渲染 + screen 空间 DOM 覆盖层
 * 指针事件状态机（绘制/平移/框选/拖动/缩放手柄）在本组件内闭环，
 * 通过 props 与 App 交换文档对象与视口。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { hitChain, eraseInkSplit, marqueeSelect, objectBBox, selectionBBox, translateObject, scaleObject, hitImage, isLinear, linearPoints, linearMidpoints, setLinearPoints, rectRoundness, RECT_ROUND_LIMIT, uid } from '../js/objects.mjs'
import { applyWheel, screenToWorld, worldToScreen } from '../js/viewport.mjs'
import { renderFrame, anyFading } from '../js/render.mjs'
import { toolCursor, grabCursor } from '../js/cursors.mjs'
import { resolveInkColor } from '../js/theme.mjs'

const HANDLES = [
  { id: 'nw', fx: 0, fy: 0 }, { id: 'n', fx: 0.5, fy: 0 }, { id: 'ne', fx: 1, fy: 0 },
  { id: 'e', fx: 1, fy: 0.5 }, { id: 'se', fx: 1, fy: 1 }, { id: 's', fx: 0.5, fy: 1 },
  { id: 'sw', fx: 0, fy: 1 }, { id: 'w', fx: 0, fy: 0.5 },
]

function shapeGeometry(shape) {
  if (isLinear(shape)) return shape
  const { x, y, x2, y2, ...attributes } = shape
  return { ...attributes, x: Math.min(x, x2), y: Math.min(y, y2), w: Math.abs(x2 - x), h: Math.abs(y2 - y) }
}

const reducedMotion = () => document.documentElement.dataset.anim === 'low' || window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function CanvasStage(props) {
  const {
    objectsRef, images, vp, setVp, tool, settings, theme,
    selection, setSelection,
    onCommitObjects, // (nextObjects | mutator(objects), {snapshot:boolean}) 文档变更入口
    objectsTick = 0, // 对象版本号：橡皮/移动拖动中每步变化，驱动实时重绘
    onAddObject, onDocumentChange,
    onTextEdit, spaceDown, transparent = false, onGestureStart, onGestureEnd,
  } = props

  const canvasRef = useRef(null)
  const wrapRef = useRef(null)
  const rafRef = useRef(0)
  const renderRef = useRef(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [marquee, setMarquee] = useState(null)      // screen 坐标选框
  const draftInkRef = useRef(null)                  // 正在画的墨迹/擦除笔迹（ref 存点，避免 stale closure 丢点）
  const [draftInkTick, setDraftInkTick] = useState(0) // 仅驱动重绘
  const dragRef = useRef(null)                      // 指针会话状态
  const cycleRef = useRef(null)                     // 层叠循环选中：同点连击位置（screen）
  const eraseGhostRef = useRef(null)                // 橡皮圆圈指示（屏幕空间 {x,y,r}；null 隐藏）
  const [hoverImage, setHoverImage] = useState(null)
  const erasing = tool === 'eraser' || tool === 'eraser-partial'

  /* ---- 尺寸观测：RO 为主，resize + 低频轮询兜底（部分 webview 对 0 尺寸起始元素不触发 RO） ---- */
  const measure = useCallback(() => {
    const el = wrapRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setSize((prev) => (Math.round(r.width) === prev.w && Math.round(r.height) === prev.h ? prev : { w: Math.round(r.width), h: Math.round(r.height) }))
  }, [])
  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    measure()
    window.addEventListener('resize', measure)
    const poll = setInterval(measure, 500)
    return () => {
      ro.disconnect(); window.removeEventListener('resize', measure); clearInterval(poll)
      cancelAnimationFrame(rafRef.current)
      if (dragRef.current?.panFrame) cancelAnimationFrame(dragRef.current.panFrame)
    }
  }, [measure])

  /* ---- 渲染循环（视口/文档/主题变化时重绘） ---- */
  const draftShapeRef = useRef(null)                 // 正在拖拽的图形（ref 同步，state 驱动重绘）
  const [shapeTick, setShapeTick] = useState(0)
  const scheduleRender = useCallback(() => {
    if (rafRef.current) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0
      renderRef.current?.()
    })
  }, [])

  useLayoutEffect(() => {
    renderRef.current = () => {
      const canvas = canvasRef.current
      if (!canvas) return
      const dpr = window.devicePixelRatio || 1
      if (canvas.width !== Math.round(size.w * dpr) || canvas.height !== Math.round(size.h * dpr)) {
        canvas.width = Math.round(size.w * dpr)
        canvas.height = Math.round(size.h * dpr)
      }
      const ctx = canvas.getContext('2d')
      let objects = objectsRef.current
      if (draftInkRef.current) objects = [...objects, draftInkRef.current]
      if (draftShapeRef.current) objects = [...objects, shapeGeometry(draftShapeRef.current)]
      renderFrame(ctx, canvas, { vp, dpr, objects, images, theme, settings, hoverImage: tool === 'select' ? hoverImage : null, transparent, animate: !reducedMotion() })
      // 橡皮活动时的圆圈指示（屏幕空间）
      const eraseRef = eraseGhostRef.current
      if (eraseRef && erasing) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        ctx.beginPath()
        ctx.arc(eraseRef.x, eraseRef.y, eraseRef.r, 0, Math.PI * 2)
        ctx.strokeStyle = 'rgba(90, 98, 110, 0.85)'
        ctx.lineWidth = 1.25
        ctx.stroke()
        ctx.fillStyle = 'rgba(255, 255, 255, 0.22)'
        ctx.fill()
      }
    }
    scheduleRender()
  }, [size, vp, images, theme, settings, objectsRef, draftInkTick, objectsTick, shapeTick, transparent, tool, hoverImage, erasing, scheduleRender])

  /* ---- 淡入动画驱动：有 _born 未到期对象时连续补帧 ---- */
  useEffect(() => {
    if (reducedMotion() || !anyFading(objectsRef.current)) return
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      if (!anyFading(objectsRef.current)) { cancelAnimationFrame(raf); raf = 0; scheduleRender(); return }
      scheduleRender()
    }
    raf = requestAnimationFrame(tick)
    return () => { if (raf) cancelAnimationFrame(raf) }
  }, [objectsTick, objectsRef, scheduleRender])

  /* ---- 光标 ---- */
  const cursor = spaceDown ? grabCursor().cursor : toolCursor(erasing ? 'eraser' : tool, settings, theme)

  /* ---- 指针事件 ---- */
  const pointerPos = (e) => {
    const rect = canvasRef.current.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  /**
   * 当前选中对象的全部控制柄（屏幕坐标）。渲染与命中共用这一份，两边不会对不上。
   *  - resize：缩放柄（四角 + 四边中点）
   *  - corner：矩形的圆角柄，在左上角内侧；拖动同时改四个角
   *  - circle：椭圆的正圆柄，在选框上方外侧；点一下以短边为准变成正圆
   *  - point：线/箭头的端点（起点、终点）
   *  - mid：线/箭头每一段的中点；拖动会在这一段里插入中间点，直线随之变弯
   *
   * 线/箭头不显示缩放柄：包围盒在垂直于线的方向上厚度为 0，拉边柄改不了任何东西，
   * 角柄又与端点柄重合。它的长度与方向靠端点，弯曲靠中点，整体移动靠拖线身。
   */
  const controlHandles = () => {
    if (selection.length !== 1) return null
    const obj = objectsRef.current.find((o) => o.id === selection[0])
    if (!obj) return null
    const b = objectBBox(obj)
    const toScreen = (x, y) => ({ x: x * vp.zoom + vp.x, y: y * vp.zoom + vp.y })
    const list = []
    if (!isLinear(obj)) {
      for (const h of HANDLES) list.push({ id: `resize:${h.id}`, kind: 'resize', handle: h.id, ...toScreen(b.x + b.w * h.fx, b.y + b.h * h.fy) })
    }
    if (obj.kind === 'shape' && obj.type === 'rect') {
      const inset = Math.min(rectRoundness(obj) + 10 / vp.zoom, Math.min(b.w, b.h) / 2)
      list.push({ id: 'corner', kind: 'corner', ...toScreen(b.x + inset, b.y + inset) })
    }
    if (obj.kind === 'shape' && obj.type === 'ellipse') {
      list.push({ id: 'circle', kind: 'circle', ...toScreen(b.x + b.w / 2, b.y - 14 / vp.zoom) })
    }
    if (isLinear(obj)) {
      const pts = linearPoints(obj)
      pts.forEach((p, index) => {
        if (index === 0 || index === pts.length - 1) list.push({ id: `point:${index}`, kind: 'point', index, ...toScreen(p.x, p.y) })
      })
      linearMidpoints(pts).forEach((m) => list.push({ id: `mid:${m.index}`, kind: 'mid', index: m.index, ...toScreen(m.x, m.y) }))
    }
    return { obj, list }
  }

  const hitHandle = (pos) => {
    const handles = controlHandles()
    if (!handles) return null
    // 后加的柄（圆角 / 正圆 / 端点 / 中点）优先：它们可能与缩放柄重合，专用的那个应该先被点到
    for (let i = handles.list.length - 1; i >= 0; i--) {
      const h = handles.list[i]
      if (Math.abs(pos.x - h.x) <= 7 && Math.abs(pos.y - h.y) <= 7) return { ...h, obj: handles.obj }
    }
    return null
  }

  const onPointerDown = (e) => {
    if (e.button === 2) return // 右键由 contextmenu 处理
    onGestureStart?.()
    const pos = pointerPos(e)
    const world = screenToWorld(vp, pos.x, pos.y)
    // setPointerCapture 在部分 webview/合成事件下会抛 NotFoundError，失败不致命（pointerup 由 window 兜底）
    try { canvasRef.current.setPointerCapture(e.pointerId) } catch { /* noop */ }

    // 空格或中键：平移
    if (spaceDown || e.button === 1) {
      dragRef.current = { mode: 'pan', last: pos }
      return
    }

    // 选择工具
    if (tool === 'select') {
      const hh = hitHandle(pos)
      if (hh) {
        const obj = objectsRef.current.find((o) => o.id === hh.obj.id)
        if (obj) {
          const common = { id: obj.id, startWorld: world, moved: false }
          if (hh.kind === 'resize') {
            // 椭圆按住 Shift 拖边柄：保持宽高比（等比缩放）
            const keepRatio = obj.kind === 'shape' && obj.type === 'ellipse' && e.shiftKey
            dragRef.current = { ...common, mode: 'resize', handle: hh.handle, startBBox: objectBBox(obj), original: structuredClone(obj), keepRatio }
          } else if (hh.kind === 'corner') {
            dragRef.current = { ...common, mode: 'roundness', startRadius: rectRoundness(obj) }
          } else if (hh.kind === 'circle') {
            // 一次性动作，不需要拖动：以短边为准变成正圆，中心不动
            const side = Math.min(obj.w, obj.h)
            const cx = obj.x + obj.w / 2, cy = obj.y + obj.h / 2
            onCommitObjects((objects) => {
              const target = objects.find((o) => o.id === obj.id)
              if (target) { target.w = side; target.h = side; target.x = cx - side / 2; target.y = cy - side / 2 }
            })
            onDocumentChange?.()
            onGestureEnd?.()
            return
          } else if (hh.kind === 'point') {
            dragRef.current = { ...common, mode: 'endpoint', index: hh.index, before: linearPoints(obj) }
          } else if (hh.kind === 'mid') {
            // 从这一段的中点拖出一个中间点：直线变成过三点的平滑曲线
            dragRef.current = { ...common, mode: 'midpoint', index: hh.index, before: linearPoints(obj) }
          }
          return
        }
      }
      // 同点层叠循环：连点同一位置在叠放对象间切换（第一个命中选中后，再点跳到其下的候选）
      const { strict, interior } = hitChain(objectsRef.current, world.x, world.y, 6 / vp.zoom)
      const candidates = strict.length ? strict : interior
      if (candidates.length) {
        const prev = selection.length === 1 ? selection[0] : null
        const prevIdx = prev ? candidates.findIndex((o) => o.id === prev) : -1
        const sameSpot = Math.hypot(pos.x - (cycleRef.current?.x ?? -1e4), pos.y - (cycleRef.current?.y ?? -1e4)) < 6
        const hit = (prevIdx >= 0 && candidates.length > 1 && sameSpot)
          ? candidates[(prevIdx + 1) % candidates.length]
          : candidates[0]
        cycleRef.current = { x: pos.x, y: pos.y }
        const multi = e.shiftKey
        let nextSel
        if (multi) nextSel = selection.includes(hit.id) ? selection.filter((id) => id !== hit.id) : [...selection, hit.id]
        else nextSel = selection.includes(hit.id) ? selection : [hit.id]
        setSelection(nextSel)
        dragRef.current = { mode: 'move', ids: nextSel, hit: hit.id, multi, last: pos, moved: false, from: world }
        return
      }
      cycleRef.current = null
      if (!e.shiftKey) setSelection([])
      dragRef.current = { mode: 'marquee', start: pos, additive: e.shiftKey, base: e.shiftKey ? [...selection] : [] }
      return
    }

    if (erasing) {
      dragRef.current = { mode: 'erase', partial: tool === 'eraser-partial' || e.shiftKey }
      eraseGhostRef.current = { x: pos.x, y: pos.y, r: settings.eraserSize / 2 }
      runErase(world)
      return
    }
    // 文字：记下位置，pointerup 后再弹编辑框（press 期间 focus 会被指针交互夺回，导致 overlay 立即 blur 消失）
    if (tool === 'text') {
      dragRef.current = { mode: 'placeText', world }
      return
    }

    // 墨迹
    if (tool === 'pen' || tool === 'highlighter') {
      const size2 = tool === 'highlighter' ? settings.highlightWidth : settings.strokeWidth
      const color = resolveInkColor(settings, theme, tool)
      const first = { x: world.x, y: world.y, p: e.pressure > 0 ? e.pressure : 0.5 }
      draftInkRef.current = { id: 'draft', kind: 'ink', points: [first], color, autoInk: !settings.color && tool === 'pen', stylus: e.pointerType === 'pen', size: size2, highlighter: tool === 'highlighter' }
      setDraftInkTick((n) => n + 1)
      dragRef.current = { mode: 'ink' }
      return
    }

    // 图形
    if (['rect', 'ellipse', 'line', 'arrow'].includes(tool)) {
      draftShapeRef.current = { id: 'draft-shape', kind: 'shape', type: tool, x: world.x, y: world.y, x2: world.x, y2: world.y, color: settings.color || theme.ink, autoInk: !settings.color, stroke: Math.max(settings.strokeWidth, 1.5), seed: (Math.random() * 2000) | 0, fill: 'none' }
      setShapeTick((n) => n + 1)
      dragRef.current = { mode: 'shape' }
      return
    }
  }

  const runErase = (world) => {
    const drag = dragRef.current
    const radius = settings.eraserSize / 2 / vp.zoom
    const objects = objectsRef.current
    let next
    if (drag.partial) {
      let changed = false
      next = objects.flatMap(object => {
        if (object.kind !== 'ink') return object
        const split = eraseInkSplit(object, world.x, world.y, radius)
        if (!split) return object
        changed = true
        return split.pieces.map((points, index) => ({ ...object, id: index ? uid() : object.id, points }))
      })
      if (!changed) return
    } else {
      const hit = new Set(hitChain(objects, world.x, world.y, radius).strict)
      if (!hit.size) return
      next = objects.filter(object => !hit.has(object))
    }
    onCommitObjects(() => next, { snapshot: !drag.didSnapshot })
    if (selection.length) setSelection([])
    drag.didSnapshot = true
  }

  const onPointerMove = (e) => {
    const pos = pointerPos(e)
    const world = screenToWorld(vp, pos.x, pos.y)
    const drag = dragRef.current

    // 橡皮圆圈跟随光标（无论是否按下）
    if (erasing || drag?.mode === 'erase') {
      const was = eraseGhostRef.current
      eraseGhostRef.current = { x: pos.x, y: pos.y, r: settings.eraserSize / 2 }
      if (!drag || drag.mode !== 'erase' || was?.x !== pos.x || was?.y !== pos.y) scheduleRender()
    }

    if (!drag) {
      if (tool === 'select') {
        const hit = objectsRef.current.findLast(object => object.kind === 'image' && hitImage(object, world.x, world.y))
        setHoverImage(hit?.id ?? null)
      }
      return
    }

    if (drag.mode === 'pan') {
      // 平移增量走 ref 累积 + rAF 单次提交：多 move 同帧到达时不受 React 批处理/闭包影响
      drag.panAcc = (drag.panAcc || { x: 0, y: 0 })
      drag.panAcc.x += pos.x - drag.last.x
      drag.panAcc.y += pos.y - drag.last.y
      drag.last = pos
      if (!drag.panFrame) {
        drag.panFrame = requestAnimationFrame(() => {
          drag.panFrame = 0
          const acc = drag.panAcc || { x: 0, y: 0 }
          drag.panAcc = { x: 0, y: 0 }
          if (acc.x || acc.y) setVp((prev) => ({ ...prev, x: prev.x + acc.x, y: prev.y + acc.y }))
        })
      }
      return
    }

    if (drag.mode === 'ink' && draftInkRef.current) {
      const pts = draftInkRef.current.points
      const last = pts[pts.length - 1]
      const dist = Math.hypot(world.x - last.x, world.y - last.y)
      if (dist > 1.2 / vp.zoom) {
        const pressure = e.pressure > 0 ? e.pressure : Math.max(0.15, Math.min(1, 0.5 - dist * 0.02 * vp.zoom))
        pts.push({ x: world.x, y: world.y, p: pressure })
        setDraftInkTick((n) => n + 1)
      }
      return
    }

    if (drag.mode === 'shape' && draftShapeRef.current) {
      const ds = draftShapeRef.current
      let next = { ...ds, x2: world.x, y2: world.y }
      if (e.shiftKey) {
        // shift 约束：矩形正方、椭圆正圆、线 45°
        if (ds.type === 'line' || ds.type === 'arrow') {
          const dx = world.x - ds.x, dy = world.y - ds.y
          const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
          const len = Math.hypot(dx, dy)
          next = { ...next, x2: ds.x + Math.cos(ang) * len, y2: ds.y + Math.sin(ang) * len }
        } else {
          const s = Math.max(Math.abs(world.x - ds.x), Math.abs(world.y - ds.y))
          next = { ...next, x2: ds.x + Math.sign(world.x - ds.x || 1) * s, y2: ds.y + Math.sign(world.y - ds.y || 1) * s }
        }
      }
      draftShapeRef.current = next
      setShapeTick((n) => n + 1)
      return
    }

    if (drag.mode === 'erase') {
      runErase(world)
      return
    }

    if (drag.mode === 'roundness') {
      // 往选框中心拖 = 变圆，往左上角拖 = 变直；按对角线方向的投影算增量（世界单位）
      const obj = objectsRef.current.find((o) => o.id === drag.id)
      if (!obj) return
      const b = objectBBox(obj)
      const diag = Math.hypot(b.w, b.h) || 1
      const ux = b.w / diag, uy = b.h / diag
      const delta = (world.x - drag.startWorld.x) * ux + (world.y - drag.startWorld.y) * uy
      const next = Math.max(0, Math.min(Math.min(RECT_ROUND_LIMIT, Math.min(obj.w, obj.h) / 2), drag.startRadius + delta))
      if (next === rectRoundness(obj)) return
      onCommitObjects((objects) => { const t = objects.find((o) => o.id === obj.id); if (t) t.roundness = next }, { snapshot: !drag.didSnapshot })
      drag.didSnapshot = true
      return
    }

    if (drag.mode === 'endpoint') {
      // 拖动起点 / 终点：其余点不动
      const obj = objectsRef.current.find((o) => o.id === drag.id)
      if (!obj) return
      const pts = drag.before.map((p) => ({ ...p }))
      pts[drag.index] = { x: world.x, y: world.y }
      if (!drag.didSnapshot && Math.hypot(world.x - drag.startWorld.x, world.y - drag.startWorld.y) * vp.zoom < 3) return
      onCommitObjects((objects) => { const t = objects.find((o) => o.id === obj.id); if (t) setLinearPoints(t, pts) }, { snapshot: !drag.didSnapshot })
      drag.didSnapshot = true
      return
    }

    if (drag.mode === 'midpoint') {
      const obj = objectsRef.current.find((o) => o.id === drag.id)
      if (!obj) return
      // 在第 index-1 与 index 之间插入一个新点并跟随指针
      const pts = drag.before.slice(0, drag.index).map((p) => ({ ...p }))
      pts.push({ x: world.x, y: world.y })
      for (let i = drag.index; i < drag.before.length; i++) pts.push({ ...drag.before[i] })
      if (!drag.didSnapshot && Math.hypot(world.x - drag.startWorld.x, world.y - drag.startWorld.y) * vp.zoom < 3) return
      onCommitObjects((objects) => { const t = objects.find((o) => o.id === obj.id); if (t) setLinearPoints(t, pts) }, { snapshot: !drag.didSnapshot })
      drag.didSnapshot = true
      return
    }

    if (drag.mode === 'marquee') {
      setMarquee({ x: Math.min(drag.start.x, pos.x), y: Math.min(drag.start.y, pos.y), w: Math.abs(pos.x - drag.start.x), h: Math.abs(pos.y - drag.start.y) })
      return
    }

    if (drag.mode === 'move') {
      const dx = world.x - drag.from.x, dy = world.y - drag.from.y
      if (!drag.moved && Math.hypot(dx, dy) * vp.zoom < 3) return
      drag.moved = true
      drag.from = world
      onCommitObjects((objects) => {
        for (const obj of objects) if (drag.ids.includes(obj.id)) translateObject(obj, dx, dy)
      }, { snapshot: !drag.didSnapshot })
      drag.didSnapshot = true
      return
    }

    if (drag.mode === 'resize') {
      const obj = objectsRef.current.find((o) => o.id === drag.id)
      if (!obj) return
      const b0 = drag.startBBox
      let minX = b0.x, minY = b0.y, maxX = b0.x + b0.w, maxY = b0.y + b0.h
      const h = drag.handle
      if (h.includes('w')) minX = world.x
      if (h.includes('e')) maxX = world.x
      if (h.includes('n')) minY = world.y
      if (h.includes('s')) maxY = world.y
      // 锚点 = 拖动手柄的对角（拖 se 则锚 nw），缩放绕静止角进行
      const anchor = {
        x: h.includes('e') ? b0.x : b0.x + b0.w,
        y: h.includes('s') ? b0.y : b0.y + b0.h,
      }
      const nw = Math.max(8, maxX - minX), nh = Math.max(8, maxY - minY)
      // 文字：保持宽高比，取拖拽向量的对角线长度比例（角柄）或主轴比例（边柄）
      let sx = nw / Math.max(b0.w, 1), sy = nh / Math.max(b0.h, 1)
      if (obj.kind === 'text' || drag.keepRatio) {
        const diag = Math.hypot(nw, nh) / Math.max(Math.hypot(b0.w, b0.h), 1)
        const ratio = h.length === 2 ? diag : (h === 'e' || h === 'w' ? sx : sy)
        // 比例夹在 8px 与原尺寸之间：拖到锚点另一侧不会翻成负的
        const safe = Math.max(8 / Math.max(b0.w, b0.h, 1), Math.abs(ratio))
        sx = safe; sy = safe
      }
      onCommitObjects((objects) => {
        const target = objects.find((o) => o.id === drag.id)
        if (!target) return
        // 恢复到起点再施加本次缩放（幂等）
        const restored = structuredClone(drag.original)
        objects[objects.indexOf(target)] = restored
        scaleObject(restored, sx, sy, anchor)
      }, { snapshot: !drag.didSnapshot })
      drag.didSnapshot = true
      return
    }
  }

  const finishSession = () => {
    const drag = dragRef.current
    dragRef.current = null
    if (drag?.mode === 'erase') { eraseGhostRef.current = null; scheduleRender() }
    if (drag?.panFrame) {
      cancelAnimationFrame(drag.panFrame)
      const delta = drag.panAcc
      setVp(previous => ({ ...previous, x: previous.x + delta.x, y: previous.y + delta.y }))
    }

    if (drag?.mode === 'ink' && draftInkRef.current) {
      const finalInk = { ...draftInkRef.current, id: undefined }
      draftInkRef.current = null
      onAddObject(finalInk)
      setDraftInkTick((n) => n + 1)
    }
    if (drag?.mode === 'shape' && draftShapeRef.current) {
      const ds = draftShapeRef.current
      const w = Math.abs(ds.x2 - ds.x), h = Math.abs(ds.y2 - ds.y)
      if (w > 4 || h > 4) {
        // 草稿临时 id 必须剥离：否则所有图形共享 'draft-shape'，选中其一等于全选。
        // 画完不自动选中：当前工具保持不变，可以接着画下一个；要调整刚画的图形先切到选择工具（V）
        onAddObject({ ...shapeGeometry(ds), id: undefined })
      }
      draftShapeRef.current = null
      setShapeTick((n) => n + 1)
    }
    if (drag?.mode === 'marquee' && marquee) {
      const a = screenToWorld(vp, marquee.x, marquee.y)
      const b = screenToWorld(vp, marquee.x + marquee.w, marquee.y + marquee.h)
      const rect = { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }
      const ids = marqueeSelect(objectsRef.current, rect)
      setSelection([...new Set([...(drag.additive ? drag.base : []), ...ids])])
      setMarquee(null)
    }
    if (drag?.mode === 'move' && !drag.moved && !drag.multi) setSelection([drag.hit])
    if (drag?.didSnapshot) onDocumentChange?.()
    if (drag?.mode === 'placeText') onTextEdit(null, drag.world)
    if (drag) onGestureEnd?.()
  }

  const onPointerUp = () => finishSession()

  const editTextUnderPointer = event => {
    if (tool !== 'select' || spaceDown) return
    const pos = pointerPos(event)
    const world = screenToWorld(vp, pos.x, pos.y)
    const text = hitChain(objectsRef.current, world.x, world.y, 6 / vp.zoom).strict.find(object => object.kind === 'text')
    if (!text) return
    setSelection([])
    onTextEdit(text)
  }

  /* ---- 滚轮 ---- */
  const onWheel = useCallback((e) => {
    e.preventDefault()
    const rect = canvasRef.current.getBoundingClientRect()
    // 显式拷贝字段：WheelEvent 的 deltaY/ctrlKey 等是原型 getter，spread 可能取不到
    const fake = {
      deltaY: e.deltaY,
      deltaX: e.deltaX,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      shiftKey: e.shiftKey,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
    }
    setVp((prev) => applyWheel(prev, fake))
  }, [setVp])

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [onWheel])

  /* ---- 选框 screen 几何 ---- */
  const selBox = (() => {
    const objs = objectsRef.current.filter((o) => selection.includes(o.id))
    if (!objs.length) return null
    const b = selectionBBox(objs)
    if (!b) return null
    const p1 = worldToScreen(vp, b.x, b.y)
    return { x: p1.x, y: p1.y, w: b.w * vp.zoom, h: b.h * vp.zoom, single: objs.length === 1 ? objs[0] : null }
  })()

  /* ---- 草稿形状也参与渲染 ---- */

  return (
    <div className="db-stage" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        style={{ width: size.w, height: size.h, cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={editTextUnderPointer}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => { setHoverImage(null); if (!dragRef.current && eraseGhostRef.current) { eraseGhostRef.current = null; scheduleRender() } }}
        onContextMenu={(e) => props.onContextMenu(e)}
      />
      {marquee && <div className="db-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
      {selBox && !draftInkRef.current && !draftShapeRef.current && (() => {
        const handles = controlHandles()
        return (
          <div className="db-selbox" style={{ left: selBox.x, top: selBox.y, width: selBox.w, height: selBox.h }}>
            {handles?.list.map((h) => (
              <span key={h.id} className={`db-handle db-handle-${h.kind}${h.kind === 'resize' ? ` db-handle-${h.handle}` : ''}`}
                style={{ left: h.x - selBox.x, top: h.y - selBox.y }}
                data-handle={h.id} />
            ))}
          </div>
        )
      })()}
    </div>
  )
}
