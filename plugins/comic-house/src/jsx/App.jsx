import { Component, useCallback, useEffect, useMemo, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { call, loadHistory, loadFavorites } from '../js/api.js'
import { notifyError } from '../js/notify.js'
import { logWarn, errorText } from '@enest/plugin-kit/log'
import { BrowsePage } from './BrowsePage.jsx'
import { SourcesPage } from './SourcesPage.jsx'
import { SettingsPage } from './SettingsPage.jsx'
import { MinePage } from './MinePage.jsx'
import { DetailPage } from './DetailPage.jsx'
import { ReaderPage } from './ReaderPage.jsx'
import { ComicGrid, SourcePicker, ErrorBox, LoadMore } from './widgets.jsx'
import { SearchBox } from './BrowsePage.jsx'

/** 全局错误边界：任何页面渲染崩溃显示错误卡而非白屏 */
class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }
  static getDerivedStateFromError(error) {
    return { error }
  }
  componentDidCatch(error) {
    console.error('[comic-house] render crash:', error)
  }
  render() {
    if (this.state.error) {
      return (
        <div className="ch-app">
          <div className="ch-error pk-empty" role="alert" style={{ margin: 'auto' }}>
            <span className="ch-error-text">页面渲染出错：{String(this.state.error?.message || this.state.error).slice(0, 160)}</span>
            <button className="pk-btn pk-btn-sm" onClick={() => { this.setState({ error: null }); location.reload() }}>重载</button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

/** 应用状态：浏览 / 数据源 / 历史 / 详情 / 阅读 */
export function App() {
  return (
    <ErrorBoundary>
      <AppInner />
    </ErrorBoundary>
  )
}

function AppInner() {
  const [sources, setSources] = useState([])
  const [sourcesError, setSourcesError] = useState('')
  const [activeSource, setActiveSource] = useState('')       // 当前源 key
  const [view, setView] = useState({ name: 'browse' })        // {name, ...params}
  const [history, setHistory] = useState([])
  const [favorites, setFavorites] = useState([])
  const [reloadSeq, setReloadSeq] = useState(0)               // 手动刷新：递增强制当前页重挂载重拉
  const [searching, setSearching] = useState(null)            // 顶部搜索词，非 null 时浏览页显示结果
  const kit = useKit()

  const refreshSources = useCallback(async () => {
    setSourcesError('')
    try {
      const list = await call('sources.list')
      if (!Array.isArray(list)) throw new Error('漫画源列表无法读取，请刷新数据源')
      setSources(list)
      setActiveSource(prev => {
        if (prev && list.some(s => s.key === prev && s.enabled)) return prev
        const first = list.find(s => s.enabled)
        return first ? first.key : ''
      })
    } catch (error) {
      notifyError(error)
      setSourcesError('数据源加载失败')
    }
  }, [])

  const refreshHistory = useCallback(async () => {
    try {
      setHistory(await loadHistory())
    } catch (e) {
      logWarn('history', `阅读历史读取失败，列表显示为空：${errorText(e)}`)
    }
  }, [])

  const refreshFavorites = useCallback(async () => {
    try {
      setFavorites(await loadFavorites())
    } catch (e) {
      logWarn('favorite', `收藏列表读取失败，列表显示为空：${errorText(e)}`)
    }
  }, [])

  useEffect(() => {
    void refreshSources(); void refreshHistory(); void refreshFavorites()
  }, [refreshSources, refreshHistory, refreshFavorites])

  const openComic = useCallback((comic) => {
    setView({ name: 'detail', sourceKey: comic.sourceKey, comicId: comic.id, title: comic.title })
  }, [])
  const readComic = useCallback(async (sourceKey, comicId, epId, info) => {
    await setView({ name: 'reader', sourceKey, comicId, epId, info })
  }, [])
  const exitReader = useCallback(() => {
    setView({ name: 'detail', sourceKey: view.sourceKey, comicId: view.comicId })
    void refreshHistory()
  }, [view])

  const sourceName = useMemo(
    () => sources.find(s => s.key === activeSource)?.name ?? '',
    [sources, activeSource]
  )

  // 顶部搜索只对「发现」页生效：输入关键词时自动切到发现页
  const submitSearch = useCallback((keyword) => {
    setSearching(keyword)
    setView({ name: 'browse' })
  }, [])

  if (view.name === 'reader') {
    return <ReaderPage params={view} onExit={exitReader} kit={kit} />
  }

  return (
    <div className="ch-app">
      <nav className="ch-rail ch-nav" aria-label="页面">
        {/* 品牌区：图标 + 名称，占住卡片顶部 */}
        <div className="ch-rail-brand">
          <span className="ch-rail-brand-mark" aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('library') }} />
          <span className="ch-rail-brand-name">漫画屋</span>
        </div>
        {/* 顶部搜索可从任意页面切回发现页 */}
        <SearchBox sourceKey={activeSource} onSearching={submitSearch} onOpenComic={openComic} />
        <div className="ch-rail-items">
          <button type="button" className={railClass(view, 'browse')} aria-current={view.name === 'browse' ? 'page' : undefined} aria-label="漫画架" title="漫画架" onClick={() => setView({ name: 'browse' })}>
            <span className="ch-rail-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('grid') }} />
            <span className="ch-rail-label">漫画架</span>
          </button>
          <button type="button" className={railClass(view, 'sources')} aria-current={view.name === 'sources' ? 'page' : undefined} aria-label="数据源" title="数据源" onClick={() => setView({ name: 'sources' })}>
            <span className="ch-rail-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('link') }} />
            <span className="ch-rail-label">数据源</span>
          </button>
          <button type="button" className={railClass(view, 'mine')} aria-current={view.name === 'mine' ? 'page' : undefined} aria-label="我的" title="我的" onClick={() => { setView({ name: 'mine' }); void refreshFavorites() }}>
            <span className="ch-rail-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('star') }} />
            <span className="ch-rail-label">收藏</span>
          </button>
          <button type="button" className={railClass(view, 'settings')} aria-current={view.name === 'settings' ? 'page' : undefined} aria-label="设置" title="设置" onClick={() => setView({ name: 'settings' })}>
            <span className="ch-rail-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('settings') }} />
            <span className="ch-rail-label">设置</span>
          </button>
        </div>
        {/* 底部操作区 */}
        <div className="ch-rail-foot">
          <button type="button" className="ch-rail-btn ch-rail-icon" aria-label="刷新当前页" title="刷新当前页" onClick={() => { setReloadSeq(s => s + 1); void refreshSources(); void refreshHistory(); void refreshFavorites() }}>
            <span className="ch-rail-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('refresh') }} />
            <span className="ch-rail-label">刷新</span>
          </button>
        </div>
      </nav>
      <main className="ch-main ch-body" key={reloadSeq}>
        {view.name === 'browse' && sourcesError && !sources.length ? (
          <ErrorBox message={sourcesError} onRetry={refreshSources} />
        ) : view.name === 'browse' && (
          <BrowsePage
            sources={sources}
            activeSource={activeSource}
            sourceName={sourceName}
            onSourceChange={setActiveSource}
            onOpenSources={() => setView({ name: 'sources' })}
            onOpenComic={openComic}
            latest={history.find(item => item.comicId && item.title && sources.some(source => source.enabled && source.key === item.sourceKey))}
            searching={searching}
            onSearching={setSearching}
          />
        )}
        {view.name === 'sources' && (
          <SourcesPage sources={sources} onChanged={async () => {
            // 卸载源后连带刷新历史与收藏（后端已级联清理对应条目）
            await refreshSources()
            await refreshHistory()
            await refreshFavorites()
          }} />
        )}
        {view.name === 'mine' && (
          <MinePage favorites={favorites} history={history} sources={sources} onOpen={openComic} onRefreshFavorites={refreshFavorites} onRefreshHistory={refreshHistory} />
        )}
        {view.name === 'settings' && <SettingsPage />}
        {view.name === 'detail' && (
          <DetailPage
            sourceKey={view.sourceKey}
            comicId={view.comicId}
            onBack={() => setView({ name: 'browse' })}
            onRead={(epId, info) => void readComic(view.sourceKey, view.comicId, epId, info)}
          />
        )}
      </main>
    </div>
  )
}

function railClass(view, name) {
  const active = view.name === name || (name === 'browse' && view.name === 'detail')
  return active ? 'ch-rail-btn pk-active' : 'ch-rail-btn'
}

/** plugin-kit 降级封装：宿主可用时用 kit.toast，否则静默 */
function useKit() {
  const toast = useCallback((message, type = 'info') => {
    const kit = window.PluginKit?.create ? window.PluginKit : null
    try { kit?.create?.({}).toast?.(message, type) } catch { /* ignore */ }
  }, [])
  return { toast }
}

export { ComicGrid, LoadMore }
