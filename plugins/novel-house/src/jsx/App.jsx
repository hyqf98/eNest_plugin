import { Component, useCallback, useEffect, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { loadHistory, loadFavorites } from '../js/api.js'
import { notifyError } from '../js/notify.js'
import { BrowsePage } from './BrowsePage.jsx'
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
            <span className="nh-error-text">页面渲染出错：{String(this.state.error?.message || this.state.error).slice(0, 160)}</span>
            <button className="pk-btn pk-btn-sm" onClick={() => { this.setState({ error: null }); location.reload() }}>重载</button>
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
  const [view, setView] = useState({ name: 'browse' })        // {name, ...params}
  const [history, setHistory] = useState([])
  const [favorites, setFavorites] = useState([])
  const [reloadSeq, setReloadSeq] = useState(0)               // 手动刷新：递增强制当前页重挂载重拉

  const refreshSources = useCallback(async () => {
    try {
      const list = await callSafe('sources.list')
      if (!Array.isArray(list)) throw new Error('书源列表无法读取，请刷新书源')
      setSources(list)
    } catch (error) {
      notifyError(error)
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

  // 其他页面也可以直接跳到发现页搜索，等待搜索框挂载后再聚焦。
  const focusSearch = useCallback(() => {
    if (!sources.some(source => source.enabled)) {
      setView({ name: 'sources' })
      return
    }
    setView({ name: 'browse' })
    requestAnimationFrame(() => window.dispatchEvent(new CustomEvent('nh:focus-search')))
  }, [sources])
  useEffect(() => {
    if (view.name === 'reader') return
    const onKey = event => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k' || event.defaultPrevented) return
      event.preventDefault()
      focusSearch()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focusSearch, view.name])

  if (view.name === 'reader') {
    return <ReaderPage params={view} onExit={exitReader} />
  }

  const NAV_ITEMS = [
    { key: 'browse', label: '书架', icon: 'star' },
    { key: 'mine', label: '我的', icon: 'folder' },
    { key: 'sources', label: '书源', icon: 'list' },
    { key: 'settings', label: '设置', icon: 'settings' },
  ]

  return (
    <div className="nh-app">
      <nav className="nh-rail nh-nav" aria-label="页面">
        <div className="nh-rail-inner">
          <div className="nh-rail-brand">
            <span className="nh-rail-glyph" aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('library') }} />
            <span className="nh-rail-name">小说屋</span>
          </div>
          {view.name !== 'browse' && <button type="button" className="nh-rail-search" onClick={focusSearch}>
            <span className="nh-rail-search-icon" aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('search') }} />
            <span>搜索书名</span>
            <kbd>{/Mac/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd>
          </button>}
          <div className="nh-rail-group">
            {NAV_ITEMS.map(item => (
              <button
                key={item.key}
                title={item.label}
                aria-label={item.label}
                type="button"
                className={railClass(view, item.key)}
                aria-current={railActive(view, item.key) ? 'page' : undefined}
                onClick={() => { setView({ name: item.key }); if (item.key === 'mine') void refreshFavorites() }}
              >
                <span className="nh-rail-icon" aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon(item.icon) }} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
          <div className="nh-rail-foot">
            <button type="button" className="nh-rail-btn" aria-label="刷新" title="刷新" onClick={() => { setReloadSeq(s => s + 1); void refreshSources(); void refreshHistory(); void refreshFavorites() }}>
              <span className="nh-rail-icon" aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('refresh') }} />
              <span>刷新</span>
            </button>
          </div>
        </div>
      </nav>
      <main className="nh-main nh-body" key={reloadSeq}>
        {view.name === 'browse' && (
          <BrowsePage
            sources={sources}
            onOpenSources={() => setView({ name: 'sources' })}
            latest={history.find(item => item.bookId && item.title && sources.some(source => source.enabled && source.key === item.sourceKey))}
            onOpenBook={openBook}
          />
        )}
        {view.name === 'sources' && (
          <SourcesPage sources={sources} onChanged={refreshSources} />
        )}
        {view.name === 'mine' && (
          <MinePage favorites={favorites} history={history} sources={sources} onOpen={openBook} onRefreshFavorites={refreshFavorites} onRefreshHistory={refreshHistory} />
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
