/**
 * App — AI 生图主组件：视图路由（chat/library）+ 会话状态 + 生成编排 + lightbox + 设置弹窗。
 * 会话 KV：索引 image-gen.sessions.v1 + 分键 image-gen.session.<id>；防抖 600ms 写入。
 * Quick 模式：隐藏会话栏/预览库/设置齿轮，单会话直进，↗ 主窗口打开。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { startActivity } from '@enest/plugin-kit/activity'
import { SessionRail } from './SessionRail.jsx'
import { ChatView } from './ChatView.jsx'
import { LibraryView } from './LibraryView.jsx'
import { InspirationView } from './InspirationView.jsx'
import { Lightbox } from './Lightbox.jsx'
import { SettingsDialog, loadTemplates, loadSaveDir } from './SettingsDialog.jsx'
import {
  GalleryIcon, LightbulbIcon, MenuIcon, MessageIcon, SettingsIcon
} from '../ui/icons.jsx'
import { loadProviders, getDefaultProvider } from '../js/providers.mjs'
import { persistAttachment } from '../js/attachments.mjs'
import { operationLabel, resolveOperation } from '../js/operation.mjs'
import { loadLlm, optimizePrompt, isLlmConfigured } from '../js/promptOptimizer.mjs'
import { renderPrompt, recipeFromRecord, loadMine, addMine, removeMine } from '../js/recipes.mjs'
import { runGeneration, loadSessionIndex, loadSession, persistSession, deleteSession } from '../js/agent.mjs'
import { loadRecords, removeRecord, removeRecordByAsset, deleteAsset, getAsset, assetPreviewUrl } from '../js/assets.mjs'
import { saveAssetToDirectory } from '../js/backendBridge.mjs'
import { DEFAULT_GIF_OPTIONS, getGifOptions, supportsGifOutput } from '../js/gifOutput.mjs'

/** 协议类型 → 徽标文字：替代原先三种颜色的圆点，避免与强调色打架 */
const KIND_TAG = { images: 'IMG', chat: 'CHAT', responses: 'RESP' }

const DEFAULT_OUTPUT_OPTIONS = { ...DEFAULT_GIF_OPTIONS, outputFormat: 'image' }
const isGifAsset = asset => asset?.mime === 'image/gif' || /^data:image\/gif[;,]/i.test(asset?.dataUrl ?? '')

const uid = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** 会话栏展开状态（true = 收起）。默认收起的规则见 App 里的 railCollapsed。 */
const RAIL_PREF_KEY = 'image-gen.railCollapsed.v1'

