import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createNativeSurfaces } from '@enest/native-surfaces'
import { host, isQuick } from './lib/env.js'
import { useLibrary } from './lib/library.js'
import { getThumb } from './lib/assets.js'
import { loadImageElement, releaseAll } from './lib/blobs.js'
import { loadDisplays, openAnnotate, openRegion, physicalDisplayBounds, toDesktopBounds } from './lib/surfaces.js'
import { captureStill, runCaptureCommand, startLongshot, startRecorder } from './lib/session.js'
import { recognize, releaseOcr } from './lib/ocr.js'
import {
  canvasToBlob, copyImage, dataUrlToBlob, extensionForMime, fileToDataUrl, mimeForExtension, writeBlob
} from './lib/files.js'
import { thumbFromCanvas, thumbFromImage } from './lib/media.js'
import { stampName } from './lib/format.js'
import { flushDrafts } from './lib/draft.js'
import { Rail } from './components/Rail.jsx'
import { CaptureView, QuickCaptureToolbar, SessionPill } from './views/CaptureView.jsx'

// 拍摄按钮随入口加载，编辑、预览及批量处理在第一次打开对应页面时再加载。
const LibraryView = lazy(() => import('./views/LibraryView.jsx').then(module => ({ default: module.LibraryView })))
const Lightbox = lazy(() => import('./views/Lightbox.jsx').then(module => ({ default: module.Lightbox })))
const EditorView = lazy(() => import('./views/EditorView.jsx').then(module => ({ default: module.EditorView })))
const ToolsView = lazy(() => import('./views/ToolsView.jsx').then(module => ({ default: module.ToolsView })))
const SettingsDialog = lazy(() => import('./views/SettingsDialog.jsx').then(module => ({ default: module.SettingsDialog })))

const DEFAULT_SETTINGS = {
  imageLimit: 200,
  recordAudio: false,
  gifFps: 10,
  gifWidth: 480,
  pinOcr: true
}

