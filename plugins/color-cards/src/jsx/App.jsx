/**
 * 配色卡主界面（分类侧栏、色系筛选与可开合的检查器）。
 *
 * 三个区域：分类导航、色卡网格和检查器。数据流集中在这里——
 *   records  分类 ID → 卡片数组，来自 library.js 的内置库或 online.js 的联网页
 *   cards     当前分类的卡片（「全部」是五个内置分类的拼接）
 *   favorites 收藏快照，与卡片数据分离，取消收藏不影响正在浏览的列表
 *
 * 内置分类首次进入时加载，其余在首帧之后空闲预取，这样侧栏计数与跨分类搜索
 * 在离线状态下就完整可用。联网分类只在用户切过去后按需请求，失败不清空已有本地数据。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CategoryNav } from './CategoryNav.jsx'
import { cardTitle } from '../js/title.js'
import { CardGrid } from './CardGrid.jsx'
import { DetailPanel } from './DetailPanel.jsx'
import { SettingsDialog } from './SettingsDialog.jsx'
import { Button, Input, Select } from '../ui/index.jsx'
import {
  CATEGORIES, addFavorite, filterCards, loadCategory, onFavoritesChange, readFavorites, removeFavorite
} from '../js/library.js'
import { describeFailure, fetchList } from '../js/online.js'
import { exportBaseName, renderPalettePng, saveImage, saveText, toCss, toJson, toMarkdown } from '../js/exporter.js'
import { parseColor, rgbToHsl, toHex, toHslString, toRgbString } from '../js/color.js'
import { registerColorCardsMcp } from '../js/mcp.mjs'
import { logDebug, errorText } from '@enest/plugin-kit/log'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'

const BUILTIN_IDS = CATEGORIES.filter(item => !item.remote).map(item => item.id)

// 按每张卡包含的颜色筛选，中性色独立成组，红色区间跨越零度。
const HUES = [
  ['红', '#e15e63'], ['橙', '#eb914f'], ['黄', '#ebcd50'], ['绿', '#62b477'],
  ['青', '#41bebe'], ['蓝', '#5085e1'], ['紫', '#a073d5'], ['粉', '#da72a4'], ['灰', '#92979d']
]
function colorFamily(value) {
  const rgb = parseColor(value)
  if (!rgb) return -1
  const { h, s, l } = rgbToHsl(rgb)
  if (s < 0.12 || l < 0.05 || l > 0.96) return 8
  return [16, 44, 74, 159, 194, 253, 293, 345, 361].findIndex(end => h < end) % 8
}

const DEFAULT_SETTINGS = {
  copyFormat: 'hex-upper',
  columns: '0',
  cardHeight: 152,
  rememberCategory: true,
  autoLoadOnline: false,
  lastCategory: ''
}

function hostApi() {
  return globalThis.enest || globalThis.zapi
}

/** 按设置把颜色转成剪贴板文本；无法解析时原样返回，不吞掉用户的数据。 */
function formatColor(color, format) {
  const rgb = parseColor(color)
  if (!rgb) return color
  if (format === 'rgb') return toRgbString(rgb)
  if (format === 'hsl') return toHslString(rgb)
  // 数据里统一存小写便于检索；默认复制大写，与界面显示一致。旧偏好里的 'hex' 按大写处理。
  const hex = toHex(rgb)
  return format === 'hex-lower' ? hex : hex.toUpperCase()
}

