/**
 * markdown v2 主界面 —— Typora 式本地文件工作台。
 * shell 模式：侧栏（大纲/文件树/图片资产）+ 即时渲染编辑器 + 状态栏。
 * quick 模式：速记编辑器（提交落收件箱，dismissQuick 保活）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { logWarn, errorText } from '@enest/plugin-kit/log'
import { createEditor, resetEditorDocument, updateLiveOpts, extractOutline, computeStats, setTypewriter as setTypewriterCm } from '../cm/live.js'
import { getImageSourceRange } from '../cm/inlineDecorations.js'
import { call, onBackendEvent, resolveImageToDataUrl, dataUrlToParts } from '../js/rpc.js'
import { applyTheme, builtinThemeCss, BUILTIN_THEMES } from '../render/theme.js'
import { setMathDark, setMermaidLook } from '../render/render.js'
import { resolveImageDir } from '../js/imageDir.js'
import { applyContentMetrics, applyMotionSettings, loadUserThemes, applyUserTheme } from '../js/preferences.js'
import { runLegacyMigration } from '../js/migration.js'
import { modLabel } from '@enest/plugin-kit/workbench'
import { pkIcon } from '@enest/plugin-kit/icons'
import { SidebarFrame } from './SidebarFrame.jsx'
import { EditorActions, openFormatMenu } from './EditorActions.jsx'
import { SettingsPage } from './SettingsPage.jsx'
import { UploadMenu } from './UploadMenu.jsx'
import { ExportMenu } from './ExportMenu.jsx'

const MOD = modLabel()
const WELCOME = `# 未命名文档

开始书写。粘贴图片试试（${MOD}V），或把 .md 文件拖进来。

## 语法速览

- **加粗** 与 *斜体*，\`行内代码\`，==高亮==，~~删除线~~
- [ ] 未完成
- [x] 已完成
- 数学：$e^{i\\pi} + 1 = 0$

| 表格 | 支持 | 拖拽列宽 |
| --- | --- | --- |
| 圆角 | 简约 | 留白 |

\`\`\`mermaid
graph LR
  A[想法] --> B{写下来?}
  B -->|是| C[结构化]
  B -->|否| D[先记一笔]
\`\`\`

> 引用块，圆角左线。
`

export function App() {
  const [kit, setKit] = useState(null)
  const [mode, setMode] = useState(() => api()?.getLaunchMode?.() || 'shell')
  const [page, setPage] = useState('editor')
  const [settingsSnapshot, setSettingsSnapshot] = useState({})
  const settingsReturnRef = useRef('editor')

  /* —— 文档状态 —— */
  const [docPath, setDocPath] = useState('')
  const [docName, setDocName] = useState('未命名')
  const [saveState, setSaveState] = useState('saved')
  const [stats, setStats] = useState(() => computeStats(''))
  const [outline, setOutline] = useState([])
  const [recentFiles, setRecentFiles] = useState([])
  const [sidebarTab, setSidebarTab] = useState('outline')
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [conflict, setConflict] = useState(null)
  const [themeList, setThemeList] = useState(BUILTIN_THEMES)
  const [activeTheme, setActiveTheme] = useState('enest-minimal')
  const [darkMode, setDarkMode] = useState(() => document.documentElement.dataset.theme === 'dark')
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
  const optionsRef = useRef(new Map())
  const editorStateRef = useRef(null)
  const editorScrollRef = useRef(0)
  const scratchDraftRef = useRef('')
  const scratchPendingRef = useRef(null)
  const scratchActionRef = useRef(null)
  const scratchSyncRef = useRef(null)
  const docPathRef = useRef('')
  const docLoadRevisionRef = useRef(0)
  const dirtyRef = useRef(false)
  const saveTimerRef = useRef(0)
  const resTimerRef = useRef(0)
  const textRef = useRef('')
  const kitRef = useRef(null)
  const settingsRef = useRef({})
  const sidebarPeekHostRef = useRef(null)
  const imageDirRef = useRef(null)

  const saveScratchDraft = useCallback(async () => {
    if (scratchPendingRef.current) return scratchPendingRef.current
    const draft = scratchDraftRef.current
    if (!draft.trim()) return false
    // Submission belongs to the shared model, not a layout that may unmount mid-save.
    const pending = call('scratch.append', draft.trim()).then(() => {
      if (scratchDraftRef.current === draft) { scratchDraftRef.current = ''; scratchSnapshotRef.current = null }
      scratchSyncRef.current?.()
      api()?.setDirty?.(scratchDraftRef.current.trim().length > 0)
      return true
    }).finally(() => {
      if (scratchPendingRef.current === pending) scratchPendingRef.current = null
    })
    scratchPendingRef.current = pending
    return pending
  }, [])

  const toggleSidebar = () => setSidebarOpen(open => !open)

  darkModeRef.current = darkMode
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

  useEffect(() => { setMathDark(darkMode); refreshEditorOptions() }, [darkMode, refreshEditorOptions])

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

  /* ---------------- 保存 ---------------- */
  const flushSave = useCallback(async () => {
    if (!dirtyRef.current) return
    const text = textRef.current
    const path = docPathRef.current
    if (!path) return
    setSaveState('saving')
    try {
      await call('doc.save', path, text)
      if (docPathRef.current !== path || textRef.current !== text) return
      dirtyRef.current = false
      setSaveState('saved')
    } catch (e) {
      if (docPathRef.current !== path || textRef.current !== text) return
      setSaveState('error')
      toast(`保存失败：${e.message}`, 'error')
    }
  }, [toast])

  const scheduleSave = useCallback(() => {
    dirtyRef.current = true
    setSaveState('dirty')
    clearTimeout(saveTimerRef.current)
    if (settingsRef.current.autoSave === false) return
    saveTimerRef.current = setTimeout(() => void flushSave(), 500)
  }, [flushSave])

  /* ---------------- 打开/新建/另存 ---------------- */
  const loadDocument = useCallback((text, path, preserveSelection = false) => {
    clearTimeout(saveTimerRef.current)
    clearTimeout(resTimerRef.current)
    const view = viewRef.current
    if (view) resetEditorDocument(view, text, { opts: optionsFor(path), preserveSelection })
    textRef.current = view ? view.state.doc.toString() : text.replace(/\r\n?/g, '\n')
    docPathRef.current = path
    dirtyRef.current = false
    editorStateRef.current = null
    setImageMenu(null)
    setPendingImage(null)
    window.PluginKit.closeMenu({ restoreFocus: false })
    setConflict(null)
    setDocPath(path)
    setDocName(path.split(/[\\/]/).pop() || '未命名')
    setSaveState('saved')
    setStats(computeStats(textRef.current))
    setOutline(extractOutline(textRef.current))
    setDocVersion(version => version + 1)
  }, [optionsFor])

  const openFile = useCallback(async (path) => {
    const revision = ++docLoadRevisionRef.current
    try {
      await call('doc.grant', path)
      if (revision !== docLoadRevisionRef.current) return
      const { text } = await call('doc.open', path)
      if (revision !== docLoadRevisionRef.current) return
      loadDocument(text, path, path === docPathRef.current)
      api()?.ui?.setTitle?.(`${path.split('/').pop()} — Markdown`)
    } catch (e) {
      if (revision !== docLoadRevisionRef.current) return
      toast(`打开失败：${e.message}`, 'error')
    }
  }, [toast, loadDocument])

  const openWithPicker = useCallback(async () => {
    const handles = await api()?.localFiles?.pick?.({ kind: 'file', multiple: false, access: 'read' })
    const path = handles?.[0]?.displayPath
    if (path) await openFile(path)
  }, [openFile])

  const newDoc = useCallback(() => {
    docLoadRevisionRef.current++
    loadDocument('', '')
    viewRef.current?.focus()
  }, [loadDocument])

  const saveAs = useCallback(async () => {
    const handle = await api()?.localFiles?.pickSave?.({ defaultName: `${docName}.md` })
    const path = handle?.displayPath
    if (!path) return
    try {
      const revision = docLoadRevisionRef.current
      const text = textRef.current
      const { path: saved } = await call('doc.saveAs', path, text)
      if (revision !== docLoadRevisionRef.current) return
      docPathRef.current = saved
      setDocPath(saved)
      setDocName(saved.split('/').pop() || '文档')
      refreshEditorOptions()
      if (textRef.current === text) { dirtyRef.current = false; setSaveState('saved') }
      else scheduleSave()
      toast('已保存', 'success')
    } catch (e) {
      toast(`保存失败：${e.message}`, 'error')
    }
  }, [docName, toast, refreshEditorOptions, scheduleSave])

  const doSave = useCallback(async () => {
    if (docPathRef.current) await flushSave()
    else await saveAs()
  }, [flushSave, saveAs])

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
    if (!acceptsEditorInput(view, e.target)) return
    const files = Array.from(e.dataTransfer?.files ?? [])
    if (!files.length) return
    const images = files.filter((f) => /^image\//.test(f.type))
    const md = files.find((f) => /\.(?:md|markdown)$/i.test(f.name))
    if (!md && !images.length) return
    e.preventDefault()
    e.stopPropagation()
    if (md) {
      try {
        const handles = await api()?.localFiles?.fromDrop?.(files.map((f) => (f).path || f.name))
        const handle = handles?.find?.((h) => /\.(?:md|markdown)$/i.test(h.name))
        if (handle?.displayPath) await openFile(handle.displayPath)
      } catch {
        toast('拖入被取消', 'info')
      }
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
  }, [openFile, toast, handleImage, imageTarget])

  /* ---------------- 外部变更冲突 ---------------- */
  useEffect(() => {
    const off = onBackendEvent(({ event, data }) => {
      if (event !== 'doc.changed') return
      if (data.path !== docPathRef.current) return
      if (dirtyRef.current) {
        setConflict({ path: data.path, deleted: !!data.deleted })
      } else if (!data.deleted) {
        // 干净文档：静默重载
        const revision = docLoadRevisionRef.current
        void call('doc.read', data.path).then(({ text }) => {
          if (docPathRef.current !== data.path || revision !== docLoadRevisionRef.current || dirtyRef.current || textRef.current === text) return
          loadDocument(text, data.path, true)
        }).catch(() => {})
      } else {
        toast('文件已被外部删除', 'error')
      }
    })
    return off
  }, [toast, loadDocument])

  const resolveConflict = useCallback(async (choice) => {
    const c = conflict
    setConflict(null)
    if (!c) return
    if (choice === 'mine') {
      // 以我为准：直接覆盖
      dirtyRef.current = true
      await flushSave()
    } else if (choice === 'disk') {
      const revision = docLoadRevisionRef.current
      try {
        const { text } = await call('doc.read', c.path)
        if (c.path === docPathRef.current && revision === docLoadRevisionRef.current) loadDocument(text, c.path, true)
      } catch (error) { toast(`读取失败：${error.message}`, 'error') }
    } else {
      await saveAs()
    }
  }, [conflict, flushSave, saveAs, loadDocument, toast])

  /* ---------------- 主题 ---------------- */
  const applyThemeById = useCallback(async (themeId, dark) => {
    const builtin = BUILTIN_THEMES.find((t) => t.id === themeId)
    if (builtin) {
      applyTheme(themeId, builtinThemeCss(themeId))
    } else {
      // 用户主题（Typora CSS / 上传的 CSS 主题）：优先读宿主私有文件区
      const fallback = dark ? 'enest-minimal-dark' : 'enest-minimal'
      const applied = await applyUserTheme(themeId, builtinThemeCss(fallback))
      if (!applied) {
        applyTheme(fallback, builtinThemeCss(fallback))
        themeId = fallback
      }
    }
    setActiveTheme(themeId)
    viewRef.current?.requestMeasure()
    scratchViewRef.current?.requestMeasure()
    // 持久化（浅/深各自记忆）
    void call('theme.setPrefs', dark ? themeId : undefined, dark ? undefined : themeId).catch(() => {})
  }, [])

  const refreshThemeList = useCallback(async () => {
    const userThemes = await loadUserThemes()
    setThemeList([...BUILTIN_THEMES, ...userThemes])
    return userThemes
  }, [])

  const initTheme = useCallback(async (dark) => {
    await refreshThemeList().catch(() => { /* backend 未授权时保留内置 */ })
    const prefs = await call('theme.prefs').catch(() => ({ lightTheme: 'enest-minimal', darkTheme: 'enest-minimal-dark' }))
    const want = dark ? (prefs.darkTheme || 'enest-minimal-dark') : (prefs.lightTheme || 'enest-minimal')
    await applyThemeById(want, dark)
  }, [applyThemeById, refreshThemeList])

  /* ---------------- 编辑器创建 ---------------- */
  useEffect(() => {
    if (mode !== 'shell' || page !== 'editor') return
    const host = editorHostRef.current
    if (!host || viewRef.current) return

    const liveOpts = optionsFor(docPathRef.current)
    if (!textRef.current && !editorStateRef.current && !docPathRef.current && docLoadRevisionRef.current === 0) {
      textRef.current = WELCOME
      setStats(computeStats(WELCOME))
      setOutline(extractOutline(WELCOME))
    }

    const view = createEditor({
      parent: host,
      initialText: textRef.current,
      opts: liveOpts,
      onChange: (text, blocks) => {
        textRef.current = text
        scheduleSave()
        setStats(computeStats(text))
        setOutline(extractOutline(text, blocks))
        // 资源面板防抖重提取（400ms 静默后才 +1，避免每键全量正则）
        clearTimeout(resTimerRef.current)
        resTimerRef.current = setTimeout(() => setDocVersion((v) => v + 1), 400)
      },
      live: liveMode,
      onLiveChange: setLiveMode,
      typewriter,
      focus: false,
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
  }, [mode, page])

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
        const { list } = await call('recent.list')
        if (alive && list.length) {
          setRecentFiles(list)
        }
      } catch (error) {
        if (alive) toast(`读取文稿失败：${error.message}`, 'error')
      }
      // 外观跟随
      try {
        const appearance = await api()?.ui?.getThemeTokens?.()
        const dark = appearance?.mode ? appearance.mode === 'dark' : document.documentElement.dataset.theme === 'dark'
        if (alive) { setDarkMode(dark); await initTheme(dark) }
      } catch { await initTheme(false) }
      api()?.ui?.onThemeChange?.((tokens) => {
        const dark = tokens?.mode ? tokens.mode === 'dark' : document.documentElement.dataset.theme === 'dark'
        setDarkMode(dark)
        void initTheme(dark)
      })
      api()?.ui?.onAppearanceChange?.((snap) => {
        const dark = snap?.scheme === 'dark' || snap?.colorScheme === 'dark'
        setDarkMode(dark)
        void initTheme(dark)
      })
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
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); void doSave() }
      if (mod && e.key.toLowerCase() === 'n') { e.preventDefault(); newDoc() }
      if (mod && e.key === '\\') { e.preventDefault(); setSidebarOpen((v) => !v) }
      if (e.key === 'F8' && !mod) { e.preventDefault(); toggleTypewriter() }
      if (e.key === 'F9' && !mod) { e.preventDefault(); toggleFocus() }
    }
    document.addEventListener('keydown', keys)

    api()?.onEnter?.((event) => {
      setMode(k.mode)
      if (event?.code === 'settings') { setPage('settings'); return }
      // 打开方式：双击 .md / enest-md:// 链接进入，读首个文件切主窗打开
      if (event?.code === 'open-file' || event?.code === 'open-url') {
        setPage('editor')
        const target = event?.code === 'open-file'
          ? event?.payload?.paths?.[0]
          : undefined
        if (target) void openFile(target)
        return
      }
      if (event?.code === 'inbox') setPage('scratch')
      else if (event?.code === 'main') setPage('editor')
    })
    api()?.onBeforeClose?.(async () => {
      clearTimeout(saveTimerRef.current)
      await flushSave().catch(() => {})
    })
    const offScratchSave = api()?.onSaveRequested?.(saveScratchDraft)

    return () => {
      alive = false
      offScratchSave?.()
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

  /* ---------------- 设置页 ---------------- */
  if (page === 'settings') {
    return (
      <SettingsPage
        onBack={() => setPage(settingsReturnRef.current)}
        backLabel={mode === 'quick' || settingsReturnRef.current === 'scratch' ? '返回速记' : '返回编辑器'}
        themeList={themeList}
        activeTheme={activeTheme}
        onThemeChange={(id) => void applyThemeById(id, darkMode)}
        onThemesChanged={() => void refreshThemeList()}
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
      syncRef={scratchSyncRef} onSave={saveScratchDraft} onOpenSettings={openSettings} />
  }

  /* ---------------- shell 编辑器 ---------------- */
  return (
    <main className="md-app md-scope" data-sidebar={sidebarOpen ? 'open' : 'closed'} data-focus-mode={focusMode ? 'on' : 'off'}>
      {pendingImage && <UploadMenu image={pendingImage} onHandle={handleImage} uploading={uploading} onClose={() => setPendingImage(null)} />}
      <ExportMenu ref={exportRef} docPath={docPath} textRef={textRef} darkMode={darkMode} toast={toast} />
      {imageMenu && (
        <div className="md-img-tool" style={{ left: imageMenu.x, top: imageMenu.y }} role="dialog" aria-label="图片尺寸">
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
      {conflict && (
        <div className="md-conflict-overlay" role="alertdialog" aria-label="文件在外部被修改">
          <div className="md-conflict-card">
            <h3>文件在外部被修改</h3>
            <p className="md-conflict-path">{conflict.path}</p>
            {conflict.deleted ? <p>文件已被删除，但编辑器中仍有未保存的修改。</p> : <p>磁盘版本与你的未保存修改冲突。</p>}
            <div className="md-conflict-actions">
              <button className="pk-btn" onClick={() => void resolveConflict('mine')}>保留我的版本</button>
              <button className="pk-btn" onClick={() => void resolveConflict('disk')}>加载磁盘版本</button>
              <button className="pk-btn" onClick={() => void resolveConflict('copy')}>另存一份…</button>
            </div>
          </div>
        </div>
      )}
      <div className="md-body">
        <SidebarFrame
          open={sidebarOpen}
          toggle={toggleSidebar}
          triggerRef={sidebarPeekHostRef}
          tab={sidebarTab}
          onTab={setSidebarTab}
          outline={outline}
          docPath={docPath}
          textRef={textRef}
          docVersion={docVersion}
          recentFiles={recentFiles}
          onOpenFile={(p) => void openFile(p)}
          onJump={jumpTo}
          toast={toast}
          viewRef={viewRef}
          imageDir={imageDir?.path || ''}
        />
        <section className="md-editor-pane" onContextMenu={onEditorContextMenu} onClick={onEditorClick}>
          <div ref={editorHostRef} className="md-editor-host" />
        </section>
      </div>
      <footer className="md-statusbar">
        {!sidebarOpen && (
          <button ref={sidebarPeekHostRef} type="button" className="md-sidebar-fab" aria-controls="md-sidebar-panel" aria-expanded="false"
            aria-label="快速查看侧栏（悬停预览，点击展开）" title="悬停快速查看大纲与文件 · 点击展开侧栏" onClick={toggleSidebar}>
            <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
              <rect x="1.5" y="2.5" width="13" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <line x1="5.5" y1="2.5" x2="5.5" y2="13.5" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </button>
        )}
        <button className={`md-status-save md-save-${saveState}`} onClick={() => void doSave()} title={`保存（${MOD}S）`}>
          {(docPath || saveState !== 'saved') && <span className={`md-doc-pill-dot md-dot-${saveState}`} />}
          {{ saved: docPath ? '已保存' : '保存', dirty: '未保存', saving: '保存中', error: '保存失败', conflict: '冲突' }[saveState]}
        </button>
        <span className="md-docname" title={docPath || `按 ${MOD}S 选择保存位置`}><bdi dir="ltr">{docPath || '未命名文档'}</bdi></span>
        <span className="md-stats">{stats.words} 词 · {stats.chars} 字符 · {stats.lines} 行 · 约 {stats.readMinutes} 分钟</span>
        <EditorActions viewRef={viewRef} newDoc={newDoc} openWithPicker={openWithPicker} doSave={doSave} saveAs={saveAs}
          exportRef={exportRef} liveMode={liveMode} typewriter={typewriter} toggleTypewriter={toggleTypewriter}
          focusMode={focusMode} toggleFocus={toggleFocus} toggleSidebar={toggleSidebar} themeList={themeList}
          activeTheme={activeTheme} onTheme={id => applyThemeById(id, darkMode)} openSettings={openSettings} />
      </footer>
    </main>
  )
}

/* ---------------- Quick 速记 ---------------- */

function QuickScratch({ kit, draftRef, actionRef, syncRef, onSave, viewRef, snapshotRef, optionsFor, typewriter, onOpenSettings }) {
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
        api()?.setDirty?.(text.trim().length > 0)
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
    api()?.setDirty?.(draftRef.current.trim().length > 0)
    return () => {
      if (actionRef.current === handleAction) actionRef.current = null
      if (syncRef.current === syncDraft) syncRef.current = null
    }
  }, [kit, draftRef, actionRef, syncRef, onSave])

  return (
    <main className="md-app md-quick md-scope">
      <div ref={hostRef} className="md-editor-host" />
      <footer className="md-quick-status">
        <span>速记 · Esc 收起</span>
        <span className="md-grow" />
        <span>{saved ? '已同步' : '草稿…'}</span>
        <button type="button" className="pk-iconbtn pk-iconbtn--sm" onClick={onOpenSettings} aria-label="设置" title="设置"
          dangerouslySetInnerHTML={{ __html: pkIcon('settings') }} />
      </footer>
    </main>
  )
}

function acceptsEditorInput(view, target) {
  return !!view?.contentDOM.contains(target) && !target.closest?.('input, textarea, select, button, .md-table-cell-editor')
}

function api() { return (window).enest || (window).zapi }
