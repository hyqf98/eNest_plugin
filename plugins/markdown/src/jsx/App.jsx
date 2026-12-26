/**
 * markdown v2 主界面 —— Typora 式本地文件工作台。
 * shell 模式：侧栏（大纲/文件树/图片资产）+ 即时渲染编辑器 + 状态栏。
 * quick 模式：速记编辑器（提交落收件箱，dismissQuick 保活）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { logWarn, errorText } from '@enest/plugin-kit/log'
import { createEditor, resetEditorDocument, updateLiveOpts, extractOutline, computeStats, setTypewriter as setTypewriterCm } from '../cm/live.js'
import { getImageSourceRange } from '../cm/inlineDecorations.js'
import { call, resolveImageToDataUrl, dataUrlToParts } from '../js/rpc.js'
import { createDocumentSession } from '../js/documentSession.js'
import { createDraft } from '../js/privateText.js'
import { applyTheme, builtinThemeCss, BUILTIN_THEMES } from '../render/theme.js'
import { setMathDark, setMermaidLook } from '../render/render.js'
import { resolveImageDir } from '../js/imageDir.js'
import { applyContentMetrics, applyMotionSettings, loadUserThemes, applyUserTheme } from '../js/preferences.js'
import { runLegacyMigration } from '../js/migration.js'
import { modLabel } from '@enest/plugin-kit/workbench'
import { pkIcon } from '@enest/plugin-kit/icons'
import { Button } from '../ui/index.jsx'
import { SidebarFrame } from './SidebarFrame.jsx'
import { EditorActions, openFormatMenu } from './EditorActions.jsx'
import { SettingsPage } from './SettingsPage.jsx'
import { UploadMenu } from './UploadMenu.jsx'
import { ExportMenu } from './ExportMenu.jsx'

const MOD = modLabel()

const saveLabels = { saved: '已保存', dirty: '未保存', draft: '草稿', saving: '保存中', error: '保存失败', conflict: '冲突' }

export function App() {
  const [kit, setKit] = useState(null)
  const [mode, setMode] = useState(() => api()?.getLaunchMode?.() || 'shell')
  const [page, setPage] = useState('editor')
  const [settingsSnapshot, setSettingsSnapshot] = useState({})
  const settingsReturnRef = useRef('editor')

  /* —— 文档状态 —— */
  const [docPath, setDocPath] = useState('')
  const [docName, setDocName] = useState('未命名')
  const [readOnlyFile, setReadOnlyFile] = useState(false)
  const [draftsReady, setDraftsReady] = useState(false)
  const [saveState, setSaveState] = useState('saved')
  const [stats, setStats] = useState(() => computeStats(''))
  const [outline, setOutline] = useState([])
  const [activeHeading, setActiveHeading] = useState(null)
  const outlineRef = useRef([])
  const [recentFiles, setRecentFiles] = useState([])
  const [sidebarTab, setSidebarTab] = useState('outline')
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 620)
  const [docDialog, setDocDialog] = useState(null)
  const [themeList, setThemeList] = useState(BUILTIN_THEMES)
  const [activeTheme, setActiveTheme] = useState(() => document.documentElement.dataset.mdTheme || 'enest-minimal')
  const [darkMode, setDarkMode] = useState(() => document.documentElement.dataset.theme === 'dark')
  const contentDark = activeTheme === 'enest-minimal-dark' || (activeTheme !== 'enest-minimal' && darkMode)
  const [typewriter, setTypewriter] = useState(false)
  const [focusMode, setFocusMode] = useState(false)
  const [liveMode, setLiveMode] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [pendingImage, setPendingImage] = useState(null)
  const [docVersion, setDocVersion] = useState(0) // 内容变化计数（资源面板 400ms 防抖重提取）
  const [imageDir, setImageDir] = useState(null) // { raw, path, exists, error }
  const [imageMenu, setImageMenu] = useState(null) // { x, y, src, width, height } 图片尺寸工具

  /* —— refs —— */
  const editorHostRef = useRef(null)
  const exportRef = useRef(null) // ExportMenu 暴露 { html, pdf, png }
  const viewRef = useRef(null)
  const scratchViewRef = useRef(null)
  const scratchSnapshotRef = useRef(null)
  const darkModeRef = useRef(false)
  const themeRevisionRef = useRef(0)
  const themeWritesRef = useRef(Promise.resolve())
  const optionsRef = useRef(new Map())
  const editorStateRef = useRef(null)
  const editorScrollRef = useRef(0)
  const scratchDraftRef = useRef('')
  const scratchPendingRef = useRef(null)
  const scratchActionRef = useRef(null)
  const scratchSyncRef = useRef(null)
  const [scratchStore] = useState(() => createDraft(api(), 'md.scratch.draft'))
  const scratchTimerRef = useRef(0)
  const docPathRef = useRef('')
  const docLoadRevisionRef = useRef(0)
  const dirtyRef = useRef(false)
  const reportedDirtyRef = useRef(false)
  const resTimerRef = useRef(0)
  const textRef = useRef('')
  const kitRef = useRef(null)
  const settingsRef = useRef({})
  const sidebarPeekHostRef = useRef(null)
  const imageDirRef = useRef(null)

  const syncDirty = useCallback(() => {
    const dirty = dirtyRef.current || !!scratchDraftRef.current.trim()
    if (reportedDirtyRef.current === dirty) return
    reportedDirtyRef.current = dirty
    void Promise.resolve(api()?.setDirty?.(dirty)).catch(() => { reportedDirtyRef.current = null })
  }, [])

  const storeScratch = useCallback(async () => {
    clearTimeout(scratchTimerRef.current)
    const text = scratchDraftRef.current
    await scratchStore.write(text ? { name: '速记', text } : null)
    if (text !== scratchDraftRef.current) throw new Error('速记仍在编辑')
  }, [scratchStore])

  const scratchChanged = useCallback(() => {
    syncDirty()
    clearTimeout(scratchTimerRef.current)
    scratchTimerRef.current = setTimeout(() => {
      void storeScratch().catch(() => kitRef.current?.toast?.('速记草稿未保存，请重试', 'error'))
    }, 500)
  }, [syncDirty, storeScratch])

  const saveScratchDraft = useCallback(async () => {
    if (scratchPendingRef.current) return scratchPendingRef.current
    const draft = scratchDraftRef.current
    if (!draft.trim()) return false
    // Submission belongs to the shared model, not a layout that may unmount mid-save.
    const pending = call('scratch.append', draft.trim()).then(async () => {
      await api().storage.flush()
      if (scratchDraftRef.current === draft) { scratchDraftRef.current = ''; scratchSnapshotRef.current = null }
      scratchSyncRef.current?.()
      syncDirty()
      await storeScratch()
      return true
    }).finally(() => {
      if (scratchPendingRef.current === pending) scratchPendingRef.current = null
    })
    scratchPendingRef.current = pending
    return pending
  }, [storeScratch, syncDirty])

  // 从桌面缩到紧凑窗口时先让出正文空间，用户仍可点状态栏展开。
  useEffect(() => {
    const small = matchMedia('(max-width: 619px)')
    const collapse = () => { if (small.matches) setSidebarOpen(false) }
    small.addEventListener('change', collapse)
    return () => small.removeEventListener('change', collapse)
  }, [])
  const toggleSidebar = () => setSidebarOpen(open => !open)

  const syncHeading = useCallback(position => {
    const current = outlineRef.current.findLast(heading => heading.from <= position)
    setActiveHeading(current?.from ?? null)
  }, [])

  const refreshOutline = useCallback((text, blocks, position) => {
    outlineRef.current = extractOutline(text, blocks)
    setOutline(outlineRef.current)
    syncHeading(position)
  }, [syncHeading])

  darkModeRef.current = contentDark
  imageDirRef.current = imageDir
  // 供 Sidebar 直接替换文内链接（避免把 EditorView 穿透 props）
  useEffect(() => { (window).__mdViewRef = viewRef })

  const toast = useCallback((message, type = "info") => {
    kitRef.current?.toast?.(message, type)
  }, [])

  const jumpTo = useCallback((from, view = viewRef.current) => {
    if (!view) return
    const line = view.state.doc.lineAt(Math.min(from, view.state.doc.length))
    const prefix = /^ {0,3}#{1,6}(?:[ \t]+|$)/.exec(line.text)?.[0].length || 0
    view.dispatch({ selection: { anchor: line.from + prefix }, scrollIntoView: true, userEvent: 'select' })
    view.focus()
  }, [])

  const openEditorLink = useCallback(url => {
    if (/^https?:\/\//i.test(url)) { void api()?.shell?.openExternal?.(url); return }
    const view = viewRef.current || scratchViewRef.current
    if (!view || !url.startsWith('#')) return
    let anchor
    try { anchor = decodeURIComponent(url.slice(1)).toLowerCase() } catch { return }
    const target = extractOutline(view.state.doc.toString()).find(heading => {
      const title = heading.text.toLowerCase()
      return title === anchor || title.replace(/\s+/g, '-') === anchor
    })
    if (target) jumpTo(target.from, view)
  }, [jumpTo])

  const optionsFor = useCallback(path => {
    const { renderHtml = true, mermaidLook } = settingsRef.current
    const diagramLook = ['rounded', 'classic'].includes(mermaidLook) ? mermaidLook : 'handDrawn'
    const dark = darkModeRef.current
    const cached = optionsRef.current.get(path)
    if (cached && cached.renderHtml === renderHtml && cached.diagramLook === diagramLook && cached.dark === dark) return cached
    const opts = { documentKey: path, renderHtml, diagramLook, dark, onLinkClick: openEditorLink,
      resolveImage: cached?.resolveImage || (url => resolveImageToDataUrl(path, url)) }
    optionsRef.current.set(path, opts)
    if (optionsRef.current.size > 3) optionsRef.current.delete(optionsRef.current.keys().next().value)
    return opts
  }, [openEditorLink])

  const refreshEditorOptions = useCallback(() => {
    for (const [view, path] of [[viewRef.current, docPathRef.current], [scratchViewRef.current, '']]) {
      if (!view) continue
      updateLiveOpts(view, optionsFor(path))
      setTypewriterCm(view, settingsRef.current.typewriterMode === true)
    }
  }, [optionsFor])

  useEffect(() => { setMathDark(contentDark); refreshEditorOptions() }, [contentDark, refreshEditorOptions])

  /* ---------------- 设置应用 ---------------- */

  /** 图片/HTML 尺寸、代码配色、动效开关：全部写根元素变量/属性，即时生效 */
  const applyPreferences = useCallback((settings) => {
    applyContentMetrics(document.documentElement, settings)
    applyMotionSettings(document.documentElement, settings)
  }, [])

  /** 重新解析本地图片目录（设置变更或首次启动时调用），并把结果登记为 backend 授权 */
  const refreshImageDir = useCallback(async (settings) => {
    const s = settings || settingsRef.current || {}
    let assetsDir = ''
    try {
      const paths = await call('info.paths')
      assetsDir = paths?.assetsDir || ''
    } catch { /* backend 未授权时用 resolvePath 推算 */ }
    const resolved = await resolveImageDir(s.localImageDir, api(), assetsDir)
    setImageDir(resolved)
    imageDirRef.current = resolved
    // 手输目录要在 backend 侧登记持久授权，否则预览读不到、保存也会被"路径越界"拒绝
    if (resolved?.path && !resolved.fallback) {
      void call('images.setDir', resolved.path, resolved.raw).catch(() => {})
    } else if (resolved?.fallback) {
      void call('images.setDir', '', resolved.raw || '').catch(() => {})
    }
    if (resolved?.error) toast(`图片目录解析失败：${resolved.error}，已回退到插件私有 assets`, 'error')
  }, [toast])

  /* ---------------- 打开/新建/另存 ---------------- */
  const loadDocument = useCallback((text, path, preserveSelection = false) => {
    clearTimeout(resTimerRef.current)
    const view = viewRef.current
    if (view) resetEditorDocument(view, text, { opts: optionsFor(path), preserveSelection })
    textRef.current = view ? view.state.doc.toString() : text.replace(/\r\n?/g, '\n')
    editorStateRef.current = null
    setImageMenu(null)
    setPendingImage(null)
    window.PluginKit.closeMenu({ restoreFocus: false })
    setStats(computeStats(textRef.current))
    refreshOutline(textRef.current, undefined, view?.state.selection.main.head ?? 0)
    setDocVersion(version => version + 1)
  }, [optionsFor, refreshOutline])

  const [documents] = useState(() => createDocumentSession({
    host: api(), textRef, settingsRef, dirtyRef, revisionRef: docLoadRevisionRef, syncDirty, toast,
    load: loadDocument, setStatus: setSaveState, setDialog: setDocDialog,
    setFile(path, name, editable) {
      docPathRef.current = path
      setDocPath(path)
      setDocName(name)
      setReadOnlyFile(!!path && !editable)
      if (path) setRecentFiles(previous => [{ path, name }, ...previous.filter(item => item.path !== path)].slice(0, 30))
      void api()?.ui?.setTitle?.(`${name} — Markdown`).catch(() => {})
      refreshEditorOptions()
    },
  }))

  const newDoc = useCallback(async () => {
    if (await documents.newDoc()) viewRef.current?.focus()
  }, [documents])

  /* ---------------- 粘贴图片 ---------------- */
  const imageTarget = useCallback(() => {
    const view = viewRef.current
    return { view, state: view.state, revision: docLoadRevisionRef.current, path: docPathRef.current }
  }, [])

  const insertAtCursor = useCallback((text, state = viewRef.current?.state) => {
    const view = viewRef.current
    if (!view || view.state.doc !== state.doc) return
    const edit = state.replaceSelection(text)
    const moved = !view.state.selection.eq(state.selection)
    if (moved) edit.selection = view.state.selection.map(edit.changes, 1)
    view.dispatch(edit, { scrollIntoView: !moved, userEvent: 'input.paste' })
    return moved ? null : view.state
  }, [])

  /**
   * 图片落盘。
   * `local` 走 upload.local（与图床选择解耦），目录用设置里的手输路径经
   * `shell.resolvePath` 解析后的绝对路径；解析失败时回退插件私有 assets。
   */
  const handleImage = useCallback(async (image, action = settingsRef.current.imageDefaultAction || 'ask') => {
    const { dataUrl, view, state, revision, path } = image
    const current = () => {
      if (view !== viewRef.current || revision !== docLoadRevisionRef.current) return false
      if (path === docPathRef.current && view.state.doc === state.doc && !view.state.readOnly && !view.compositionStarted) return true
      toast('文稿已变动，图片未插入。请确认内容后重新粘贴。')
      return false
    }
    if (!current()) return
    if (action === 'ask') {
      setPendingImage(image)
      return state
    }
    if (action === 'base64') return insertAtCursor(`![](${dataUrl})`, state)
    setUploading(true)
    try {
      const { mime, bytesB64 } = dataUrlToParts(dataUrl)
      const local = action === 'local'
      const result = local
        ? await call('upload.local', path, 'pasted.png', mime, bytesB64, imageDirRef.current?.path || undefined)
        : await call('upload.run', path, 'pasted.png', mime, bytesB64)
      if (!current()) return
      const next = insertAtCursor(`\n${result.markdown}\n`, state)
      if (!local) {
        try { await api()?.clipboard?.writeText?.(result.url) } catch { /* 可选 */ }
      }
      toast(local ? '图片已存到本地' : '图片已插入', 'success')
      return next
    } catch (e) {
      toast(`图片处理失败：${e.message}`, 'error')
    } finally {
      setUploading(false)
    }
  }, [insertAtCursor, toast])

  /* ---------------- 图片尺寸工具（单张覆盖） ---------------- */

  /** 在光标处的图片语法后追加 {width=.. height=..}，渲染层会转成内联样式 */
  const applyImageSize = useCallback((width, height) => {
    const view = viewRef.current
    const menu = imageMenu
    setImageMenu(null)
    if (!view || !menu) return
    const range = getImageSourceRange(view, menu.target)
    if (!range) { toast('这张图片已发生变化，请重新选择'); return }
    const attrs = []
    if (width) attrs.push(`width=${width}`)
    if (height) attrs.push(`height=${height}`)
    const align = /\balign\s*=\s*["']?(left|center|right)\b/i.exec(view.state.sliceDoc(range.imageTo, range.to))
    if (align) attrs.push(`align=${align[1].toLowerCase()}`)
    const insert = attrs.length ? `{${attrs.join(' ')}}` : ''
    view.dispatch({ changes: { from: range.imageTo, to: range.to, insert }, userEvent: 'input.image' })
    toast(width || height ? '已设置该图片尺寸' : '已清除该图片尺寸', 'success')
  }, [imageMenu, toast])

  /** 渲染态图片点击：弹出小工具设置单张宽高 */
  const onEditorClick = useCallback((e) => {
    const img = e.target?.closest?.('.md-image-widget img')
    if (!e.altKey || !img || !viewRef.current || !getImageSourceRange(viewRef.current, img)) return
    e.preventDefault()
    const rect = img.getBoundingClientRect()
    setImageMenu({
      x: Math.max(0, Math.min(e.clientX, window.innerWidth - 240)),
      y: Math.max(0, Math.min(e.clientY + 12, window.innerHeight - 200)),
      target: img,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    })
  }, [])

  useEffect(() => {
    if (!imageMenu) return
    const close = (e) => {
      // 工具自身与触发它的图片都不关闭，避免 mousedown 先于 click 关掉面板
      if (e.target?.closest?.('.md-img-tool, .md-image-widget')) return
      setImageMenu(null)
    }
    const esc = (e) => { if (e.key === 'Escape') setImageMenu(null) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [imageMenu])

  const onEditorContextMenu = useCallback((e) => {
    const view = viewRef.current
    if (e.defaultPrevented || !acceptsEditorInput(view, e.target) || e.target.closest('.md-atomic')) return
    openFormatMenu(e, view)
  }, [])

  const onPaste = useCallback(async (e) => {
    if (!acceptsEditorInput(viewRef.current, e.target)) return
    const items = e.clipboardData?.items
    if (!items) return
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault()
        e.stopPropagation()
        const file = item.getAsFile()
        if (!file) return
        const target = imageTarget()
        const reader = new FileReader()
        reader.onload = () => { void handleImage({ ...target, dataUrl: String(reader.result) }) }
        reader.readAsDataURL(file)
        return
      }
    }
    // 纯文本粘贴：若整段就是本地图片路径（截图工具的「复制文件路径」），直接插入图片语法
    const text = e.clipboardData.getData('text/plain')?.trim() ?? ''
    if (!text || text.includes('\n')) return
    if (/^(?:file:\/\/)?(?:\/|~\/|[A-Za-z]:[\\/]).+\.(?:png|jpe?g|gif|webp|svg|bmp)$/i.test(text)) {
      e.preventDefault()
      e.stopPropagation()
      const url = text.replace(/^file:\/\//i, '')
      insertAtCursor(`![](${url})`)
      toast('已按本地图片插入', 'success')
    }
  }, [handleImage, imageTarget, insertAtCursor, toast])

  /* ---------------- 拖入打开 / 拖入图片 ---------------- */

  const onDrop = useCallback(async (e) => {
    const view = viewRef.current
    if (documents.blocked() || !acceptsEditorInput(view, e.target)) return
    const files = Array.from(e.dataTransfer?.files ?? [])
    if (!files.length) return
    const images = files.filter((f) => /^image\//.test(f.type))
    const md = files.find((f) => /\.(?:md|markdown|mdown|mkd)$/i.test(f.name))
    if (!md && !images.length) return
    e.preventDefault()
    e.stopPropagation()
    if (md) {
      await documents.drop(md)
      return
    }
    // 拖入图片：与粘贴同一套动作（默认动作 / 询问）
    if (images.length) {
      const position = view.posAtCoords({ x: e.clientX, y: e.clientY })
      if (position != null) view.dispatch({ selection: { anchor: position }, userEvent: 'select.pointer' })
      const target = imageTarget()
      for (const file of images) {
        const dataUrl = await new Promise((resolve) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result))
          reader.onerror = () => resolve('')
          reader.readAsDataURL(file)
        })
        if (!dataUrl) continue
        const next = await handleImage({ ...target, dataUrl })
        if (!next) return
        target.state = next
      }
    }
  }, [documents, handleImage, imageTarget])

  /* ---------------- 主题 ---------------- */
  const applyThemeById = useCallback(async (themeId, dark, initialRevision) => {
    const revision = initialRevision ?? ++themeRevisionRef.current
    const current = () => themeRevisionRef.current === revision
    if (!current()) return
    const builtin = BUILTIN_THEMES.find((t) => t.id === themeId)
    if (builtin) {
      applyTheme(themeId, builtinThemeCss(themeId))
    } else {
      // 用户主题（Typora CSS / 上传的 CSS 主题）：优先读宿主私有文件区
      const fallback = dark ? 'enest-minimal-dark' : 'enest-minimal'
      const applied = await applyUserTheme(themeId, builtinThemeCss(fallback), current)
      if (!current()) return
      if (!applied) {
        applyTheme(fallback, builtinThemeCss(fallback))
        themeId = fallback
      }
    }
    setActiveTheme(themeId)
    viewRef.current?.requestMeasure()
    scratchViewRef.current?.requestMeasure()
    if (initialRevision !== undefined) return
    themeWritesRef.current = themeWritesRef.current.then(async () => {
      await call('theme.setPrefs', dark ? null : themeId, dark ? themeId : null)
      await api().storage.flush()
    }).catch(() => toast('主题未保存，请重新选择', 'error'))
  }, [toast])

  const refreshThemeList = useCallback(async () => {
    const userThemes = await loadUserThemes()
    setThemeList([...BUILTIN_THEMES, ...userThemes])
    return userThemes
  }, [])

  const initTheme = useCallback(async (dark) => {
    const revision = ++themeRevisionRef.current
    await Promise.all([refreshThemeList().catch(() => {}), themeWritesRef.current])
    if (themeRevisionRef.current !== revision) return
    const prefs = await call('theme.prefs').catch(() => ({ lightTheme: 'enest-minimal', darkTheme: 'enest-minimal-dark' }))
    const want = dark ? (prefs.darkTheme || 'enest-minimal-dark') : (prefs.lightTheme || 'enest-minimal')
    await applyThemeById(want, dark, revision)
  }, [applyThemeById, refreshThemeList])

  /* ---------------- 编辑器创建 ---------------- */
  useEffect(() => {
    if (!draftsReady || mode !== 'shell' || page !== 'editor') return
    const host = editorHostRef.current
    if (!host || viewRef.current) return

    const liveOpts = optionsFor(docPathRef.current)
    const view = createEditor({
      parent: host,
      initialText: textRef.current,
      opts: liveOpts,
      onChange: (text, blocks) => {
        textRef.current = text
        documents.changed()
        setStats(computeStats(text))
        refreshOutline(text, blocks, view.state.selection.main.head)
        // 资源面板防抖重提取（400ms 静默后才 +1，避免每键全量正则）
        clearTimeout(resTimerRef.current)
        resTimerRef.current = setTimeout(() => setDocVersion((v) => v + 1), 400)
      },
      live: liveMode,
      onSelection: syncHeading,
      onLiveChange: setLiveMode,
      typewriter,
      focus: !textRef.current && !editorStateRef.current,
    })
    viewRef.current = view
    if (editorStateRef.current?.doc.toString() === textRef.current) {
      view.setState(editorStateRef.current)
      updateLiveOpts(view, liveOpts, true)
      view.scrollDOM.scrollTop = editorScrollRef.current
    }
    setTypewriterCm(view, typewriter)

    return () => {
      editorStateRef.current = view.state
      editorScrollRef.current = view.scrollDOM.scrollTop
      setPendingImage(null)
      window.PluginKit.closeMenu({ restoreFocus: false })
      view.destroy()
      viewRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, page, draftsReady])

  /* ---------------- 生命周期 ---------------- */
  useEffect(() => {
    let alive = true
    const k = PluginKit.create({
      title: 'Markdown 编辑器',
      quickPlaceholder: '速记一句话落收件箱…',
      height: 420,
      prefs: true,
      onAction: action => scratchActionRef.current?.(action),
      defaults: {
        typewriterMode: false,
        focusMode: false,
        renderHtml: true,
        mermaidLook: 'handDrawn',
        imageDefaultAction: 'ask',
        autoSave: true,
        localImageDir: '',
        codeTheme: 'default',
        motionEnabled: false,
        motionPreset: 'both',
        followShellTheme: true,
        motionMermaid: true,
        motionTable: true,
        motionHighlight: true,
        motionCode: true,
        imageMaxWidth: 100,
        imageMaxHeight: 0,
        htmlBlockMaxWidth: 100,
        htmlBlockMaxHeight: 0,
      },
    })
    kitRef.current = k
    setKit(k)
    setMode(k.mode)

    const offDocuments = documents.listen()
    const restored = Promise.all([
      documents.restore(),
      scratchStore.read().then(stored => {
        if (!alive || !stored) return
        scratchDraftRef.current = stored.text
        syncDirty()
      }).catch(() => toast('速记草稿未读出，请稍后重试', 'error')),
    ]).then(() => { if (alive) setDraftsReady(true) })

    k.onMode?.(setMode)
    k.onSettings?.((settings, changedKey) => {
      settingsRef.current = settings
      setSettingsSnapshot({ ...settings })
      setTypewriter(settings.typewriterMode === true)
      setFocusMode(settings.focusMode === true)
      setMermaidLook(settings.mermaidLook === 'rounded' || settings.mermaidLook === 'classic' ? settings.mermaidLook : 'handDrawn')
      applyPreferences(settings)
      // 手输图片目录：解析为绝对路径（宿主统一 API，跨平台）
      if (changedKey === undefined || changedKey === 'localImageDir') void refreshImageDir(settings)
      refreshEditorOptions()
    })

    const startupRevision = themeRevisionRef.current
    const offTheme = api()?.ui?.onThemeChange?.(({ mode }) => {
      if (!alive) return
      setDarkMode(mode === 'dark')
      void initTheme(mode === 'dark')
    })

    const booted = (async () => {
      await k.ready
      if (!alive) return
      applyPreferences(k.settings)
      void refreshImageDir(k.settings)
      // 旧自管数据目录一次性迁移（KV set 幂等；完成后再恢复最近文件，避免首启读到空列表）
      try {
        const { migrated } = await runLegacyMigration()
        if (migrated && alive) toast('旧数据已迁移到 eNest 统一存储', 'success')
      } catch (error) {
        // 迁移失败意味着旧图床 token 与配置没搬过来；静默会让人以为已经丢数据了。
        logWarn('migrate', `旧数据迁移失败，下次启动会重试：${errorText(error)}`)
      }
      // 恢复最近文件
      try {
        const recent = await call('recent.list')
        const list = Array.isArray(recent?.list) ? recent.list.filter(file => typeof file?.path === 'string') : []
        if (alive && list.length) {
          setRecentFiles(current => [...current, ...list.filter(item => !current.some(file => file.path === item.path))].slice(0, 30))
        }
      } catch (error) {
        if (alive) toast(`读取文稿失败：${error.message}`, 'error')
      }
      const appearance = await api()?.ui?.getThemeTokens?.().catch(() => null)
      if (!alive || startupRevision !== themeRevisionRef.current) return
      const dark = (appearance?.mode || document.documentElement.dataset.theme) === 'dark'
      setDarkMode(dark)
      await initTheme(dark)
    })()
    void booted

    // 全局事件
    document.addEventListener('paste', onPaste, true)
    document.addEventListener('drop', onDrop, true)
    const onDragOver = event => {
      if (acceptsEditorInput(viewRef.current, event.target) && event.dataTransfer?.types?.includes('Files')) event.preventDefault()
    }
    document.addEventListener('dragover', onDragOver)
    // 快捷键
    const keys = (e) => {
      if (e.isComposing || e.defaultPrevented || !viewRef.current) return
      const mod = e.metaKey || e.ctrlKey
      if (documents.blocked()) {
        if (mod && ['s', 'n', 'o'].includes(e.key.toLowerCase())) e.preventDefault()
        return
      }
      if (mod && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); void (e.shiftKey ? documents.saveAs() : documents.save()) }
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); void newDoc() }
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); void documents.pick() }
      if (mod && e.key === '\\') { e.preventDefault(); setSidebarOpen((v) => !v) }
      if (e.key === 'F8' && !mod) { e.preventDefault(); toggleTypewriter() }
      if (e.key === 'F9' && !mod) { e.preventDefault(); toggleFocus() }
    }
    document.addEventListener('keydown', keys)

    const offEnter = api()?.onEnter?.((event) => {
      setMode(k.mode)
      if (event?.code === 'settings') { setPage('settings'); return }
      // 打开方式只接受宿主签发的只读句柄，路径和链接均不授予读写权。
      if (event?.code === 'open-file' || event?.code === 'open-url') {
        setPage('editor')
        const handles = event.code === 'open-file' ? event.payload?.handles : null
        if (handles?.[0]?.id) {
          void documents.openHandle(handles[0])
          if (handles.length > 1) void api().localFiles.release(handles.slice(1).map(file => file.id)).catch(() => {})
        } else toast('请从编辑器选择要打开的文件')
        return
      }
      if (event?.code === 'inbox') setPage('scratch')
      else if (event?.code === 'main') setPage('editor')
    })
    const checkpoint = async ({ submitScratch = false, closing = false } = {}) => {
      await restored
      const original = textRef.current
      const preserveScratch = async () => {
        if (closing) return storeScratch()
        try {
          if (scratchPendingRef.current) await scratchPendingRef.current
          else if (submitScratch) await saveScratchDraft()
        } finally { await storeScratch() }
      }
      const results = await Promise.allSettled([documents.checkpoint(closing), preserveScratch(), closing ? null : themeWritesRef.current])
      const failure = results.find(result => result.status === 'rejected')
      if (failure) throw failure.reason
      if (submitScratch) {
        if (original !== textRef.current || scratchDraftRef.current.trim()) throw new Error('仍有新修改')
        reportedDirtyRef.current = false
      }
    }
    const offClose = api()?.onBeforeClose?.(() => checkpoint({ closing: true }))
    const offSuspend = api()?.onBeforeSuspend?.(() => checkpoint())
    const offSave = api()?.onSaveRequested?.(() => checkpoint({ submitScratch: true }))

    return () => {
      alive = false
      themeRevisionRef.current++
      offTheme?.()
      offEnter?.()
      offClose?.()
      offSuspend?.()
      offSave?.()
      offDocuments()
      clearTimeout(scratchTimerRef.current)
      clearTimeout(resTimerRef.current)
      document.removeEventListener('paste', onPaste, true)
      document.removeEventListener('drop', onDrop, true)
      document.removeEventListener('dragover', onDragOver)
      document.removeEventListener('keydown', keys)
      k.destroy?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const toggleTypewriter = () => {
    void kitRef.current?.setPref('typewriterMode', !settingsRef.current.typewriterMode)
  }
  const toggleFocus = () => {
    void kitRef.current?.setPref('focusMode', !settingsRef.current.focusMode)
  }

  const openSettings = () => { settingsReturnRef.current = page === 'scratch' ? 'scratch' : 'editor'; setPage('settings') }

  if (!draftsReady) return null

  /* ---------------- 设置页 ---------------- */
  if (page === 'settings') {
    return (
      <SettingsPage
        onBack={() => setPage(settingsReturnRef.current)}
        backLabel={mode === 'quick' || settingsReturnRef.current === 'scratch' ? '返回速记' : '返回编辑器'}
        themeList={themeList}
        activeTheme={activeTheme}
        onThemeChange={(id) => void applyThemeById(id || (darkMode ? 'enest-minimal-dark' : 'enest-minimal'), darkMode)}
        onThemesChanged={refreshThemeList}
        imageDir={imageDir}
        onRefreshImageDir={() => void refreshImageDir()}
        settings={settingsSnapshot}
        onSettingChange={(key, value) => { kitRef.current?.setPref(key, value) }}
      />
    )
  }

  /* ---------------- quick 速记 ---------------- */
  if (mode === 'quick' || page === 'scratch') {
    return <QuickScratch kit={kit} draftRef={scratchDraftRef} actionRef={scratchActionRef} viewRef={scratchViewRef} snapshotRef={scratchSnapshotRef} optionsFor={optionsFor} typewriter={typewriter}
      syncRef={scratchSyncRef} onSave={saveScratchDraft} onChange={scratchChanged} onOpenSettings={openSettings} />
  }

  /* ---------------- shell 编辑器 ---------------- */
  const saveLabel = saveState === 'saved' && (!docPath || readOnlyFile) ? (readOnlyFile ? '另存为' : '保存') : saveLabels[saveState]
  const counts = `${stats.words} 字 · ${stats.chars} 字符 · ${stats.lines} 行${stats.words ? ` · 约 ${stats.readMinutes} 分钟` : ''}`
  return (
    <main className="md-app md-scope" data-sidebar={sidebarOpen ? 'open' : 'closed'} data-focus-mode={focusMode ? 'on' : 'off'}>
      {pendingImage && <UploadMenu image={pendingImage} onHandle={handleImage} uploading={uploading} onClose={() => setPendingImage(null)} />}
      <ExportMenu ref={exportRef} docPath={docPath} textRef={textRef} darkMode={contentDark} toast={toast} />
      {imageMenu && (
        <div className="md-img-tool" style={{ '--md-popup-x': `${imageMenu.x}px`, '--md-popup-y': `${imageMenu.y}px` }} role="dialog" aria-label="图片尺寸">
          <div className="md-menu-label">本图尺寸（当前 {imageMenu.width}×{imageMenu.height}）</div>
          <div className="md-img-tool-row">
            {[25, 50, 75, 100].map((pct) => (
              <button key={pct} onClick={() => applyImageSize(`${pct}%`)}>{pct}%</button>
            ))}
          </div>
          <div className="md-img-tool-row">
            {[320, 480, 640, 800].map((px) => (
              <button key={px} onClick={() => applyImageSize(`${px}px`)}>{px}px</button>
            ))}
          </div>
          <div className="md-img-tool-row">
            <button onClick={() => applyImageSize('', '')}>清除尺寸</button>
          </div>
        </div>
      )}
      {docDialog && <DocumentDialog dialog={docDialog} choose={documents.resolveDialog} viewRef={viewRef} />}
      <div className="md-body" data-section={sidebarTab} inert={docDialog ? '' : undefined}>
        <SidebarFrame
          open={sidebarOpen}
          toggle={toggleSidebar}
          triggerRef={sidebarPeekHostRef}
          tab={sidebarTab}
          onTab={setSidebarTab}
          outline={outline}
          activeHeading={activeHeading}
          docPath={docPath}
          textRef={textRef}
          docVersion={docVersion}
          recentFiles={recentFiles}
          openWithPicker={documents.pick}
          onOpenFile={documents.open}
          onJump={jumpTo}
          toast={toast}
          viewRef={viewRef}
          imageDir={imageDir?.path || ''}
        />
        <section className="md-editor-pane" onContextMenu={onEditorContextMenu} onClick={onEditorClick}>
          <div ref={editorHostRef} className="md-editor-host" />
        </section>
      </div>
      <footer className="md-statusbar" inert={docDialog ? '' : undefined}>
        <button key={sidebarOpen ? 'dock' : 'peek'} ref={sidebarPeekHostRef} type="button" className="pk-iconbtn md-sidebar-fab"
          aria-controls="md-sidebar-panel" aria-expanded={sidebarOpen} aria-label={sidebarOpen ? '收起侧栏' : '展开侧栏'}
          title={sidebarOpen ? `收起侧栏（${MOD}\\）` : '悬停预览，点击展开侧栏'} onClick={toggleSidebar}
          dangerouslySetInnerHTML={{ __html: pkIcon('sidebar') }} />
        <span className="md-docname" title={docPath || `按 ${MOD}S 选择保存位置`}>{docName === '未命名' ? '未命名文档' : docName}{readOnlyFile && ' · 只读'}</span>
        <button type="button" className={`md-status-save md-save-${saveState}`} onClick={documents.save} title={`${readOnlyFile ? '另存为' : '保存'}（${MOD}S）`}>
          <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(docPath && saveState === 'saved' ? 'check' : saveState === 'error' ? 'warn' : 'save') }} />
          {saveLabel}
        </button>
        <span className="md-grow" />
        {activeHeading != null && <button type="button" className="md-location" title="回到当前章节标题" onClick={() => jumpTo(activeHeading)}>
          {outline.find(heading => heading.from === activeHeading)?.text}
        </button>}
        <span className="md-grow" />
        <span className="md-stats" title={counts} aria-label={counts}>{stats.words} 字<span> · {stats.lines} 行</span></span>
        <EditorActions viewRef={viewRef} newDoc={newDoc} openWithPicker={documents.pick} doSave={documents.save} saveAs={documents.saveAs}
          exportRef={exportRef} liveMode={liveMode} typewriter={typewriter} toggleTypewriter={toggleTypewriter}
          focusMode={focusMode} toggleFocus={toggleFocus} sidebarOpen={sidebarOpen} toggleSidebar={toggleSidebar} themeList={themeList}
          activeTheme={activeTheme} onTheme={id => applyThemeById(id, darkMode)} openSettings={openSettings} />
      </footer>
    </main>
  )
}