export function App() {
  const api = hostApi()
  const kitRef = useRef(null)

  const [settings, setSettings] = useState(DEFAULT_SETTINGS)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [active, setActive] = useState('all')
  const [family, setFamily] = useState(-1)
  const [query, setQuery] = useState('')
  const [records, setRecords] = useState({})
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [favorites, setFavorites] = useState([])
  const [online, setOnline] = useState({ page: 0, totalPages: 0, state: 'idle', error: '' })
  const [blindType, setBlindType] = useState('deuteranopia')
  const [detailOpen, setDetailOpen] = useState(false)
  // 每个分类的在途 Promise：并发进入同一个分类时不重复 import，也不重复 setState。
  const pendingRef = useRef(new Map())

  const favoriteIds = useMemo(() => new Set(favorites.map(item => item.id)), [favorites])

  const currentCards = useMemo(() => {
    if (active === 'favorites') return favorites
    if (active === 'all') return BUILTIN_IDS.flatMap(id => records[id] ?? [])
    return records[active] ?? []
  }, [active, favorites, records])

  const visibleCards = useMemo(() => {
    const matches = filterCards(currentCards, query)
    if (family < 0) return matches
    return matches.filter(card => card.colors.some(color => colorFamily(color) === family))
  }, [currentCards, query, family])
  const selected = useMemo(() => visibleCards.find(card => card.id === selectedId) ?? null, [selectedId, visibleCards])

  const counts = useMemo(() => {
    const result = { favorites: favorites.length, all: 0 }
    for (const id of BUILTIN_IDS) {
      result[id] = records[id]?.length ?? 0
      result.all += result[id]
    }
    return result
  }, [favorites, records])

  /* —— 内置分类：去重加载 —— */

  const ensureCategory = useCallback(async (categoryId) => {
    if (!BUILTIN_IDS.includes(categoryId)) return []
    const inFlight = pendingRef.current.get(categoryId)
    if (inFlight) return inFlight
    const pending = loadCategory(categoryId)
      .then(items => {
        // 分类数据按 id 归并：即便同一分类被重复拉取，列表里也不会出现重复卡片。
        setRecords(prev => {
          const merged = new Map((prev[categoryId] ?? []).map(card => [card.id, card]))
          for (const card of items) merged.set(card.id, card)
          return { ...prev, [categoryId]: [...merged.values()] }
        })
        return items
      })
      .catch(error => {
        // 失败后移除在途记录，用户重新进入分类时可以再试。
        pendingRef.current.delete(categoryId)
        throw error
      })
    pendingRef.current.set(categoryId, pending)
    return pending
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setLoadError('')
    const targets = active === 'all' ? BUILTIN_IDS : BUILTIN_IDS.includes(active) ? [active] : []
    Promise.all(targets.map(ensureCategory))
      .catch(error => { if (!cancelled) setLoadError(pluginErrorMessage(error, '请重新选择这个分类，或重新打开插件。')) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [active, ensureCategory])

  // 空闲时把剩下的内置分类也取进来：侧栏计数和跨分类搜索不必等用户点过去。
  useEffect(() => {
    const idle = window.requestIdleCallback ?? (callback => setTimeout(callback, 200))
    const handle = idle(() => {
      for (const id of BUILTIN_IDS) ensureCategory(id).catch(e => { /* 计数失败不打扰浏览，留 debug 级线索 */ logDebug('category', `预取分类 ${id} 失败：${errorText(e)}`) })
    })
    return () => (window.cancelIdleCallback ?? clearTimeout)(handle)
  }, [ensureCategory])

  /* —— 设置与收藏初始化 —— */

  useEffect(() => {
    const kit = window.PluginKit.create({
      title: '配色卡',
      prefs: true,
      prefsKey: 'colorcards.prefs.v1',
      defaults: DEFAULT_SETTINGS
    })
    kitRef.current = kit
    kit.ready?.then(values => {
      if (!values) return
      setSettings({ ...DEFAULT_SETTINGS, ...values })
      const remembered = String(values.lastCategory ?? '')
      if (values.rememberCategory !== false && ['all', 'favorites', 'online', ...BUILTIN_IDS].includes(remembered)) {
        setActive(remembered)
      }
    }).catch(e => { /* 读不到偏好就用默认值，不让提示堆积 */ logDebug('prefs', `偏好读取失败，使用默认值：${errorText(e)}`) })
    readFavorites().then(setFavorites).catch(() => setFavorites([]))
    // MCP 工具写入收藏后界面要跟着变：订阅与读写层共用同一条广播。
    const offFavorites = onFavoritesChange(setFavorites)
    // MCP 冷启动页面是隐藏的，注册不能等 onEnter 或用户可见。
    registerColorCardsMcp().catch(e => { /* 未开 MCP 服务时注册失败不影响界面 */ logDebug('mcp', `MCP 工具注册失败：${errorText(e)}`) })
    return () => {
      offFavorites()
      kit.destroy?.()
    }
  }, [])

  const setPref = useCallback((key, value) => {
    setSettings(prev => ({ ...prev, [key]: value }))
    kitRef.current?.setPref?.(key, value)
  }, [])

  /* —— 联网分类 —— */

  const loadOnline = useCallback(async (page = 1) => {
    setOnline(prev => ({ ...prev, state: 'loading', error: '' }))
    try {
      const result = await fetchList(page)
      setRecords(prev => {
        // 翻页失败后重试、或同一页被拉两次时，按 id 归并，避免重复卡片。
        const merged = new Map(page === 1 ? [] : (prev.online ?? []).map(card => [card.id, card]))
        for (const card of result.cards) merged.set(card.id, card)
        return { ...prev, online: [...merged.values()] }
      })
      setOnline({
        page: result.page,
        totalPages: result.pager?.totalPages ?? result.page,
        state: 'ready',
        error: ''
      })
    } catch (error) {
      setOnline(prev => ({ ...prev, state: 'failed', error: describeFailure(error) }))
    }
  }, [])

  useEffect(() => {
    if (active !== 'online' || online.state !== 'idle') return
    if (settings.autoLoadOnline) void loadOnline(1)
  }, [active, online.state, settings.autoLoadOnline, loadOnline])

  /* —— 选择跟随列表变化 —— */

  /**
   * 列表可能分多批到齐（「全部」会依次拼入五个分类，每个分类单独 set），
   * 所以选中项只在两种情况下改：用户主动换了分类/搜索词，或当前选中已不在列表里。
   * 数据陆续到达期间不抢占用户已经选好的卡。
   */
  const selectionKey = family + `${active}\u0000${query}`
  const lastKeyRef = useRef('')
  useEffect(() => {
    const keyChanged = lastKeyRef.current !== selectionKey
    lastKeyRef.current = selectionKey
    // 取消无结果的筛选时，选中值已经为空，直接从当前列表恢复第一项。
    if (keyChanged || !selected) setSelectedId(visibleCards[0]?.id ?? '')
  }, [selected, selectionKey, visibleCards])

  /* —— 操作 —— */

  // 双击、回车和底栏都以发起时的色卡及格式为准。每张卡只允许一次在途写入。
  const copyTimers = useRef(new Map())
  const [copyResults, setCopyResults] = useState(() => new Map())
  useEffect(() => {
    const timers = copyTimers.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [])

  const copyText = useCallback(async (card, color) => {
    if (!card || !color) return false
    const text = formatColor(color, settings.copyFormat)
    const name = cardTitle(card)
    try {
      if (!await api?.clipboard?.writeText?.(text)) throw new Error('未能写入剪贴板，请重试')
      kitRef.current?.toast(name + ' · 已复制 ' + text, 'success')
      return true
    } catch (error) {
      kitRef.current?.toast(name + ' · 复制失败：' + (error?.message || error), 'error')
      return false
    }
  }, [api, settings.copyFormat])

  /** 详情里点色块也按设置里的复制格式写入，保持一致。 */
  const copyColor = useCallback(color => copyText(selected, color), [copyText, selected])

  const copyCardColor = useCallback(async card => {
    const timers = copyTimers.current
    const id = card.id
    if (timers.get(id) === null) return
    clearTimeout(timers.get(id))
    timers.set(id, null)
    setCopyResults(previous => new Map(previous).set(id, 'pending'))
    const ok = await copyText(card, card.colors[0])
    if (!timers.has(id)) return
    setCopyResults(previous => new Map(previous).set(id, ok ? 'copied' : 'failed'))
    timers.set(id, setTimeout(() => {
      timers.delete(id)
      setCopyResults(previous => {
        const next = new Map(previous)
        next.delete(id)
        return next
      })
    }, ok ? 1200 : 5000))
  }, [copyText])

  const toggleFavorite = useCallback(async (card) => {
    if (!card) return
    try {
      if (favoriteIds.has(card.id)) {
        const result = await removeFavorite(card.id)
        setFavorites(result.list)
        kitRef.current?.toast('已取消收藏')
      } else {
        const result = await addFavorite(card)
        setFavorites(result.list)
        kitRef.current?.toast('已加入收藏')
      }
    } catch (error) {
      kitRef.current?.toast(`收藏保存失败：${error?.message || error}`, 'error')
    }
  }, [favoriteIds])

  const exportCard = useCallback(async (kind) => {
    if (!selected) return
    const baseName = exportBaseName(selected)
    try {
      if (kind === 'png') {
        const saved = await saveImage(api, { filename: `${baseName}.png`, dataUrl: renderPalettePng(selected) })
        if (saved?.ok) kitRef.current?.toast('已导出色条 PNG')
        return
      }
      // 导出的 CSS 与 JSON 用小写 HEX（样式表与数据文件的通行写法），不跟随剪贴板的大小写偏好。
      const content = kind === 'css' ? toCss(selected)
        : kind === 'json' ? toJson(selected) : toMarkdown(selected)
      const extension = kind === 'css' ? 'css' : kind === 'json' ? 'json' : 'md'
      const saved = await saveText(api, { filename: `${baseName}.${extension}`, content })
      if (saved?.ok) kitRef.current?.toast(`已导出 ${extension.toUpperCase()}`)
    } catch (error) {
      kitRef.current?.toast(`导出失败：${error?.message || error}`, 'error')
    }
  }, [api, selected])

  // 检查器在大窗内联，窄窗覆盖色卡，按 Escape 可返回浏览。
  useEffect(() => {
    if (!detailOpen || settingsOpen) return
    const close = event => {
      if (event.key === 'Escape' && !event.defaultPrevented) setDetailOpen(false)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [detailOpen, settingsOpen])

  const chooseCard = useCallback((card) => {
    setSelectedId(card.id)
  }, [])

  /* —— 联网分类的逐个加载入口 —— */

  const scrollRef = useRef(null)
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }) }, [selectionKey])
  const sentinelRef = useRef(null)
  useEffect(() => {
    if (active !== 'online' || online.state !== 'ready') return
    const node = sentinelRef.current
    if (!node || online.page >= online.totalPages) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void loadOnline(online.page + 1)
    }, { rootMargin: '240px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [active, online.page, online.state, online.totalPages, loadOnline])

  const onlineLoading = active === 'online' && online.state === 'loading'
  const onlineIdle = active === 'online' && online.state === 'idle'
  const onlineFailed = active === 'online' && online.state === 'failed'
  const displayError = onlineFailed ? online.error : loadError
  // 筛选结果为空时收起检查器和遮罩，恢复选中后沿用用户的展开偏好。
  const canInspect = Boolean(selected) && !displayError && !onlineIdle
  const inspecting = detailOpen && canInspect
  const wasInspecting = useRef(false)
  useEffect(() => {
    if (inspecting && !wasInspecting.current && window.matchMedia('(max-width: 1080px)').matches) {
      document.querySelector('.cc-detail-close')?.focus()
    } else if (!inspecting && wasInspecting.current) {
      scrollRef.current?.querySelector('.cc-card.is-active')?.focus()
    }
    wasInspecting.current = inspecting
  }, [inspecting])

  function changeCategory(id) {
    setActive(id)
    setFamily(-1)
    setQuery('')
    setDetailOpen(false)
    setPref('lastCategory', id)
  }
  const categoryOptions = [
    { value: 'all', label: '全部配色' },
    ...CATEGORIES.map(item => ({ value: item.id, label: item.label })),
    { value: 'favorites', label: '我的收藏' },
  ]

  return (
    <div className="cc-app" data-inspecting={inspecting}>
      <CategoryNav
        categories={CATEGORIES}
        counts={counts}
        active={active}
        onlinePages={online.totalPages}
        onSelect={changeCategory}
      >
          <div className="cc-hues" role="group" aria-label="按色系筛选">
            <button type="button" aria-pressed={family < 0} onClick={() => setFamily(-1)}>全部色系</button>
            {HUES.map(([label, color], index) => (
              <button key={label} type="button" title={label + '色系'} aria-label={label + '色系'}
                aria-pressed={index === family} style={{ '--hue': color }} onClick={() => setFamily(index === family ? -1 : index)} />
            ))}
          </div>
      </CategoryNav>

      <section className="cc-main" aria-label="配色卡列表">
        <header className="cc-toolbar">
          <h2 className="cc-current-name">{CATEGORIES.find(entry => entry.id === active)?.label ?? (active === 'favorites' ? '我的收藏' : '全部配色')}</h2>
          <Select className="cc-narrow" ariaLabel="配色卡分类" value={active} onChange={changeCategory} options={categoryOptions} />
          <Input
            type="search"
            value={query}
            placeholder="搜索名称或色值"
            aria-label="搜索配色卡"
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="cc-toolbar-actions">
            <Select className="cc-narrow" ariaLabel="筛选色系" value={String(family)} onChange={value => setFamily(Number(value))}
              options={[{ value: '-1', label: family < 0 ? '筛选色系' : '清除筛选' }, ...HUES.map(([name], i) => ({ value: String(i), label: name + '色系' }))]} />
            <span className="cc-count">{visibleCards.length} 张</span>
            {active === 'online' && online.state === 'ready' && (
              <Button size="sm" onClick={() => void loadOnline(1)} disabled={onlineLoading}>
                {onlineLoading ? <><span className="enest-runner" aria-hidden="true" />加载中…</> : '刷新'}
              </Button>
            )}
            <Button size="sm" variant="ghost" className="cc-inspect-toggle" pressed={inspecting}
              aria-expanded={inspecting} onClick={() => setDetailOpen(open => !open)} disabled={!canInspect}>{inspecting ? '收起' : '检查器'}</Button>
            <Button onClick={() => setSettingsOpen(true)}>设置</Button>
          </div>
        </header>

        <div className="cc-scroll" ref={scrollRef}>
          {onlineIdle ? (
            <div className="pk-empty-state">
              <strong className="pk-empty-title">配色大全需要联网</strong>
              <p className="pk-empty-hint">
                这一类来自第三方配色站，按页读取，需要授权网络访问。其余分类已离线保存在插件里，随时可用。
              </p>
              <Button variant="primary" onClick={() => void loadOnline(1)}>加载配色大全</Button>
            </div>
          ) : (
            <CardGrid
              cards={visibleCards}
              activeId={selectedId}
              favoriteIds={favoriteIds}
              emptyFavorites={active === 'favorites' && !favorites.length}
              loading={loading || onlineLoading}
              error={displayError}
              columns={settings.columns === '0' ? 0 : Number(settings.columns)}
              cardHeight={Number(settings.cardHeight) || 120}
              onSelect={chooseCard}
              onCopy={copyCardColor}
              copyResults={copyResults}
              onToggleFavorite={toggleFavorite}
              sentinelRef={active === 'online' ? sentinelRef : null}
            />
          )}
          {active === 'online' && online.state === 'ready' && online.totalPages > 1 && (
            <p className="cc-pager">
              第 {online.page} / {online.totalPages} 页
              {online.page < online.totalPages ? ' · 继续下拉加载' : ' · 已到最后一页'}
            </p>
          )}
        </div>
        {canInspect && <footer className="cc-selection">
          <span>{cardTitle(selected)}</span>
          <Button pressed={favoriteIds.has(selected.id)} onClick={() => toggleFavorite(selected)}>{favoriteIds.has(selected.id) ? '取消收藏' : '收藏'}</Button>
          <Button className="cc-narrow" pressed={inspecting} onClick={() => setDetailOpen(!inspecting)}>{inspecting ? '收起' : '检查器'}</Button>
          <Button variant="primary" disabled={copyResults.get(selected.id) === 'pending'} onClick={() => void copyCardColor(selected)}>
            {copyResults.get(selected.id) === 'failed' ? '重试复制' : '复制首色'}
          </Button>
        </footer>}
      </section>

      {/* 抽屉打开时压暗底下的网格，点一下即收起；宽窗下 CSS 直接不显示。 */}
      <button
        type="button"
        className={`cc-scrim${inspecting ? ' is-open' : ''}`}
        aria-label="收起详情"
        tabIndex={inspecting ? 0 : -1}
        onClick={() => setDetailOpen(false)}
      />

      <DetailPanel
        card={selected}
        favorites={favoriteIds}
        blindType={blindType}
        opened={inspecting}
        onBlindTypeChange={setBlindType}
        onCopy={copyColor}
        onToggleFavorite={toggleFavorite}
        onExport={exportCard}
        onClose={() => setDetailOpen(false)}
      />

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChange={setPref}
      />
    </div>
  )
}
