/**
 * MindMapCanvas —— 带手势的画布容器：视口（缩放、平移、适配）与事件分发
 * 这一层不直接改数据。选中、编辑、新建、删除、移动这些动作都通过 props 里的
 * 回调交给上层，组件自己只维护「现在看哪里」和「指针在做什么」。
 * 视口用 CSS transform 实现：节点始终是世界坐标，缩放平移不触发布局重算。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MindMapSvg } from './MindMapSvg.jsx'
import { FitIcon, MindmapIcon, MinusIcon, OutlineIcon, PlusIcon } from './icons.jsx'
import {
  makeViewport, applyWheel, zoomTo, fitToBounds, centerOn, screenToWorld, worldToScreen, panBy, ZOOM_MIN, ZOOM_MAX,
} from '../js/viewport.mjs'

/* 指针移动超过这么多像素才算拖拽，避免点击时手抖误触发移动。 */
const DRAG_THRESHOLD = 5
const LAYOUTS = [['mindmap', '导图', MindmapIcon], ['outline', '大纲', OutlineIcon]]

// 场景本身已含一圈空白。上下给悬浮工具留出位置，左右尽量利用整张画布。
function fitScene(viewport, bounds, size) {
  const inset = Math.min(44, size.h * .16)
  const next = fitToBounds(viewport, bounds, size.w, size.h - 2 * inset, { padding: 12, maxZoom: 1 })
  return { ...next, y: next.y + inset }
}

/** 从事件目标向上找最近的带 data-id 的节点或折叠标记。 */
function hitTest(target) {
  let el = target
  while (el && el.tagName !== 'svg') {
    // 整个折叠标记组都算命中，不只认那个放大的命中圆：
    // 看得见的中心点画在命中圆上面，用户点的就是它，只认命中圆的话点小圆点没反应。
    if (el.classList?.contains('mm-fold')) return { kind: 'fold', id: el.dataset.id }
    if (el.classList?.contains('mm-node')) return { kind: 'node', id: el.dataset.id }
    el = el.parentElement
  }
  return null
}

/**
 * @param scene        buildScene 的结果
 * @param theme        主题颜色 { surface, text, dark }
 * @param selectedId   选中的节点
 * @param editingId    正在编辑的节点（编辑时画布不抢按键）
 * @param highlightIds 搜索命中的一组节点 id（Set），其余变暗
 * @param focusId      要求居中的节点 id；每次要居中时换成一个新的 { id, nonce }
 * @param onReady      挂载后回传 { zoomIn, zoomOut, fit }，工具栏用它们控制视口
 */
