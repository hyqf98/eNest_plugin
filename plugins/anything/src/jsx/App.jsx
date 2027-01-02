/**
 * Anything 文件搜索主界面 —— React 版（原 src/js/main.js 命令式逻辑等价迁移）
 * 业务核心复用：backend.js（backend.call 封装）、query.js（语法/格式化）、icons.js（SVG）、
 * preview.js（预览面板 DOM 工厂）。backend 目录与 API 调用代码未改动。
 * 结果数据流（backend 回调 → React state）经 latest-ref 桥接，避免闭包陷阱。
 * 偏好设置为插件内置，持久化走 enest.storage，不再注册到壳设置页；
 * 首次启动自动把旧壳设置迁移到私有存储。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { pkIcon } from '@enest/plugin-kit/icons'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import { backend, backendReady } from '../js/backend.js'
import { fileIcon } from '../js/icons.js'
import { formatSize, formatWhen, highlightName, parseQuery } from '../js/query.js'
import { createPreview } from '../js/preview.js'
import { registerAnythingMcp } from '../js/mcp.mjs'

const { Button, Input, MoreMenu } = UI
const { SettingsFrame, SettingsGroup, SettingsRow } = createToolSettings(React, UI)

const api = () => window.enest || window.zapi
const escape = PluginKit.escape

/** 插件私有偏好：defaults 与迁移用的旧壳设置键保持一致 */
const PREFS_KEY = 'anything.prefs'
const PREF_DEFAULTS = { resultLimit: 100, everythingPort: 0, everythingAuth: '' }
const LEGACY_SETTING_KEYS = ['resultLimit', 'everythingPort', 'everythingAuth']

const unavailableOnLinux = report => report?.platform === 'linux' && !report.active

