/**
 * App — AI 生图主组件：视图路由（会话、灵感、预览库）+ 会话状态 + 生成编排 + lightbox + 设置弹窗。
 * 会话 KV：索引 image-gen.sessions.v1 + 分键 image-gen.session.<id>；防抖 600ms 写入。
 * Quick 模式：隐藏会话栏/预览库/设置齿轮，单会话直进，↗ 主窗口打开。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { startActivity } from '@enest/plugin-kit/activity'
import { StudioNav, SessionRail } from './SessionRail.jsx'
import { ChatView } from './ChatView.jsx'
import { LibraryView } from './LibraryView.jsx'
import { InspirationView } from './InspirationView.jsx'
import { Lightbox } from './Lightbox.jsx'
import { SettingsDialog, loadTemplates, loadSaveDir } from './SettingsDialog.jsx'
import { loadProviders, getDefaultProvider } from '../js/providers.mjs'
import { releaseHandles } from '@enest/plugin-kit/file-inputs'
import { addImageFile, prepareAttachment, restoreAttachments } from '../js/attachments.mjs'
import { operationLabel, resolveOperation } from '../js/operation.mjs'
import { loadLlm, optimizePrompt, isLlmConfigured } from '../js/promptOptimizer.mjs'
import { renderPrompt, recipeFromRecord, loadMine, addMine, removeMine } from '../js/recipes.mjs'
import {
  runGeneration, loadSessionIndex, loadSession, persistSession, saveReferenceMessage,
  renameStoredSession, deleteSession, deleteGeneratedImage, withoutImage
} from '../js/agent.mjs'
import { loadRecords, getAsset, assetPreviewUrl } from '../js/assets.mjs'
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
  const messagesRef = useRef(messages)
  const activeIdRef = useRef(activeId)
  const sessionsRef = useRef(sessions); sessionsRef.current = sessions
  const providersRef = useRef(providers); providersRef.current = providers
  const saveDirRef = useRef(saveDir); saveDirRef.current = saveDir
  const runningRef = useRef(running)
  const switchingRef = useRef(false)
  const pendingSession = useRef(null)
  const preparingMessage = useRef(null)
  const abortRef = useRef(null)
  const persistTimer = useRef(0)
  /* 需要「把光标放回输入框」时设置，Composer 监听它来聚焦（可附带选区） */
  const [focusRequest, setFocusRequest] = useState(null)

  const toast = useCallback((message, kind = 'info') => {
    kitRef.current?.toast(message, kind)
  }, [])

  const showError = useCallback(error => {
    toast(error instanceof Error ? error.message : String(error), 'error')
  }, [toast])

  // 只保存已经编辑过的消息。切换会话时，编号和消息必须一起替换。
  const showSession = useCallback((id, list) => {
    activeIdRef.current = id
    messagesRef.current = list
    setActiveId(id)
    setMessages(list)
  }, [])

  const saveCurrent = useCallback(async () => {
    clearTimeout(persistTimer.current)
    const pending = pendingSession.current
    if (!pending) return
    pending.writing ??= persistSession(pending)
    try {
      await pending.writing
      if (pendingSession.current === pending) pendingSession.current = null
    } finally {
      pending.writing = null
    }
  }, [])

  const editMessages = useCallback(change => {
    const list = change(messagesRef.current)
    messagesRef.current = list
    setMessages(list)
    pendingSession.current = { id: activeIdRef.current, messages: list }
    clearTimeout(persistTimer.current)
    persistTimer.current = setTimeout(() => { void saveCurrent().catch(showError) }, 600)
  }, [saveCurrent, showError])

  useEffect(() => {
    const flush = async () => {
      await preparingMessage.current
      await saveCurrent()
    }
    const offClose = api?.onBeforeClose?.(flush)
    const offSuspend = api?.onBeforeSuspend?.(flush)
    return () => {
      offClose?.()
      offSuspend?.()
      clearTimeout(persistTimer.current)
    }
  }, [api, saveCurrent])

  /* —— 初始化 —— */
  useEffect(() => {
    const kit = PluginKit.create({
      title: 'AI 生图',
      quickPlaceholder: '输入画面描述',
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
          const initial = await loadSession(first.id)
          if (!alive) return
          showSession(first.id, initial)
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
    return api?.onEnter?.(event => {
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

  // 发送、切换和删除共用同一份会话，异步读写期间禁止交叉执行。
  const changeSession = useCallback(async operation => {
    if (runningRef.current) { toast('生成中，停止等待后才能切换会话'); return }
    if (switchingRef.current) return
    switchingRef.current = true
    try {
      await saveCurrent()
      await operation()
    } catch (error) {
      showError(error)
    } finally {
      switchingRef.current = false
    }
  }, [saveCurrent, showError, toast])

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

  // 会话加载成功后再切换视图，让挂载后的输入卡接收焦点。
  const goToChat = useCallback(() => {
    setView('chat')
    collapseRailIfDrawer()
    setFocusRequest({ token: Date.now() })
  }, [collapseRailIfDrawer])

  const switchView = next => {
    if (next === 'chat') return goToChat()
    if (runningRef.current) { toast('生成中，停止等待后才能切换视图'); return }
    collapseRailIfDrawer()
    setView(next)
  }

  const newSession = useCallback(() => changeSession(async () => {
    const id = uid()
    await persistSession({ id, messages: [] })
    showSession(id, [])
    setSessions(prev => [{ id, title: '新会话', updatedAt: Date.now() }, ...prev])
    setInput('')
    setAttachments([])
    setOutputOptions(DEFAULT_OUTPUT_OPTIONS)
    goToChat()
  }), [changeSession, showSession, goToChat])

  const selectSession = useCallback(id => changeSession(async () => {
    if (id !== activeIdRef.current) showSession(id, await loadSession(id))
    goToChat()
  }), [changeSession, showSession, goToChat])

  const removeSession = useCallback(id => changeSession(async () => {
    const next = sessionsRef.current.filter(s => s.id !== id)
    const removingCurrent = id === activeIdRef.current
    const target = next[0]?.id ?? ''
    const list = removingCurrent && target ? await loadSession(target) : []
    await deleteSession(id)
    setSessions(next)
    if (removingCurrent) showSession(target, list)
  }), [changeSession, showSession])

  const renameSession = useCallback((id, title) => {
    const name = String(title ?? '').trim().slice(0, 40)
    if (!name) return
    void changeSession(async () => {
      await renameStoredSession(id, name)
      setSessions(prev => prev.map(s => s.id === id ? { ...s, title: name, renamed: true } : s))
    })
  }, [changeSession])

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
    if (switchingRef.current || !ready) return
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
    const controller = new AbortController()
    abortRef.current = controller
    runningRef.current = true
    setRunning(true)
    let userMsg = { id: uid(), role: 'user', prompt, requestOptions, attachments: [] }
    if (atts.length) {
      // 等待上次防抖保存结束，再提交图片和本条消息，防止旧快照覆盖图片引用。
      const prepare = saveCurrent().then(() => saveReferenceMessage(sessionId, messagesRef.current, userMsg, atts))
      preparingMessage.current = prepare
      try {
        userMsg = await prepare
      } catch (error) {
        abortRef.current = null
        runningRef.current = false
        setRunning(false)
        showError(error)
        return
      } finally {
        preparingMessage.current = null
      }
    }
    const assistantId = uid()
    const assistantMsg = { id: assistantId, role: 'assistant', status: 'running', receivedBytes: 0, requestOptions }
    editMessages(prev => [...prev, userMsg, assistantMsg])
    if (!overrideOptions) { setInput(''); setAttachments([]) }

    // 生成接口没有总字节数。只显示请求的张数，避免推测百分比或上传提示词。
    const activity = startActivity('图片生成')
    activity.update(null, requestOptions.n)
    controller.signal.addEventListener('abort', () => activity.end(), { once: true })
    const patch = (patchObj) => editMessages(prev => prev.map(m => (m.id === assistantId ? { ...m, ...patchObj } : m)))
    try {
      controller.signal.throwIfAborted()
      const result = await runGeneration({
        provider, prompt, sessionId,
        attachments: atts.map(a => ({ dataUrl: a.dataUrl, name: a.name })),
        ...requestOptions,
        saveDir: saveDirRef.current,
        signal: controller.signal,
        onProgress: bytes => editMessages(prev => prev.map(m => (m.id === assistantId ? { ...m, receivedBytes: (m.receivedBytes ?? 0) + bytes } : m)))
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
  }, [input, attachments, outputOptions, nCount, size, prefs, ensureSession, toast, ready, editMessages, saveCurrent, showError])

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
    try {
      const overrideAttachments = await restoreAttachments(userMsg)
      if (list !== messagesRef.current) return
      await send({ overridePrompt: userMsg.prompt, overrideAttachments, overrideOptions })
    } catch (error) {
      showError(error)
    }
  }, [send, showError])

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

  const deleteImages = useCallback(items => changeSession(async () => {
    for (const item of items) {
      const { assetId, sessionId } = item
      await deleteGeneratedImage(assetId, sessionId ?? activeIdRef.current)
      const list = withoutImage(messagesRef.current, assetId)
      messagesRef.current = list
      setMessages(list)
      setRecords(prev => prev.filter(record => record.assetId !== assetId))
      setLightbox(prev => {
        if (!prev) return null
        const remaining = prev.items.filter(image => image.assetId !== assetId)
        return remaining.length ? { items: remaining, index: Math.min(prev.index, remaining.length - 1) } : null
      })
    }
    toast('已删除', 'success')
  }), [changeSession, toast])

  /** 以此图继续：首图转 Composer 附件，占位切换 */
  const continueWithImage = useCallback(async (assetId) => {
    try {
      const asset = await getAsset(assetId)
      if (!asset) { toast('图片不存在或已删除', 'error'); return }
      if (isGifAsset(asset)) { toast('暂不支持继续编辑 GIF 动图，请下载保留原图'); return }
      setAttachments([{ id: uid(), dataUrl: asset.dataUrl, name: '以此图继续' }])
      setView('chat')
      setFocusRequest({ token: Date.now() })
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

  /* 图片动作分发。必须定义在 downloadAsset / copyImage / deleteImages / continueWithImage 之后：
     useCallback 的依赖数组在定义那一行立即读取这些变量，写在它们前面会触发暂时性死区、整页白屏。 */
  const imageAction = useCallback((action, assetId) => {
    if (action === 'download') void downloadAsset(assetId)
    else if (action === 'copy') void copyImage(assetId)
    else if (action === 'delete') void deleteImages([{ assetId }])
    else if (action === 'continue') void continueWithImage(assetId)
  }, [downloadAsset, copyImage, deleteImages, continueWithImage])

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
    else if (action === 'delete') void deleteImages([record])
  }, [downloadAsset, continueWithImage, deleteImages, toast])

  /* —— 文件选择 / 拖入 —— */
  const pickFiles = useCallback(async () => {
    let handles = []
    try {
      const picked = await api.localFiles.pick({ kind: 'file', multiple: true, access: 'read' })
      handles = Array.isArray(picked) ? picked : (picked ? [picked] : [])
      const next = []
      for (const handle of handles.slice(0, 4)) {
        try {
          const dataUrl = await api.localFiles.read({ handleId: handle.id, encoding: 'dataUrl' })
          next.push(prepareAttachment({ dataUrl, name: handle.name }))
        } catch (error) {
          showError(error)
        }
      }
      if (next.length) setAttachments(prev => [...prev, ...next].slice(0, 4))
      if (handles.length > 4 - attachments.length) toast('最多 4 张附件，已忽略多余图片')
    } catch (error) {
      showError(error)
    } finally {
      await releaseHandles(api.localFiles, handles)
    }
  }, [api, attachments.length, showError, toast])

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
        try {
          next.push(await addImageFile(file))
        } catch (error) {
          showError(error)
        }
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
  }, [showError, toast])

  /* —— 回填（用户消息重新编辑 / ⭐模板跳设置）—— */
  const recallMessage = useCallback(async message => {
    const id = activeIdRef.current
    try {
      const restored = await restoreAttachments(message)
      if (id !== activeIdRef.current || switchingRef.current) return
      setInput(message.prompt ?? '')
      setAttachments(restored)
    } catch (error) {
      showError(error)
      return
    }
    const options = message.requestOptions
    setOutputOptions(options?.outputFormat === 'gif' ? {
      outputFormat: 'gif', frameCount: options.frameCount, frameDurationMs: options.frameDurationMs
    } : DEFAULT_OUTPUT_OPTIONS)
    if (options?.size) setSize(options.size)
    if (options?.n) setNCount(options.n)
    document.querySelector('.ig-composer-textarea')?.focus()
  }, [showError])

  /* 设置只在桌面打开：小窗撑不起四栏设置（渠道/优化/保存位置/模板/参数），
     硬塞进去会占满整个小窗。这里先把分区记好，再请求把插件迁到主窗；
     迁移完成、模式切到 shell 后再弹设置框（见下面 effect），
     同一个实例搬过去，输入内容与会话都不丢。 */
  const openSettingsAt = useCallback(async (section) => {
    if (pendingSettings !== null) return
    setSettingsSection(section)
    if (!quickMode || !api?.ui?.openInShell) {
      setSettingsOpen(true)
      return
    }
    setPendingSettings(section)
    try {
      if (!await api.ui.openInShell()) throw new Error('未能转到主窗口，请重试')
    } catch (error) {
      setPendingSettings(null)
      showError(error)
    }
  }, [api, pendingSettings, quickMode, showError])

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
  /* 主窗的设置入口位于左侧，小窗请求将当前会话移到主窗。 */
  const composerTools = (
    <div className="ig-composer-tools" role="group" aria-label="生成渠道与设置">
      {providerStatus}
      {quickMode && (
        <button type="button" className="pk-btn" disabled={pendingSettings !== null}
          onClick={() => openSettingsAt('providers')}>
          {pendingSettings !== null ? '打开中…' : '桌面设置'}
        </button>
      )}
    </div>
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

  if (!ready || !prefs) return <div className="pk-loading-state" role="status">正在准备工作区…</div>

  return (
    <div className="ig-app" data-rail-collapsed={railCollapsed && !quickMode ? '' : undefined}>
      {!quickMode && (
        <>
          <StudioNav view={view} onView={switchView}
            railCollapsed={railCollapsed} onToggleRail={toggleRail} onSettings={() => setSettingsOpen(true)} />
          <SessionRail
            sessions={sessions.map(s => (s.id === activeId ? { ...s, title: sessionTitleOf(s) } : s))} activeId={activeId}
            onSelect={selectSession}
            onNew={newSession}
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
          onOpen={(record, url) => setLightbox({ items: [{ ...record, url }], index: 0 })}
          onAction={recordAction}
          onCopy={record => void copyPrompt(record.prompt)}
          onBulkDownload={ids => { for (const r of records.filter(r => ids.includes(r.id))) void downloadAsset(r.assetId) }}
          onBulkDelete={ids => void deleteImages(records.filter(record => ids.includes(record.id)))}
          onGoChat={goToChat}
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
            void deleteImages([item])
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
