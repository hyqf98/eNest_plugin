/**
 * clipboard 主界面 —— 单栏历史列表：搜索、分类、点击或回车复制回贴、行尾删除。
 * 详情面板、收藏、暂存片段、文本工具与桌面晾衣绳已移除；后台只负责历史查询与本机写入。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Select, Button } from '../ui/index.jsx'
import { createClipboardApi } from '../js/history-api.mjs'
import { SettingsDialog } from './SettingsDialog.jsx'

const TYPE_LABEL = { text: '文本', image: '图片', files: '文件' }
const TYPES = [['all', '全部'], ['text', '文本'], ['image', '图片'], ['files', '文件']]
const esc = PluginKit.escape
/** recordSource / excludedApps 已没有设置界面，但仍随列表一起保存：
 *  推送偏好是整份替换，缺键会把用户已有的排除应用清空。 */
const DEFAULT_SETTINGS = { monitoring: true, historyLimit: 100, retentionDays: 0, recordSource: true, excludedApps: '' }

export function App() {
  const api = useMemo(() => createClipboardApi(window.enest || window.zapi), [])
  const kitRef = useRef(null)
  const listRef = useRef(null)
  const searchRef = useRef(null)
  const confirmAction = useRef(null)

  const [query, setQuery] = useState('')
  const [type, setType] = useState('all')
  const [cards, setCards] = useState(true)
  const [items, setItems] = useState([])
  const [hasLoaded, setHasLoaded] = useState(false)
  const [hasCursor, setHasCursor] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [current, setCurrent] = useState('')
  const [emptyReason, setEmptyReason] = useState(null) // null | 'read-failed' | 'unsupported'
  const [emptyError, setEmptyError] = useState('')
  const [capPaste, setCapPaste] = useState(true)
  const [capReason, setCapReason] = useState('')
  const [capPermissionRequired, setCapPermissionRequired] = useState(false)
  // granted | notDetermined | denied：宿主回传的辅助功能授权状态，用来决定按钮是弹系统提示还是打开系统设置。
  const [capPermissionState, setCapPermissionState] = useState(null)
  const [mode, setMode] = useState(() => (window.enest || window.zapi)?.getLaunchMode?.() || 'shell')
  /** keyHandler 在 mount 时注册一次，用 ref 读最新挂载模式。 */
  const modeRef = useRef(mode)
  modeRef.current = mode
  const [confirmState, setConfirmState] = useState(null) // { title, text }
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settings, setSettings] = useState({ ...DEFAULT_SETTINGS })
  const [preferencesReady, setPreferencesReady] = useState(false)
  const monitoring = settings.monitoring !== false
  const pasting = useRef(false)
  const selected = items.find(item => item.id === current)
  /** 悬停放大预览：{ id, src, x, y }。坐标为浮层左上角，已按视口夹取。 */
  const [zoom, setZoom] = useState(null)
  const zoomTimer = useRef(0)

  // A host without the background bridge can never serve history; show the reason instead of a bare toast.
  const historySupported = api.clipboard.history.supported !== false
  const historyUnavailableReason = api.clipboard.history.unavailableReason || ''

  const stateRef = useRef({})
  stateRef.current = { items, hasCursor, current, query, type, mode, monitoring }

  const pageRef = useRef(null)
  const queryTimer = useRef(0)
  const touched = useRef(false)
  /** 复位进行中：从调用 resetToLatest 到复位结果渲染完成为止。
   *  setQuery/setType/setCurrent 是异步的，提交结果那一刻 stateRef 还是旧值，
   * 期间到达的后台推送或模式变化必须继续沿用复位参数，否则旧筛选会把首行顶掉。 */
  const resetting = useRef(false)
  /** 复位拉取已返回：结果渲染到位后由 useEffect 放开 resetting。 */
  const resetApplied = useRef(false)
  const images = useRef(new Map())
  const pendingImages = useRef(new Map())
  const observer = useRef(null)
  const unsupportedNotified = useRef(false)

  const run = useCallback(async (task) => {
    try {
      return await task()
    } catch (error) {
      kitRef.current?.toast(error?.message || String(error), 'error')
    }
  }, [])

  const label = (item) => TYPE_LABEL[item.type] || '内容'

  const imageData = useCallback(
    (id) => {
      if (images.current.has(id)) return Promise.resolve(images.current.get(id))
      if (pendingImages.current.has(id)) return pendingImages.current.get(id)
      const work = api.clipboard.history
        .get(id)
        .then((value) => {
          const url = value?.dataUrl
          if (url) {
            images.current.set(id, url)
            while (images.current.size > 16 || [...images.current.values()].reduce((sum, value) => sum + value.length, 0) > 16 * 1024 * 1024) {
              images.current.delete(images.current.keys().next().value)
            }
          }
          return url
        })
        .finally(() => pendingImages.current.delete(id))
      pendingImages.current.set(id, work)
      return work
    },
    [api],
  )

  /** 保存列表视图。overrides 与 refresh 同理：刚改筛选条件的同一个 tick 里 stateRef 还是旧值。 */
  const saveView = (overrides = {}) =>
    run(() => kitRef.current.save('clipboard.view.v2', { query: stateRef.current.query, type: stateRef.current.type, current: stateRef.current.current, ...overrides, scroll: listRef.current?.scrollTop ?? 0 }))

  const copy = useCallback(
    (id = stateRef.current.current, options) =>
      run(async () => {
        if (!id) return
        await api.clipboard.history.copy(id, options)
        kitRef.current?.toast('已复制', 'success')
      }),
    [api, run],
  )

  /** 提交即走：quick 小窗内回车选中后收起小窗（回贴成功由宿主收起；旧宿主无此能力时跳过） */
  const dismissQuick = () => {
    if (stateRef.current.mode === 'quick' && typeof api?.ui?.dismissQuick === 'function') api.ui.dismissQuick().catch(() => {})
  }

  /**
   * 回贴到呼出前的应用：双击条目时触发，与回车走同一条路径。
   *
   * 两种情况都直接收窗，不弹任何提示：贴成功了自不必说；贴不进去时内容也已经
   * 在剪贴板里，用户自己按一下粘贴就行，再弹一句「请手动粘贴」只是打扰。
   * 目标窗口抓不到是常见情况（有些应用的输入框不是标准可访问元素），不算错误。
   */
  const pasteCurrent = useCallback(async (id = stateRef.current.current) => {
    if (!id || pasting.current) return
    if (!capPaste) return copy(id)
    pasting.current = true
    try {
      const result = await api.clipboard.history.paste(id)
      if (!result.pasted) dismissQuick()
    } finally { pasting.current = false }
  }, [api, capPaste, copy])
  /**
   * 回车 = 复制当前记录并尽力贴回呼出前的窗口。
   *
   * 小窗场景下用户的目标就是「把这条贴到刚才那个窗口」，多一步双击没意义。
   * 贴成功时宿主已经把焦点交还给原应用，这里不能再调 dismissQuick：
   * 那会把焦点抢回小窗壳，原应用就收不到粘贴的按键。
   * 贴不进去（没抓到目标窗口、辅助功能未授权、输入框不是标准可访问元素）
   * 时内容已经在剪贴板里，静默收窗，用户自己粘贴即可。
   * 独立窗口里没有「呼出前的窗口」这个概念，回车只复制。
   */
  const primary = useCallback(async () => {
    if (stateRef.current.mode === 'quick') return pasteCurrent()
    return copy()
  }, [copy, pasteCurrent])

  const search = useCallback(
    (value) => {
      touched.current = true
      setQuery(value)
      if (searchRef.current) searchRef.current.value = value
      clearTimeout(queryTimer.current)
      queryTimer.current = setTimeout(() => {
        void refreshRef.current()
        void saveView()
      }, 120)
    },
    [], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const refresh = useCallback(
    async (append = false, overrides = {}) => {
      // 复位未提交前，任何刷新都沿用复位参数，保证结果一定是「全部」的最新一页。
      const resettingNow = overrides.reset || resetting.current
      const view = { ...stateRef.current, ...(resettingNow ? { query: '', type: 'all', current: '' } : {}), ...overrides }
      const previous = pageRef.current
      if (append && (!previous || previous.loading || previous.cursor === null ||
        previous.query !== view.query || previous.type !== view.type)) return
      const page = { query: view.query, type: view.type, cursor: append ? previous.cursor : null, loading: true, reset: resettingNow }
      pageRef.current = page
      setLoadingMore(append)
      try {
        const kindOf = ['text', 'image', 'files'].includes(view.type) ? view.type : undefined
        const result = await api.clipboard.history.query({ query: view.query, type: kindOf, cursor: page.cursor ?? 0, limit: 60 })
        if (page !== pageRef.current) return
        const existing = append ? new Set(view.items.map((item) => item.id)) : null
        const merged = append ? [...view.items, ...result.items.filter((item) => !existing.has(item.id))] : result.items
        if (view.target && !merged.some(item => item.id === view.target.id)) merged.unshift(view.target)
        if (view.target) requestAnimationFrame(() => document.getElementById('entry-' + view.target.id)?.scrollIntoView({ block: 'nearest' }))
        page.cursor = result.nextCursor
        setItems(merged)
        setHasLoaded(true)
        setHasCursor(result.nextCursor !== null)
        if (result.nextCursor === null && document.activeElement?.id === 'more') listRef.current?.focus({ preventScroll: true })
        // 复位拉取一律落到首行；普通刷新才保留仍然存在的旧选中项。
        // resetting 等本次结果渲染完成后再放开（见下方 useEffect），否则紧跟的刷新会读到旧 stateRef。
        if (resettingNow) resetApplied.current = true
        setCurrent((previousId) => {
          if (resettingNow) return merged[0]?.id || ''
          const keep = merged.some((item) => item.id === previousId) ? previousId : view.current
          return merged.some((item) => item.id === keep) ? keep : merged[0]?.id || ''
        })
        setEmptyReason(null)
        setEmptyError('')
      } catch (error) {
        if (page === pageRef.current) {
          resetting.current = false
          resetApplied.current = false
          const message = error?.message || String(error)
          if (!append) setHasCursor(false)
          // Capability gaps get a persistent empty state with an action; real read failures stay a retry.
          setEmptyReason(historySupported ? 'read-failed' : 'unsupported')
          setEmptyError(message)
          // The empty state already explains a missing backend; toast that case once, not on every refresh.
          if (historySupported) kitRef.current?.toast(`读取历史失败：${message}`, 'error')
          else if (!unsupportedNotified.current) { unsupportedNotified.current = true; kitRef.current?.toast(`读取历史失败：${message}`, 'error') }
        }
      } finally {
        if (page === pageRef.current) {
          page.loading = false
          setLoadingMore(false)
        }
        // 本次拉取已被更新的拉取取代。若它是复位拉取且结果没回来就断了，
        // 必须放开标记，否则 resetting 会永远为真，后续搜索和分类切换都会被当成复位。
        // 仍有更晚的复位拉取在途时不动它：那次呼出还要落到首行。
        else if (resettingNow && resetting.current && !resetApplied.current && !pageRef.current?.reset) resetting.current = false
      }
    },
    [api, historySupported],
  )
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh

  /**
   * 回到最新一条：清搜索词、切回「全部」、清选中、滚回顶部并重新拉首页。
   *
   * 每次 Quick 呼出都走这里，上一次呼出里用上下键选到的位置不跨呼出保留。
   * 拉取提交前 resetting 一直为真，期间到达的后台推送或模式变化都沿用复位参数。
   */
  const resetToLatest = useCallback(() => {
    resetting.current = true
    resetApplied.current = false
    setQuery('')
    setType('all')
    setCurrent('')
    touched.current = true
    if (searchRef.current) searchRef.current.value = ''
    kitRef.current?.setQuery('')
    if (listRef.current) listRef.current.scrollTop = 0
    void refreshRef.current(false, { query: '', type: 'all', current: '', reset: true })
  }, [])

  // 复位结果渲染完成后才放开标记：此时 stateRef 已是新值，后续刷新读到的是「全部 + 首行」。
  useEffect(() => {
    if (!resetting.current || !resetApplied.current) return
    if (query.trim() || type !== 'all') return
    resetting.current = false
    resetApplied.current = false
  }, [hasLoaded, items, query, type])

  const choose = useCallback(
    (id, scroll = false) => {
      setCurrent(id)
      if (scroll) requestAnimationFrame(() => document.getElementById(`entry-${CSS.escape(id)}`)?.scrollIntoView({ block: 'nearest' }))
      void saveView({ current: id })
    },
    [], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const move = useCallback(
    (delta) => {
      const s = stateRef.current
      if (!s.items.length) return
      const index = s.items.findIndex((item) => item.id === s.current)
      choose(s.items[Math.max(0, Math.min(s.items.length - 1, index + delta))].id, true)
      if (index + delta >= s.items.length && s.hasCursor) void refresh(true)
    },
    [choose, refresh],
  )

  const capabilities = useCallback(async () => {
    const value = await api.clipboard.capabilities()
    const state = value.paste ? 'granted' : value.permissionState || null
    setCapPaste(value.paste)
    // 已拒绝过时系统不会再弹提示，直接把「去系统设置勾选」说清楚，避免用户反复点按钮。
    setCapReason(value.paste
      ? ''
      : state === 'denied'
        ? '回贴需要在系统设置的辅助功能授权中勾选 eNest（macOS 27 起该页面显示为「设备控制和数据访问」），授权后如未生效请重启 eNest。复制始终可用。'
        : value.reason || '回贴需要系统辅助功能授权，复制始终可用')
    setCapPermissionRequired(!value.paste && !!value.permissionRequired)
    // 旧宿主不回传 permissionState；缺失时按「未询问」处理，保持首次请求弹系统提示的原有行为。
    setCapPermissionState(state)
  }, [api])

  // —— 图片懒加载 IntersectionObserver ——
  useEffect(() => {
    observer.current = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          entry.target.dataset.visible = String(entry.isIntersecting)
          if (entry.isIntersecting) {
            void run(async () => {
              const value = await imageData(entry.target.dataset.image)
              if (value && entry.target.isConnected && entry.target.dataset.visible === 'true') entry.target.src = value
            })
          } else entry.target.removeAttribute('src')
        }
      },
      { root: listRef.current, rootMargin: '80px' },
    )
    return () => observer.current?.disconnect()
  }, [imageData, run, mode])
  // 列表渲染后挂载观察
  useEffect(() => {
    const obs = observer.current
    if (!obs) return
    for (const img of listRef.current?.querySelectorAll('[data-image]') || []) obs.observe(img)
  }, [items, emptyReason, mode])

  // —— 缩略图悬停放大 ——
  /** 浮层尺寸上限，也是定位时的预留量；改这里要同步 main.css 的 .thumb-zoom 尺寸。 */
  const ZOOM_MAX_W = 420, ZOOM_MAX_H = 320, ZOOM_GAP = 10
  /**
   * 显示放大预览。优先放右侧，右侧放不下翻到左侧，都在列表内滚动范围之外时贴边夹取。
   * 指针离开缩略图即收起；快速划过时由 zoomTimer 的短延迟过滤，避免浮层闪烁。
   */
  const showZoom = useCallback((img) => {
    clearTimeout(zoomTimer.current)
    const id = img?.dataset.zoom
    if (!id) return
    zoomTimer.current = setTimeout(() => {
      void run(async () => {
        const src = await imageData(id)
        if (!src || !img.isConnected || !img.matches(':hover')) return
        const rect = img.getBoundingClientRect()
        const vw = window.innerWidth, vh = window.innerHeight
        const w = Math.min(ZOOM_MAX_W, vw - 2 * ZOOM_GAP), h = Math.min(ZOOM_MAX_H, vh - 2 * ZOOM_GAP)
        let x = rect.right + ZOOM_GAP
        if (x + w > vw - ZOOM_GAP) x = rect.left - ZOOM_GAP - w
        x = Math.max(ZOOM_GAP, Math.min(x, vw - w - ZOOM_GAP))
        const y = Math.max(ZOOM_GAP, Math.min(rect.top, vh - h - ZOOM_GAP))
        setZoom({ id, src, x, y, w, h })
      })
    }, 120)
  }, [imageData, run])
  const hideZoom = useCallback(() => {
    clearTimeout(zoomTimer.current)
    setZoom(null)
  }, [])
  // 列表滚动、窗口尺寸变化、切模式都收起浮层：位置是按下标瞬间算的，不重算就会错位。
  useEffect(() => { hideZoom() }, [mode, type, query, hideZoom])
  useEffect(() => {
    const el = listRef.current
    if (!el) return
    el.addEventListener('scroll', hideZoom, { passive: true })
    window.addEventListener('resize', hideZoom)
    return () => { el.removeEventListener('scroll', hideZoom); window.removeEventListener('resize', hideZoom) }
  }, [hideZoom])

  // —— 删除确认 ——
  const confirmDialog = (title, text, action) => {
    setConfirmState({ title, text })
    confirmAction.current = action
    document.getElementById('confirm').showModal()
  }
  const removeItem = (id) => {
    if (!id) return
    confirmDialog('删除历史记录', '确定删除这条记录？文件原件不会被删除。', async () => {
      await api.clipboard.history.remove(id)
      await refreshRef.current()
      kitRef.current?.toast('已删除记录')
    })
  }
  const removeCurrent = () => removeItem(stateRef.current.current)
  const copyPaths = (id) => run(() => copy(id, { paths: true }))
  const revealFile = (id, index) => run(() => api.clipboard.history.reveal(id, Number(index)))
  /** 右击菜单：详情面板移除后，文件记录的「复制路径 / 在文件夹中定位」只在这里保留。 */
  const itemMenu = (item, event) => {
    event.preventDefault()
    event.stopPropagation()
    const firstFile = item.type === 'files' ? (item.files || []).findIndex((file) => file.exists !== false) : -1
    PluginKit.openMenu(
      event,
      [
        ['copy', item.type === 'files' ? '复制文件' : '复制内容'],
        item.type === 'files' ? ['paths', '复制路径'] : null,
        item.type === 'files' ? ['reveal', '在文件夹中定位', { disabled: firstFile < 0 }] : null,
        { sep: true },
        ['delete', '删除', { danger: true }],
      ].filter(Boolean),
      (key) => {
        if (key === 'copy') void run(() => copy(item.id))
        if (key === 'paths') copyPaths(item.id)
        if (key === 'reveal') revealFile(item.id, firstFile)
        if (key === 'delete') removeItem(item.id)
      },
      { align: 'end' },
    )
  }

  useEffect(() => {
    const kit = PluginKit.create({
      title: '剪贴板',
      height: 490,
      quickPlaceholder: '搜索剪贴板内容、文件或来源…',
      prefs: true,
      defaults: { ...DEFAULT_SETTINGS, cards: true },
      onQuery: (value) => search(value),
      onAction: (action) => {
        if (action === 'next') moveRef.current(1)
        if (action === 'previous') moveRef.current(-1)
        if (action === 'submit') void run(() => primaryRef.current())
        // Tab 在分类之间循环：宿主把 Quick 的 Tab 交给插件，不再分离窗口。
        if (action === 'tab-next' || action === 'tab-previous') {
          const order = TYPES.map(([id]) => id)
          const index = order.indexOf(typeRef.current)
          const step = action === 'tab-next' ? 1 : -1
          const next = order[(index + step + order.length) % order.length]
          typeRef.current = next
          setType(next)
          // 只改分类不重新查询，列表会停在旧数据上；必须走同一条 refresh。
          void refresh(false, { type: next })
          void saveView({ type: next })
        }
      },
    })
    kitRef.current = kit
    setMode(kit.mode)
    kit.onMode(() => {
      setMode(kit.mode)
      void initialized.current.then(() => {
        // 小窗的刷新统一由 onEnter 的复位负责；这里再拉一次会用旧筛选把复位结果盖掉。
        if (kit.mode !== 'quick') void refreshRef.current()
        void run(capabilities)
      })
    })

    // 后台历史变化只做普通刷新。复位拉取在途时它带的是旧筛选，refresh 会把它
    // 并入复位参数，不会用旧筛选盖掉首行。
    const release = api?.clipboard?.history?.onChange?.(() => void refreshRef.current())
    api?.onDestroy?.(() => {
      pageRef.current = null
      release?.()
      observer.current?.disconnect()
      clearTimeout(queryTimer.current)
      images.current.clear()
    })
    api?.onEnter?.(async (event) => {
      await initialized.current
      if (typeof event.payload?.historyId === 'string') {
        const entry = await api.clipboard.history.get(event.payload.historyId)
        if (entry) {
          clearTimeout(queryTimer.current)
          resetting.current = false
          resetApplied.current = false
          pageRef.current = null
          setLoadingMore(false)
          setHasCursor(false)
          setQuery(''); setType('all')
          setItems([entry])
          if (listRef.current) listRef.current.scrollTop = 0
          setCurrent(entry.id)
          if (searchRef.current) searchRef.current.value = ''
          kit.setQuery('')
          void refreshRef.current(false, { query: '', type: 'all', current: entry.id, target: entry })
          return
        }
      }
      // 小窗每次呼出都回到最新一条：上一次呼出里的上下键选择、滚动位置和搜索词都不跨呼出保留。
      // 主窗口与独立窗口的 enter 只是切回前台，搜索到一半的状态要留着，不重置。
      if ((event.mode || modeRef.current) === 'quick') {
        resetToLatest()
        void run(capabilities)
        return
      }
      void refreshRef.current()
      void run(capabilities)
    })
    api?.onBeforeClose?.(async () => {
      await initialized.current
      clearTimeout(queryTimer.current)
      await saveView()
    })

    document.addEventListener('keydown', keyHandler)
    let alive = true
    initialized.current = run(async () => {
      await kit.ready
      if (!alive) return
      const view = await kit.load('clipboard.view.v2', {})
      if (!alive) return
      // 小窗不恢复上次的视图：每次呼出都从最新一条、无筛选开始。
      const restored = touched.current || kit.mode === 'quick' ? null : { query: view.query || '', type: view.type || 'all' }
      if (restored) {
        setQuery(restored.query)
        setType(restored.type)
        setCurrent(view.current || '')
        if (searchRef.current) searchRef.current.value = restored.query
        kit.setQuery(restored.query)
      }
      setCards(kit.settings.cards !== false)
      if (historySupported) {
        // 偏好和历史列表各自加载，避免读取偏好阻塞第一屏。
        void run(() => api.clipboard.history.getPreferences()).then(stored => {
          if (!alive) return
          if (stored) setSettings(stored)
          setPreferencesReady(Boolean(stored))
        })
      }
      await refreshRef.current(false, restored ?? {})
      requestAnimationFrame(() => {
        if (listRef.current) listRef.current.scrollTop = restored ? view.scroll || 0 : 0
      })
      await capabilities()
    })
    return () => {
      alive = false
      pageRef.current = null
      release?.()
      observer.current?.disconnect()
      clearTimeout(queryTimer.current)
      images.current.clear()
      document.removeEventListener('keydown', keyHandler)
      kit.destroy?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const moveRef = useRef(move)
  moveRef.current = move
  const primaryRef = useRef(primary)
  primaryRef.current = primary
  const initialized = useRef(Promise.resolve())

  /**
   * Quick 小窗的键盘语义：Tab 在分类之间循环，上下键移动选中项，Enter 回贴。
   * 宿主会把 Tab / 上下键 / Enter 转发进来，但焦点在宿主搜索框上，事件目标不是本页元素，
   * 所以不能沿用「焦点在输入框就跳过」的判断——那会让 Tab 落到按钮上、上下键完全没反应。
   */
  const keyHandler = (event) => {
    if (event.isComposing || event.defaultPrevented || document.querySelector('dialog[open], [role="dialog"], .pk-select-pop')) return
    const inQuick = modeRef.current === 'quick'
    const inField = event.target instanceof Element && Boolean(event.target.closest('input,textarea,select,[contenteditable="true"]'))
    // 菜单与弹框打开时交给它们自己处理
    if (event.target instanceof Element && event.target.closest('[role="menu"],[role="menuitem"],[role="menuitemcheckbox"],.pk-menu,dialog')) return
    if (event.key === 'Tab' && inQuick) {
      // 分类循环：Tab 下一个，Shift+Tab 上一个。不抢焦点、不落到按钮上。
      event.preventDefault()
      const order = TYPES.map(([id]) => id)
      const index = order.indexOf(typeRef.current)
      const step = event.shiftKey ? -1 : 1
      const next = order[(index + step + order.length) % order.length]
      typeRef.current = next
      setType(next)
      // 换分类必须重新拉一次数据，否则列表还停在上一类的记录上。
      void refresh(false, { type: next })
      void saveView({ type: next })
      return
    }
    if (inField && !inQuick) return
    const board = !inQuick && listRef.current?.classList.contains('clip-cards')
    if (board && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault()
      moveRef.current(event.key === 'ArrowRight' ? 1 : -1)
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const columns = board ? getComputedStyle(listRef.current).gridTemplateColumns.split(' ').length : 1
      moveRef.current(event.key === 'ArrowDown' ? columns : -columns)
      return
    }
    if (event.key === 'Enter') {
      if (event.target instanceof Element && event.target.closest('button, [role="button"]')) return
      event.preventDefault()
      void run(primaryRef.current)
      return
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      // 输入框里按退格是删字，不能删记录
      if (inField) return
      event.preventDefault()
      removeCurrentRef.current()
    }
  }
  const typeRef = useRef(type)
  typeRef.current = type
  const removeCurrentRef = useRef(removeCurrent)
  removeCurrentRef.current = removeCurrent

  const filtered = Boolean(query.trim() || type !== 'all')

  function chooseType(id) {
    typeRef.current = id
    setType(id)
    void refresh(false, { type: id })
    void saveView({ type: id })
  }

  return (
    <main className="app">
      <nav className="filters" aria-label="历史分类">
        {mode === 'quick' ? (
          <div id="types">
            {TYPES.map(([id, text]) => (
              <button type="button" key={id} data-type={id} className={type === id ? 'active' : ''}
                aria-pressed={type === id} onClick={() => chooseType(id)}>{text}</button>
            ))}
          </div>
        ) : (
          <div className="clip-query">
            <Select ariaLabel="历史分类" value={type} onChange={chooseType}
              options={TYPES.map(([value, label]) => ({ value, label }))} />
            <input
              id="search"
              className="filter-search"
              ref={searchRef}
              defaultValue={query}
              type="search"
              placeholder="搜索内容、文件或来源应用"
              aria-label="搜索内容、文件或来源应用"
              onInput={(event) => {
                kitRef.current?.setQuery(event.target.value)
                search(event.target.value)
              }}
            />
          </div>
        )}
        <span className="grow" />
        {(mode !== 'quick' || filtered) && <button className="pk-btn pk-btn-sm history-latest" onClick={() => {
          clearTimeout(queryTimer.current)
          resetToLatest()
          listRef.current?.focus({ preventScroll: true })
        }}>回到最新</button>}
        {mode === 'shell' && <div className="clip-layout" role="group" aria-label="视图">
          {[['列表', false], ['卡片', true]].map(([name, value]) => (
            <Button key={name} pressed={cards === value} onClick={() => {
              setCards(value)
              kitRef.current?.setPref('cards', value)
            }}>{name}</Button>
          ))}
        </div>}
        <Button onClick={() => setSettingsOpen(true)}>设置</Button>
      </nav>
      <section className="history" data-paged={hasCursor || undefined}>
        <div
          id="list"
          className={cards && mode === 'shell' && items.length ? 'clip-cards' : ''}
          ref={listRef}
          role="listbox"
          tabIndex={0}
          aria-label="剪贴板历史"
          aria-activedescendant={current ? `entry-${current}` : ''}
          onClick={(event) => {
            const row = event.target.closest('[data-id]')
            if (!row) return
            choose(row.dataset.id)
            listRef.current?.focus()
          }}
          onDoubleClick={event => {
            if (event.target.closest('button, .pk-row-actions')) return
            const row = event.target.closest('.entry[data-id]')
            if (row) void run(() => pasteCurrent(row.dataset.id))
          }}
          onScroll={(event) => {
            const el = event.currentTarget
            if (el.scrollTop + el.clientHeight >= el.scrollHeight - 80 && hasCursor) void refresh(true)
          }}
        >
          {items.length ? (
            items.map((item, index) => (
              <div
                key={item.id}
                className={`entry${item.id === current ? ' active' : ''}`}
                data-id={esc(item.id)}
                data-kind={item.type}
                data-row-actions
                id={`entry-${esc(item.id)}`}
                role="option"
                aria-selected={item.id === current}
                aria-posinset={index + 1}
                onContextMenu={(e) => itemMenu(item, e)}
              >
                {item.type === 'image' ? (
                  <img
                    data-image={esc(item.id)}
                    data-zoom={esc(item.id)}
                    alt="剪贴板图片缩略图"
                    onMouseEnter={(event) => showZoom(event.currentTarget)}
                    onMouseLeave={hideZoom}
                    onFocus={(event) => showZoom(event.currentTarget)}
                    onBlur={hideZoom}
                  />
                ) : (
                  <span className={`kind-mark ${esc(item.type)}`}>{label(item)}</span>
                )}
                <div className="summary">
                  <div className="preview">{item.type === 'image' ? `${item.width} × ${item.height} 图片` : item.preview}</div>
                </div>
                <div className="pk-row-actions">
                  <Button size="sm" variant="ghost" aria-haspopup="menu" onClick={event => itemMenu(item, event)}>更多</Button>
                </div>
              </div>
            ))
          ) : emptyReason === 'unsupported' ? (
            <div className="pk-empty-state">
              <strong className="pk-empty-title">剪贴板历史暂不可用</strong>
              <p className="pk-empty-hint">{historyUnavailableReason || '当前 eNest 版本不提供剪贴板历史后台。'}</p>
              <div className="empty-actions">
                <button className="pk-btn pk-btn-sm" onClick={() => window.location.reload()}>重新加载</button>
              </div>
            </div>
          ) : emptyReason === 'read-failed' ? (
            <div className="pk-empty-state">
              <strong className="pk-empty-title">读取失败</strong>
              {emptyError ? <p className="pk-empty-hint">{emptyError}</p> : null}
              <div className="empty-actions">
                <button className="pk-btn pk-btn-sm" onClick={() => void refresh()}>重试</button>
              </div>
            </div>
          ) : !hasLoaded ? (
            <div className="pk-loading-state" role="status">正在读取剪贴板历史…</div>
          ) : (
            <div className="pk-empty-state">
              <strong className="pk-empty-title">{filtered ? '没有匹配的记录' : '暂无剪贴板记录'}</strong>
              {filtered
                ? <p className="pk-empty-hint">试试清除搜索词或切换分类。</p>
                : !monitoring ? <Button onClick={() => setSettingsOpen(true)}>监控已暂停，打开设置</Button>
                  : <p className="pk-empty-hint">复制文字、图片或文件后，记录会显示在这里。</p>}
            </div>
          )}
        </div>
        <button id="more" type="button" className="pk-btn pk-btn-sm" hidden={!hasCursor}
          aria-controls="list" aria-disabled={loadingMore || undefined} onClick={() => void refresh(true)}>
          {loadingMore ? <><span className="enest-runner" aria-hidden="true" />载入中…</> : '载入更多'}
        </button>
      </section>
      {/* 放大预览挂在这里而不是列表里：列表是 overflow:auto，浮层放进去会被裁掉。 */}
      {zoom ? (
        <div
          className="thumb-zoom"
          role="presentation"
          style={{ left: `${zoom.x}px`, top: `${zoom.y}px`, width: `${zoom.w}px`, height: `${zoom.h}px` }}
        >
          <img src={zoom.src} alt="剪贴板图片放大预览" />
        </div>
      ) : null}
      <footer className="selection-bar" hidden={capPaste && !selected}>
        {selected && <>
          <span className="clip-current">{label(selected)} · {selected.preview}</span>
          <span className="clip-keys">{!capPaste ? '回车复制' : mode === 'quick' ? '回车或双击回贴' : '回车复制，双击回贴'}</span>
          <Button variant={mode !== 'quick' || !capPaste ? 'primary' : 'default'} onClick={() => void copy(current)}>复制</Button>
          {capPaste && <Button variant={mode === 'quick' ? 'primary' : 'default'} onClick={() => void run(() => pasteCurrent(current))}>回贴</Button>}
          <Button aria-haspopup="menu" onClick={event => itemMenu(selected, event)}>更多</Button>
        </>}
        {!capPaste && <div id="capability" className="capability">
          <span>{capReason}</span>
          <button
            id="authorize"
            className="pk-btn pk-btn-sm"
            hidden={!capPermissionRequired}
            onClick={() => void run(async () => {
              // 宿主统一负责：缺权限时弹说明框并打开系统设置；授权完成后回贴即可用。
              const result = await api.clipboard.requestPermission()
              await capabilities()
              if (!result?.paste) {
                const message = result?.reason || (result?.permissionState === 'denied'
                  ? '请在系统设置 → 隐私与安全性中打开 eNest 的辅助功能授权（macOS 27 起显示为「设备控制和数据访问」），完成后重试'
                  : '回贴权限尚未生效，请按界面提示完成授权后重试；复制和粘贴到本插件不受影响')
                kitRef.current?.toast(message)
              }
            })}
          >
            {capPermissionState === 'denied' ? '打开系统设置授权' : '开启权限'}
          </button>
        </div>}
      </footer>
      <dialog id="confirm">
        <h2 id="confirm-title">{confirmState?.title ?? '删除记录'}</h2>
        <p id="confirm-text">{confirmState?.text ?? ''}</p>
        <div className="dialog-actions">
          <button id="confirm-cancel" className="pk-btn" onClick={() => document.getElementById('confirm').close()}>取消</button>
          <button
            id="confirm-ok"
            className="pk-btn pk-btn-danger"
            onClick={() => {
              document.getElementById('confirm').close()
              const action = confirmAction.current
              confirmAction.current = null
              void run(action)
            }}
          >
            确认删除
          </button>
        </div>
      </dialog>
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        ready={preferencesReady}
        history={api.clipboard.history}
        onChange={(key, value, stored) => {
          setSettings(stored)
          kitRef.current?.setPref(key, value)
        }}
      />
    </main>
  )
}
