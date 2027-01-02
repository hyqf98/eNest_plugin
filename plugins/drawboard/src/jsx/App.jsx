/**
 * App —— 画板主组件：文档/视口/选择状态编排、撤销重做、键盘与粘贴、右键菜单、复制导出
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import PluginKit from '@enest/plugin-kit'
import { bindFileInput, readPickedFile } from '@enest/plugin-kit/file-inputs'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { modLabel } from '@enest/plugin-kit/workbench'
import { CanvasStage } from './CanvasStage.jsx'
import { ToolDock } from './ToolDock.jsx'
import { TOOLS } from '../js/toolset.mjs'
import { DraftTabs } from './DraftTabs.jsx'
import { ColorDock } from './ColorDock.jsx'
import { DraftPanel } from './DraftPanel.jsx'
import { openCascadeMenu } from './CascadeMenu.jsx'
import { MenuColorPicker, MenuSlider } from './MenuWidgets.jsx'
import { TextEditOverlay } from './TextEditOverlay.jsx'
import { SettingsDialog } from './SettingsDialog.jsx'
import { Button, Dialog, DialogContent, DialogDescription, DialogOverlay, DialogTitle, MoreMenu } from '../ui/index.jsx'
import { contentBBox, cloneObjects, makeText, translateObject, uid } from '../js/objects.mjs'
import { makeViewport, fitToContent, panBy, screenToWorld, zoomAt, ZOOM_STEP } from '../js/viewport.mjs'
import { THEMES, normalizeSettings, resolveInkColor } from '../js/theme.mjs'
import { composeExport } from '../js/render.mjs'
import { createPersistence, makeDraft, normalizeDraftObjects, putImageBlob } from '../js/store.mjs'
import { createAiActions } from '../js/aiActions.mjs'
import { registerDrawboardMcp } from '../js/mcp.mjs'
import { createDesktopController, DESKTOP_SETTING } from '../js/desktopController.mjs'

const UNDO_LIMIT = 50
const compactViewport = () => window.matchMedia('(max-width: 780px)').matches
const SHORTCUTS = new Map(TOOLS.map(([name, , hint]) => [hint.toLowerCase(), name]))
const toolItems = TOOLS.map(([key, label, hint]) => ({ key, label, hint }))

export function App() {
  const kitRef = useRef(null)
  const persistRef = useRef(null)
  const fileInputRef = useRef(null)
  const binderRef = useRef(null)
  const stageRef = useRef(null)
  const fittedView = useRef(null)
  const lastPointerRef = useRef(null)

  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [presented, setPresented] = useState(() => !window.enest?.launch || window.enest.launch.getContext() === 'view')
  const [desktopEnabled, setDesktopEnabled] = useState(false)
  const [desktopPending, setDesktopPending] = useState(false)
  const [desktopStatus, setDesktopStatus] = useState({ open: false, drawing: false, error: '' })
  const desktopModel = useRef(null), desktopController = useRef(null)
  const [drafts, setDrafts] = useState([])
  const [activeId, setActiveId] = useState(null)
  const objectsRef = useRef([])           // 当前草稿对象（可变，渲染直读）
  const draftsRef = useRef(drafts); draftsRef.current = drafts
  const activeIdRef = useRef(activeId); activeIdRef.current = activeId
  const selectionRef = useRef([])         // 在 render 后与 selection 同步；AI 动作同步预写
  const [, forceObjects] = useState(0)    // 对象变更的 React 通知
  const [objectsTick, setObjectsTick] = useState(0) // 传给 CanvasStage 触发拖动中实时重绘（橡皮/移动）
  const [vp, setVp] = useState(makeViewport())
  const vpRef = useRef(vp); vpRef.current = vp
  const [selection, setSelection] = useState([])
  selectionRef.current = selection
  const [tool, setTool] = useState('pen')
  // 选中只在选择工具下存在：切到任何绘制工具就清空，避免画着图还留着上一个选中框，
  // 退格 / 方向键 / 右键菜单误作用到它。绘制工具本身不会产生选中。
  useEffect(() => { if (tool !== 'select') setSelection([]) }, [tool])
  const [settings, setSettings] = useState(normalizeSettings(null))
  const settingsRef = useRef(settings); settingsRef.current = settings
  const [spaceDown, setSpaceDown] = useState(false)
  const [draftsOpen, setDraftsOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [compact, setCompact] = useState(compactViewport)
  useEffect(() => {
    const query = window.matchMedia('(max-width: 780px)')
    const onChange = event => { setCompact(event.matches); setToolsOpen(false) }
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  const [confirmation, setConfirmation] = useState(null)
  const [draftSaving, setDraftSaving] = useState(false)
  const [draftError, setDraftError] = useState('')
  const draftWrite = useRef(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState(false)
  const [images, setImages] = useState(new Map())  // blobId -> HTMLImageElement
  const imagesRef = useRef(images); imagesRef.current = images

  const undoRef = useRef([])              // { objects, selection }
  const redoRef = useRef([])
  const [undoTick, setUndoTick] = useState(0)
  const clipRef = useRef([])              // 内部剪贴板（对象深拷贝）

  const theme = useMemo(() => THEMES[settings.theme] || THEMES.paper, [settings.theme])
  const currentInk = resolveInkColor(settings, theme, tool)

  /* ---------- 文档变更 ---------- */

  const notifyObjects = useCallback(() => { forceObjects((n) => n + 1); setObjectsTick((n) => n + 1) }, [])

  const persistNow = useCallback((nextDrafts, nextActiveId) => {
    persistRef.current?.saveData({
      version: 1,
      activeId: nextActiveId,
      drafts: nextDrafts.map((d) => ({ ...d, viewport: d.id === nextActiveId ? vpRef.current : d.viewport })),
    })
  }, [])

  const snapshot = useCallback(() => {
    undoRef.current.push({ objects: JSON.parse(JSON.stringify(objectsRef.current)), selection: [...selection] })
    if (undoRef.current.length > UNDO_LIMIT) undoRef.current.shift()
    redoRef.current = []
    setUndoTick((n) => n + 1)
  }, [selection])

  const commitObjects = useCallback((mutator, { snapshot: snap = true } = {}) => {
    if (draftWrite.current) return
    if (snap) snapshot()
    const objects = objectsRef.current
    const result = mutator(objects)
    const next = Array.isArray(result) ? result : objects
    objectsRef.current = next
    notifyObjects()
  }, [snapshot, notifyObjects])

  const syncDraftDoc = useCallback(() => {
    if (draftWrite.current) return
    const id = activeIdRef.current
    const next = draftsRef.current.map((d) => (d.id === id ? { ...d, objects: objectsRef.current, updatedAt: Date.now() } : d))
    draftsRef.current = next
    setDrafts(next)
    persistNow(next, id)
  }, [persistNow])

  // 加入对象不改变当前工具，也不替用户选中：绘制工具选上后一直用到手动切换，
  // 选中只发生在选择工具下（粘贴等批量加入同理，避免画着画着跳到选择工具）
  const addObject = useCallback((obj) => {
    const finalObj = { ...obj, id: obj.id || uid(), _born: performance.now() }
    commitObjects((objects) => { objects.push(finalObj) })
    syncDraftDoc()
    setSelection([])
    return finalObj
  }, [commitObjects, syncDraftDoc])

  /* ---------- 撤销/重做 ---------- */

  const undo = useCallback(() => {
    if (draftWrite.current) return
    const snap = undoRef.current.pop()
    if (!snap) return
    redoRef.current.push({ objects: JSON.parse(JSON.stringify(objectsRef.current)), selection: [...selection] })
    objectsRef.current = JSON.parse(JSON.stringify(snap.objects))
    setSelection(snap.selection || [])
    notifyObjects(); syncDraftDoc(); setUndoTick((n) => n + 1)
  }, [selection, notifyObjects, syncDraftDoc])

  const redo = useCallback(() => {
    if (draftWrite.current) return
    const snap = redoRef.current.pop()
    if (!snap) return
    undoRef.current.push({ objects: JSON.parse(JSON.stringify(objectsRef.current)), selection: [...selection] })
    objectsRef.current = JSON.parse(JSON.stringify(snap.objects))
    setSelection(snap.selection || [])
    notifyObjects(); syncDraftDoc(); setUndoTick((n) => n + 1)
  }, [selection, notifyObjects, syncDraftDoc])

  /* ---------- 选择操作 ---------- */

  const deleteSelection = useCallback(() => {
    if (!selection.length) return
    commitObjects((objects) => {
      for (let i = objects.length - 1; i >= 0; i--) if (selection.includes(objects[i].id)) objects.splice(i, 1)
    })
    setSelection([]); syncDraftDoc()
  }, [selection, commitObjects, syncDraftDoc])

  const duplicateSelection = useCallback(() => {
    if (!selection.length) return
    const picked = objectsRef.current.filter((o) => selection.includes(o.id))
    const copies = cloneObjects(picked, 14, 14)
    const born = performance.now()
    commitObjects((objects) => { objects.push(...copies.map((c) => ({ ...c, _born: born }))) })
    setSelection(copies.map((c) => c.id)); syncDraftDoc()
  }, [selection, commitObjects, syncDraftDoc])

  const copySelection = useCallback(() => {
    clipRef.current = JSON.parse(JSON.stringify(objectsRef.current.filter((o) => selection.includes(o.id))))
    kitRef.current?.toast(selection.length ? `已复制 ${selection.length} 项` : '')
  }, [selection])

  const pasteInternal = useCallback((dx = 14) => {
    if (!clipRef.current.length) return
    const copies = cloneObjects(clipRef.current, dx, dx)
    const born = performance.now()
    commitObjects((objects) => { objects.push(...copies.map((c) => ({ ...c, _born: born }))) })
    setSelection(copies.map((c) => c.id)); syncDraftDoc()
  }, [commitObjects, syncDraftDoc])

  const zOrder = useCallback((mode) => {
    if (!selection.length) return
    commitObjects((objects) => {
      const picked = objects.filter((o) => selection.includes(o.id))
      const rest = objects.filter((o) => !selection.includes(o.id))
      objectsRef.current = mode === 'top' ? [...rest, ...picked] : [...picked, ...rest]
      return objectsRef.current
    })
    syncDraftDoc()
  }, [selection, commitObjects, syncDraftDoc])

  const clearDraft = useCallback(() => {
    if (!objectsRef.current.length) return
    commitObjects((objects) => { objects.length = 0 })
    setSelection([]); syncDraftDoc()
  }, [commitObjects, syncDraftDoc])

  /* ---------- 贴图 ---------- */

  const importImageDataUrl = useCallback(async (dataUrl, pointer, desktop = false) => {
    const targetId = activeIdRef.current
    const bounds = stageRef.current?.getBoundingClientRect()
    if (!bounds && !desktop) return false
    const inside = pointer && bounds && pointer.x >= bounds.left && pointer.y >= bounds.top && pointer.x <= bounds.right && pointer.y <= bounds.bottom
    const center = desktop ? { x: 0, y: 0 } : screenToWorld(vpRef.current,
      inside ? pointer.x - bounds.left : bounds.width / 2, inside ? pointer.y - bounds.top : bounds.height / 2)
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image()
        el.onload = () => resolve(el)
        el.onerror = () => reject(new Error('图片无法解析'))
        el.src = dataUrl
      })
      if (draftWrite.current || targetId !== activeIdRef.current) return false
      const blobId = await putImageBlob(kitRef.current, dataUrl)
      if (draftWrite.current || targetId !== activeIdRef.current) return false
      const scale = desktop ? Math.min(1, 640 / img.naturalWidth) : Math.min(1, 640 / img.naturalWidth,
        bounds.width * .72 / (img.naturalWidth * vpRef.current.zoom), bounds.height * .8 / (img.naturalHeight * vpRef.current.zoom))
      const w = img.naturalWidth * scale, h = img.naturalHeight * scale
      const obj = { id: uid(), kind: 'image', x: center.x - w / 2, y: center.y - h / 2, w, h, blobId }
      if (!blobId) obj.dataUrl = dataUrl
      const nextImages = new Map(imagesRef.current).set(blobId || `inline:${obj.id}`, img)
      imagesRef.current = nextImages
      setImages(nextImages)
      addObject(obj)
      kitRef.current?.toast('已贴入图片')
      return true
    } catch (error) {
      kitRef.current?.toast(error.message || '图片导入失败', 'error')
      return false
    }
  }, [addObject])

  /* ---------- 粘贴（剪贴板图片 → 贴图） ---------- */

  useEffect(() => {
    const onPaste = (e) => {
      if (editing || settingsOpen || e.target?.closest?.('input,textarea,[contenteditable=true]')) return
      const items = e.clipboardData?.items || []
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          e.preventDefault()
          const file = item.getAsFile()
          if (!file) return
          const reader = new FileReader()
          // 贴到当前鼠标位置（跟踪最近一次指针位置）
          const pointer = lastPointerRef.current
          reader.onload = () => void importImageDataUrl(String(reader.result), pointer)
          reader.readAsDataURL(file)
          return
        }
      }
      // 内部剪贴板（纯画板对象）优先于文本
      const text = e.clipboardData?.getData?.('text/plain') || ''
      if (clipRef.current.length) { e.preventDefault(); pasteInternal() }
      else if (text) return // 普通文本不处理（避免抢占输入框）
    }
    document.addEventListener('paste', onPaste)
    const trackPointer = (e) => { lastPointerRef.current = { x: e.clientX, y: e.clientY } }
    window.addEventListener('pointermove', trackPointer)
    return () => { document.removeEventListener('paste', onPaste); window.removeEventListener('pointermove', trackPointer) }
  }, [editing, settingsOpen, importImageDataUrl, pasteInternal])

  /* ---------- 拖入文件 ---------- */

  useEffect(() => {
    const onDrop = async (e) => {
      const files = Array.from(e.dataTransfer?.files || []).filter((f) => f.type.startsWith('image/'))
      if (!files.length) return
      e.preventDefault()
      for (const file of files.slice(0, 3)) {
        const dataUrl = await new Promise((resolve) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result))
          reader.readAsDataURL(file)
        })
        await importImageDataUrl(dataUrl, { x: e.clientX, y: e.clientY })
      }
    }
    const onDragOver = (e) => {
      if (Array.from(e.dataTransfer?.types || []).includes('Files')) e.preventDefault()
    }
    document.addEventListener('drop', onDrop)
    document.addEventListener('dragover', onDragOver)
    return () => { document.removeEventListener('drop', onDrop); document.removeEventListener('dragover', onDragOver) }
  }, [importImageDataUrl])

  /* ---------- 键盘 ---------- */

  useEffect(() => {
    const isTyping = (e) => {
      const el = e.target
      return el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.isContentEditable)
    }
    const onKeyDown = (e) => {
      if (isTyping(e) || settingsOpen || confirmation || e.defaultPrevented || e.isComposing) return
      const mod = e.metaKey || e.ctrlKey
      if (e.code === 'Space' && e.target?.closest?.('button,[role=tab]')?.matches(':focus-visible')) return
      if (e.code === 'Space') { setSpaceDown(true); e.preventDefault(); return }
      if (mod && (e.key.toLowerCase() === 'z' || (e.ctrlKey && e.key.toLowerCase() === 'y'))) { e.preventDefault(); (e.shiftKey || e.key.toLowerCase() === 'y') ? redo() : undo(); return }
      if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelection(); return }
      if (mod && e.key.toLowerCase() === 'c') { if (selection.length) { e.preventDefault(); copySelection() } return }
      if (mod && e.key.toLowerCase() === 'v') { if (clipRef.current.length) { e.preventDefault(); pasteInternal() } return }
      if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); setTool('select'); setSelection(objectsRef.current.filter((o) => o.kind !== 'erase').map((o) => o.id)); return }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return }
      if (e.key === 'Escape') {
        if (draftsOpen || toolsOpen) { setDraftsOpen(false); setToolsOpen(false); return }
        setSelection([]); setEditing(null); return
      }
      if (e.key.startsWith('Arrow') && selection.length) {
        e.preventDefault()
        const step = e.shiftKey ? 10 : 2
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        commitObjects((objects) => {
          for (const object of objects) if (selection.includes(object.id)) translateObject(object, dx, dy)
        }, { snapshot: true })
        syncDraftDoc()
        return
      }
      if (!mod) {
        const next = e.shiftKey && e.key.toLowerCase() === 'e' ? 'eraser-partial' : SHORTCUTS.get(e.key.toLowerCase())
        if (next === 'image') { pickImage(); return }
        if (next) { setTool(next); return }
      }
    }
    const onKeyUp = (e) => { if (e.code === 'Space') setSpaceDown(false) }
    const onBlur = () => setSpaceDown(false)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => { window.removeEventListener('keydown', onKeyDown); window.removeEventListener('keyup', onKeyUp); window.removeEventListener('blur', onBlur) }
  })

  /* ---------- 右键菜单（多级 CascadeMenu） ---------- */

  const pickImage = useCallback(() => fileInputRef.current?.click(), [])

  const onCanvasContextMenu = (e) => {
    e.preventDefault()
    if (!ready || draftWrite.current) return
    const menuTool = key => {
      const item = toolItems.find(entry => entry.key === key)
      return tool === key ? { ...item, label: `✓ ${item.label}` } : item
    }
    const hasSelection = selection.length > 0
    const items = []
    if (hasSelection) {
      items.push(
        { key: 'copy', label: `复制 ${selection.length} 项`, hint: `${modLabel()}C` },
        { key: 'dup', label: '原位复制', hint: `${modLabel()}D` },
      )
      if (selection.length === 1) items.push({ key: 'zorder', label: '层级', children: [{ key: 'top', label: '置于顶层' }, { key: 'bottom', label: '置于底层' }] })
      items.push({ sep: true }, { key: 'del', label: '删除', hint: 'Del', danger: true }, { sep: true })
    }
    // 选择是一级项：它是「调整已画内容」的入口，和绘制工具平级，不该藏在子菜单里
    items.push(menuTool('select'))
    // 叫「笔迹」而不是「画笔」：下面那个「画笔」子菜单是调粗细的，两个都叫画笔会分不清
    items.push({ key: 'tools', label: '笔迹', children: [
      ...['pen', 'highlighter', 'eraser'].map(menuTool),
      { key: 'eraser-partial', label: `${tool === 'eraser-partial' ? '✓ ' : ''}局部橡皮`, hint: '⇧E' },
    ] })
    items.push({ key: 'shapes', label: '图形', children: ['rect', 'ellipse', 'line', 'arrow'].map(menuTool) })
    items.push(
      menuTool('text'),
      { key: 'insert', label: '插入', hint: 'I', children: [
        { key: 'pickImage', label: '插入图片…', hint: `${modLabel()}V 粘贴` },
      ] },
      { key: 'colorMenu', label: '颜色', children: [
        { key: 'palette', label: '选择墨色', widget: () => <MenuColorPicker palette={theme.palette} current={resolveInkColor(settingsRef.current, theme, tool)} onPick={color => setSettings(previous => ({ ...previous, color }))} /> },
        { key: 'paletteAuto', label: '跟随主题墨色', hint: '自动', onClick: () => setSettings((s) => ({ ...s, color: null })) },
      ] },
      { key: 'brushMenu', label: '画笔', children: [
        { key: 'penWidth', label: '钢笔粗细', widget: () => <MenuSlider label="钢笔粗细" value={settingsRef.current.strokeWidth} min={0.5} max={12} step={0.5} onChange={(v) => setSettings((s) => ({ ...s, strokeWidth: v }))} format={(v) => `${v}px`} /> },
        { key: 'hlWidth', label: '荧光笔粗细', widget: () => <MenuSlider label="荧光笔粗细" value={settingsRef.current.highlightWidth} min={8} max={36} step={2} onChange={(v) => setSettings((s) => ({ ...s, highlightWidth: v }))} format={(v) => `${v}px`} /> },
        { key: 'eraserWidth', label: '橡皮大小', widget: () => <MenuSlider label="橡皮大小" value={settingsRef.current.eraserSize} min={8} max={64} step={2} onChange={(v) => setSettings((s) => ({ ...s, eraserSize: v }))} format={(v) => `${v}px`} /> },
      ] },
      { sep: true },
      { key: 'canvas', label: '画布', children: [
        { key: 'copyPng', label: '复制画布 PNG', disabled: busy },
        { key: 'exportPng', label: '导出 PNG（纸色）', disabled: busy },
        { key: 'exportPngT', label: '导出 PNG（透明底）', disabled: busy },
        { key: 'exportJpg', label: '导出 JPG', disabled: busy },
      ] },
      { sep: true },
      { key: 'clear', label: '清空画布', danger: true },
    )
    openCascadeMenu(e.clientX, e.clientY, items, (key) => {
      if (key === 'copy') copySelection()
      else if (key === 'dup') duplicateSelection()
      else if (key === 'del') deleteSelection()
      else if (key === 'top') zOrder('top')
      else if (key === 'bottom') zOrder('bottom')
      else if (key === 'pickImage') pickImage()
      else if (key === 'copyPng') void copyPng()
      else if (key === 'exportPng') void exportImage('png')
      else if (key === 'exportPngT') void exportImage('pngT')
      else if (key === 'exportJpg') void exportImage('jpg')
      else if (key === 'clear') confirmDraftAction('clear', draftsRef.current.find(draft => draft.id === activeIdRef.current))
      else if (key === 'eraser-partial' || toolItems.some(entry => entry.key === key)) setTool(key)
    })
  }

  /* ---------- 复制/导出 ---------- */

  const copyPng = useCallback(async () => {
    if (!objectsRef.current.length) { kitRef.current?.toast('画布是空的', 'error'); return }
    setBusy(true)
    try {
      const composed = composeExport(objectsRef.current, { images: imagesRef.current, roughness: settingsRef.current.roughness, transparent: false, paper: theme.paper, ink: theme.ink })
      if (!composed) return
      const dataUrl = composed.canvas.toDataURL('image/png')
      const api = window.enest
      if (api?.clipboard?.writeImage) {
        const ok = await api.clipboard.writeImage(dataUrl)
        kitRef.current?.toast(ok ? '画布已复制为 PNG' : '复制失败：未授权剪贴板图片写入', ok ? 'info' : 'error')
      } else {
        kitRef.current?.toast('当前宿主不支持写剪贴板图片', 'error')
      }
    } catch (error) {
      kitRef.current?.toast(error.message || '复制失败，请重试。', 'error')
    } finally { setBusy(false) }
  }, [theme])

  const exportImage = useCallback(async (format = 'png') => {
    if (!objectsRef.current.length) { kitRef.current?.toast('画布是空的', 'error'); return }
    setBusy(true)
    try {
      const transparent = format === 'pngT'
      const composed = composeExport(objectsRef.current, { images: imagesRef.current, roughness: settingsRef.current.roughness, transparent, paper: theme.paper, ink: theme.ink })
      if (!composed) return
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
      if (format === 'jpg') {
        const jpgCanvas = document.createElement('canvas')
        jpgCanvas.width = composed.canvas.width; jpgCanvas.height = composed.canvas.height
        const jctx = jpgCanvas.getContext('2d')
        jctx.fillStyle = theme.paper
        jctx.fillRect(0, 0, jpgCanvas.width, jpgCanvas.height)
        jctx.drawImage(composed.canvas, 0, 0)
        await kitRef.current?.saveFile(`drawboard-${stamp}.jpg`, jpgCanvas.toDataURL('image/jpeg', 0.92))
      } else {
        await kitRef.current?.saveFile(`drawboard-${stamp}.png`, composed.canvas.toDataURL('image/png'))
      }
    } catch (error) {
      kitRef.current?.toast(error?.message || '导出失败', 'error')
    } finally { setBusy(false) }
  }, [theme])

  /* ---------- 文字编辑 ---------- */

  const startTextEdit = useCallback((existing, world) => {
    if (existing) {
      setEditing({ existing: JSON.parse(JSON.stringify(existing)), world: { x: existing.x, y: existing.y } })
    } else {
      setEditing({ world, draftText: '', size: Math.max(settingsRef.current.strokeWidth * 9, 20) })
    }
  }, [])

  const commitTextEdit = useCallback((value, shift) => {
    const session = editing
    setEditing(null)
    if (!session) return
    const text = value.trim() === '' ? '' : value
    if (text && (Math.abs(shift.x) > 0.5 || Math.abs(shift.y) > 0.5)) {
      vpRef.current = panBy(vpRef.current, shift.x, shift.y)
      setVp(vpRef.current)
    }
    if (session.existing) {
      if (!text) {
        commitObjects((objects) => {
          const idx = objects.findIndex((o) => o.id === session.existing.id)
          if (idx >= 0) objects.splice(idx, 1)
        })
      } else {
        commitObjects((objects) => {
          const obj = objects.find((o) => o.id === session.existing.id)
          if (obj) obj.text = text
        })
      }
      syncDraftDoc()
    } else if (text) {
      const obj = makeText(session.world.x, session.world.y, { color: settingsRef.current.color || theme.ink, size: session.size || 24, text })
      addObject({ ...obj, autoInk: !settingsRef.current.color })
    }
  }, [editing, commitObjects, syncDraftDoc, addObject, theme])

  /* ---------- 草稿管理 ---------- */

  const switchDraft = useCallback((id) => {
    if (draftWrite.current) return
    const target = drafts.find((d) => d.id === id)
    if (!target || id === activeId) return
    // 当前草稿回写
    const withCurrent = drafts.map((d) => (d.id === activeId ? { ...d, objects: JSON.parse(JSON.stringify(objectsRef.current)), viewport: vpRef.current } : d))
    const next = withCurrent.map((d) => ({ ...d }))
    draftsRef.current = next
    activeIdRef.current = id
    selectionRef.current = []
    setDrafts(next)
    persistRef.current?.saveData({ version: 1, activeId: id, drafts: next })
    objectsRef.current = JSON.parse(JSON.stringify(target.objects || []))
    undoRef.current = []; redoRef.current = []; setUndoTick((n) => n + 1)
    setSelection([])
    setActiveId(id)
    setVp(target.viewport || makeViewport())
    notifyObjects()
  }, [drafts, activeId, notifyObjects])

  const createDraft = useCallback(() => {
    if (draftWrite.current) return
    const draft = makeDraft(`草稿 ${drafts.length + 1}`)
    const next = [...drafts.map((d) => (d.id === activeId ? { ...d, objects: JSON.parse(JSON.stringify(objectsRef.current)), viewport: vpRef.current } : d)), draft]
    draftsRef.current = next
    activeIdRef.current = draft.id
    selectionRef.current = []
    setDrafts(next)
    persistRef.current?.saveData({ version: 1, activeId: draft.id, drafts: next })
    objectsRef.current = []
    setActiveId(draft.id)
    setVp(makeViewport())
    undoRef.current = []; redoRef.current = []; setUndoTick((n) => n + 1)
    setSelection([]); notifyObjects()
  }, [drafts, activeId, notifyObjects])

  const duplicateDraft = useCallback((id) => {
    if (draftWrite.current) return
    const src = drafts.find((d) => d.id === id)
    if (!src) return
    const copy = { ...makeDraft(`${src.name} 副本`), objects: structuredClone(id === activeId ? objectsRef.current : src.objects), viewport: id === activeId ? vpRef.current : src.viewport }
    const next = [...drafts.map(draft => draft.id === activeId ? { ...draft, objects: objectsRef.current, viewport: vpRef.current } : draft), copy]
    draftsRef.current = next
    setDrafts(next)
    persistRef.current?.saveData({ version: 1, activeId, drafts: next })
  }, [drafts, activeId])

  const renameDraft = useCallback((id, name) => {
    if (draftWrite.current) return
    setDrafts((prev) => {
      const next = prev.map((d) => (d.id === id ? { ...d, name } : d))
      draftsRef.current = next
      persistRef.current?.saveData({ version: 1, activeId, drafts: next })
      return next
    })
  }, [activeId])

  function confirmDraftAction(kind, draft) {
    if (!draft) return
    setDraftError('')
    setConfirmation({ kind, id: draft.id, name: draft.name })
  }

  async function confirmDraftChange() {
    if (!confirmation || draftWrite.current) return
    const { kind, id } = confirmation
    const current = activeIdRef.current
    if (kind === 'clear') {
      if (id === current) clearDraft()
      setConfirmation(null)
      return
    }
    const all = draftsRef.current
    const index = all.findIndex(draft => draft.id === id)
    if (all.length <= 1 || index === -1) {
      setDraftError('至少保留一份草稿，请重新打开列表核对。')
      return
    }
    const next = all.filter(draft => draft.id !== id).map(draft => (
      draft.id === current ? { ...draft, objects: objectsRef.current, viewport: vpRef.current } : draft
    ))
    const target = id === current ? next[Math.min(index, next.length - 1)] : null
    setDraftError('')
    setDraftSaving(true)
    // 提交期锁住文档写入，等待储存回执再换页。失败时保留原草稿与撤销栈。
    const write = persistRef.current.commitData({ version: 1, drafts: next, activeId: target?.id ?? current })
    draftWrite.current = write
    try {
      await write
      draftsRef.current = next
      setDrafts(next)
      if (target) {
        activeIdRef.current = target.id
        selectionRef.current = []
        objectsRef.current = structuredClone(target.objects)
        undoRef.current = []; redoRef.current = []; setUndoTick(value => value + 1)
        setEditing(null)
        setSelection([])
        setActiveId(target.id)
        setVp(target.viewport || makeViewport())
        notifyObjects()
      }
      setConfirmation(null)
    } catch (error) {
      setDraftError(pluginErrorMessage(error, '草稿删除失败，请重试。'))
    } finally {
      draftWrite.current = null
      setDraftSaving(false)
    }
  }

  /* ---------- 初始化 ---------- */

  useEffect(() => {
    let disposed = false
    const kit = PluginKit.create({ title: '画板', quickPlaceholder: '打开画板开始涂画' })
    kitRef.current = kit
    const persist = createPersistence(kit)
    persistRef.current = persist

    void (async () => {
      const [loadedSettings, data] = await Promise.all([persist.loadSettings(), persist.loadData()])
      if (disposed) return
      setSettings(loadedSettings)
      let nextDrafts
      let nextActive
      if (data) {
        nextDrafts = data.drafts
        for (const d of nextDrafts) d.objects = normalizeDraftObjects(d.objects)
        nextActive = data.drafts.some((d) => d.id === data.activeId) ? data.activeId : data.drafts[0].id
      } else {
        const draft = makeDraft('草稿 1')
        nextDrafts = [draft]
        nextActive = draft.id
      }
      const active = nextDrafts.find((d) => d.id === nextActive)
      objectsRef.current = JSON.parse(JSON.stringify(active?.objects || []))
      setDrafts(nextDrafts)
      setActiveId(nextActive)
      await aiRef.current.hydrateImages(objectsRef.current)
      if (disposed) return
      setVp(active?.viewport || makeViewport())
      setReady(true)
      notifyObjects()
    })().catch(error => {
      if (disposed) return
      setLoadError(pluginErrorMessage(error, '请重新打开画板。'))
      kit.toast('草稿未能读取，已停止写入，请重新打开画板。', 'error')
    })

    const flushOnHide = () => { void persist.flush().catch(error => kit.toast(`保存失败：${error.message}`, 'error')) }
    const flushForLifecycle = async () => {
      if (draftWrite.current) await draftWrite.current
      await persist.flush()
    }
    const offBeforeClose = kit.api?.onBeforeClose?.(flushForLifecycle)
    const offBeforeSuspend = kit.api?.onBeforeSuspend?.(flushForLifecycle)
    const offSaveRequested = kit.api?.onSaveRequested?.(() => persist.flush())
    window.addEventListener('beforeunload', flushOnHide)
    return () => {
      disposed = true
      flushOnHide()
      window.removeEventListener('beforeunload', flushOnHide)
      offBeforeClose?.()
      offBeforeSuspend?.()
      offSaveRequested?.()
      kit.destroy()
    }
  }, [notifyObjects])

  /* ---------- AI/MCP 动作层（隐藏冷启动同样可用；注册一次，键集合须与 manifest 一致） ---------- */

  const aiRef = useRef(null)
  if (!aiRef.current) {
    aiRef.current = createAiActions({
      objectsRef, draftsRef, activeIdRef, selectionRef, imagesRef, settingsRef, vpRef,
      undoRef, redoRef, kitRef, persistRef,
      setDrafts, setSelection, setActiveId, setVp, setImages, setUndoTick,
      notifyObjects, persistNow, draftWrite,
    })
  }

  useEffect(() => {
    if (!ready) return
    // 业务初始化完成后立即注册（不等 onEnter：MCP 冷启动页面是隐藏的）
    void registerDrawboardMcp(aiRef.current).catch(() => { /* 宿主不支持 MCP 或注册握手失败：静默降级为纯手绘 */ })
  }, [ready])

  useEffect(() => {
    if (!ready || !activeId) return
    void aiRef.current.hydrateImages(objectsRef.current)
  }, [ready, activeId])

  /* 桌面辅助页只提交已完成操作，文档、撤销和持久化仍由当前实例拥有。 */
  desktopModel.current = {
    status: setDesktopStatus,
    settings: () => settingsRef.current,
    document: () => {
      const imageKeys = [...new Set(objectsRef.current.filter(item => item.kind === 'image').map(item => item.blobId || `inline:${item.id}`))]
      return { draftId: activeIdRef.current, objects: objectsRef.current.map(({ _born, _w, _measured, ...item }) => item), settings: settingsRef.current, imageKeys,
        images: Object.fromEntries(imageKeys.flatMap(key => imagesRef.current.has(key) ? [[key, imagesRef.current.get(key).src]] : [])) }
    },
    settingsChange: patch => { const next = normalizeSettings({ ...settingsRef.current, ...patch }); settingsRef.current = next; setSettings(next) },
    async apply(next) { if (draftWrite.current) throw new Error('草稿正在删除，请稍后重试'); commitObjects(() => next); setSelection([]); syncDraftDoc(); await persistRef.current.flush() },
    flush: () => persistRef.current.flush(),
    undo, redo, clear: clearDraft,
    export: () => exportImage('pngT'),
    async importImage() {
      const [file] = await window.enest.localFiles.pick({ kind: 'file', access: 'read', multiple: false })
      if (!file) return false
      const data = await readPickedFile(window.enest.localFiles, file, {
        encoding: 'dataUrl', maxBytes: 6 * 1024 * 1024, tooLarge: '请选择 6 MB 以内的图片',
      })
      if (!/^data:image\/(png|jpeg|webp|gif);base64,/.test(data)) throw new Error('请选择 PNG、JPEG、WebP 或 GIF 图片')
      // 桌面画布以屏幕中心为原点，不沿用主窗口上次平移的偏移。
      if (!await importImageDataUrl(data, null, true)) throw new Error('图片导入失败')
      return true
    },
  }

  useEffect(() => {
    if (!ready || !window.enest?.launch || !window.enest?.auxiliary) return
    const api = window.enest
    let disposed = false
    const controller = createDesktopController(api, desktopModel)
    desktopController.current = controller
    const report = error => { if (!disposed) setDesktopStatus(previous => ({ ...previous, error: error.message })) }
    void api.settings.get(DESKTOP_SETTING).then(value => { if (!disposed) setDesktopEnabled(value === true) }).catch(report)
    const offSettings = api.settings.onChange(event => { if (event.key === DESKTOP_SETTING && !disposed) setDesktopEnabled(event.value === true) })
    const offEnter = api.onEnter(() => setPresented(true))
    const offOut = api.onOut(() => setPresented(false))
    const offClose = api.onBeforeClose(() => controller.stop())
    void api.launch.registerHandlers({
      prepareView(request) { request.signal.throwIfAborted(); setPresented(true) },
      async command(request) {
        if (request.code !== 'desktop-canvas') throw new Error('未知画板功能')
        request.signal.throwIfAborted()
        const resident = request.reason === 'resident-restore' || request.reason === 'resident-setting'
        if (resident && request.enabled === false) { await controller.stop(); return { type: 'done' } }
        const offCancel = request.onCancel(() => { void controller.stop() })
        try {
          await controller.open({ draw: !resident, signal: request.signal })
          request.signal.throwIfAborted()
          if (!resident) await api.settings.set(DESKTOP_SETTING, true)
          return { type: 'done' }
        } finally { offCancel() }
      },
    }).catch(report)
    return () => {
      disposed = true; offSettings(); offEnter(); offOut(); offClose()
      desktopController.current = null; void controller.dispose()
    }
  }, [ready])

  useEffect(() => { if (ready) desktopController.current?.sync() }, [ready, objectsTick, settings, activeId, images])

  const toggleDesktop = async enabled => {
    const controller = desktopController.current
    if (!controller || desktopPending) return
    setDesktopPending(true)
    try {
      if (enabled) await controller.open()
      else await controller.stop()
      await window.enest.settings.set(DESKTOP_SETTING, enabled)
      setDesktopEnabled(enabled)
    } catch (error) {
      if (enabled) await controller.stop()
      else await controller.open().catch(() => {})
      setDesktopStatus(previous => ({ ...previous, error: error.message }))
      kitRef.current?.toast(error.message, 'error')
    } finally { setDesktopPending(false) }
  }

  /* ---------- 设置持久化 ---------- */

  useEffect(() => {
    if (!ready) return
    persistRef.current?.saveSettings(settings)
  }, [settings, ready])

  /* ---------- 贴图文件选择 ---------- */

  useEffect(() => {
    const input = fileInputRef.current
    if (!input || binderRef.current) return
    binderRef.current = bindFileInput(input, { onError: (e) => kitRef.current?.toast(e.message, 'error') })
    const change = () => {
      const file = input.files?.[0]
      if (!file || !file.type.startsWith('image/')) return
      const reader = new FileReader()
      reader.onload = () => void importImageDataUrl(String(reader.result))
      reader.readAsDataURL(file)
      input.value = ''
    }
    input.addEventListener('change', change)
    return () => { binderRef.current?.(); binderRef.current = null; input.removeEventListener('change', change) }
  }, [importImageDataUrl, presented, ready])

  /* ---------- 缩放按钮（状态栏） ---------- */

  const zoomBy = (factor) => {
    const bounds = stageRef.current?.getBoundingClientRect()
    if (bounds) setVp(prev => zoomAt(prev, bounds.width / 2, bounds.height / 2, factor))
  }
  // 适配窗口时避开悬浮的画笔、草稿夹和缩放控件。
  const focusContent = useCallback((selectedOnly = false) => {
    const bounds = stageRef.current?.getBoundingClientRect()
    if (!bounds?.width || !bounds.height) return
    const objects = objectsRef.current.filter(object => object.kind !== 'erase' && (!selectedOnly || selectionRef.current.includes(object.id)))
    const bbox = contentBBox(objects, 24)
    if (!bbox) return
    const left = (compactViewport() ? 0 : stageRef.current.querySelector('.db-tool-dock')?.offsetWidth ?? 0) + 14
    const inset = Math.min(56, bounds.height * .18)
    const width = bounds.width - left
    const height = bounds.height - 2 * inset
    if (width <= 0) return
    const next = fitToContent(vpRef.current, bbox, width, height, { padding: Math.min(20, width * .06, height * .06) })
    const viewport = { ...next, x: next.x + left, y: next.y + inset }
    fittedView.current = { viewport, selectedOnly }
    setVp(viewport)
  }, [])

  // 切换窗口大小后延续用户上次选择的适配模式。手动缩放、平移或换草稿后退出。
  useEffect(() => {
    if (!ready || !presented) return
    const resize = () => {
      const fit = fittedView.current
      if (fit?.viewport === vpRef.current) focusContent(fit.selectedOnly)
    }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [ready, presented, focusContent])

  /* ---------- 演示内容（市场截图场景注入，日常不触发） ---------- */

  useEffect(() => {
    if (!ready) return
    window.__drawboardDemo = () => {
      const ink = (pts, color, size, highlighter = false) => objectsRef.current.push({ id: uid(), kind: 'ink', points: pts, color, size, highlighter })
      // 手写标题墨迹（模拟「画板」二字笔势的简化点列）
      const wave = (x0, y0, w, amp, n, color, size) => {
        const pts = []
        for (let i = 0; i <= n; i++) {
          const t = i / n
          pts.push({ x: x0 + w * t, y: y0 + Math.sin(t * Math.PI * 2.2) * amp, p: 0.5 + Math.sin(t * Math.PI) * 0.4 })
        }
        ink(pts, color, size)
      }
      wave(-260, -150, 200, 26, 34, '#1e1e1e', 5)
      wave(-40, -160, 180, 20, 30, '#1d5c8a', 5)
      // 荧光笔强调
      wave(-270, -60, 460, 6, 40, theme.highlighter, 18, true)
      // rough 图形
      objectsRef.current.push({ id: uid(), kind: 'shape', type: 'rect', x: -280, y: 10, w: 230, h: 130, color: '#a61e1e', stroke: 2.5, seed: 42, fill: 'none' })
      objectsRef.current.push({ id: uid(), kind: 'shape', type: 'ellipse', x: 0, y: 10, w: 200, h: 130, color: '#2f9e44', stroke: 2.5, seed: 77, fill: 'none' })
      objectsRef.current.push({ id: uid(), kind: 'shape', type: 'arrow', x: 240, y: 130, x2: 380, y2: 30, color: '#1971c2', stroke: 3, seed: 99, fill: 'none' })
      // 手写体文字
      objectsRef.current.push({ id: uid(), kind: 'text', x: -265, y: 40, text: '随手记灵感', size: 26, color: '#a61e1e' })
      objectsRef.current.push({ id: uid(), kind: 'text', x: 20, y: 46, text: '涂画 · 圈重点', size: 24, color: '#2f9e44' })
      objectsRef.current.push({ id: uid(), kind: 'text', x: 240, y: 150, text: '从这里开始', size: 20, color: '#1971c2' })
      objectsRef.current.push({ id: uid(), kind: 'text', x: -270, y: 210, text: '滚轮缩放 · 空格平移 · 右键换工具', size: 18, color: theme.ink })
      notifyObjects()
      syncDraftDoc()
      focusContent()
    }
    return () => { delete window.__drawboardDemo }
  }, [ready, theme, notifyObjects, syncDraftDoc, focusContent])

  const exportItems = [
    { key: 'copy', label: '复制画布', disabled: busy, onSelect: () => void copyPng() },
    { key: 'png', label: '导出 PNG（纸色）', disabled: busy, onSelect: () => void exportImage('png') },
    { key: 'pngT', label: '导出 PNG（透明）', disabled: busy, onSelect: () => void exportImage('pngT') },
    { key: 'jpg', label: '导出 JPG', disabled: busy, onSelect: () => void exportImage('jpg') },
  ]
  const [sizeKey, sizes] = tool.startsWith('eraser') ? ['eraserSize', [8, 16, 24, 32, 48, 64]]
    : tool === 'highlighter' ? ['highlightWidth', [8, 12, 18, 24, 30, 36]] : ['strokeWidth', [1, 2, 3, 5, 8, 12]]
  const widthItems = sizes.map(size => ({ key: String(size), as: 'check', label: size + ' 像素', checked: settings[sizeKey] === size,
    onCheckedChange: () => setSettings(previous => ({ ...previous, [sizeKey]: size })) }))
  const viewControls = <>
    {selection.length > 0 && <Button className="db-action" onClick={() => focusContent(true)}>聚焦选区</Button>}
    <Button className="db-action" onClick={() => zoomBy(1 / ZOOM_STEP)}>缩小</Button>
    <span className="db-zoom-value" aria-label="缩放比例">{Math.round(vp.zoom * 100)}%</span>
    <Button className="db-action" onClick={() => zoomBy(ZOOM_STEP)}>放大</Button>
    <Button className="db-action" onClick={() => focusContent()}>适配</Button>
  </>

  if (!presented) return null
  if (loadError) return <div className="db-app db-loading" role="alert">草稿读取失败，原数据已保留。{loadError}</div>
  if (!ready) {
    return <div className="db-app db-loading"><div className="pk-loading-state" role="status">画板准备中…</div></div>
  }

  return (
    <div className="db-app" data-paper-theme={theme.id} data-grid={settings.grid} style={{ '--paper': theme.paper, '--ink': theme.ink, '--selection': theme.selection }}>
      <svg className="db-defs" width="0" height="0" aria-hidden="true" focusable="false">
        <defs>
          {/* 手绘描边：草稿版 Tab / 按钮的边框用它做轻微抖动，避免圆角贴皮的规整感 */}
          <filter id="db-wobble" x="-12%" y="-12%" width="124%" height="124%">
            <feTurbulence type="fractalNoise" baseFrequency="0.032" numOctaves="2" seed="9" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.8" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>
      <DraftTabs draftsOpen={draftsOpen} onToggleDrafts={() => setDraftsOpen(open => !open)}
        drafts={drafts} activeId={activeId} onSelect={switchDraft} onCreate={createDraft}>
        <MoreMenu label="导出" ariaLabel="导出画布" buttonClassName="db-action db-wide-control" disabled={busy} items={exportItems} />
        <MoreMenu label="更多" ariaLabel="画板更多操作" buttonClassName="db-action" items={[
          ...exportItems.map(item => ({ ...item, compact: true })),
          { key: 'clear', label: '清空画布', disabled: !objectsRef.current.length, onSelect: () => confirmDraftAction('clear', drafts.find(draft => draft.id === activeId)) },
          { key: 'settings', label: '设置', onSelect: () => setSettingsOpen(true) },
        ].filter(item => !item.compact || compact)} />
      </DraftTabs>
      <div className="db-body">
        <DraftPanel
          open={draftsOpen}
          drafts={drafts}
          activeId={activeId}
          onSelect={switchDraft}
          onCreate={createDraft}
          onRename={renameDraft}
          onDuplicate={duplicateDraft}
          onDelete={draft => confirmDraftAction('delete', draft)}
          onClose={() => setDraftsOpen(false)}
        />
        <div className="db-stage-wrap" ref={stageRef} onPointerDown={event => { if (event.target.closest('.db-stage')) { setDraftsOpen(false); setToolsOpen(false) } }}>
          <CanvasStage
            key={activeId}
            objectsRef={objectsRef}
            objectsTick={objectsTick}
            images={images}
            vp={vp} setVp={setVp}
            tool={tool} settings={settings} theme={theme}
            selection={selection} setSelection={setSelection}
            onCommitObjects={commitObjects}
            onDocumentChange={syncDraftDoc}
            onAddObject={addObject}
            onTextEdit={startTextEdit}
            onContextMenu={onCanvasContextMenu}
            spaceDown={spaceDown}
          />
          <ToolDock open={toolsOpen} tool={tool} onSelect={value => { setTool(value); setToolsOpen(false) }}
            onImage={() => { setToolsOpen(false); pickImage() }} viewControls={viewControls} />
          {editing && (
            <TextEditOverlay
              editing={editing}
              vp={vp}
              color={settings.color}
              theme={theme}
              onCommit={commitTextEdit}
              onCancel={() => setEditing(null)}
            />
          )}
        </div>
      </div>
      <div className="db-status">
        <div className="db-status-tools">
          <Button className="db-action db-narrow-control" aria-label="工具" aria-expanded={toolsOpen}
            onClick={() => setToolsOpen(open => !open)}>{tool === 'eraser-partial' ? '局部橡皮' : toolItems.find(item => item.key === tool)?.label || '工具'}</Button>
          <ColorDock palette={theme.palette} color={settings.color} current={currentInk}
            onChange={color => setSettings(previous => ({ ...previous, color }))} />
          <MoreMenu label="粗细" ariaLabel="笔迹粗细" buttonClassName="db-action" items={widthItems} />
          {selection.length > 0 && <span className="db-selection-count">已选 {selection.length} 项</span>}
        </div>
        <div className="db-status-zoom">
          <div className="db-wide-control db-view-controls">{viewControls}</div>
          <Button className="db-action" title={modLabel() + 'Z'} onClick={undo} disabled={!undoRef.current.length}>撤销</Button>
          <Button className="db-action" title={modLabel() + '⇧Z'} onClick={redo} disabled={!redoRef.current.length}>重做</Button>
        </div>
      </div>
      {confirmation && <Dialog open onOpenChange={open => { if (!open && !draftWrite.current) setConfirmation(null) }}>
        <DialogOverlay />
        <DialogContent className="db-confirm" data-input-context="overlay">
          <DialogTitle>{confirmation.kind === 'delete' ? '删除草稿' : '清空画布'}</DialogTitle>
          <DialogDescription>{confirmation.kind === 'delete'
            ? '将删除「' + confirmation.name + '」，画布撤销无法恢复这份草稿。'
            : '将清空「' + confirmation.name + '」的画布，草稿保留，可用撤销恢复。'}</DialogDescription>
          {draftError && <p role="alert">{draftError}</p>}
          <div className="db-confirm-actions">
            <Button disabled={draftSaving} onClick={() => setConfirmation(null)}>取消</Button>
            <Button variant="danger" disabled={draftSaving} onClick={() => void confirmDraftChange()}>
              {draftSaving ? '删除中…' : confirmation.kind === 'delete' ? '删除草稿' : '清空画布'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>}
      <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} settings={settings} setSettings={setSettings}
        desktopEnabled={desktopEnabled} desktopPending={desktopPending} desktopStatus={desktopStatus}
        desktopAvailable={Boolean(window.enest?.launch && window.enest?.auxiliary)} onDesktopChange={toggleDesktop} />
      <span data-undo-tick={undoTick} hidden />
    </div>
  )
}