const safeName = value => String(value || 'record').replace(/[\\/:*?"<>|]/g, '-').slice(0, 100)
/** 这些 reason 说明用户在命令面板、Quick、快捷键或外部「打开方式」里显式选了动作。 */
const COMMAND_REASONS = new Set(['quick', 'workspace', 'shortcut', 'open-with', 'widget'])

function matchesFilter(item, filter, text) {
  if (filter === 'image' && item.kind !== 'image') return false
  if (filter === 'record' && item.kind === 'image') return false
  if (!text) return true
  const date = new Date(item.createdAt).toLocaleString('zh-CN')
  return `${item.name} ${date}`.toLowerCase().includes(text)
}

export function App() {
  const kitRef = useRef(null)
  const [mode, setMode] = useState(() => isQuick() ? 'quick' : 'shell')
  const [viewRequested, setViewRequested] = useState(() => host?.launch?.getContext?.() !== 'command')
  const [prefsReady, setPrefsReady] = useState(false)
  const [settings, setSettings] = useState(DEFAULT_SETTINGS)
  const [view, setView] = useState('capture')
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
    if ((document.hidden || host.launch?.getContext?.() === 'command') && host.ui?.toast) {
      void host.ui.toast({ body: message, level: type }).catch(() => kitRef.current?.toast(message, type))
    } else if (kitRef.current?.toast) kitRef.current.toast(message, type)
    else console.warn(message)
  }, [])

  const library = useLibrary({
    enabled: prefsReady && viewRequested,
    imageLimit: settings.imageLimit,
    onError: error => notify(error?.message || error, 'error')
  })

  const filtered = useMemo(() => {
    const text = query.trim().toLowerCase()
    if (!text && filter === 'all') return library.items
    return library.items.filter(item => matchesFilter(item, filter, text))
  }, [library.items, filter, query])

  const lightboxIndex = lightboxId ? filtered.findIndex(item => item.id === lightboxId) : -1
  const lightboxItem = filtered[lightboxIndex]
  const editorItem = useMemo(() => editorId && library.items.find(item => item.id === editorId), [library.items, editorId])

  const settingsRef = useRef(settings)
  const modeRef = useRef(mode)
  const viewRef = useRef(view)
  const settingsOpenRef = useRef(settingsOpen)
  const lastDisplayId = useRef(null)
  const activeRef = useRef(active)
  const capturingRef = useRef(false)
  const stillSaveRef = useRef(null)
  const libraryRef = useRef(library)
  const filteredRef = useRef(filtered)
  const lightboxIdRef = useRef(lightboxId)
  const editorIdRef = useRef(editorId)
  settingsRef.current = settings
  modeRef.current = mode
  viewRef.current = view
  settingsOpenRef.current = settingsOpen
  libraryRef.current = library
  filteredRef.current = filtered
  lightboxIdRef.current = lightboxId
  editorIdRef.current = editorId

  const showSession = useCallback(next => {
    activeRef.current = next
    setActive(next)
  }, [])

  /* ---------- 基础数据 ---------- */
  const getCaptureDisplay = useCallback(async shortcutDisplayId => {
    const point = { x: Number(window.screenX) || 0, y: Number(window.screenY) || 0 }
    const list = await loadDisplays()
    if (!list.length) throw new Error('没有可用显示器')
    const onSameScreen = list.find(entry => point.x >= entry.bounds.x && point.x < entry.bounds.x + entry.bounds.width
      && point.y >= entry.bounds.y && point.y < entry.bounds.y + entry.bounds.height)
    const target = shortcutDisplayId == null ? onSameScreen || list.find(entry => entry.primary) || list[0]
      : list.find(entry => entry.id === shortcutDisplayId)
    if (!target) throw new Error('快捷键所在屏幕已断开，请重新选择屏幕')
    lastDisplayId.current = target.id
    return target
  }, [])

  /** 贴到桌面：默认识别图中文字，使贴图内的文字可被直接选中复制；传 bounds 时贴在截图原位置。
   *  贴图窗口本身没有剪贴板与文件桥，复制、标注、保存都回传到这里执行。
   *  贴图窗口起不来时退回复制：截图早已进媒体库，桌面至少要有一个可见结果。 */
  const pinImage = useCallback(async (dataUrl, title, { bounds, item, displayId } = {}) => {
    if (!dataUrl) throw new Error('图片数据为空')
    const name = String(title || '贴图').slice(0, 80)
    const annotate = async () => {
      const displays = await loadDisplays()
      const display = displayId == null
        ? displays.find(entry => entry.id === lastDisplayId.current) || displays.find(entry => entry.primary) || displays[0]
        : displays.find(entry => entry.id === displayId)
      if (!display) return
      await openAnnotate({ display, shotDataUrl: dataUrl, onSaved: result => libraryRef.current.addSaved({
        kind: 'image', fileId: result.fileId, ext: 'png', name: `${name} 标注`,
        width: result.width, height: result.height, bytes: result.bytes,
        source: 'edit', ...(item?.id ? { originId: item.id } : {})
      }) }).catch(error => notify(error?.message || error, 'error'))
    }
    // 贴图立即上屏，OCR 随后补文字层：首次识别要加载 20 MB 模型，压着图片等它
    // 用户会以为贴图没反应；文字晚一点到不影响复制图片、标注和保存。
    const wantOcr = settingsRef.current.pinOcr !== false
    const firstFrame = bounds ? Promise.withResolvers() : null
    let result
    try {
      result = await native.pin.open({
        dataUrl, title: name, displayId, focus: false,
        ...(bounds ? { bounds, width: Math.round(bounds.width) } : { width: 420 }),
        ...(wantOcr ? { ocrPending: true } : {}),
        onMessage: async event => {
          if (event.type === 'auxiliary.closed') { firstFrame?.resolve('closed'); return }
          if (event.type !== 'auxiliary.message') return
          const message = event.data
          if (message?.type === 'pin-ready') { firstFrame?.resolve('ready'); return }
          try {
            if (message?.type === 'copy' && message.kind === 'text') {
              if (await host.clipboard.writeText(String(message.text || ''))) notify('已复制文字', 'success')
            } else if (message?.type === 'copy' && message.kind === 'image') {
              await copyImage(dataUrl, item, '请在贴图上点击「保存」')
              notify('已复制图片', 'success')
            } else if (message?.type === 'annotate') await annotate()
            else if (message?.type === 'save' && (await host.shell.saveFile({ defaultName: safeName(`${name}.png`), dataUrl }))?.ok) notify('已保存', 'success')
          } catch (error) { notify(error?.message || error, 'error') }
        }
      })
    } catch (error) {
      // 贴图窗口打不开（置顶授权、显示器变化、窗口额度耗尽）：退回到剪贴板，回执说明做了什么。
      if (await copyImage(dataUrl, item).catch(() => false)) {
        notify('贴图失败，已复制到剪贴板', 'warn')
        return null
      }
      throw error
    }
    if (firstFrame) {
      const timer = setTimeout(() => firstFrame.resolve('timeout'), 2500)
      const state = await firstFrame.promise
      clearTimeout(timer)
      if (state === 'closed') return null
      if (state === 'timeout') {
        await native.pin.close(result.pinId).catch(() => {})
        throw new Error('贴图未能显示，请从媒体库重新贴图')
      }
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
      await copyImage(await itemDataUrl(item), item)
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

  const revealItem = useCallback(async item => {
    if (!item?.fileId) { notify('旧版条目没有可定位的本地文件', 'info'); return }
    if (typeof host.storage?.files?.reveal !== 'function') {
      notify('当前宿主尚未加载“打开文件位置”能力，请重启 eNest 后再试', 'error')
      return
    }
    try {
      const revealed = await host.storage.files.reveal(item.fileId)
      if (!revealed) notify('文件已不存在', 'error')
    } catch (error) { notify(error?.message || error, 'error') }
  }, [notify])

  // 删除是破坏性操作：提示必须反映真实结果，所以批量删除串行等待每一条落定后再汇总。
  const deleteItem = useCallback(async item => {
    const list = filteredRef.current
    const index = list.findIndex(entry => entry.id === item.id)
    try {
      if (!await libraryRef.current.remove(item.id)) return false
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
    return removed === items.length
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

  const deliverStill = useCallback(async ({ dataUrl, width, height, shotAction, pinError }, name) => {
    if (pinError) throw new Error(pinError)
    if (shotAction === 'confirm') {
      await copyImage(dataUrl, { width, height })
      notify('已复制截图', 'success')
    } else if (shotAction === 'save') {
      if (dataUrl.length > 85 * 1024 * 1024) throw new Error('图片过大，请从媒体库导出原图')
      const result = await host.shell.saveFile({ defaultName: safeName(`${name}.png`), dataUrl })
      if (result?.ok) notify('已保存', 'success')
    }
  }, [notify])

  /* ---------- 录制 / 长截图 ---------- */
  const startCaptureSession = useCallback(async (kind, selection, displayNow, shortcut) => {
    let session
    let status = 'preparing'
    let startedAt = null
    let elapsedMs = 0
    const options = {
      display: displayNow,
      bounds: selection?.bounds ?? physicalDisplayBounds(displayNow),
      frameId: selection?.frameId,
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
      ? await startRecorder({ ...options, signal: shortcut?.signal, onPresented: shortcut?.onPresented,
        withAudio: (selection ? selection.withAudio : settingsRef.current.recordAudio) === true })
      : await startLongshot(options)
    showSession({ kind, status, startedAt, elapsedMs, session })
    // 看门狗：取流迟迟没有结果（窗口起来但没报 started，也没报 failed）时不能让界面
    // 一直停在「待开始」。开录后由 onState 解除；到点仍未开录就结束会话并说明原因。
    let settled = false
    const preparingTimer = setTimeout(() => {
      if (settled || status !== 'preparing') return
      notify(`${kind === 'record' ? '录屏' : '长截图'}未能开始，请重新开始`, 'error')
      void session.cancel().catch(() => {})
    }, 20_000)
    const clearPreparing = () => { settled = true; clearTimeout(preparingTimer) }
    session.done
      .then(item => {
        if (!item) return
        const label = kind === 'record' ? '录屏' : '长截图'
        if (item.interruption) notify(`${item.interruption}，${kind === 'record' ? '已录片段' : '已采集的长图'}已保存`, 'warn')
        else if (item.limitReached) notify('已达到长度上限，长截图已保存', 'info')
        else notify(`${label}已保存`, 'success')
      })
      .catch(error => notify(error?.message || error, 'error'))
      .finally(() => { clearPreparing(); if (activeRef.current?.session === session) showSession(null) })
  }, [notify, showSession])

  const withCaptureDisplay = useCallback(async (operation, shortcut) => {
    if (activeRef.current || capturingRef.current) {
      const message = activeRef.current ? '已有录屏或长截图，请先结束当前采集' : '已有选区，请先完成或取消当前操作'
      if (shortcut) throw new Error(message)
      notify(message, 'info')
      return
    }
    capturingRef.current = true
    setBusy(true)
    try {
      shortcut?.signal.throwIfAborted()
      const [displayNow] = await Promise.all([
        getCaptureDisplay(shortcut?.shortcutDisplayId),
        shortcut ? undefined : host.ui.dismissQuick(),
        kitRef.current?.ready
      ])
      shortcut?.signal.throwIfAborted()
      await operation(displayNow)
    } catch (error) {
      let reason = String(error?.message || error)
      if (error?.code === 'interaction-required' || /interactive user action|foreground plugin/.test(reason)) {
        reason = '窗口已切换，请在屏幕助手中重新点击拍摄'
      } else if (/Display unavailable|Display changed|display (source|capture) unavailable/.test(reason)) {
        reason = '未找到目标屏幕，请检查显示器连接后重试'
      }
      if (shortcut) throw new Error(reason)
      notify(reason, 'error')
    } finally {
      capturingRef.current = false
      setBusy(false)
    }
  }, [getCaptureDisplay, notify])

  const runCapture = useCallback((action, shortcut) => {
    return withCaptureDisplay(async displayNow => {
      if (action === 'record-full') return startCaptureSession('record', null, displayNow, shortcut)
      const origin = { name: stampName(action === 'full' ? '全屏截图' : '截图') }
      const result = await openRegion({
        display: displayNow,
        prefer: action === 'full' ? 'image' : action,
        full: action === 'full',
        signal: shortcut?.signal,
        onPresented: shortcut?.onPresented,
        onPin: shot => pinImage(shot.dataUrl, origin.name, {
          item: origin, displayId: displayNow.id, bounds: toDesktopBounds(shot.bounds, displayNow)
        }),
        withAudio: action === 'record' && settingsRef.current.recordAudio === true
      })
      if (!result) return
      if (result.action !== 'image') return startCaptureSession(result.action, result, displayNow)
      const delivery = deliverStill(result, origin.name).catch(error => error?.message || '操作失败，请从媒体库重试')
      // 一次只能拍一张。关闭时只等已确认的截图写入媒体库，框选和另存对话框由用户控制。
      stillSaveRef.current = captureStill({ ...result, name: origin.name, display: displayNow, library: libraryRef.current })
      try {
        const shot = await stillSaveRef.current
        origin.id = shot.item.id
      } finally {
        stillSaveRef.current = null
      }
      const failure = await delivery
      if (failure) notify(`截图已存入媒体库：${failure}`, 'error')
    }, shortcut)
  }, [deliverStill, pinImage, startCaptureSession, withCaptureDisplay])

  useEffect(() => {
    if (!host.launch?.registerHandlers) return
    const report = error => notify(error?.message || error, 'error')
    void host.launch.registerHandlers({ command: request => runCaptureCommand(request, runCapture, report) }).catch(report)
  }, [runCapture, notify])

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
      // 小窗搜索框回车保留默认的区域截图。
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
      settingsRef.current = merged
      setSettings(merged)
      setPrefsReady(true)
    }).catch(() => setPrefsReady(true))

    const disposers = []
    disposers.push(host.onEnter?.(event => {
      setViewRequested(true)
      setEnterEvent(event)
    }))
    disposers.push(host.onBeforeClose?.(async () => {
      const current = activeRef.current
      if (current?.session) {
        try { await current.session.stop() } catch { /* best effort */ }
        await Promise.race([
          current.session.done.catch(() => {}),
          new Promise(resolve => setTimeout(resolve, 2500))
        ])
      }
      await stillSaveRef.current?.catch(() => {})
      await libraryRef.current.flush().catch(() => {})
      await flushDrafts().catch(() => {})
    }))
    disposers.push(host.onDestroy?.(() => { releaseOcr(); releaseAll() }))
    return () => {
      for (const dispose of disposers) { try { dispose?.() } catch { /* ignore */ } }
      kit.destroy?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!enterEvent || !prefsReady) return
    const event = enterEvent
    setEnterEvent(null)
    void handleEnterNow(event).catch(error => notify(error?.message || error, 'error'))
  }, [enterEvent, prefsReady, handleEnterNow, notify])

  useEffect(() => {
    if (lightboxId && lightboxIndex < 0) setLightboxId(null)
  }, [lightboxId, lightboxIndex])

  // 全局快捷键只需要选区窗口。后续进入普通界面时再显示最近项目并核对历史文件。
  if (!viewRequested) return null
  const showingCapture = view === 'capture' && !editorItem
  const quickCapture = showingCapture && mode === 'quick'
  const openSettings = () => setSettingsOpen(true)
  const loadingView = <div className="pk-loading-state" role="status">正在加载…</div>

  return (
    <main className="sa-app">
      <div className="sa-chrome">
        {quickCapture ? (
          <QuickCaptureToolbar busy={busy}
            active={active} onSessionAction={controlSession} onAction={handleQuickCapture} onNavigate={go} onSettings={openSettings} />
        ) : (
          <>
            <Rail view={view} onChange={go} onSettings={openSettings} libraryCount={library.items.length} />
            {!showingCapture && active && <SessionPill active={active} onAction={controlSession} />}
          </>
        )}
      </div>
      <div className="sa-main">
        <Suspense fallback={loadingView}>
          {view === 'capture' ? (
            <CaptureView
              recent={library.items}
              loading={!library.ready}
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
              items={filtered}
              query={query}
              onQuery={changeQuery}
              loading={!library.ready}
              filter={filter}
              onFilter={setFilter}
              onBack={mode === 'quick' ? () => { changeQuery(''); go('capture') } : undefined}
              onOpen={item => setLightboxId(item.id)}
              onEdit={item => { setLightboxId(null); setEditorId(item.id) }}
              onReveal={item => { void revealItem(item) }}
              onExport={item => { void exportItem(item) }}
              onDelete={deleteItems}
              ensureThumb={library.ensureThumb}
              onCapture={() => { void runCapture('image') }}
              onChooseRecording={() => go('capture')}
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
        </Suspense>

        <Suspense fallback={loadingView}>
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
              onReveal={item => { void revealItem(item) }}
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
        </Suspense>
      </div>

      <Suspense fallback={loadingView}>
        {settingsOpen && prefsReady && <SettingsDialog
          settings={settings}
          imageCount={library.items.filter(item => item.kind === 'image' && !item.legacyThumbOnly).length}
          onChange={updateSetting}
          onClose={() => setSettingsOpen(false)}
        />}
      </Suspense>
    </main>
  )
}