function DocumentDialog({ dialog, choose, viewRef }) {
  const switching = dialog.kind === 'switch'
  useEffect(() => () => {
    if (document.hasFocus() && document.activeElement === document.body) viewRef.current?.focus()
  }, [viewRef])
  return (
    <div className="md-conflict-overlay" role="alertdialog" aria-modal="true" aria-labelledby="md-doc-alert" aria-describedby="md-doc-detail"
      onKeyDown={event => { if (switching && event.key === 'Escape') void choose('cancel') }}>
      <div className="md-conflict-card">
        <h3 id="md-doc-alert">{switching ? '切换前保存当前文稿？' : dialog.version ? '文件在外部被修改' : '原文件已删除或无法读取'}</h3>
        {dialog.path && <p className="md-conflict-path">{dialog.path}</p>}
        <p id="md-doc-detail">{switching ? `「${dialog.name}」有未保存的修改。取消后可继续编辑。` : '自动保存已暂停。你可以另存一份或保留草稿。'}</p>
        <div className="md-conflict-actions">
          {switching ? <>
            <Button autoFocus onClick={() => void choose('cancel')}>取消</Button>
            <Button variant="primary" onClick={() => void choose('save')}>{dialog.writable ? '保存并继续' : '另存并继续…'}</Button>
          </> : <>
            {dialog.version && dialog.writable && <Button variant="danger" onClick={() => void choose('mine')}>覆盖原文件</Button>}
            {dialog.version && <Button variant="danger" onClick={() => void choose('disk')}>舍弃修改，重新加载</Button>}
            <Button onClick={() => void choose('draft')}>转为草稿</Button>
            <Button autoFocus variant="primary" onClick={() => void choose('copy')}>另存一份…</Button>
          </>}
        </div>
      </div>
    </div>
  )
}