/** data-path 查询用的路径转义（Windows 盘符冒号、引号等） */
const cssPath = (path) => window.CSS?.escape?.(path) ?? String(path).replace(/["\\]/g, '\\$&')

/** escape 后按 include 词包 <mark> 的名字 HTML（原 renderList 逻辑镜像） */
function nameHtml(file, tokens) {
  return highlightName(escape(file.name), tokens)
}

/** 结果按目录分组成一层树：组顺序 = 结果首次出现的顺序 */
function groupByDir(files) {
  const map = new Map()
  for (const file of files) {
    if (!file.path) continue
    if (!map.has(file.dir)) map.set(file.dir, [])
    map.get(file.dir).push(file)
  }
  return Array.from(map, ([dir, items]) => ({ dir, files: items }))
}

export function App() {
  const kitRef = useRef(null)
  const queryRef = useRef(null)
  const listRef = useRef(null)    // 结果列表容器
  const previewRef = useRef(null) // preview 面板容器
  const previewApiRef = useRef(null)
  const dlgRef = useRef(null)
  const trashTargetRef = useRef(null)

  // —— 与原 state 对象一一对应（selected 改为按路径跟踪，配合树形收起） ——
  const [query, setQuery] = useState('')
  const [directory, setDirectory] = useState('')
  const [scopeLabel, setScopeLabel] = useState('范围：全盘')
  const [scopeTitle, setScopeTitle] = useState('限定搜索目录（Spotlight 内限定该目录索引）')
  const [sort, setSort] = useState('relevance')
  const [results, setResults] = useState([])
  const [selectedPath, setSelectedPath] = useState(null)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [status, setStatus] = useState({ text: '', kind: '' })
  const [booted, setBooted] = useState(false)
  const [trashText, setTrashText] = useState('')
  const [previewOpen, setPreviewOpen] = useState(false)
  const resultScope = useRef(null)
  const openPending = useRef(false)
  const [mode, setMode] = useState(() => api()?.getLaunchMode?.() || new URLSearchParams(location.search).get('mode') || 'shell')
  /** 查询到结果之间的空档：用于搜索提示，避免"界面卡住"的错觉。 */
  const [pending, setPending] = useState(false)
  /** 插件内置偏好（storage 持久化）与设置弹框草稿 */
  const [prefs, setPrefs] = useState({ ...PREF_DEFAULTS })
  const [prefsOpen, setPrefsOpen] = useState(false)
  const [prefsStatus, setPrefsStatus] = useState(null)
  const prefsSavingRef = useRef(false)
  const [draft, setDraft] = useState({ ...PREF_DEFAULTS })
  /** 树形视图里收起的目录（dir 字符串集合）；收起只影响展示，不触发重搜 */
  const [collapsedDirs, setCollapsedDirs] = useState(() => new Set())

  // latest-ref 桥接：可变搜索状态供回调读取最新值
  const stateRef = useRef({})
  stateRef.current = {
    query, directory, sort, results, selectedPath, mode, booted,
    settings: prefs,
  }
  const seqRef = useRef(0)
  const timerRef = useRef(0)
  const resultsRef = useRef(results)
  resultsRef.current = results
  const selectedPathRef = useRef(selectedPath)
  selectedPathRef.current = selectedPath
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  const collapsedRef = useRef(collapsedDirs)
  collapsedRef.current = collapsedDirs
  const offsetRef = useRef(0)
  const searchingRef = useRef(false)
  const reportRef = useRef(null)
  const probeRevision = useRef(0)
  const providerCacheRef = useRef({ query: '', items: [] })
  const directoryRef = useRef(directory)
  directoryRef.current = directory
  const sortRef = useRef(sort)
  sortRef.current = sort

  // —— 预览面板（原 preview.js 工厂原样复用）——
  useEffect(() => {
    if (mode !== 'shell' || !previewRef.current) return
    const preview = createPreview(previewRef.current)
    previewApiRef.current = preview
    const file = resultsRef.current.find(row => row.path === selectedPathRef.current)
    if (file?.path) void preview.load(file)
    return () => { preview.destroy(); previewApiRef.current = null }
  }, [mode])

  const statusText = (label, kind = '') => setStatus({ text: label, kind })

  const selectedFile = useCallback(() =>
    resultsRef.current.find(row => row.path === selectedPathRef.current), [])

  const previewSelected = useCallback(() => {
    const file = selectedFile()
    if (file && stateRef.current.mode === 'shell') previewApiRef.current?.load(file)
  }, [selectedFile])

  const renderIdle = useCallback(() => {
    resultScope.current = null
    setResults([])
    setSelectedPath(null)
    setHasMore(false)
    offsetRef.current = 0
    statusText('输入开始搜索')
    previewApiRef.current?.placeholder('选择左侧文件查看预览')
  }, [])

  // —— 搜索流（等价原 runSearch）——
  const runSearch = useCallback(async (reset) => {
    if (unavailableOnLinux(reportRef.current)) return
    const st = stateRef.current
    const q = st.query.trim()
    if (!q || (!reset && searchingRef.current)) return
    const seq = ++seqRef.current
    searchingRef.current = true
    if (reset) resultScope.current = null
    if (reset && !resultsRef.current.length) setPending(true)
    setLoadingMore(!reset)
    statusText(`搜索中 · ${q}`, 'busy')
    const settings = st.settings
    const limit = Math.max(20, Math.min(Number(settings.resultLimit) || 100, 500))
    const offset = reset ? 0 : offsetRef.current
    try {
      const res = await backend.search(q, {
        // 范围选择器只在 shell 工具栏出现；quick 小窗与桌面小组件始终搜全盘
        directory: st.mode === 'shell' ? (directoryRef.current || undefined) : undefined,
        limit, offset, sort: st.mode === 'shell' ? sortRef.current : 'relevance',
        everythingPort: Number(settings.everythingPort) || 0,
        everythingAuth: String(settings.everythingAuth || '') || undefined
      })
      if (seq !== seqRef.current) return
      if (reset) {
        const previous = res.results.find(row => row.path === selectedPathRef.current)
        setResults(res.results)
        selectedPathRef.current = previous?.path ?? res.results[0]?.path ?? null
        setSelectedPath(selectedPathRef.current)
        resultScope.current = { query: q, mode: st.mode }
      } else {
        setResults((previous) => previous.concat(res.results))
      }
      offsetRef.current = offset + res.results.length
      if (!res.truncated && document.activeElement?.id === 'more') listRef.current?.focus({ preventScroll: true })
      setHasMore(Boolean(res.truncated))
      const truncatedNote = res.truncated ? '（已截断）' : ''
      statusText(
        offsetRef.current
          ? `${reset ? res.total : offsetRef.current} 条 · ${res.elapsedMs} ms${truncatedNote}`
          : `${res.total} 条 · ${res.elapsedMs} ms${truncatedNote}`
      )
      // 搜索结束后载入首条结果，空列表保留文件选择提示。
      if (reset) setTimeout(() => {
        if (res.results.length) previewSelected()
        else previewApiRef.current?.placeholder('选择左侧文件查看预览')
      }, 0)
    } catch (error) {
      if (seq !== seqRef.current) return
      if (reset) {
        setResults([])
        setSelectedPath(null)
        setHasMore(false)
        offsetRef.current = 0
      }
      statusText(pluginErrorMessage(error, '搜索失败，请调整关键词或检查搜索引擎。'), 'error')
      previewApiRef.current?.placeholder('搜索失败，请调整关键词或检查引擎设置')
      if (!reset && st.mode === 'quick') kitRef.current?.toast(error.message, 'error')
    } finally {
      if (seq === seqRef.current) {
        searchingRef.current = false
        setPending(false)
        setLoadingMore(false)
      }
    }
  }, [previewSelected])

  // —— 输入防抖（等价原 onQueryInput）——
  const onQueryInput = useCallback((value) => {
    if (unavailableOnLinux(reportRef.current)) return
    const text = String(value ?? '')
    setQuery(text)
    setPreviewOpen(false)
    stateRef.current = { ...stateRef.current, query: text }
    clearTimeout(timerRef.current)
    // Invalidate before the debounce window: Enter must never open the previous query's file.
    seqRef.current++
    resultsRef.current = []
    selectedPathRef.current = null
    resultScope.current = null
    searchingRef.current = Boolean(text.trim())
    setResults([])
    setSelectedPath(null)
    setHasMore(false)
    setLoadingMore(false)
    setPending(Boolean(text.trim()))
    offsetRef.current = 0
    if (!text.trim()) {
      renderIdle()
      return
    }
    statusText(`搜索中 · ${text.trim()}`, 'busy')
    previewApiRef.current?.placeholder('选择左侧文件查看预览')
    timerRef.current = setTimeout(() => void runSearch(true), stateRef.current.mode === 'quick' ? 120 : 220)
  }, [renderIdle, runSearch])

  // —— 列表滚动定位（树形 DOM 按 data-path 找行）——
  useEffect(() => {
    if (!selectedPath) return
    listRef.current?.querySelector(`[data-path="${cssPath(selectedPath)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selectedPath, results])

  // —— 文件操作 ——
  const dismissQuick = useCallback(() => {
    if (stateRef.current.mode === 'quick' && typeof api()?.ui?.dismissQuick === 'function') {
      api().ui.dismissQuick().catch(() => {})
    }
  }, [])

  const openTarget = useCallback(async (path, dismissAfter) => {
    if (openPending.current) return
    openPending.current = true
    try {
      await backend.open(path)
      kitRef.current?.toast('已打开', 'success')
      if (dismissAfter) dismissQuick()
    } catch (error) { kitRef.current?.toast(error.message, 'error') }
    finally { openPending.current = false }
  }, [dismissQuick])

  const isVisibleResult = useCallback(path => {
    const scope = resultScope.current
    const current = stateRef.current
    return scope && scope.mode === current.mode && scope.query === current.query.trim() && resultsRef.current.some(row => row.path === path)
  }, [])

  const openResult = useCallback(path => {
    if (isVisibleResult(path)) void openTarget(path, true)
  }, [isVisibleResult, openTarget])

  const activateSelected = useCallback(() => {
    const file = selectedFile()
    if (file) openResult(file.path)
  }, [openResult, selectedFile])

  const revealSelected = useCallback(async () => {
    const file = selectedFile()
    if (!file || !isVisibleResult(file.path)) return
    try {
      await backend.reveal(file.path)
      kitRef.current?.toast('已在文件管理器中定位', 'success')
    } catch (error) { kitRef.current?.toast(error.message, 'error') }
  }, [isVisibleResult, selectedFile])

  const copySelectedPath = useCallback(() => {
    const file = selectedFile()
    if (file && isVisibleResult(file.path)) void kitRef.current?.copy(file.path)
  }, [isVisibleResult, selectedFile])

  const askTrashFor = useCallback((file) => {
    if (!file?.path || !isVisibleResult(file.path)) return
    trashTargetRef.current = file
    setTrashText(`${file.name}（${file.path}）将移入系统废纸篓，可在废纸篓中恢复。`)
    if (dlgRef.current) {
      dlgRef.current.returnValue = ''
      dlgRef.current.showModal()
    }
  }, [isVisibleResult])
  const askTrash = () => askTrashFor(selectedFile())

  const confirmTrash = useCallback(async () => {
    const file = trashTargetRef.current
    trashTargetRef.current = null
    if (!file) return
    try {
      await backend.trash(file.path)
      kitRef.current?.toast('已移入废纸篓', 'success')
      const current = resultsRef.current
      const removedIdx = current.findIndex(row => row.path === file.path)
      const next = current.filter((row) => row.path !== file.path)
      const keepIdx = next.findIndex(row => row.path === selectedPathRef.current)
      const fallbackIdx = Math.min(Math.max(removedIdx, 0), next.length - 1)
      setResults(next)
      setSelectedPath(next.length ? next[keepIdx >= 0 ? keepIdx : fallbackIdx].path : null)
      setTimeout(previewSelected, 0)
    } catch (error) {
      kitRef.current?.toast(error.message, 'error')
    }
  }, [previewSelected])

  // —— 选择 / 导航（按可见顺序移动；收起的目录跳过）——
  const move = useCallback((delta) => {
    const visible = resultsRef.current.filter(row => row.path &&
      (stateRef.current.mode !== 'shell' || !collapsedRef.current.has(row.dir)))
    if (!visible.length) return
    const idx = visible.findIndex(row => row.path === selectedPathRef.current)
    const next = visible[Math.max(0, Math.min(idx + delta, visible.length - 1))]
    if (!next || next.path === selectedPathRef.current) return
    selectedPathRef.current = next.path
    setSelectedPath(next.path)
    if (stateRef.current.mode === 'shell') setTimeout(previewSelected, 0)
  }, [previewSelected])

  const toggleGroup = useCallback((dir) => {
    setCollapsedDirs(prev => {
      const next = new Set(prev)
      if (next.has(dir)) next.delete(dir)
      else next.add(dir)
      return next
    })
  }, [])

  // —— 引擎探测（等价原 probeProviders）——
  const probeProviders = useCallback(async () => {
    const revision = ++probeRevision.current
    if (!backendReady()) {
      statusText('后端接口不可用，请更新 eNest 壳子', 'error')
      return
    }
    if (!stateRef.current.query.trim()) statusText('', 'checking')
    try {
      const settings = prefsRef.current ?? PREF_DEFAULTS
      const report = await backend.providers({
        everythingPort: Number(settings.everythingPort) || 0,
        everythingAuth: String(settings.everythingAuth || '') || undefined
      })
      // 保存配置会重新探测。退出或新探测开始后，旧结果不能再改变页面。
      if (revision !== probeRevision.current) return
      reportRef.current = report
      if (!report.active) {
        resultScope.current = null
        clearTimeout(timerRef.current)
        seqRef.current++
        searchingRef.current = false
        setPending(false)
        setLoadingMore(false)
        // renderNoEngine：无引擎时列表给引导面板
        setResults([{ __idle: 'no-engine', platform: report.platform || '' }])
        setSelectedPath(null)
        setHasMore(false)
        statusText(report.platform === 'win32' ? '未检测到 Everything HTTP 服务' : '无可用引擎', 'error')
      } else if (stateRef.current.query.trim()) {
        if (!searchingRef.current) void runSearch(true)
      } else renderIdle()
    } catch (error) {
      if (revision !== probeRevision.current) return
      statusText(pluginErrorMessage(error, '搜索引擎探测失败，请检查引擎设置。'), 'error')
    }
  }, [renderIdle, runSearch])

  // —— Quick provider 注册（等价原 registerProvider）——
  const registerProvider = useCallback(() => {
    if (!api()?.contribute || !backendReady()) return
    api().contribute.registerQuickProvider?.({ id: 'anything', explain: '全盘文件搜索', fallbackFor: 'file-names' }).catch(() => {})
    return api().contribute.onQuickQuery?.(({ reqId, query: text }) => {
      const keyword = String(text || '').trim()
      const respond = (items) => { api().contribute.respondQuickQuery?.(reqId, items).catch(() => {}) }
      const st = stateRef.current
      const settings = st.settings
      if (!st.booted || keyword.length < 2) return respond([])
      if (providerCacheRef.current.query === keyword) return respond(providerCacheRef.current.items)
      backend.search(keyword, {
        limit: 8, sort: 'relevance',
        everythingPort: Number(settings.everythingPort) || 0,
        everythingAuth: String(settings.everythingAuth || '') || undefined
      })
        .then((res) => {
          const items = res.results.map((file) => ({
            id: file.path,
            title: file.name,
            subtitle: file.dir,
            explain: file.isDirectory ? '目录' : (file.ext ? `.${file.ext}` : '文件'),
            code: 'open-file',
            payload: { path: file.path }
          }))
          providerCacheRef.current = { query: keyword, items }
          respond(items)
        })
        .catch(() => respond([]))
    })
  }, [])

  // —— PluginKit 初始化 + 启动序列（latest-ref 桥接，hooks 规则：无条件执行）——
  const probeRef = useRef(probeProviders)
  probeRef.current = probeProviders
  const moveRef = useRef(move)
  moveRef.current = move
  const activateRef = useRef(activateSelected)
  activateRef.current = activateSelected
  const queryInputRef = useRef(onQueryInput)
  queryInputRef.current = onQueryInput

  useEffect(() => {
    const kit = PluginKit.create({
      title: 'Anything 文件搜索',
      height: 490,
      quickPlaceholder: '搜索全盘文件，如 报告 pdf…',
      onQuery: (value) => queryInputRef.current(value),
      onAction: (action) => {
        if (action === 'next') moveRef.current(1)
        else if (action === 'previous') moveRef.current(-1)
        else if (action === 'submit') void activateRef.current()
      }
    })
    kitRef.current = kit
    setMode(kit.mode)

    kit.onMode((m) => {
      if (stateRef.current.mode === m) return
      stateRef.current = { ...stateRef.current, mode: m }
      setMode(m)
      setPreviewOpen(false)
      if (stateRef.current.query.trim()) {
        queryInputRef.current(stateRef.current.query)
      }
    })

    const offEnter = api()?.onEnter?.(({ code, payload }) => {
      if (code === 'open-file' && payload && typeof payload === 'object' && typeof payload.path === 'string') {
        void openTargetRef.current(payload.path, true)
        return
      }
      const text = typeof payload === 'string' ? payload : payload?.type === 'text' && typeof payload.text === 'string' ? payload.text : ''
      if ((code === 'find' || code === 'find-selection') && text) {
        kit.setQuery(text)
        queryInputRef.current(text)
      } else if ((code === 'find' || code === 'find-selection') && kit.mode === 'shell') {
        queryRef.current?.focus()
      }
    })

    let alive = true
    let offProvider
    void (async () => {
      await kit.ready
      if (!alive) return
      // 偏好读取：私有 storage 优先；首次启动把旧壳设置一次性迁移过来
      let next = { ...PREF_DEFAULTS }
      let loaded = false
      try {
        const stored = await api()?.storage?.get?.(PREFS_KEY)
        if (stored && typeof stored === 'object') {
          next = { ...next, ...stored }
          loaded = true
        }
      } catch { /* storage 不可用时用默认值 */ }
      if (!alive) return
      if (!loaded) {
        try {
          const legacy = await Promise.all(LEGACY_SETTING_KEYS.map(key =>
            api()?.settings?.get?.(key).catch(() => undefined)))
          if (!alive) return
          const migrated = {}
          LEGACY_SETTING_KEYS.forEach((key, i) => {
            if (legacy[i] !== undefined && legacy[i] !== null) migrated[key] = legacy[i]
          })
          if (Object.keys(migrated).length) {
            next = { ...next, ...migrated }
            void api()?.storage?.set?.(PREFS_KEY, next).catch(() => {})
          }
        } catch { /* 旧设置不可读就用默认值 */ }
      }
      prefsRef.current = next
      setPrefs(next)
      await probeRef.current()
      if (!alive) return
      setBooted(true)
      if (!unavailableOnLinux(reportRef.current)) offProvider = registerProvider()
      // MCP 工具注册：业务初始化完成后一次，不等页面可见（MCP 冷启动页面隐藏）；
      // 复用 backend.call 通道，不依赖首搜结果。宿主不支持或握手失败时静默降级。
      registerAnythingMcp().catch(() => {})
    })().catch(() => {
      if (!alive) return
      setBooted(true)
      statusText('搜索初始化失败，请重新打开文件搜索。', 'error')
    })
    return () => {
      alive = false
      clearTimeout(timerRef.current)
      seqRef.current++
      probeRevision.current++
      offEnter?.()
      offProvider?.()
      kit.destroy?.()
      kitRef.current = null
    }
  }, [registerProvider])
  const openTargetRef = useRef(openTarget)
  openTargetRef.current = openTarget

  // —— 偏好设置弹框：草稿编辑，保存写回私有 storage ——
  const openPrefs = () => {
    setDraft({ ...prefsRef.current })
    setPrefsStatus(null)
    setPrefsOpen(true)
  }
  const savePrefs = async (event) => {
    event.preventDefault()
    if (prefsSavingRef.current) return
    const limit = Number(draft.resultLimit)
    const port = Number(draft.everythingPort)
    if (!Number.isInteger(limit) || limit < 20 || limit > 500) {
      setPrefsStatus({ error: true, message: '单次结果上限须为 20 至 500 的整数。' })
      document.getElementById('anything-prefs-limit')?.focus()
      return
    }
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      setPrefsStatus({ error: true, message: '服务端口须为 0 至 65535 的整数。' })
      document.getElementById('anything-prefs-port')?.focus()
      return
    }
    const next = { resultLimit: limit, everythingPort: port, everythingAuth: String(draft.everythingAuth ?? '') }
    prefsSavingRef.current = true
    setPrefsStatus({ message: '正在保存…' })
    try {
      const storage = api()?.storage
      if (!storage?.commit) throw new Error('插件存储不可用')
      await storage.commit([{ op: 'set', key: PREFS_KEY, value: next }])
    } catch {
      setPrefsStatus({ error: true, message: '设置保存失败，未将修改应用到搜索。' })
      return
    } finally {
      prefsSavingRef.current = false
    }
    const engineConfigChanged = next.everythingPort !== prefsRef.current.everythingPort
      || next.everythingAuth !== prefsRef.current.everythingAuth
    prefsRef.current = next
    setPrefs(next)
    setPrefsOpen(false)
    kitRef.current?.toast('设置已保存', 'success')
    if (engineConfigChanged) void probeRef.current()
  }

  // —— 渲染辅助 ——
  const tokens = parseQuery(query)
  const engineReport = reportRef.current
  const engineActive = engineReport?.providers?.find((item) => item.id === engineReport?.active)
  const rows = results
  const idleView = rows.length === 1 && rows[0]?.__idle === 'no-engine'
  /** 三种空态互斥：无引擎（提示安装）、还在搜（加载提示）、搜完了没命中（换词建议）。 */
  const hasQuery = Boolean(query.trim())
  const checking = !hasQuery && status.kind !== 'error' && (!booted || status.kind === 'checking')
  const noMatch = booted && hasQuery && !pending && rows.length === 0 && !idleView
  const showIdle = rows.length === 0 || idleView
  /** shell 模式结果按目录一层分组；quick 保持紧凑平铺 */
  const groups = mode === 'shell' && !showIdle && !pending ? groupByDir(rows) : null

  const inputHandlers = {
    onChange: (event) => {
      kitRef.current?.setQuery(event.target.value)
      onQueryInput(event.target.value)
    },
    onKeyDown: (e) => {
      if (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat) return
      if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
      else if (e.key === 'Enter') {
        e.preventDefault()
        if (e.metaKey || e.ctrlKey) void revealSelected()
        else void activateSelected()
      } else if (e.key === 'Escape' && e.target.value) {
        e.preventDefault()
        kitRef.current?.setQuery('')
        onQueryInput('')
      }
    }
  }

  const pickScope = async () => {
    if (directoryRef.current) {
      directoryRef.current = ''
      setDirectory('')
      setScopeLabel('范围：全盘')
      setScopeTitle('限定搜索目录（Spotlight 内限定该目录索引）')
      if (stateRef.current.query.trim()) void runSearch(true)
      return
    }
    const [picked] = await api()?.localFiles?.pick?.({ kind: 'directory' }) ?? []
    if (picked) await api().localFiles.release?.([picked.id]).catch(() => {})
    if (picked?.displayPath) {
      directoryRef.current = picked.displayPath
      setDirectory(picked.displayPath)
      setScopeLabel(`范围：${picked.name || picked.displayPath}`)
      setScopeTitle(`点击清除范围（当前 ${picked.displayPath}）`)
      if (stateRef.current.query.trim()) void runSearch(true)
    }
  }

  const onSortChange = (e) => {
    setSort(e.target.value)
    sortRef.current = e.target.value
    if (stateRef.current.query.trim()) void runSearch(true)
  }

  // —— 文件行（平铺与树形共用）：右键菜单 + 行内打开 ——
  const renderFileRow = (file, index, tree) => (
    <div
      key={file.path + '#' + index}
      data-path={file.path}
      className={'row' + (tree ? ' tree-row' : '') + (file.path === selectedPath ? ' active' : '')}
      role="option"
      aria-selected={file.path === selectedPath ? 'true' : 'false'}
      data-row-actions
      style={{ '--i': Math.min(index, 16) }}
      onClick={() => {
        setSelectedPath(file.path)
        selectedPathRef.current = file.path
        if (mode === 'shell') setTimeout(previewSelected, 0)
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        setSelectedPath(file.path)
        selectedPathRef.current = file.path
        PluginKit.openMenu(event, [
          ['open', '打开'],
          ['reveal', '在文件夹中定位'],
          ['copy-path', '复制路径'],
          { sep: true },
          ['trash', '移入废纸篓', { danger: true }],
        ], (key) => {
          if (!isVisibleResult(file.path)) return
          if (key === 'open') openResult(file.path)
          if (key === 'reveal') void backend.reveal(file.path).then(() => kitRef.current?.toast('已在文件管理器中定位', 'success')).catch((error) => kitRef.current?.toast(error.message, 'error'))
          if (key === 'copy-path') void kitRef.current?.copy(file.path)
          if (key === 'trash') askTrashFor(file)
        }, { align: 'end' })
      }}
    >
      <span className="ficon-slot" dangerouslySetInnerHTML={{ __html: fileIcon(file) }}></span>
      <span className="row-main">
        <span className="name" dangerouslySetInnerHTML={{ __html: nameHtml(file, tokens) }}></span>
        <span className="where">{file.dir}</span>
      </span>
      <span className="meta">
        {[formatWhen(file.mtimeMs), formatSize(file.size, file.isDirectory)].filter(Boolean).join(' · ')}
      </span>
      <span className="pk-row-actions row-actions" onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
        <button type="button" className="pk-btn pk-btn-sm" onClick={() => openResult(file.path)}>打开</button>
      </span>
    </div>
  )

  // —— 目录组头：收起/展开 + 右键（定位、复制路径）——
  const renderGroupHead = (dir, count) => {
    const collapsed = collapsedDirs.has(dir)
    return (
      <div className="tree-group-head" key={`g:${dir}`}>
        <button
          type="button"
          className="tree-toggle"
          aria-expanded={!collapsed}
          aria-label={collapsed ? `展开 ${dir}` : `收起 ${dir}`}
          title={collapsed ? `展开 ${dir}` : `收起 ${dir}`}
          onClick={() => toggleGroup(dir)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat) return
            if (e.key === 'ArrowRight' && collapsed) { e.preventDefault(); toggleGroup(dir) }
            else if (e.key === 'ArrowLeft' && !collapsed) { e.preventDefault(); toggleGroup(dir) }
          }}
        >
          {collapsed ? '展开' : '收起'}
        </button>
        <span
          className="tree-dir"
          title={dir}
          onContextMenu={(event) => {
            event.preventDefault()
            PluginKit.openMenu(event, [
              ['reveal-dir', '在文件夹中定位'],
              ['copy-dir', '复制路径'],
            ], (key) => {
              if (key === 'reveal-dir') void backend.reveal(dir).then(() => kitRef.current?.toast('已在文件管理器中定位', 'success')).catch((error) => kitRef.current?.toast(error.message, 'error'))
              if (key === 'copy-dir') void kitRef.current?.copy(dir)
            }, { align: 'end' })
          }}
        >{dir}</span>
        <span className="tree-count" aria-hidden="true">{count}</span>
      </div>
    )
  }

  return (
    <main className="app" data-preview-open={previewOpen || undefined} data-search-stage={mode === 'shell' && !hasQuery ? 'start' : 'results'}
      data-preview={mode === 'shell' && hasQuery && !showIdle && Boolean(selectedPath) || undefined}>
      <header className="shell-only">
        <div className="searchbar">
          <div className="searchbox">
            <span className="searchbox-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('search', 16) }} />
          <input
            id="query" ref={queryRef} type="search" value={query}
            placeholder={hasQuery ? '搜索文件名' : '输入文件名或关键词'}
            aria-label="搜索文件" data-input-context="editor" {...inputHandlers}
          />
          </div>
          <select id="sort" aria-label="排序" value={sort} onChange={onSortChange}>
            <option value="relevance">相关度</option>
            <option value="name">名称</option>
            <option value="mtime">修改时间</option>
            <option value="size">大小</option>
          </select>
          <button id="scope-pick" type="button" className="pk-btn pk-btn-sm" title={scopeTitle} onClick={pickScope}><span>{scopeLabel}</span></button>
          <Button className="anything-settings-trigger" onClick={openPrefs}>设置</Button>
        </div>
        <div className="header-meta" role="status">
          {checking ? '正在检测搜索服务…' : pending ? '正在搜索…' : status.text}
        </div>
        {!hasQuery && !checking && engineActive && <div className="search-starters" role="group" aria-label="按文件类型搜索">
          {['*.pdf', '*.docx', '*.xlsx', '*.png', '*.md', '*.zip'].map(pattern => (
            <button key={pattern} type="button" onClick={() => {
              kitRef.current?.setQuery(pattern)
              onQueryInput(pattern)
              queryRef.current?.focus()
            }}>{pattern}</button>
          ))}
        </div>}
      </header>
      <div className="workspace" hidden={mode === 'shell' && !hasQuery && (checking || (!idleView && status.kind !== 'error'))}>
        <section className="results-col" data-paged={hasMore || undefined}>
          {mode === 'quick' && <header className="anything-quick-tools">
            <span>全盘 · 相关度</span>
            <Button size="sm" aria-haspopup="dialog" onClick={openPrefs}>设置</Button>
          </header>}
          <div
            id="list" ref={listRef} role="listbox" tabIndex={0} aria-label="搜索结果" aria-busy={pending || loadingMore || undefined}
            onKeyDown={(e) => {
              if (e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat || e.target.closest('button, [role="menu"], [role="menuitem"]')) return
              if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
              else if (e.key === 'Enter') { e.preventDefault(); void activateSelected() }
            }}
          >
            {checking && mode === 'quick' ? (
              <div className="pk-loading-state" role="status">正在检测搜索引擎…</div>
            ) : pending && !rows.length ? (
              <div className="pk-loading-state" role="status">正在搜索…</div>
            ) : showIdle ? (
              idleView ? (
                <div className="pk-empty-state">
                  <strong className="pk-empty-title">
                    {rows[0].platform === 'win32' ? '需要 Everything 提供搜索引擎' : '当前平台暂无可用搜索引擎'}
                  </strong>
                  <p className="pk-empty-hint">
                    {rows[0].platform === 'win32'
                      ? mode === 'quick' ? '在 Everything 中启用 HTTP 服务器，然后在「设置」中填入端口。' : '安装 Everything（voidtools.com），在选项中启用 HTTP 服务器，然后在偏好设置填入端口。'
                      : rows[0].platform === 'darwin' ? '请检查系统的 Spotlight 搜索服务。' : '文件搜索需要 macOS 的 Spotlight 或 Windows 的 Everything。'}
                  </p>
                  <Button size="sm" onClick={openPrefs}>设置</Button>
                </div>
              ) : status.kind === 'error' ? (
                <div className="pk-empty-state">
                  <strong className="pk-empty-title">{hasQuery ? '搜索失败' : '搜索引擎暂不可用'}</strong>
                  <p className="pk-empty-hint">{status.text}</p>
                  <Button size="sm" onClick={openPrefs}>设置</Button>
                </div>
              ) : noMatch ? (
                <div className="pk-empty-state">
                  <strong className="pk-empty-title">没有匹配的文件</strong>
                  {mode === 'quick' && <p className="pk-empty-hint">试试缩短关键词或去掉排除项。</p>}
                </div>
              ) : (
                <div className="pk-empty-state">
                  <strong className="pk-empty-title">输入文件关键词开始搜索</strong>
                  <p className="pk-empty-hint">{mode === 'quick' || !directory ? '当前范围为全盘' : scopeLabel}</p>
                </div>
              )
            ) : groups ? (
              /* 树形：目录组头（可收起）+ 组内文件行；目录信息由组头表达，行内不再重复 */
              groups.map(({ dir, files }) => (
                <div className="tree-group" key={`grp:${dir}`} data-collapsed={collapsedDirs.has(dir) ? 'true' : 'false'}>
                  {renderGroupHead(dir, files.length)}
                  {!collapsedDirs.has(dir) && files.map((file) => {
                    const index = rows.indexOf(file)
                    return renderFileRow(file, index, true)
                  })}
                </div>
              ))
            ) : (
              rows.map((file, index) => renderFileRow(file, index, false))
            )}
          </div>
          {hasQuery && !showIdle && !pending && <span className="quick-only quick-search-status" role="status">{status.text}</span>}
          {selectedPath && !pending && <div className="anything-selected">
            <span title={selectedPath}>{selectedPath}</span>
            <Button size="sm" onClick={() => void revealSelected()}>定位</Button>
            {mode === 'shell' && <Button className="anything-show-preview" size="sm" onClick={() => setPreviewOpen(true)}>预览</Button>}
            <MoreMenu label="更多" ariaLabel="文件操作" items={[
              { key: 'copy', label: '复制路径', onSelect: copySelectedPath },
              { key: 'trash', label: '移入废纸篓', danger: true, onSelect: askTrash },
            ]} />
          </div>}
          <button id="more" type="button" className="pk-btn pk-btn-sm" hidden={!hasMore} aria-controls="list"
            aria-disabled={loadingMore || undefined} onClick={() => void runSearch(false)}>{loadingMore ? <><span className="enest-runner" aria-hidden="true" />载入中…</> : '载入更多'}</button>
        </section>
        <aside className="anything-preview shell-only">
          <Button className="anything-preview-back" size="sm" onClick={() => {
            setPreviewOpen(false)
            requestAnimationFrame(() => listRef.current?.focus({ preventScroll: true }))
          }}>返回结果</Button>
          <div id="preview" ref={previewRef} aria-label="文件预览" />
        </aside>
      </div>
      <SettingsFrame open={prefsOpen} onClose={() => { if (!prefsSavingRef.current) setPrefsOpen(false) }}
        title="文件搜索设置" closeLabel="关闭" status={prefsStatus}>
          <form className="prefs-form" noValidate onSubmit={(e) => void savePrefs(e)}>
            <SettingsGroup title="搜索结果">
              <SettingsRow label="单次结果上限（条）" note="20 至 500 条" htmlFor="anything-prefs-limit">
              <Input id="anything-prefs-limit" type="number" min={20} max={500} value={draft.resultLimit}
                onChange={(e) => setDraft(d => ({ ...d, resultLimit: e.target.value }))} />
              </SettingsRow>
            </SettingsGroup>
            {engineActive && <SettingsGroup title="搜索服务">
              <SettingsRow label="当前搜索引擎"><span>{engineActive.label}</span></SettingsRow>
            </SettingsGroup>}
            {(engineReport?.platform === 'win32' || engineReport?.active === 'everything') && <SettingsGroup title="Everything 搜索服务">
              <SettingsRow label="HTTP 端口" note="设为 0 时停用。保存后重新探测搜索引擎。" htmlFor="anything-prefs-port">
              <Input id="anything-prefs-port" type="number" min={0} max={65535} value={draft.everythingPort}
                onChange={(e) => setDraft(d => ({ ...d, everythingPort: e.target.value }))} />
              </SettingsRow>
              <SettingsRow label="HTTP 认证" note="未启用认证时留空。" htmlFor="anything-prefs-auth">
              <Input id="anything-prefs-auth" type="password" autoComplete="off" placeholder="用户名:密码" value={draft.everythingAuth}
                onChange={(e) => setDraft(d => ({ ...d, everythingAuth: e.target.value }))} />
              </SettingsRow>
            </SettingsGroup>}
            <div className="dialog-actions">
              <Button disabled={prefsStatus?.message === '正在保存…'} onClick={() => setPrefsOpen(false)}>取消</Button>
              <Button type="submit" variant="primary" disabled={prefsStatus?.message === '正在保存…'}>{prefsStatus?.message === '正在保存…' && <span className="enest-runner" aria-hidden="true" />}保存</Button>
            </div>
          </form>
      </SettingsFrame>
      <dialog id="confirm-trash" ref={dlgRef} onClose={(event) => {
        if (event.currentTarget.returnValue === 'ok') void confirmTrash()
        else trashTargetRef.current = null
      }}>
        <h2>移入废纸篓</h2>
        <p id="trash-text">{trashText}</p>
        <div className="dialog-actions">
          <button id="trash-cancel" className="pk-btn" onClick={() => dlgRef.current?.close('')}>取消</button>
          <button id="trash-ok" className="pk-btn pk-btn-danger" onClick={() => dlgRef.current?.close('ok')}>移入废纸篓</button>
        </div>
      </dialog>
    </main>
  )
}
