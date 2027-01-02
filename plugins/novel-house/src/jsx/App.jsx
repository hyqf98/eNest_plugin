import { Component, useCallback, useEffect, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { loadHistory, loadFavorites } from '../js/api.js'
import { notifyError } from '../js/notify.js'
import { ErrorBox, Loading } from './widgets.jsx'
import { BrowsePage, SearchBox } from './BrowsePage.jsx'
import { SourcesPage } from './SourcesPage.jsx'
import { SettingsPage } from './SettingsPage.jsx'
import { MinePage } from './MinePage.jsx'
import { DetailPage } from './DetailPage.jsx'
import { ReaderPage } from './ReaderPage.jsx'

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
    console.error('[novel-house] render crash:', error)
  }
  render() {
    if (this.state.error) {
      return (
        <div className="nh-app">
          <div className="nh-error pk-empty" role="alert" style={{ margin: 'auto' }}>
            <span className="nh-error-text">{pluginErrorMessage(this.state.error, '小说页面打开失败，请重新加载。')}</span>
            <button className="pk-btn pk-btn-sm" onClick={() => { this.setState({ error: null }); location.reload() }}>重新加载</button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

/** 应用状态：浏览 / 书源 / 历史 / 详情 / 阅读 */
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
  const [sourcesError, setSourcesError] = useState(false)
  const [view, setView] = useState({ name: 'browse' })        // {name, ...params}
  const [history, setHistory] = useState([])
  const [favorites, setFavorites] = useState([])
  const [searching, setSearching] = useState(null)
  const searchRef = useRef(null)

  const refreshSources = useCallback(async () => {
    setSourcesError(false)
    try {
      const list = await callSafe('sources.list')
      if (!Array.isArray(list)) throw new Error('书源列表无法读取，请刷新书源')
      setSources(list)
    } catch (error) {
      notifyError(error)
      setSourcesError(true)
    } finally {
      setSourcesReady(true)
    }
  }, [])

  const refreshHistory = useCallback(async () => {
    try {
      setHistory(await loadHistory())
    } catch { /* ignore */ }
  }, [])

  const refreshFavorites = useCallback(async () => {
    try {
      setFavorites(await loadFavorites())
    } catch { /* ignore */ }
  }, [])

  useEffect(() => {
    void refreshSources(); void refreshHistory(); void refreshFavorites()
  }, [refreshSources, refreshHistory, refreshFavorites])

  const openBook = useCallback((book) => {
    setView({ name: 'detail', sourceKey: book.sourceKey, bookId: book.bookId ?? book.id, title: book.title })
  }, [])

  const readBook = useCallback(async (sourceKey, bookId, chId, chTitle, info) => {
    await setView({ name: 'reader', sourceKey, bookId, chId, chTitle, info })
  }, [])

  const exitReader = useCallback(() => {
    setView(prev => ({ name: 'detail', sourceKey: prev.sourceKey, bookId: prev.bookId }))
    void refreshHistory()
  }, [refreshHistory])

  // 搜索框跟随当前页，只有从其他页面提交搜索时才跳回书架。
  useEffect(() => {
    if (view.name === 'reader') return
    const onKey = event => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k' || event.defaultPrevented || event.isComposing) return
      event.preventDefault()
      if (searchRef.current) searchRef.current.focus()
      else if (sourcesReady) setView({ name: 'sources' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sourcesReady, view.name])

  if (view.name === 'reader') {
    return <ReaderPage params={view} onExit={exitReader} />
  }

  const browsing = ['browse', 'categories'].includes(view.name)
  const searchBox = sources.some(source => source.enabled) && (
    <SearchBox keyword={browsing ? searching : null} inputRef={searchRef} onSearching={keyword => {
      setSearching(keyword)
      if (keyword && !browsing) setView({ name: 'browse' })
    }} />
  )
  const destinations = [
    ['browse', '书架', 'library'],
    ['categories', '分类', 'grid'],
    ['mine', '我的', 'star'],
    ['sources', '书源', 'link'],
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
    <div className="nh-app">
      <nav className="nh-rail nh-nav" aria-label="小说屋页面">
        {destinations.map(([name, label, icon]) => (
          <button key={name} type="button" className={railClass(view, name)} data-view={name}
            aria-current={railActive(view, name) ? 'page' : undefined} aria-label={label} title={label} onClick={() => navigate(name)}>
            <span className="nh-rail-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(icon) }} />
            <span className="nh-rail-label">{label}</span>
          </button>
        ))}
      </nav>
      <main className="nh-main nh-body">
        {!browsing && view.name !== 'mine' && searchBox && <div className="nh-global-search">{searchBox}</div>}
        {browsing && !sourcesReady ? (
          <Loading label="正在读取书源…" />
        ) : browsing && sourcesError && !sources.length ? (
          <ErrorBox message="未能读取书源列表，请重试。" onRetry={() => {
            setSourcesReady(false)
            void refreshSources()
          }} />
        ) : browsing && (
          <BrowsePage key={view.name} mode={view.name}
            searchBox={searchBox} searching={searching} onSearching={setSearching}
            sources={sources}
            onOpenSources={() => setView({ name: 'sources' })}
            latest={history.find(item => item.bookId && item.title && sources.some(source => source.enabled && source.key === item.sourceKey))}
            onOpenBook={openBook}
          />
        )}
        {view.name === 'sources' && (
          <SourcesPage sources={sources} onRefresh={refreshSources} onChanged={() => Promise.all([refreshSources(), refreshHistory(), refreshFavorites()])} />
        )}
        {view.name === 'mine' && (
          <MinePage searchBox={searchBox} favorites={favorites} history={history} sources={sources} onOpen={openBook} onRefreshFavorites={refreshFavorites} onRefreshHistory={refreshHistory} />
        )}
        {view.name === 'settings' && <SettingsPage />}
        {view.name === 'detail' && (
          <DetailPage
            sourceKey={view.sourceKey}
            bookId={view.bookId}
            title={view.title}
            onBack={() => setView({ name: 'browse' })}
            onRead={(chId, chTitle, info) => void readBook(view.sourceKey, view.bookId, chId, chTitle, info)}
          />
        )}
      </main>
    </div>
  )
}

/** 后端桥缺失时不炸启动：Sources 加载失败在页面内展示 */
async function callSafe(method, args) {
  const enest = window.enest || window.zapi
  if (!enest?.backend?.call) return []
  return enest.backend.call(method, args, { timeoutMs: 120_000 })
}

function railClass(view, name) {
  return railActive(view, name) ? 'nh-rail-btn pk-active' : 'nh-rail-btn'
}

/** 详情页归到「发现」；阅读页不渲染导航，不参与判断。 */
function railActive(view, name) {
  return view.name === name || (name === 'browse' && view.name === 'detail')
}