export function App() {
  const kitRef = useRef(null)
  const api = window.enest || window.zapi

  const [ready, setReady] = useState(false)
  const [quickMode, setQuickMode] = useState(() => (api?.getLaunchMode?.() || new URLSearchParams(location.search).get('mode')) === 'quick')
  /* 会话栏默认收起：一进页面先把正文放到最大，需要时点左上角按钮展开。
     用户手动切换过就记住这次选择（存插件 KV），下次进来保持。
     窗口宽度不再自动改这个状态——之前的「窄窗自动收、宽屏自动展」会覆盖用户的选择。 */
  const [railCollapsed, setRailCollapsed] = useState(true)
  const toggleRail = useCallback(() => {
    setRailCollapsed(prev => {
      const next = !prev
      try { void api?.storage?.set?.(RAIL_PREF_KEY, next) } catch { /* 旧宿主无 storage，忽略 */ }
      return next
    })
  }, [])
  /* 窄窗下面板是抽屉，选完会话要顺手收起；宽屏保持展开，用户接着还能看到列表。 */
  const collapseRailIfDrawer = useCallback(() => {
    if (window.matchMedia?.('(max-width: 760px)').matches) setRailCollapsed(true)
  }, [])
  const [view, setView] = useState('chat')

  const [sessions, setSessions] = useState([])
  const [activeId, setActiveId] = useState('')
  const [messages, setMessages] = useState([])
  const [running, setRunning] = useState(false)

  const [providers, setProviders] = useState([])
  const [templates, setTemplates] = useState([])
  const [saveDir, setSaveDir] = useState(null)
  const [prefs, setPrefs] = useState(null)
  /* 「优化提示词」用的语言模型（地址/模型/secretRef/target），存插件 KV，密钥只在保险库 */
  const [llm, setLlm] = useState(null)
  const [optimizing, setOptimizing] = useState(false)
  /* 「我的配方」：预览库「存为配方」攒下来的，灵感页「我的」里列出 */
  const [mine, setMine] = useState([])

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState('providers')
  /* 小窗点设置时记下目标分区；等 openInShell 把模式切成 shell 后再开框。
     直接在小窗里 setSettingsOpen(true) 会让四栏设置挤进 Quick 视图（宽度只有窗前宽）。 */
  const [pendingSettings, setPendingSettings] = useState(null)

  const [input, setInput] = useState('')
  const [attachments, setAttachments] = useState([])
  const [size, setSize] = useState('auto')
  const [nCount, setNCount] = useState(1)
  const [outputOptions, setOutputOptions] = useState(DEFAULT_OUTPUT_OPTIONS)
  const [lightbox, setLightbox] = useState(null)   // { items, index }
  const [records, setRecords] = useState([])
  const [dragOver, setDragOver] = useState(false)

  /* refs（回调与防抖读写最新值） */
  const messagesRef = useRef(messages); messagesRef.current = messages
  const activeIdRef = useRef(activeId); activeIdRef.current = activeId
  const sessionsRef = useRef(sessions); sessionsRef.current = sessions
  const providersRef = useRef(providers); providersRef.current = providers
  const saveDirRef = useRef(saveDir); saveDirRef.current = saveDir
  const runningRef = useRef(running); runningRef.current = running
  const abortRef = useRef(null)
  const persistTimer = useRef(0)
  /* 需要「把光标放回输入框」时设置，Composer 监听它来聚焦（可附带选区） */
  const [focusRequest, setFocusRequest] = useState(null)

  const toast = useCallback((message, kind = 'info') => {
    kitRef.current?.toast(message, kind)
  }, [])

  /* —— 初始化 —— */
  useEffect(() => {
    const kit = PluginKit.create({
      title: 'AI 生图',
      quickPlaceholder: '描述要生成的画面 · Enter 发送',
      height: 560,
      prefs: true,
      defaults: { defaultSize: 'auto', defaultN: 1, defaultQuality: 'auto' },
      onQuery: value => { setInput(String(value ?? '')) },
      onAction: action => { if (action === 'submit') stateRef.current.send?.() }
    })
    kitRef.current = kit
    let alive = true
    void (async () => {
      try {
        await kit.ready
        if (!alive) return
        setPrefs({ ...kit.settings })
        const [prov, tpl, dir, index, lm, mn] = await Promise.all([loadProviders(), loadTemplates(), loadSaveDir(), loadSessionIndex(), loadLlm(), loadMine()])
        if (!alive) return
        // 会话栏：默认收起，用户手动切换过就用存下来的那次选择
        try {
          const savedRail = await api?.storage?.get?.(RAIL_PREF_KEY)
          if (alive && typeof savedRail === 'boolean') setRailCollapsed(savedRail)
        } catch { /* 首次或旧宿主，保持默认收起 */ }
        setProviders(prov)
        setTemplates(tpl)
        setSaveDir(dir)
        setLlm(lm)
        setMine(mn)
        setSize(kit.settings.defaultSize ?? 'auto')
        setNCount(Math.min(4, Math.max(1, Number(kit.settings.defaultN) || 1)))
        setSessions(index)
        // Quick 单会话直进：不回放历史列表，主窗口模式恢复最近会话
        if (kit.mode !== 'quick' && index.length) {
          const first = index[0]
          setActiveId(first.id)
          setMessages(await loadSession(first.id))
        }
        setReady(true)
      } catch (err) {
        toast(err instanceof Error ? err.message : String(err), 'error')
        setReady(true)
      }
    })()
    kit.onMode(next => setQuickMode(next === 'quick'))
    return () => { alive = false }
  }, [toast])

  /* 小窗点设置 → 请求迁到主窗；模式切到 shell 后补开设置框。
     放在独立 effect 里盯两个值：迁移由宿主异步完成，模式变化是唯一可靠的完成信号。 */
  useEffect(() => {
    if (quickMode || pendingSettings === null) return
    setPendingSettings(null)
    setSettingsOpen(true)
  }, [quickMode, pendingSettings])

  /* —— Quick onEnter：带入文本/图片 —— */
  useEffect(() => {
    api?.onEnter?.(event => {
      const text = typeof event?.payload === 'string' ? event.payload : event?.payload?.type === 'text' ? event.payload.text : ''
      if (text) setInput(text)
      const images = event?.input?.images ?? []
      if (images.length) {
        setAttachments(prev => [...prev, ...images.slice(0, Math.max(0, 4 - prev.length)).map((img, i) => ({
          id: uid() + i, dataUrl: img.dataUrl, name: '粘贴图片'
        }))])
      }
    })
  }, [])

  /* —— 会话持久化（防抖 600ms）—— */
  const schedulePersist = useCallback(() => {
    clearTimeout(persistTimer.current)
    persistTimer.current = setTimeout(() => {
      const id = activeIdRef.current
      if (!id) return
      void persistSession({ id, messages: messagesRef.current }).catch(() => {})
    }, 600)
  }, [])

  useEffect(() => {
    if (!ready) return
    schedulePersist()
  }, [messages, ready, schedulePersist])

  /* —— 会话操作 —— */
  /* 标题 = 首条提示词截 24 字，与 agent.mjs 的 persistSession 同一规则。
     建会话那一刻就用上：persistSession 只写 KV 不通知界面，否则列表里会一直挂着「新会话」，
     要等下次打开才变。 */
  const ensureSession = useCallback((firstPrompt = '') => {
    if (activeIdRef.current) return activeIdRef.current
    const id = uid()
    setActiveId(id)
    activeIdRef.current = id
    const title = firstPrompt.replace(/\s+/g, ' ').trim().slice(0, 24) || '新会话'
    setSessions(prev => [{ id, title, updatedAt: Date.now() }, ...prev])
    return id
  }, [])

  const newSession = useCallback(() => {
    if (runningRef.current) { toast('生成中，请先停止'); return }
    clearTimeout(persistTimer.current)
    const id = uid()
    setActiveId(id)
    activeIdRef.current = id
    setMessages([])
    setSessions(prev => [{ id, title: '新会话', updatedAt: Date.now() }, ...prev])
    setInput(''); setAttachments([])
    setOutputOptions(DEFAULT_OUTPUT_OPTIONS)
  }, [toast])

  const selectSession = useCallback(async id => {
    if (id === activeIdRef.current || runningRef.current) return
    clearTimeout(persistTimer.current)
    void persistSession({ id: activeIdRef.current, messages: messagesRef.current }).catch(() => {})
    setActiveId(id)
    activeIdRef.current = id
    setMessages(await loadSession(id))
  }, [])

  const removeSession = useCallback(async id => {
    clearTimeout(persistTimer.current)
    await deleteSession(id)
    const next = sessionsRef.current.filter(s => s.id !== id)
    setSessions(next)
    // 删的是当前会话：切到下一个并加载它的消息，与 selectSession 同一顺序
    // （先切 id、再一次 setMessages 加载结果）。原先这里只 setMessages([]) 而不加载，
    // 随后防抖持久化会用空数组覆盖下一个会话的分键——它的全部消息就没了。
    if (id === activeIdRef.current) {
      const target = next[0]?.id ?? ''
      setActiveId(target)
      activeIdRef.current = target
      setMessages(target ? await loadSession(target) : [])
    }
  }, [])

  const renameSession = useCallback((id, title) => {
    const name = String(title ?? '').trim().slice(0, 40)
    if (!name) return
    // renamed 标记：用户起的名字不再被「首条提示词」规则覆盖（界面推导与 persistSession 都认它）
    setSessions(prev => prev.map(s => (s.id === id ? { ...s, title: name, renamed: true } : s)))
    void (async () => {
      // 重命名直接改索引标题（分键不动）
      try {
        const storage = (window.enest || window.zapi).storage
        const index = await loadSessionIndex()
        await storage.set('image-gen.sessions.v1', index.map(s => (s.id === id ? { ...s, title: name, renamed: true } : s)))
      } catch { /* 下次写入会重新同步 */ }
    })()
  }, [])

  /* 会话列表标题：没手动改过名的，以「当前消息的首条提示词」为准推导，而不是只信索引里存的那份。
     索引标题由 persistSession 写进 KV，但它不通知界面；而「先新建会话、再发首条消息」这条路径上
     ensureSession 看到已有 activeId 会直接返回、不更新标题——列表就会一直挂着「新会话」。 */
  const sessionTitleOf = useCallback((session) => {
    if (session.id !== activeId || session.renamed) return session.title
    const first = messages.find(m => m.role === 'user' && m.prompt)?.prompt
    return first ? first.replace(/\s+/g, ' ').trim().slice(0, 24) : session.title
  }, [activeId, messages])

  /* —— 发送 / 停止 —— */
  const stopRun = useCallback(() => {
    abortRef.current?.abort()
  }, [])

  useEffect(() => () => { abortRef.current?.abort() }, [])

  const send = useCallback(async ({ overridePrompt, overrideAttachments, overrideOptions } = {}) => {
    const prompt = (overridePrompt ?? input).trim()
    const atts = overrideAttachments ?? attachments
    if (!prompt && !atts.length) return
    if (runningRef.current) { toast('正在生成中'); return }
    const provider = getDefaultProvider(providersRef.current)
    if (!provider) {
      setSettingsOpen(true)
      setSettingsSection('providers')
      toast('还没有可用渠道，先添加一个')
      return
    }
    const options = overrideOptions ?? { ...outputOptions, size, quality: prefs?.defaultQuality ?? 'auto', n: nCount }
    // 带参考图但当前模型不支持编辑：先拦住并说明原因，不要发出去再报 404/400。
    const operation = resolveOperation(provider, atts)
    if (operation.mode === 'edit' && !operation.canEdit) {
      toast(operation.reason || '当前渠道不支持参考图编辑', 'error')
      return
    }
    let requestOptions
    try {
      const gifOptions = getGifOptions(provider, options)
      if (gifOptions && atts.some(att => isGifAsset(att))) {
        throw new Error('生成 GIF 动图只接受静态 PNG、JPEG 或 WebP 参考图，请移除 GIF 附件')
      }
      requestOptions = { size: options.size, quality: options.quality, n: options.n, outputFormat: 'image', ...gifOptions }
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error')
      return
    }
    const sessionId = ensureSession(prompt)
    const userMsg = { id: uid(), role: 'user', prompt, requestOptions, attachments: atts.map(a => ({ assetId: a.dataUrl, name: a.name })) }
    const assistantId = uid()
    const assistantMsg = { id: assistantId, role: 'assistant', status: 'running', receivedBytes: 0, requestOptions }
    setMessages(prev => [...prev, userMsg, assistantMsg])
    if (!overrideOptions) { setInput(''); setAttachments([]) }

    const controller = new AbortController()
    // 生成接口没有总字节数。只显示请求的张数，避免推测百分比或上传提示词。
    const activity = startActivity('图片生成')
    activity.update(null, requestOptions.n)
    controller.signal.addEventListener('abort', () => activity.end(), { once: true })
    abortRef.current = controller
    runningRef.current = true
    setRunning(true)
    const patch = (patchObj) => setMessages(prev => prev.map(m => (m.id === assistantId ? { ...m, ...patchObj } : m)))
    try {
      const result = await runGeneration({
        provider, prompt, sessionId,
        attachments: atts.map(a => ({ dataUrl: a.dataUrl, name: a.name })),
        ...requestOptions,
        saveDir: saveDirRef.current,
        signal: controller.signal,
        onProgress: bytes => setMessages(prev => prev.map(m => (m.id === assistantId ? { ...m, receivedBytes: (m.receivedBytes ?? 0) + bytes } : m)))
      })
      activity.end('success')
      patch({
        status: 'ok',
        images: result.images,
        revised: result.revised,
        meta: { provider: provider.name, model: result.model, apiKind: result.apiKind, size: result.size, n: result.n, ms: result.ms, usage: result.usage },
        error: null
      })
      void loadRecords().then(setRecords)
    } catch (err) {
      if (err?.name === 'AbortError') {
        patch({ status: 'cancelled', error: null })
      } else {
        activity.end('error')
        patch({ status: 'error', error: err instanceof Error ? err.message : String(err) })
      }
    } finally {
      activity.end()
      abortRef.current = null
      runningRef.current = false
      setRunning(false)
    }
  }, [input, attachments, outputOptions, nCount, size, prefs, ensureSession, toast])

  /* —— 重试（同参数重跑出新消息）—— */
  const retryAt = useCallback(async (index) => {
    const list = messagesRef.current
    // 找该 AI 消息之前最近的用户消息
    let userMsg = null
    for (let i = index - 1; i >= 0; i -= 1) {
      if (list[i]?.role === 'user') { userMsg = list[i]; break }
    }
    if (!userMsg) return
    const resultMeta = list[index]?.meta
    const overrideOptions = userMsg.requestOptions ?? {
      outputFormat: 'image', size: resultMeta?.size ?? 'auto', quality: resultMeta?.quality ?? 'auto', n: resultMeta?.n ?? 1
    }
    // 附件 assetId 是 data: 前缀（会话内快照），直接复用
    await send({
      overridePrompt: userMsg.prompt,
      overrideAttachments: (userMsg.attachments ?? []).map(a => ({ id: uid(), dataUrl: a.assetId, name: a.name })),
      overrideOptions
    })
  }, [send])

  /* —— 图片操作 —— */
  const buildLightboxItems = useCallback(async (items) => {
    // items: [{assetId|url, prompt}] → 解析 url（blob 缓存）
    const resolved = []
    for (const item of items) {
      const url = item.url ?? await assetPreviewUrl(item.assetId)
      if (url) resolved.push({ ...item, url })
    }
    return resolved
  }, [])

  const openLightbox = useCallback(async (assetId, url, prompt = '') => {
    const items = await buildLightboxItems([{ assetId, url, prompt }])
    if (items.length) setLightbox({ items, index: 0 })
  }, [buildLightboxItems])

  const openLightboxAt = useCallback(async (assetId, prompt = '') => {
    // 以当前会话消息流为时间线（最近用户提示词兜底展示）
    let lastPrompt = prompt
    const timeline = []
    for (const m of messagesRef.current) {
      if (m.role === 'user' && m.prompt) lastPrompt = m.prompt
      if (m.role !== 'assistant' || m.status !== 'ok') continue
      for (const img of m.images ?? []) timeline.push({ ...img, prompt: lastPrompt })
    }
    if (!timeline.length) { await openLightbox(assetId, undefined, prompt); return }
    const items = await buildLightboxItems(timeline)
    const index = Math.max(0, items.findIndex(i => i.assetId === assetId))
    setLightbox({ items, index })
  }, [buildLightboxItems, openLightbox])

  /** 下载：优先自定义目录句柄，失败/无句柄走宿主原生保存框 */
  const downloadAsset = useCallback(async (assetId) => {
    try {
      const asset = await getAsset(assetId)
      if (!asset) { toast('图片不存在或已删除', 'error'); return }
      const ext = (asset.mime?.split('/')?.[1] ?? 'png').replace('jpeg', 'jpg')
      const name = `image-gen-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}.${ext}`
      if (saveDirRef.current?.handleId) {
        try {
          await saveAssetToDirectory({ handleId: saveDirRef.current.handleId, name, dataUrl: asset.dataUrl })
          toast('已保存到目录', 'success')
          return
        } catch {
          toast('保存目录已失效，请重新选择', 'error')
        }
      }
      const res = await api.shell.saveFile({ defaultName: name, dataUrl: asset.dataUrl })
      if (res?.ok) toast('已保存', 'success')
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error')
    }
  }, [api, toast])

  const deleteImageAsset = useCallback(async (assetId) => {
    try {
      await deleteAsset(assetId)
      // 预览库记录也要落库删除：原先只 setRecords 过滤了内存状态，KV 里的记录还在，
      // 下次打开预览库就是一张指向已删资产的破图
      await removeRecordByAsset(assetId)
      setMessages(prev => prev.map(m => {
        if (m.role !== 'assistant' || !Array.isArray(m.images)) return m
        const images = m.images.filter(img => img.assetId !== assetId)
        if (images.length === m.images.length) return m
        return { ...m, images, status: images.length ? m.status : 'error', error: images.length ? m.error : '图片已删除' }
      }))
      setRecords(prev => prev.filter(r => r.assetId !== assetId))
      toast('已删除', 'success')
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error')
    }
    }, [toast])

  /** 以此图继续：首图转 Composer 附件，占位切换 */
    const continueWithImage = useCallback(async (assetId) => {
    try {
      const asset = await getAsset(assetId)
      if (!asset) { toast('图片不存在或已删除', 'error'); return }
      if (isGifAsset(asset)) { toast('暂不支持继续编辑 GIF 动图，请下载保留原图'); return }
      setAttachments([{ id: uid(), dataUrl: asset.dataUrl, name: '以此图继续' }])
      setView('chat')
      document.querySelector('.ig-composer-textarea')?.focus()
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error')
    }
  }, [toast])

  const copyPrompt = useCallback(async (text) => {
    if (!text) return
    try { await kitRef.current?.copy(text); toast('已复制', 'success') } catch { /* 忽略 */ }
  }, [toast])

  /** 复制图片到剪贴板：走浏览器自带的异步剪贴板（canvas → image/png），不需要宿主剪贴板权限。
   *  资产图用 getAsset 取字节；用户自己附的图是 data: 地址，直接 fetch 成 blob。 */
  const copyImage = useCallback(async (assetIdOrUrl) => {
    try {
      const attachment = typeof assetIdOrUrl === 'string' && assetIdOrUrl.startsWith('data:')
      const asset = attachment ? { dataUrl: assetIdOrUrl } : await getAsset(assetIdOrUrl)
      if (!asset) { toast('图片不存在或已删除', 'error'); return }
      if (isGifAsset(asset)) { toast('剪贴板无法保留 GIF 动图，请下载原文件'); return }
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        toast('当前环境不支持复制图片，请改用下载', 'error'); return
      }
      const blob = await (await fetch(asset.dataUrl)).blob()
      // 统一转成 PNG：部分来源是 JPEG/WebP，剪贴板只保证接受 PNG
      const bitmap = await createImageBitmap(blob)
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width; canvas.height = bitmap.height
      canvas.getContext('2d').drawImage(bitmap, 0, 0)
      bitmap.close()
      const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      toast('图片已复制', 'success')
    } catch (err) {
      toast(`复制图片失败：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }, [toast])

  /* 图片动作分发。必须定义在 downloadAsset / copyImage / deleteImageAsset / continueWithImage 之后：
     useCallback 的依赖数组在定义那一行立即读取这些变量，写在它们前面会触发暂时性死区、整页白屏。 */
  const imageAction = useCallback((action, assetId) => {
    if (action === 'download') void downloadAsset(assetId)
    else if (action === 'copy') void copyImage(assetId)
    else if (action === 'delete') void deleteImageAsset(assetId)
    else if (action === 'continue') void continueWithImage(assetId)
  }, [downloadAsset, copyImage, deleteImageAsset, continueWithImage])

  const downloadAll = useCallback((message) => {
    for (const img of message?.images ?? []) void downloadAsset(img.assetId)
  }, [downloadAsset])

  /* —— 预览库 —— */
  const refreshRecords = useCallback(async () => setRecords(await loadRecords()), [])
  useEffect(() => { if (ready && view === 'library') void refreshRecords() }, [ready, view, refreshRecords])

  const recordAction = useCallback((action, record) => {
    if (action === 'download') void downloadAsset(record.assetId)
    else if (action === 'continue') void continueWithImage(record.assetId)
    else if (action === 'saveRecipe') {
      void (async () => {
        try {
          await addMine(recipeFromRecord(record))
          setMine(await loadMine())
          toast('已存为配方，在「灵感 → 我的」里可以找到', 'success')
        } catch (err) {
          toast(err instanceof Error ? err.message : String(err), 'error')
        }
      })()
    }
    else if (action === 'delete') {
      void (async () => {
        await deleteAsset(record.assetId)
        await removeRecord(record.id)
        setRecords(prev => prev.filter(r => r.id !== record.id))
        toast('已删除', 'success')
      })()
    }
  }, [downloadAsset, continueWithImage, toast])

  /* —— 文件选择 / 拖入 —— */
  const pickFiles = useCallback(async () => {
    try {
      const handles = await api.localFiles.pick({ kind: 'file', multiple: true, access: 'read',
        filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }] })
      const list = Array.isArray(handles) ? handles : (handles ? [handles] : [])
      const next = []
      let unreadable = 0
      for (const handle of list.slice(0, 4)) {
        const dataUrl = await api.localFiles.read({ handleId: handle.id, encoding: 'dataUrl' })
        // 读不到内容（空串/非 data:）的不能当附件加进去：否则缩略图是灰块，发送时才在解析阶段报错，
        // 用户只看到「生成失败」却不知道是哪张图没读出来
        if (typeof dataUrl !== 'string' || !/^data:image\//.test(dataUrl)) { unreadable += 1; continue }
        // 与粘贴走同一条持久化：文件选择进来的参考图也存进插件资源，删得掉、重开还在
        try {
          next.push(await persistAttachment({ dataUrl, name: handle.name }))
        } catch (error) {
          unreadable += 1
          toast(error?.message || '保存参考图失败', 'error')
        }
      }
      if (unreadable) toast(`${unreadable} 张图片读取失败，已跳过`, 'error')
      if (next.length) setAttachments(prev => {
        const room = 4 - prev.length
        if (next.length > room) toast(`最多 4 张附件，已忽略 ${next.length - room} 张`)
        return [...prev, ...next.slice(0, room)]
      })
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error')
    }
  }, [api, toast])

  /* 整窗拖入（遮罩在 App 根监听） */
  useEffect(() => {
    const onDragOver = (event) => {
      if (!event.dataTransfer?.types?.includes('Files')) return
      event.preventDefault()
      setDragOver(true)
    }
    const onDragLeave = (event) => {
      if (event.relatedTarget) return
      setDragOver(false)
    }
    const onDrop = async (event) => {
      if (!event.dataTransfer?.types?.includes('Files')) return
      event.preventDefault()
      setDragOver(false)
      const files = [...event.dataTransfer.files].filter(f => f.type.startsWith('image/')).slice(0, 4)
      if (!files.length) return
      const next = []
      for (const file of files) {
        next.push({ id: uid(), dataUrl: await new Promise(resolve => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result))
          reader.readAsDataURL(file)
        }), name: file.name })
      }
      setAttachments(prev => {
        const room = 4 - prev.length
        if (next.length > room) toast(`最多 4 张附件，已忽略 ${next.length - room} 张`)
        return [...prev, ...next.slice(0, room)]
      })
    }
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [toast])

  /* —— 回填（用户消息重新编辑 / ⭐模板跳设置）—— */
  const recallMessage = useCallback((message) => {
    setInput(message.prompt ?? '')
    setAttachments((message.attachments ?? []).map(a => ({ id: uid(), dataUrl: a.assetId, name: a.name })))
    const options = message.requestOptions
    setOutputOptions(options?.outputFormat === 'gif' ? {
      outputFormat: 'gif', frameCount: options.frameCount, frameDurationMs: options.frameDurationMs
    } : DEFAULT_OUTPUT_OPTIONS)
    if (options?.size) setSize(options.size)
    if (options?.n) setNCount(options.n)
    document.querySelector('.ig-composer-textarea')?.focus()
  }, [])

  /* 设置只在桌面打开：小窗撑不起四栏设置（渠道/优化/保存位置/模板/参数），
     硬塞进去会占满整个小窗。这里先把分区记好，再请求把插件迁到主窗；
     迁移完成、模式切到 shell 后再弹设置框（见下面 effect），
     同一个实例搬过去，输入内容与会话都不丢。 */
  const openSettingsAt = useCallback((section) => {
    setSettingsSection(section)
    if (quickMode) {
      setPendingSettings(section)
      if (api?.ui?.openInShell) api.ui.openInShell()
      else setSettingsOpen(true)   // 没有迁移接口的老壳：退化成都小窗里打开，总比点了没反应好
      return
    }
    setSettingsOpen(true)
  }, [quickMode])

  /* 带入配方时保留附件；动图从自动尺寸起步，避免沿用静态图的大尺寸。 */
  const useRecipe = useCallback((item, { values = {}, extra = '' } = {}) => {
    const recipe = item?.recipe
    if (!recipe) return
    setInput(renderPrompt(recipe, values, extra))
    if (recipe.params?.frames) {
      setOutputOptions({
        ...DEFAULT_GIF_OPTIONS,
        frameCount: recipe.params.frames,
        frameDurationMs: recipe.params.frameDurationMs ?? recipe.params.frameMs ?? DEFAULT_GIF_OPTIONS.frameDurationMs
      })
      setSize('auto')
    } else {
      setOutputOptions(DEFAULT_OUTPUT_OPTIONS)
      if (recipe.params?.size) setSize(recipe.params.size)
    }
    setView('chat')
    setFocusRequest({ token: Date.now() })
  }, [])

  const currentProvider = getDefaultProvider(providers) ?? providers[0] ?? null
  const providerStatus = (
    <span className="ig-provider-status" title={currentProvider ? `${currentProvider.name}（${currentProvider.apiKind}）· ${currentProvider.model}` : '未配置渠道'}>
      {currentProvider && KIND_TAG[currentProvider.apiKind] && <span className="ig-kind-tag">{KIND_TAG[currentProvider.apiKind]}</span>}
      <span className="ig-chip-label">{currentProvider?.name ?? '未配置渠道'}</span>
      {currentProvider?.model && <span className="ig-chip-model">{currentProvider.model}</span>}
    </span>
  )
  /* 渠道与操作条统一放在输入卡顶部（Quick 与桌面同一个位置）：
     以前 Quick 用浮层飘在卡片外面、桌面塞在顶栏左侧，两处都要跨半个窗口去找。
     现在两者都贴在输入框上方，视线落点固定在写提示词的地方。
     桌面顶栏已有齿轮入口；Quick 这里只留齿轮，点了直接跳到主窗再开设置——
     小窗撑不起四栏设置页（渠道/模板/参数/保存位置），也没有必要在里面硬挤。
     「在主窗口打开」的独立箭头已去掉：设置本身就是唯一的迁移入口。 */
  const composerTools = (
    <div className="ig-composer-tools" role="group" aria-label="生成渠道与设置">
      {providerStatus}
      {quickMode && (
        <button type="button" className="ig-icon-btn pk-iconbtn pk-iconbtn--sm" title={currentProvider ? '在主窗口设置' : '配置渠道'}
          aria-label={currentProvider ? '在主窗口打开设置' : '配置渠道'}
          onClick={() => openSettingsAt('providers')}>
          <SettingsIcon size={14} />
        </button>
      )}
    </div>
  )
  const topbar = !quickMode && (
    <header className="ig-topbar">
      <button type="button" className="ig-icon-btn pk-iconbtn" title={railCollapsed ? '展开会话列表' : '收起会话列表'}
        aria-label={railCollapsed ? '展开会话列表' : '收起会话列表'} data-on={railCollapsed ? '' : undefined}
        aria-expanded={!railCollapsed} aria-controls="ig-session-rail"
        onClick={toggleRail}>
        <MenuIcon size={16} />
      </button>
      <span className="ig-topbar-spacer" />
      <span className="ig-view-switch" role="group" aria-label="视图">
        <button type="button" className="ig-icon-btn pk-iconbtn" data-on={view === 'chat' ? '' : undefined}
          title="会话" aria-label="会话" aria-pressed={view === 'chat'} onClick={() => setView('chat')}>
          <MessageIcon size={16} />
        </button>
        <button type="button" className="ig-icon-btn pk-iconbtn" data-on={view === 'inspiration' ? '' : undefined}
          title="灵感" aria-label="灵感" aria-pressed={view === 'inspiration'} onClick={() => setView('inspiration')}>
          <LightbulbIcon size={16} />
        </button>
        <button type="button" className="ig-icon-btn pk-iconbtn" data-on={view === 'library' ? '' : undefined}
          title="预览库" aria-label="预览库" aria-pressed={view === 'library'} onClick={() => setView('library')}>
          <GalleryIcon size={16} />
        </button>
      </span>
      <span className="ig-topbar-divider" aria-hidden="true" />
      <button type="button" className="ig-icon-btn pk-iconbtn" title="设置" aria-label="打开设置"
        onClick={() => setSettingsOpen(true)}>
        <SettingsIcon size={16} />
      </button>
    </header>
  )

  /* —— stateRef（命令式桥）—— */
  const stateRef = useRef({})
  stateRef.current = { send }

  /* 输入框 ↑ 回溯的历史：当前会话已发送的提示词（按时间正序，最多 40 条）。
     从消息流推导而不是在 Composer 里攒：Composer 重挂载后本地缓存会丢。 */
  const historyPrompts = useMemo(
    () => messages.filter(m => m.role === 'user' && m.prompt).map(m => m.prompt).slice(-40),
    [messages]
  )

  /* 参考图模式说明：按渠道协议 + 模型名判断能不能带参考图编辑。
     有附件时给出「会怎么处理」，没有附件时说明当前模型的编辑能力。 */
  const operation = resolveOperation(currentProvider, attachments)
  const modeHint = operation.mode === 'generate'
    ? (operation.canEdit ? '添加参考图后会用当前模型的编辑能力' : operation.reason)
    : (operation.canEdit ? '会把参考图一起交给模型改写' : operation.reason)

  const composerProps = {
    value: input, onChange: setInput, onSend: () => void send(), busy: running, onStop: stopRun,
    attachments, onAttachmentsChange: setAttachments,
    modeHint,
    size, onSizeChange: setSize, n: nCount, onNChange: v => setNCount(Math.min(4, Math.max(1, v))),
    outputOptions, onOutputOptionsChange: setOutputOptions, gifSupported: supportsGifOutput(currentProvider),
    templates, onOpenTemplateSettings: () => openSettingsAt('templates'),
    onPickFiles: pickFiles, onImageClick: url => setLightbox({ items: [{ url, prompt: '' }], index: 0 }),
    onRecall: recallMessage,
    toast, editMode: attachments.length > 0,
    onOpenSettings: () => openSettingsAt('providers'),
    hasProvider: Boolean(currentProvider),
    contextTools: composerTools,
    historyPrompts,
    onUsePrompt: text => {
      setInput(text)
      setFocusRequest({ token: Date.now() })
    },
    focusRequest
  }

  /* 首屏骨架：本地加载通常极快，给一个同形状的占位而不是一句"正在准备…" */
  if (!ready || !prefs) {
    return (
      <div className="ig-app">
        <div className="ig-stage">
          {!quickMode && <div className="ig-topbar"><span className="ig-skel" style={{ width: 168, height: 30 }} /></div>}
          <div className="ig-stream">
            <div className="ig-stream-inner">
              <span className="ig-skel" style={{ width: '62%', height: 15 }} />
              <span className="ig-skel" style={{ width: '44%', height: 15 }} />
            </div>
          </div>
          <div className="ig-composer">
            <div className="ig-composer-inner">
              <div className="ig-composer-card" style={{ height: 96 }}>
                <span className="ig-skel" style={{ display: 'block', width: 'calc(100% - 28px)', height: 13, margin: '14px' }} />
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="ig-app" data-rail-collapsed={railCollapsed && !quickMode ? '' : undefined}>
      {!quickMode && (
        <>
          <SessionRail
            sessions={sessions.map(s => (s.id === activeId ? { ...s, title: sessionTitleOf(s) } : s))} activeId={activeId}
            onSelect={id => { selectSession(id); collapseRailIfDrawer() }}
            onNew={() => { newSession(); collapseRailIfDrawer() }}
            onDelete={removeSession}
            onRename={renameSession}
          />
          {/* 窄窗抽屉遮罩：点一下即收起（宽屏不显示） */}
          <button type="button" className="ig-rail-scrim" aria-label="收起会话列表"
            tabIndex={-1} onClick={() => setRailCollapsed(true)} />
        </>
      )}
      {view === 'chat' || quickMode ? (
        <ChatView
          messages={messages}
          topbar={topbar}
          running={running}
          onOpenImage={(assetId, url) => void openLightboxAt(assetId)}
          onImageAction={imageAction}
          onRetry={retryAt}
          onContinue={img => void continueWithImage(img.assetId)}
          onDownloadAll={downloadAll}
          onCopyPrompt={copyPrompt}
          composerProps={composerProps}
        />
      ) : view === 'inspiration' ? (
        <InspirationView
          topbar={topbar}
          toast={toast}
          mine={mine}
          onCopyPrompt={copyPrompt}
          /* 带入后回到会话页，用户才能看到输入框里填好的提示词并继续编辑 */
          onUsePrompt={(text, select) => { setInput(text); setView('chat'); setFocusRequest({ token: Date.now(), select }) }}
          onUseRecipe={useRecipe}
          onDeleteMine={item => {
            void (async () => {
              try {
                await removeMine(item.recipe.id)
                setMine(await loadMine())
                toast('已删除配方', 'success')
              } catch (err) {
                toast(err instanceof Error ? err.message : String(err), 'error')
              }
            })()
          }}
        />
      ) : (
        <LibraryView
          records={records}
          topbar={topbar}
          onOpen={(record, url) => setLightbox({ items: [{ ...record, url }], index: 0 })}
          onAction={recordAction}
          onCopy={record => void copyPrompt(record.prompt)}
          onBulkDownload={ids => { for (const r of records.filter(r => ids.includes(r.id))) void downloadAsset(r.assetId) }}
          onBulkDelete={ids => {
            void (async () => {
              for (const r of records.filter(r => ids.includes(r.id))) {
                await deleteAsset(r.assetId)
                await removeRecord(r.id)
              }
              await refreshRecords()
              toast('已删除', 'success')
            })()
          }}
          onGoChat={() => setView('chat')}
        />
      )}

      {/* 设置只在桌面渲染：小窗一旦把四栏设置框打开就会铺满整窗（宽度只有窗前宽）。
          唯一例外是没有 openInShell 的老壳，那里退化回小窗内打开。 */}
      <SettingsDialog
        open={settingsOpen} onOpenChange={setSettingsOpen}
        section={settingsSection} onSectionChange={setSettingsSection}
        providers={providers} onProvidersChanged={async () => setProviders(await loadProviders())}
        llm={llm} onLlmChanged={setLlm} imageModel={currentProvider?.model ?? ''}
        prefs={prefs} onPrefsChanged={async next => {
          setPrefs(next)
          await kitRef.current?.setPref('defaultSize', next.defaultSize)
          await kitRef.current?.setPref('defaultN', next.defaultN)
          await kitRef.current?.setPref('defaultQuality', next.defaultQuality)
          setSize(next.defaultSize)
          setNCount(Math.min(4, Math.max(1, Number(next.defaultN) || 1)))
        }}
        saveDir={saveDir} onSaveDirChanged={setSaveDir}
        templates={templates} onTemplatesChanged={setTemplates}
        toast={toast}
      />

      {lightbox && (
        <Lightbox
          items={lightbox.items} index={lightbox.index}
          onIndexChange={index => setLightbox(prev => ({ ...prev, index }))}
          onClose={() => setLightbox(null)}
          onContinue={item => {
            if (!item.assetId) return
            setLightbox(null)
            void continueWithImage(item.assetId)
          }}
          onCopyImage={item => void copyImage(item.assetId || item.url)}
          onDownload={item => item.assetId ? void downloadAsset(item.assetId) : toast('该图片无法直接下载（本地附件）', 'error')}
          onDelete={item => {
            if (!item.assetId) { setLightbox(null); return }
            void deleteImageAsset(item.assetId)
            const rest = lightbox.items.filter(i => i.assetId !== item.assetId)
            if (!rest.length) setLightbox(null)
            else setLightbox(prev => ({ items: rest, index: Math.min(prev.index, rest.length - 1) }))
          }}
          onCopyPrompt={item => void copyPrompt(item.prompt)}
        />
      )}

      {dragOver && (
        <div className="ig-drop-mask" aria-label="拖入图片">
          <div className="ig-drop-box">松开添加图片</div>
        </div>
      )}
    </div>
  )
}
