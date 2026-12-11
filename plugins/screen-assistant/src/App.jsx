import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createNativeSurfaces } from '@enest/native-surfaces'
import { host } from './lib/env.js'
import { useLibrary } from './lib/library.js'
import { getThumb } from './lib/assets.js'
import { loadImageElement, releaseAll } from './lib/blobs.js'
import { loadDisplays, openAnnotate, openRegion, physicalDisplayBounds, toDesktopBounds } from './lib/surfaces.js'
import { captureStill, startLongshot, startRecorder } from './lib/session.js'
import { recognize } from './lib/ocr.js'
import {
  canvasToBlob, dataUrlToBlob, extensionForMime, fileToDataUrl, mimeForExtension, writeBlob
} from './lib/files.js'
import { thumbFromCanvas, thumbFromImage } from './lib/media.js'
import { flushDrafts } from './lib/draft.js'
import { Rail } from './components/Rail.jsx'
import { CaptureCommand, CaptureView, QuickCaptureToolbar, SessionPill } from './views/CaptureView.jsx'
import { LibraryView } from './views/LibraryView.jsx'
import { Lightbox } from './views/Lightbox.jsx'
import { EditorView } from './views/EditorView.jsx'
import { ToolsView } from './views/ToolsView.jsx'
import { SettingsDialog } from './views/SettingsDialog.jsx'

const DEFAULT_SETTINGS = {
  captureAction: 'pin',
  imageLimit: 200,
  recordAudio: false,
  gifFps: 10,
  gifWidth: 480,
  pinOcr: true
}