export function MindMapCanvas({
  scene, theme, selectedId = null, editingId = null, highlightIds = null, focusId = null,
  onSelect, onToggleFold, onEdit, onAddChild, onMove, onContextMenu, onReady, onLayoutChange,
  children,
}) {
  const hostRef = useRef(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [vp, setVp] = useState(() => makeViewport(0, 0))
  const vpRef = useRef(vp)
  vpRef.current = vp


  /* 指针会话：一次按下到松开之间的事件都归同一次会话 */
  const gesture = useRef(null)
  const firstClick = useRef(null)
  const releasedNode = useRef(null)
  /* 正在中键拖动平移：只用来换光标。 */
  const [panning, setPanning] = useState(false)
  const [dropTarget, setDropTarget] = useState(null)

  /* ---------- 尺寸 ---------- */
  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const update = () => {
      const rect = el.getBoundingClientRect()
      setSize({ w: Math.round(rect.width), h: Math.round(rect.height) })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  /* ---------- 视口什么时候自动适配 ----------
     不监听窗口 resize：壳调整字号、间距时也会派发 resize，那会把用户调好的视图重置掉。
     目录与详情浮在画布上，不影响适配。切换布局会改变整张图的宽高，需要重新取景。

     1. 换了导图、布局或首次加载：整体适配。
     2. 同一张图、容器尺寸变了：用户自己调过缩放就只平移不缩放，没调过就重新适配。
     3. 指针会话进行中（正按着某个节点拖）：一律不动。这时挪画布会让拖拽的落点全部错位，
        而且用户刚放下的节点位置也会跟着跳。尺寸变化只记下来，等下一次真正的尺寸变化再处理。 */
  const fitted = useRef({ rootId: null, layout: null, w: 0, h: 0 })
  const manual = useRef(false)
  useEffect(() => {
    if (!size.w || !size.h || !scene?.bounds) return
    const rootId = scene.nodes[0]?.id ?? null
    const last = fitted.current
    fitted.current = { rootId, layout: scene.layout, w: size.w, h: size.h }

    // 拖拽中：记下新尺寸，不碰视口，也不在松手后补做适配（用户的落点刚定）。
    if (gesture.current) return

    if (last.rootId !== rootId || last.layout !== scene.layout) {
      manual.current = false
      setVp(prev => fitScene(prev, scene.bounds, size))
      return
    }
    if (last.w === size.w && last.h === size.h) return

    setVp(prev => {
      if (!manual.current) return fitScene(prev, scene.bounds, size)
      // 用户自己调过缩放：把原来视野中心的内容挪到新视野中心，只平移。
      const center = { x: (last.w / 2 - prev.x) / prev.zoom, y: (last.h / 2 - prev.y) / prev.zoom }
      return centerOn(prev, center, size.w, size.h)
    })
  }, [size, scene])

  /* ---------- 居中到某个节点（搜索命中、新建后跟随） ---------- */
  const lastFocus = useRef(null)
  useEffect(() => {
    if (!focusId || !size.w || !size.h) return
    if (lastFocus.current === focusId.nonce) return
    const node = scene.nodes.find(item => item.id === focusId.id)
    if (!node) return
    lastFocus.current = focusId.nonce
    setVp(prev => {
      const onScreen = worldToScreen(prev, node.x + node.w / 2, node.y + node.h / 2)
      // 已经在视野里就不动，避免每输入一个字画布都跳。
      const marginX = 10 + node.w * prev.zoom / 2
      const marginY = 56 + node.h * prev.zoom / 2
      if (!focusId.center && onScreen.x > marginX && onScreen.x < size.w - marginX && onScreen.y > marginY && onScreen.y < size.h - marginY) return prev
      return centerOn(prev, { x: node.x + node.w / 2, y: node.y + node.h / 2 }, size.w, size.h)
    })
  }, [focusId, size.w, size.h, scene])

  /* ---------- 滚轮 ---------- */
  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const onWheel = event => {
      event.preventDefault()
      const rect = el.getBoundingClientRect()
      // 显式拷贝字段：WheelEvent 的 deltaY 等是原型上的取值器，展开运算符可能取不到。
      const next = applyWheel(vpRef.current, {
        deltaX: event.deltaX, deltaY: event.deltaY,
        ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey,
        offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top,
      })
      if (next) { manual.current = true; setVp(next) }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  /* 键盘不在这里处理。
     缩放（⌘= ⌘-）与适配（⌘0）由 App 的快捷键分发统一调下面的 zoomIn / zoomOut / fit；
     空格归「折叠 / 展开选中节点」。原先这里自己监听键盘，一来缩放被做两遍，
     二来空格被抢先吃掉，用户按空格折叠节点时只会进入平移模式。
     平移画布走触控板滚动（滚轮）和鼠标中键拖动。 */

  /* ---------- 指针 ---------- */
  const localPoint = event => {
    const rect = hostRef.current.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const onPointerDown = event => {
    releasedNode.current = null
    // 只处理主键与中键；右键交给 contextmenu。
    if (event.button !== 0 && event.button !== 1) return
    // 按在画布里的浮层控件上（缩放控件等）：整个手势让开。
    // 不让开的话这里会捕获指针、抢焦点，按钮收不到完整的点击，点了没反应。
    if (event.target?.closest?.('[data-mm-ui]')) return
    // 中键拖动平移画布。
    const pan = event.button === 1
    const hit = pan ? null : hitTest(event.target)
    // 点在折叠标记上：单击就折叠或展开，不开手势（它是个小按钮，不需要拖）。
    if (hit?.kind === 'fold') {
      onToggleFold?.(hit.id)
      hostRef.current.focus({ preventScroll: true })
      return
    }
    const point = localPoint(event)
    try { hostRef.current.setPointerCapture(event.pointerId) } catch { /* 部分 webview 下会抛错，由 window 上的 pointerup 兜底 */ }
    gesture.current = {
      kind: pan ? 'pan' : hit?.kind === 'node' ? 'node' : 'idle',
      id: hit?.id || null,
      startX: point.x, startY: point.y,
      lastX: point.x, lastY: point.y,
      moved: false,
    }
    // 选中放在松手时做（见 endGesture），按下时只记手势。
    // 按下就选中的话，右侧详情面板会立刻出现、把画布挤窄，指针下的节点跟着挪位，
    // 用户想拖拽换父节点时落点全错。松手时才选，拖拽过程里画布尺寸不动。
    // 焦点收到画布上，键盘快捷键才作用得到这里。
    hostRef.current.focus({ preventScroll: true })
  }

  /* 拖动期间指针落点的判定。
     按下时做了指针捕获，之后所有指针事件的 target 都是画布容器自己，不再是鼠标下面的节点。
     所以不能看 event.target，要按指针的屏幕坐标现查最上层的元素。 */
  const hitAtPoint = event => hitTest(document.elementFromPoint(event.clientX, event.clientY))

  const onPointerMove = event => {
    const g = gesture.current
    if (!g) return
    const point = localPoint(event)
    const dx = point.x - g.lastX, dy = point.y - g.lastY
    if (!g.moved && Math.hypot(point.x - g.startX, point.y - g.startY) > DRAG_THRESHOLD) g.moved = true
    g.lastX = point.x
    g.lastY = point.y
    if (g.kind === 'pan') {
      if (!panning) setPanning(true)
      manual.current = true
      setVp(prev => panBy(prev, dx, dy))
      return
    }
    if (g.kind === 'node' && g.moved) {
      // 拖着节点走：指针落在哪个节点上，就是潜在的落点（自己不算）。
      const over = hitAtPoint(event)
      setDropTarget(over?.kind === 'node' && over.id !== g.id ? over.id : null)
    }
  }

  const endGesture = event => {
    const g = gesture.current
    gesture.current = null
    setDropTarget(null)
    setPanning(false)
    if (!g) return
    if (g.kind === 'pan') return
    // 拖到了另一个节点上：换父节点。这不算「选中」，用户的意图是调整结构。
    if (g.kind === 'node' && g.moved) {
      const over = event ? hitAtPoint(event) : null
      if (over?.kind === 'node' && over.id !== g.id) { onMove?.(g.id, over.id); return }
      return
    }
    // 没拖动（点了一下）：这时才选中。点到节点选它，点到空白处取消选中。
    releasedNode.current = g.kind === 'node' ? g.id : null
    onSelect?.(releasedNode.current)
  }

  /* 指针捕获失败时，松开事件可能落在 window 上，这里兜底结束会话。 */
  useEffect(() => {
    const finish = () => { if (gesture.current) endGesture(null) }
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    return () => { window.removeEventListener('pointerup', finish); window.removeEventListener('pointercancel', finish) }
  }, [])

  const onDoubleClick = event => {
    if (event.target.closest('[data-mm-ui], .mm-editor-anchor, .mm-fold')) return
    const target = hitTest(event.target) || hitAtPoint(event)
    if (target?.kind === 'fold') return
    const nodeId = firstClick.current || releasedNode.current || target?.id
    if (nodeId) {
      onSelect?.(nodeId)
      onEdit?.(nodeId)
    } else {
      // 双击空白处：在中心主题下新建一个分支
      onAddChild?.(scene.nodes[0]?.id)
    }
  }

  // 事件处理函数用 handle 前缀：props 里已经有同名的 onContextMenu 回调。
  const handleContextMenu = event => {
    event.preventDefault()
    const hit = hitTest(event.target)
    if (hit?.kind === 'node') onSelect?.(hit.id)
    onContextMenu?.({ x: event.clientX, y: event.clientY }, hit?.kind === 'node' ? hit.id : null)
  }

  // 缩放按钮与 ⌘0 都是用户的主动操作：标记后容器尺寸变化不再自动改视口。
  const zoomIn = useCallback(() => { manual.current = true; setVp(prev => zoomTo(prev, prev.zoom * 1.2, size.w, size.h)) }, [size.w, size.h])
  const zoomOut = useCallback(() => { manual.current = true; setVp(prev => zoomTo(prev, prev.zoom / 1.2, size.w, size.h)) }, [size.w, size.h])
  // 适配之后视图又回到「跟着内容走」的状态：再改容器尺寸仍然自动适配。
  const fit = useCallback(() => { manual.current = false; setVp(prev => fitScene(prev, scene.bounds, size)) }, [scene, size])

  /* 把视口控制回传给上层：工具栏按钮与快捷键（⌘= ⌘- ⌘0）用。
     回传的是一个引用稳定的对象，它的方法每次调用时现取最新的实现——
     上面的 zoomIn / zoomOut / fit 依赖场景和尺寸，每次渲染都是新函数；
     若直接把某一刻的函数交给上层，上层手里就是闭包里场景和尺寸还空着的旧函数。 */
  const latest = useRef(null)
  latest.current = { zoomIn, zoomOut, fit }
  const [controls] = useState(() => ({
    zoomIn: (...args) => latest.current.zoomIn(...args),
    zoomOut: (...args) => latest.current.zoomOut(...args),
    fit: (...args) => latest.current.fit(...args),
  }))
  useEffect(() => { onReady?.(controls) }, [onReady, controls])

  const className = ['mm-canvas', dropTarget ? 'is-over-target' : '', panning ? 'is-panning' : ''].filter(Boolean).join(' ')

  // 高亮：拖拽时给落点加一圈提示
  const highlight = useMemo(() => (dropTarget ? new Set([dropTarget]) : highlightIds), [dropTarget, highlightIds])

  return (
    <div
      ref={hostRef}
      className={className}
      tabIndex={0}
      role="application"
      aria-label="思维导图画布"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endGesture}
      onPointerCancel={endGesture}
      onClick={event => { if (event.detail === 1) firstClick.current = releasedNode.current }}
      onDoubleClick={onDoubleClick}
      onContextMenu={handleContextMenu}
    >
      <div
        className="mm-world"
        style={{ transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})` }}
      >
        {scene && (
          <>
            <MindMapSvg
              scene={scene}
              theme={theme}
              selectedId={selectedId}
              editingId={editingId}
              highlightIds={highlight}
            />
            {/* 只剩中心主题时，提示跟随它平移，字号和间距不随画布缩放。 */}
            {scene.nodes.length === 1 && (() => {
              const root = scene.nodes[0]
              return (
                <div
                  className="mm-empty-hint"
                  data-mm-ui="true"
                  style={{
                    left: root.x + root.w / 2,
                    top: root.y + root.h + 26 / vp.zoom,
                    transform: `translateX(-50%) scale(${1 / vp.zoom})`,
                  }}
                >
                  <button type="button" className="pk-btn mm-empty-hint-title" onClick={() => onAddChild?.(root.id)}>
                    <PlusIcon size={14} /> 添加子主题 <kbd>Tab</kbd>
                  </button>
                  <span><kbd>Enter</kbd> 新建同级主题　双击可改文字</span>
                </div>
              )
            })()}
            {/* 正在编辑的节点：在它的位置盖一个输入框，跟着视口一起缩放平移 */}
            {editingId && (() => {
              const node = scene.nodes.find(item => item.id === editingId)
              if (!node) return null
              return (
                <div
                  className="mm-editor-anchor"
                  style={{ left: node.x, top: node.y, width: node.w, minHeight: node.h }}
                >{children}</div>
              )
            })()}
          </>
        )}
      </div>

      {/* 布局和缩放共用一组悬浮工具，操作时画布不接管指针。 */}
      <div className="mm-zoom" role="group" aria-label="画布工具" data-mm-ui>
        <div className="mm-layout-controls" role="group" aria-label="主题排列方式">
          {LAYOUTS.map(([value, label, Icon]) => (
            <button key={value} type="button" className="pk-btn pk-btn-sm pk-btn-ghost"
              aria-pressed={scene.layout === value} aria-label={label + '布局'} title={label + '布局'}
              onClick={() => { if (scene.layout !== value) onLayoutChange(value) }}>
              <Icon size={16} /><span>{label}</span>
            </button>
          ))}
        </div>
        <button type="button" className="pk-btn pk-btn-sm pk-btn-ghost mm-zoom-btn" onClick={zoomOut} aria-label="缩小" title="缩小（⌘-）"><MinusIcon size={14} /></button>
        <button type="button" className="mm-zoom-value" onClick={fit} title="适配内容（⌘0）" aria-label="适配内容">{Math.round(vp.zoom * 100)}%</button>
        <button type="button" className="pk-btn pk-btn-sm pk-btn-ghost mm-zoom-btn" onClick={zoomIn} aria-label="放大" title="放大（⌘=）"><PlusIcon size={14} /></button>
        <button type="button" className="pk-btn pk-btn-sm pk-btn-ghost mm-zoom-btn" onClick={fit} aria-label="适配内容" title="适配内容（⌘0）"><FitIcon size={14} /></button>
      </div>
    </div>
  )
}
