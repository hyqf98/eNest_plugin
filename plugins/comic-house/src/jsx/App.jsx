import { Component, useCallback, useEffect, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { call, loadHistory, loadFavorites } from '../js/api.js'
import { notifyError } from '../js/notify.js'
import { logWarn, errorText } from '@enest/plugin-kit/log'
import { BrowsePage, SearchBox } from './BrowsePage.jsx'
import { SourcesPage } from './SourcesPage.jsx'
import { SettingsPage } from './SettingsPage.jsx'
import { MinePage } from './MinePage.jsx'
import { DetailPage } from './DetailPage.jsx'
import { ReaderPage } from './ReaderPage.jsx'
import { ComicGrid, ErrorBox, Loading, LoadMore } from './widgets.jsx'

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
          <div className="ch-error pk-empty-state" role="alert">
            <span className="ch-error-text">{pluginErrorMessage(this.state.error, '漫画页面打开失败，请重新加载。')}</span>
            <button className="pk-btn pk-btn-sm" onClick={() => { this.setState({ error: null }); location.reload() }}>重新加载</button>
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
  const [sourcesReady, setSourcesReady] = useState(false)
  const [sourcesError, setSourcesError] = useState('')
  const [activeSource, setActiveSource] = useState('')       // 当前源 key
  const [view, setView] = useState({ name: 'browse' })        // {name, ...params}
  const [history, setHistory] = useState([])
  const [favorites, setFavorites] = useState([])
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
    } finally {
      setSourcesReady(true)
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

  // 从其他页面提交搜索时回到漫画架显示结果。
  const submitSearch = useCallback((keyword) => {
    setSearching(keyword)
    setView({ name: 'browse' })
  }, [])

  if (view.name === 'reader') {
    return <ReaderPage params={view} onExit={exitReader} kit={kit} />
  }

  const browsing = view.name === 'browse' || view.name === 'ranking'
  const searchBox = <SearchBox keyword={searching} sourceKey={activeSource} onSearching={submitSearch} />
  const destinations = [
    ['browse', '漫画架', 'library'],
    ['ranking', '排行', 'sort'],
    ['mine', '我的', 'star'],
    ['sources', '数据源', 'link'],
    ['settings', '设置', 'settings'],
  ]

  function navigate(name) {
    setSearching(null)
    setView({ name })
    if (name === 'mine') {
      void refreshFavorites()
      void refreshHistory()
    }
  }

  return (
    <div className="ch-app">
      <nav className="ch-rail ch-nav" aria-label="漫画屋页面">
        <div className="ch-rail-items">
          {destinations.map(([name, title, icon]) => (
            <button key={name} type="button" className={railClass(view, name)} data-view={name}
              aria-current={view.name === name ? 'page' : undefined} aria-label={title} title={title} onClick={() => navigate(name)}>
              <span className="ch-rail-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(icon) }} />
              <span className="ch-rail-label">{title}</span>
            </button>
          ))}
        </div>
      </nav>
      <main className="ch-main ch-body">
        {!browsing && view.name !== 'mine' && <div className="ch-global-search">{searchBox}</div>}
        {browsing && !sourcesReady ? (
          <Loading label="正在读取漫画源…" />
        ) : browsing && sourcesError && !sources.length ? (
          <ErrorBox message={sourcesError} onRetry={refreshSources} />
        ) : browsing && (
          <BrowsePage mode={view.name} searchBox={searchBox}
            sources={sources}
            onSourceChange={key => setActiveSource(key ?? sources.find(source => source.enabled)?.key ?? '')}
            onOpenSources={() => setView({ name: 'sources' })}
            onOpenComic={openComic}
            latest={history.find(item => item.comicId && item.title && sources.some(source => source.enabled && source.key === item.sourceKey))}
            searching={searching}
            onSearching={setSearching}
          />
        )}
        {view.name === 'sources' && (
          <SourcesPage sources={sources} onRefresh={refreshSources} onChanged={async () => {
            // 卸载源后连带刷新历史与收藏（后端已级联清理对应条目）
            await refreshSources()
            await refreshHistory()
            await refreshFavorites()
          }} />
        )}
        {view.name === 'mine' && (
          <MinePage searchBox={searchBox} favorites={favorites} history={history} sources={sources} onOpen={openComic} onRefreshFavorites={refreshFavorites} onRefreshHistory={refreshHistory} />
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