const safeName = value => String(value || 'record').replace(/[\\/:*?"<>|]/g, '-').slice(0, 100)
const usesEditorWindow = action => action === 'annotate' || action === 'preview'
/** 这些 reason 说明用户在命令面板、Quick、快捷键或外部「打开方式」里显式选了动作。 */
const COMMAND_REASONS = new Set(['quick', 'workspace', 'shortcut', 'open-with', 'mcp', 'resident-setting', 'resident-restore', 'widget'])

function matchesFilter(item, filter, text) {
  if (filter === 'image' && item.kind !== 'image') return false
  if (filter === 'record' && item.kind === 'image') return false
  if (!text) return true
  const date = new Date(item.createdAt).toLocaleString('zh-CN')
  return `${item.name} ${date}`.toLowerCase().includes(text)
}

export function App() {
  const kitRef = useRef(null)
  const [mode, setMode] = useState('shell')
  const [prefsReady, setPrefsReady] = useState(false)
  const [settings, setSettings] = useState(DEFAULT_SETTINGS)
  const [view, setView] = useState('capture')
  const [displays, setDisplays] = useState([])
  const [displayId, setDisplayId] = useState(null)
  const [busy, setBusy] = useState(false)
  const [active, setActive] = useState(null)
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [lightboxId, setLightboxId] = useState(null)
  const [editorId, setEditorId] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [toolsIncoming, setToolsIncoming] = useState(null)
  const [enterEvent, setEnterEvent] = useState(null)

  const native = useMemo(() => createNativeSurfaces(host), [])

  const notify = useCallback((text, type = 'info') => {
    const message = String(text || '')
    if (!message) return
    if (document.hidden && host.ui?.toast) {
      void host.ui.toast({ body: message, level: type }).catch(() => kitRef.current?.toast(message, type))
    } else if (kitRef.current?.toast) kitRef.current.toast(message, type)
    else console.warn(message)
  }, [])

  const library = useLibrary({
    enabled: prefsReady,
    imageLimit: settings.imageLimit,
    onError: error => notify(error?.message || error, 'error')
  })

  const display = useMemo(
    () => displays.find(entry => entry.id === displayId) || displays.find(entry => entry.primary) || displays[0] || null,
    [displays, displayId]
  )

  const filtered = useMemo(() => {
    const text = query.trim().toLowerCase()
    return library.items.filter(item => matchesFilter(item, filter, text))
  }, [library.items, filter, query])

  const lightboxItem = useMemo(() => library.items.find(item => item.id === lightboxId) || null, [library.items, lightboxId])
  const lightboxIndex = filtered.findIndex(item => item.id === lightboxId)
  const editorItem = useMemo(() => library.items.find(item => item.id === editorId) || null, [library.items, editorId])

  const settingsRef = useRef(settings)
  const modeRef = useRef(mode)
  const viewRef = useRef(view)
  const settingsOpenRef = useRef(settingsOpen)
  const displayRef = useRef(display)
  const activeRef = useRef(active)
  const capturingRef = useRef(false)
  const libraryRef = useRef(library)
  const filteredRef = useRef(filtered)
  const lightboxIdRef = useRef(lightboxId)
  const editorIdRef = useRef(editorId)
  settingsRef.current = settings
  modeRef.current = mode
  viewRef.current = view
  settingsOpenRef.current = settingsOpen
  displayRef.current = display
  libraryRef.current = library
  filteredRef.current = filtered
  lightboxIdRef.current = lightboxId
  editorIdRef.current = editorId

  const showSession = useCallback(next => {
    activeRef.current = next
    setActive(next)
  }, [])

  /* ---------- 基础数据 ---------- */
  /**
   * 拍摄目标屏按插件窗口所在屏幕自动选择：宿主没有「光标在哪块屏」的接口，
   * 用窗口原点（window.screenX/screenY，桌面 DIP）落到哪块显示器的 bounds 里来判断，
   * 找不到（坐标为 0 的异常环境、显示器已断开）时退回主屏。
   */
  const getCaptureDisplay = useCallback(async () => {
    const list = await loadDisplays()
    setDisplays(list)
    if (!list.length) throw new Error('没有可用显示器')
    const point = { x: Number(window.screenX) || 0, y: Number(window.screenY) || 0 }
    const onSameScreen = list.find(entry => point.x >= entry.bounds.x && point.x < entry.bounds.x + entry.bounds.width
      && point.y >= entry.bounds.y && point.y < entry.bounds.y + entry.bounds.height)
    const target = onSameScreen || list.find(entry => entry.primary) || list[0]
    setDisplayId(target.id)
    return target
  }, [])

  /** 贴到桌面：默认识别图中文字，使贴图内的文字可被直接选中复制；传 bounds 时贴在截图原位置。
   *  贴图窗口本身没有剪贴板与文件桥，复制、标注、保存都回传到这里执行。
   *  贴图窗口起不来时退回复制：截图早已进媒体库，桌面至少要有一个可见结果。 */
  const pinImage = useCallback(async (dataUrl, title, { bounds, item } = {}) => {
    if (!dataUrl) throw new Error('图片数据为空')
    const name = String(title || '贴图').slice(0, 80)
    const annotate = async () => {
      const display = displayRef.current
      if (!display) return
      await openAnnotate({ display, shotDataUrl: dataUrl, onSaved: result => libraryRef.current.addSaved({
        kind: 'image', fileId: result.fileId, ext: 'png', name: `${name} 标注`,
        width: result.width, height: result.height, bytes: result.bytes,
        source: 'edit', ...(item ? { originId: item.id } : {})
      }) }).catch(error => notify(error?.message || error, 'error'))
    }
    // 贴图立即上屏，OCR 随后补文字层：首次识别要加载 20 MB 模型，压着图片等它
    // 用户会以为贴图没反应；文字晚一点到不影响复制图片、标注和保存。
    const wantOcr = settingsRef.current.pinOcr !== false
    let result
    try {
      result = await native.pin.open({
        dataUrl, title: name,
        ...(bounds ? { bounds, width: Math.round(bounds.width) } : { width: 420 }),
        ...(wantOcr ? { ocrPending: true } : {}),
        onMessage: async event => {
          if (event.type !== 'auxiliary.message') return
          const message = event.data
          try {
            if (message?.type === 'copy' && message.kind === 'text') {
              if (await host.clipboard.writeText(String(message.text || ''))) notify('已复制文字', 'success')
            } else if (message?.type === 'copy' && message.kind === 'image') {
              if (await host.clipboard.writeImage(dataUrl)) notify('已复制图片', 'success')
            } else if (message?.type === 'annotate') await annotate()
            else if (message?.type === 'save' && await host.shell.saveFile({ defaultName: safeName(`${name}.png`), dataUrl })) notify('已保存', 'success')
          } catch (error) { notify(error?.message || error, 'error') }
        }
      })
    } catch (error) {
      // 贴图窗口打不开（置顶授权、显示器变化、窗口额度耗尽）：退回到剪贴板，回执说明做了什么。
      if (await host.clipboard.writeImage(dataUrl).catch(() => false)) {
        notify('贴图失败，已复制到剪贴板', 'warn')
        return null
      }
      throw error
    }
    notify('已贴到桌面，可直接复制图片', 'success')
    if (wantOcr) {
      // 识别结果补进已经打开的贴图；窗口已关或识别失败都只影响可选文字，不影响贴图本身。
      void (async () => {
        try {
          const text = await recognize(dataUrl)
          if (!text?.lines?.length) { void native.pin.setTextFailed(result.pinId); return }
          const ok = await native.pin.setText(result.pinId, text.lines)
          if (ok) notify('已识别图中文字，可直接拖选复制', 'info')
          else void native.pin.setTextFailed(result.pinId)
        } catch { void native.pin.setTextFailed(result.pinId) }
      })()
    }
    return result
  }, [native, notify])

  const itemDataUrl = useCallback(async item => {
    if (item.fileId) return fileToDataUrl(item.fileId, mimeForExtension(item.ext))
    if (item.legacyBlobId) {
      const blob = await host.storage.blobs.get(item.legacyBlobId)
      if (!blob?.dataUrl) throw new Error('旧版原图已不存在')
      return blob.dataUrl
    }
    if (item.thumbId) {
      const thumb = await getThumb(item.thumbId)
      if (thumb) return thumb
    }
    throw new Error('图片数据已不存在')
  }, [])

  const copyItem = useCallback(async item => {
    try {
      await host.clipboard.writeImage(await itemDataUrl(item))
      notify('已复制图片', 'success')
    } catch (error) { notify(error?.message || error, 'error') }
  }, [itemDataUrl, notify])

  const pinItem = useCallback(async item => {
    try {
      await pinImage(await itemDataUrl(item), item.name)
    } catch (error) { notify(error?.message || error, 'error') }
  }, [itemDataUrl, pinImage, notify])

  const exportItem = useCallback(async item => {
    try {
      const defaultName = safeName(`${item.name}.${item.ext || 'png'}`)
      if (item.fileId) {
        const result = await host.storage.files.export(item.fileId, { defaultName })
        if (result?.ok) notify('已导出', 'success')
        return
      }
      const result = await host.shell.saveFile({ defaultName, dataUrl: await itemDataUrl(item) })
      if (result?.ok) notify('已导出', 'success')
    } catch (error) { notify(error?.message || error, 'error') }
  }, [itemDataUrl, notify])

  // 删除是破坏性操作：提示必须反映真实结果，所以批量删除串行等待每一条落定后再汇总。
  const deleteItem = useCallback(async item => {
    const list = filteredRef.current
    const index = list.findIndex(entry => entry.id === item.id)
    try {
      await libraryRef.current.remove(item.id)
    } catch (error) { notify(error?.message || error, 'error'); return false }
    if (lightboxIdRef.current === item.id) {
      const next = list[index + 1] || list[index - 1]
      setLightboxId(next?.id || null)
    }
    if (editorIdRef.current === item.id) setEditorId(null)
    return true
  }, [notify])

  const deleteItems = useCallback(async items => {
    if (!items.length) return
    let removed = 0
    let firstError = null
    // 串行而不是并行：每条删除都要改写同一份媒体库索引，并发会互相覆盖。
    for (const item of items) {
      if (await deleteItem(item)) removed += 1
      else if (!firstError) firstError = item.name
    }
    if (removed) notify(removed === 1 ? '已删除' : `已删除 ${removed} 项`, 'success')
    if (firstError) notify(`${firstError}${items.length - removed > 1 ? ` 等 ${items.length - removed} 项` : ''}删除失败`, 'error')
  }, [deleteItem, notify])

  const saveFrame = useCallback(async (item, canvas) => {
    try {
      const blob = await canvasToBlob(canvas, 'image/png')
      const file = await writeBlob(blob, 'png')
      const thumb = thumbFromCanvas(canvas)
      const saved = await libraryRef.current.addSaved({
        kind: 'image',
        fileId: file.id,
        ext: 'png',
        thumb,
        name: `${item.name} 帧`,
        width: canvas.width,
        height: canvas.height,
        bytes: file.size,
        source: 'frame',
        originId: item.id
      })
      notify('已保存当前帧', 'success')
      return saved
    } catch (error) { notify(error?.message || error, 'error') }
  }, [notify])

  const saveGif = useCallback(async (item, result) => {
    const blob = new Blob([result.bytes], { type: 'image/gif' })
    const file = await writeBlob(blob, 'gif')
    const saved = await libraryRef.current.addSaved({
      kind: 'gif',
      fileId: file.id,
      ext: 'gif',
      thumb: result.thumb,
      name: `${item.name} GIF`,
      width: result.width,
      height: result.height,
      bytes: file.size,
      durationMs: result.durationMs,
      source: 'gif',
      originId: item.id
    })
    return saved
  }, [])

  const afterCapture = useCallback(async ({ item, shotDataUrl, bounds }, display, action, options = {}) => {
    // 选区页可能已把裁好的图连同按钮动作一起回传；有现成图就不再走宿主二次截屏。
    const shot = options.dataUrl || shotDataUrl
    /** 确认 = 保存到文件 + 复制到剪贴板，用户只点一次。
     *  两步互不牵连：保存被用户取消（返回 null）算正常取消，复制失败只提示一次；
     *  图片已经先落进媒体库，任何一步失败都不丢图。 */
    const saveAndCopy = async () => {
      let saved = false
      try {
        const result = await host.shell.saveFile({ defaultName: safeName(`${item.name}.png`), dataUrl: shot })
        saved = result?.ok === true
      } catch (error) {
        notify(`已存入媒体库，另存为失败：${error?.message || error}`, 'error')
      }
      try {
        await host.clipboard.writeImage(shot)
        notify(saved ? '已保存并复制' : '已复制截图', 'success')
      } catch (error) {
        notify(saved ? '已保存，复制到剪贴板失败' : `已存入媒体库：${error?.message || error}`, saved ? 'warn' : 'error')
      }
    }
    try {
      if (usesEditorWindow(action)) {
        const saved = await openAnnotate({
          display,
          shotDataUrl: shot,
          preview: action === 'preview',
          onSaved: result => libraryRef.current.addSaved({
            kind: 'image',
            fileId: result.fileId,
            ext: 'png',
            name: `${item.name} 标注`,
            width: result.width,
            height: result.height,
            bytes: result.bytes,
            source: 'edit',
            originId: item.id
          })
        }).catch(error => {
          if (action === 'annotate') setEditorId(item.id)
          throw error
        })
        if (saved) {
          await host.clipboard.writeImage(await fileToDataUrl(saved.fileId, 'image/png'))
          notify('已复制截图', 'success')
        }
      } else if (action === 'confirm') {
        await saveAndCopy()
      } else if (action === 'copy') {
        await host.clipboard.writeImage(shot)
        notify('已复制截图', 'success')
      } else if (action === 'save') {
        // 系统保存对话框要求当前有用户手势；选区页点击后手势有时效，过期就说明图已在媒体库。
        const result = await host.shell.saveFile({ defaultName: safeName(`${item.name}.png`), dataUrl: shot })
          .catch(error => { throw new Error(`已存入媒体库，另存为失败：${error?.message || error}`) })
        if (result?.ok) notify('已保存', 'success')
      } else if (action === 'pin') {
        // 选区坐标是该显示器内的设备像素，贴图窗口要的是桌面全局 DIP。
        await pinImage(shot, item.name, { item, ...(bounds ? { bounds: toDesktopBounds(bounds, display) } : {}) })
      } else {
        setEditorId(item.id)
      }
    } catch (error) {
      // 只有无法恢复的错误才到这里：贴图失败已在 pinImage 内退回复制，图片也已先落库。
      notify(`截图已保存：${error?.message || error}`, 'error')
    }
  }, [notify, pinImage])

  /* ---------- 录制 / 长截图 ---------- */
  const startCaptureSession = useCallback(async (kind, selection, displayNow, quickOrigin) => {
    let session
    let status = 'preparing'
    let startedAt = null
    let elapsedMs = 0
    const options = {
      display: displayNow,
      bounds: selection?.bounds ?? physicalDisplayBounds(displayNow),
      quickOrigin,
      library: libraryRef.current,
      onState: (state, detail) => {
        if (!['running', 'recording', 'paused', 'saving'].includes(state)) return
        const now = Date.now()
        if (Number.isFinite(detail?.elapsedMs)) elapsedMs = Math.max(0, detail.elapsedMs)
        else if (startedAt !== null) elapsedMs = Math.max(0, now - startedAt)
        status = state
        startedAt = state === 'recording' || state === 'running' ? now - elapsedMs : null
        if (session && activeRef.current?.session === session) showSession({ kind, status, startedAt, elapsedMs, session })
      }
    }
    session = kind === 'record'
      ? await startRecorder({ ...options, withAudio: (selection ? selection.withAudio : settingsRef.current.recordAudio) === true })
      : await startLongshot(options)
    showSession({ kind, status, startedAt, elapsedMs, session })
    session.done
      .then(item => {
        if (!item) return
        const label = kind === 'record' ? '录屏' : '长截图'
        if (item.interruption) notify(`${item.interruption}，${kind === 'record' ? '已录片段' : '已采集的长图'}已保存`, 'warn')
        else if (item.limitReached) notify('已达到长度上限，长截图已保存', 'info')
        else notify(`${label}已保存`, 'success')
        if (kind === 'longshot') setEditorId(item.id)
      })
      .catch(error => notify(error?.message || error, 'error'))
      .finally(() => { if (activeRef.current?.session === session) showSession(null) })
  }, [notify, showSession])

  const withCaptureDisplay = useCallback(async operation => {
    if (activeRef.current) { notify('已有录制或长截图进行中', 'info'); return }
    if (capturingRef.current) return
    capturingRef.current = true
    setBusy(true)
    try {
      await operation(await getCaptureDisplay())
    } catch (error) {
      notify(error?.message || error, 'error')
    } finally {
      capturingRef.current = false
      setBusy(false)
    }
  }, [getCaptureDisplay, notify])

  const takeStill = useCallback(async (displayNow, bounds, action = settingsRef.current.captureAction, quickHidden = false, region = null) => {
    if (!quickHidden) await host.ui.dismissQuick()
    const shot = await captureStill({
      display: displayNow, bounds, library: libraryRef.current,
      dataUrl: region?.dataUrl, width: region?.width, height: region?.height
    })
    const completion = afterCapture({ ...shot, bounds }, displayNow, action, region ? { dataUrl: region.dataUrl } : {})
    if (!usesEditorWindow(action)) await completion
    return shot.item
  }, [afterCapture])

  const runCapture = useCallback((action, options = {}) => {
    return withCaptureDisplay(async displayNow => {
      setView('capture')
      if (action === 'full') return takeStill(displayNow, undefined, options.after)
      if (action === 'record-full') return startCaptureSession('record', null, displayNow, modeRef.current === 'quick' ? 'visible' : null)
      let quickHidden = false
      // 选区页的工具栏决定后续动作，四个动作都会自己关窗，这里拿到结果后统一收尾。
      const result = await openRegion({
        display: displayNow,
        prefer: action,
        ...(action === 'record' ? { withAudio: settingsRef.current.recordAudio === true } : {}),
        beforeShow: async () => { quickHidden = await host.ui.dismissQuick() }
      })
      if (!result) return
      if (action === 'record' || action === 'longshot') {
        // 采集窗口要接上采集，先开好再放行关闭，用户看不到选框闪一下又出现。
        try {
          return await startCaptureSession(action, result, displayNow, quickHidden ? 'dismissed' : null)
        } finally {
          result.release?.()
        }
      }
      // 区域截图：选区页已按工具栏按钮关窗，这里只负责交付结果。
      if (result.shotAction === 'close') return
      return takeStill(displayNow, result.bounds, result.shotAction, quickHidden, result)
    })
  }, [startCaptureSession, takeStill, withCaptureDisplay])

  // 小窗主按钮与下拉共用：runCapture 按动作分派，这里直接转交。
  const handleQuickCapture = useCallback(action => runCapture(action), [runCapture])

  const controlSession = useCallback(async action => {
    const current = activeRef.current
    if (!current || current.status === 'saving') return
    try {
      if (action === 'cancel') {
        if (current.status !== 'preparing' && !window.confirm(`放弃本次${current.kind === 'record' ? '录屏' : '长截图'}？`)) return
        if (activeRef.current?.session === current.session) await current.session.cancel()
      } else if (action === 'stop') await current.session.stop()
      else if (action === 'pause' || action === 'resume') await current.session.setPaused?.(action === 'pause')
    } catch (error) { notify(error?.message || error, 'error') }
  }, [notify])

  /* ---------- 导入 / 打开方式 ---------- */
  const importImageToEditor = useCallback(async ({ dataUrl, name }) => {
    const blob = dataUrlToBlob(dataUrl)
    const ext = extensionForMime(blob.type)
    if (!blob.type.startsWith('image/') || mimeForExtension(ext) !== blob.type) throw new Error('仅支持 PNG、JPEG、WebP 或 GIF 图片')
    const url = URL.createObjectURL(blob)
    try {
      const image = await loadImageElement(url)
      const file = await writeBlob(blob, ext)
      const thumb = thumbFromImage(image, { maxEdge: 320, topCrop: image.naturalHeight > image.naturalWidth * 2.2 })
      const saved = await libraryRef.current.addSaved({
        kind: 'image',
        fileId: file.id,
        ext,
        thumb,
        name: name || '导入图片',
        width: image.naturalWidth,
        height: image.naturalHeight,
        bytes: file.size,
        source: 'import'
      })
      setView('library')
      setEditorId(saved.id)
    } finally {
      URL.revokeObjectURL(url)
    }
  }, [])

  const openToolsImages = useCallback(images => {
    setToolsIncoming({ seq: Date.now(), images })
    setView('tools')
    setLightboxId(null)
    setEditorId(null)
  }, [])

  const openHandles = useCallback(async payload => {
    const handles = Array.isArray(payload?.handles) ? payload.handles : []
    if (!handles.length) { notify('没有可读取的文件', 'error'); return }
    const images = []
    for (const handle of handles) {
      try {
        const dataUrl = await host.localFiles.read({ handleId: handle.id, encoding: 'dataUrl' })
        images.push({ dataUrl, name: handle.name || '图片' })
      } catch (error) {
        notify(`${handle.name || '文件'}：${error?.message || error}`, 'error')
      }
    }
    if (!images.length) return
    if (images.length === 1) await importImageToEditor(images[0])
    else openToolsImages(images)
  }, [importImageToEditor, notify, openToolsImages])

  /**
   * 普通打开与显式命令分开：只有用户在 Quick 里真的提交了「截图」这类动作，才立刻弹选区；
   * 从首页卡片、搜索结果、设置页打开插件时只切到拍摄视图。
   *
   * 判定依据：宿主下发的 enter 事件目前不带 reason（PluginLifecycleMessage 的 enter 只有
   * code/type/payload/input/mode），所以按「容器」判定：Quick 容器里不存在浏览语义，
   * 带 code 的进入一定来自搜索提交；workspace、首页卡片、设置页、Tab 重新激活都走 shell 容器。
   * 一旦宿主开始传 reason，就改用 reason 白名单，不再依赖容器。
   */
  const handleEnterNow = useCallback(async event => {
    const code = event?.code || ''
    if (code === 'open-file') { await openHandles(event.payload); return }
    const images = Array.isArray(event?.input?.images)
      ? event.input.images.map(image => ({ dataUrl: image.dataUrl, name: image.name || '图片' }))
      : []
    const reason = event?.reason
    const explicitCommand = typeof reason === 'string'
      ? COMMAND_REASONS.has(reason)
      : event?.mode === 'quick' && Boolean(code)
    if (code === 'capture') {
      if (explicitCommand) return runCapture('image')
      setView('capture'); return
    }
    if (['full', 'longshot', 'record', 'record-full'].includes(code)) {
      if (explicitCommand) return runCapture(code)
      setView('capture'); return
    }
    if (code === 'tools') { setView('tools'); if (images.length) openToolsImages(images); return }
    if (code === 'library') { setView('library'); return }
    if (images.length) {
      if (images.length === 1) await importImageToEditor(images[0])
      else openToolsImages(images)
      return
    }
    setView('capture')
  }, [importImageToEditor, openHandles, openToolsImages, runCapture])

  /* ---------- 导航 / 设置 ---------- */
  const changeQuery = useCallback(value => {
    setQuery(value)
    kitRef.current?.setQuery(value)
  }, [])

  const go = useCallback(next => {
    setView(next)
    setLightboxId(null)
    setEditorId(null)
  }, [])

  const updateSetting = useCallback((key, value) => {
    setSettings(prev => ({ ...prev, [key]: value }))
    void kitRef.current?.setPref?.(key, value)
  }, [])

  const navigateLightbox = useCallback(delta => {
    const list = filteredRef.current
    const index = list.findIndex(item => item.id === lightboxIdRef.current)
    if (index < 0) return
    const next = list[index + delta]
    if (next) setLightboxId(next.id)
  }, [])

  const handleQuickAction = useCallback(action => {
    if (action === 'clear') { setQuery(''); return }
    if (settingsOpenRef.current || editorIdRef.current) return
    if (action === 'next' || action === 'previous') { navigateLightbox(action === 'next' ? 1 : -1); return }
    if (action === 'submit' && !lightboxIdRef.current) {
      // 拍摄页只有一种默认动作：区域截图。其他方式都在主按钮的下拉里显式选。
      if (viewRef.current === 'capture') { void runCapture('image'); return }
      if (viewRef.current !== 'library') return
      const first = filteredRef.current[0]
      if (first) setLightboxId(first.id)
    }
  }, [navigateLightbox, runCapture])

  useEffect(() => {
    const kit = window.PluginKit?.create?.({
      title: '屏幕助手',
      quickPlaceholder: '搜索媒体库中的截图或录屏…',
      prefs: true,
      defaults: DEFAULT_SETTINGS,
      onQuery: value => {
        setQuery(value)
        if (modeRef.current === 'quick' && value.trim()) setView('library')
      },
      onAction: handleQuickAction
    })
    if (!kit) { setPrefsReady(true); return undefined }
    kitRef.current = kit
    setMode(kit.mode)
    kit.onMode(next => setMode(next))
    kit.onSettings(next => setSettings(prev => ({ ...prev, ...next })))
    void kit.ready.then(() => {
      const stored = kit.settings || {}
      const merged = { ...DEFAULT_SETTINGS, ...stored }
      if (!stored.imageLimit && stored.historyLimit) merged.imageLimit = Number(stored.historyLimit) || 200
      if (stored.recordAudio === undefined && stored.withAudio !== undefined) merged.recordAudio = stored.withAudio === true
      setSettings(merged)
      setPrefsReady(true)
      // 「标注」曾是默认值，那时贴图还不能落在原位取字；把它视同旧默认，一次性换成现在的默认动作并写回存储。
      // 写回之后这里不再触发，用户之后在设置里选回「标注」会原样保留。
      if (stored.captureAction === 'annotate' && DEFAULT_SETTINGS.captureAction !== 'annotate') {
        setSettings({ ...merged, captureAction: DEFAULT_SETTINGS.captureAction })
        void kitRef.current?.setPref?.('captureAction', DEFAULT_SETTINGS.captureAction)
      }
    }).catch(() => setPrefsReady(true))

    const disposers = []
    disposers.push(host.onEnter?.(event => { setEnterEvent(event) }))
    disposers.push(host.onBeforeClose?.(async () => {
      const current = activeRef.current
      if (current?.session) {
        try { await current.session.stop() } catch { /* best effort */ }
        await Promise.race([
          current.session.done.catch(() => {}),
          new Promise(resolve => setTimeout(resolve, 2500))
        ])
      }
      await libraryRef.current.flush().catch(() => {})
      await flushDrafts().catch(() => {})
    }))
    disposers.push(host.onDestroy?.(() => { releaseAll() }))
    return () => {
      for (const dispose of disposers) { try { dispose?.() } catch { /* ignore */ } }
      kit.destroy?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    let alive = true
    loadDisplays().then(list => {
      if (!alive) return
      setDisplays(list)
      setDisplayId(prev => (list.some(item => item.id === prev) ? prev : (list.find(item => item.primary) || list[0])?.id ?? null))
    }).catch(error => notify(error?.message || error, 'error'))
    return () => { alive = false }
  }, [notify])

  useEffect(() => {
    if (!enterEvent) return
    if (!prefsReady || !library.ready) return
    const event = enterEvent
    setEnterEvent(null)
    void handleEnterNow(event).catch(error => notify(error?.message || error, 'error'))
  }, [enterEvent, prefsReady, library.ready, handleEnterNow, notify])

  useEffect(() => {
    if (lightboxId && lightboxIndex < 0) setLightboxId(null)
  }, [lightboxId, lightboxIndex])

  const loading = !prefsReady || !library.ready
  const showingCapture = !loading && view === 'capture' && !editorItem
  const quickCapture = showingCapture && mode === 'quick'
  const openSettings = () => setSettingsOpen(true)

  return (
    <main className="sa-app">
      <div className="sa-chrome">
        {quickCapture ? (
          <QuickCaptureToolbar busy={busy}
            active={active} onSessionAction={controlSession} onAction={handleQuickCapture} onNavigate={go} onSettings={openSettings} />
        ) : (
          <>
            <Rail view={view} onChange={go} onSettings={openSettings} libraryCount={library.items.length} />
            {showingCapture && !active && <CaptureCommand busy={busy} onAction={handleQuickCapture} />}
            {active && <SessionPill active={active} onAction={controlSession} />}
          </>
        )}
      </div>
      <div className="sa-main">
        {loading ? (
          <div className="pk-empty-state" role="status"><span className="sa-spinner" />正在加载…</div>
        ) : (
          <>
            {view === 'capture' ? (
              <CaptureView
                recent={library.items}
                ensureThumb={library.ensureThumb}
                busy={busy}
                active={active}
                onSessionAction={controlSession}
                onAction={runCapture}
                onOpenItem={item => { setFilter('all'); changeQuery(''); setView('library'); setLightboxId(item.id) }}
                onOpenLibrary={() => setView('library')}
                quick={mode === 'quick'}
              />
            ) : null}
            {view === 'library' ? (
              <LibraryView
                items={library.items}
                loading={!library.ready}
                filter={filter}
                onFilter={setFilter}
                onBack={mode === 'quick' ? () => { changeQuery(''); go('capture') } : undefined}
                onOpen={item => setLightboxId(item.id)}
                onEdit={item => { setLightboxId(null); setEditorId(item.id) }}
                onExport={item => { void exportItem(item) }}
                onDelete={deleteItems}
                ensureThumb={library.ensureThumb}
                onCapture={() => { void runCapture('image') }}
              />
            ) : null}
            {view === 'tools' ? (
              <ToolsView
                incoming={toolsIncoming}
                library={library}
                onPinImage={pinImage}
                toast={notify}
              />
            ) : null}
          </>
        )}

        {editorItem ? (
          <EditorView
            item={editorItem}
            library={library}
            onClose={() => setEditorId(null)}
            onSaved={saved => { if (saved) setEditorId(saved.id) }}
            onPinImage={pinImage}
            toast={notify}
          />
        ) : null}

        {lightboxItem && lightboxIndex >= 0 ? createPortal(
          <Lightbox
            items={filtered}
            item={lightboxItem}
            index={lightboxIndex}
            onClose={() => setLightboxId(null)}
            onNavigate={navigateLightbox}
            onEdit={item => { setLightboxId(null); setEditorId(item.id) }}
            onExport={item => { void exportItem(item) }}
            onCopy={item => { void copyItem(item) }}
            onPin={item => { void pinItem(item) }}
            onDelete={item => { void deleteItems([item]) }}
            onSaveFrame={saveFrame}
            onSaveGif={saveGif}
            gifDefaults={settings}
            toast={notify}
          />,
          document.body
        ) : null}
      </div>

      {settingsOpen && <SettingsDialog
        settings={settings}
        onChange={updateSetting}
        onClose={() => setSettingsOpen(false)}
      />}
    </main>
  )
}