/* ---------------- Quick 速记 ---------------- */

function QuickScratch({ kit, draftRef, actionRef, syncRef, onSave, onChange, viewRef, snapshotRef, optionsFor, typewriter, onOpenSettings }) {
  const hostRef = useRef(null)
  const submittingRef = useRef(false)
  const [saved, setSaved] = useState(() => !draftRef.current)

  useEffect(() => {
    if (!hostRef.current || viewRef.current) return
    const view = createEditor({
      parent: hostRef.current,
      initialText: draftRef.current,
      opts: optionsFor(''), typewriter,
      onChange: (text) => {
        draftRef.current = text
        setSaved(!text.trim())
        onChange()
      },
      focus: true,
    })
    viewRef.current = view
    const snapshot = snapshotRef.current
    if (snapshot?.state.doc.toString() === draftRef.current) {
      view.setState(snapshot.state)
      updateLiveOpts(view, optionsFor(''), true)
      setTypewriterCm(view, typewriter)
      view.scrollDOM.scrollTop = snapshot.scrollTop
    }
    return () => {
      snapshotRef.current = { state: view.state, scrollTop: view.scrollDOM.scrollTop }
      view.destroy()
      viewRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!kit) return
    const syncDraft = () => {
      const view = viewRef.current
      if (view && view.state.doc.toString() !== draftRef.current) {
        resetEditorDocument(view, draftRef.current)
      }
      setSaved(!draftRef.current.trim())
    }
    const handleAction = (action) => {
      if (action === 'submit' && !submittingRef.current) {
        submittingRef.current = true
        void onSave().then((didSave) => {
          if (!didSave) return
          kit.toast?.('已记入收件箱', 'success')
          if (kit.mode === 'quick' && !draftRef.current.trim()) void api()?.ui?.dismissQuick?.()
        }).catch((e) => kit.toast?.(`速记失败：${e.message}`, 'error'))
          .finally(() => { submittingRef.current = false })
      }
    }
    actionRef.current = handleAction
    syncRef.current = syncDraft
    return () => {
      if (actionRef.current === handleAction) actionRef.current = null
      if (syncRef.current === syncDraft) syncRef.current = null
    }
  }, [kit, draftRef, actionRef, syncRef, onSave])

  return (
    <main className="md-app md-quick md-scope">
      <div ref={hostRef} className="md-editor-host" />
      <footer className="md-quick-status">
        <span>速记</span>
        <span className="md-grow" />
        <span>{saved ? 'Esc 收起' : '草稿'}</span>
        <button type="button" className="pk-iconbtn" onClick={onOpenSettings} aria-label="设置" title="设置"
          dangerouslySetInnerHTML={{ __html: pkIcon('settings') }} />
      </footer>
    </main>
  )
}

function acceptsEditorInput(view, target) {
  return !!view?.contentDOM.contains(target) && !target.closest?.('input, textarea, select, button, .md-table-cell-editor')
}

function api() { return (window).enest || (window).zapi }
