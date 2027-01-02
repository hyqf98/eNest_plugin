import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { MoreMenu } from '../ui/index.jsx'
import { pkIcon } from '@enest/plugin-kit/icons'
import { call, saveSearchKeyword } from '../js/api.js'
import { HomePage } from './HomePage.jsx'
import { VodPage } from './VodPage.jsx'
import { CollectPage } from './CollectPage.jsx'
import { DetailPage } from './DetailPage.jsx'
import { ConfigPage, ListPage } from './ConfigPage.jsx'
import { CloudPage } from './CloudPage.jsx'
import { SearchBox } from './SearchBox.jsx'
import { useKit } from './widgets.jsx'

const PlayerPage = lazy(() => import('./PlayerPage.jsx').then(module => ({ default: module.PlayerPage })))
const LivePage = lazy(() => import('./LivePage.jsx').then(module => ({ default: module.LivePage })))
const loadingPlayer = <div className="pk-loading-state" role="status">正在加载播放器…</div>

/** 窄窗口常驻首页、分类和我的，其余入口放在更多菜单中。 */
const RAIL = [
  { name: 'home', label: '首页', icon: 'film' },
  { name: 'vod', label: '分类', icon: 'grid' },
  { name: 'live', label: '直播', icon: 'play' },
  { name: 'cloud', label: '网盘', icon: 'folder' },
  { name: 'library', label: '我的', icon: 'star' },
]

/**
 * 应用：浏览、直播、网盘与收藏历史共享工作区，播放器独立覆盖。
 * player 全屏覆盖层。
 * 悬浮窗形态（floating）：宿主把本插件视图迁入了置顶小窗，此时只渲染播放器；
 * 退出悬浮窗视图迁回主窗，自动恢复到之前的浏览页。
 */
export function App() {
  const [view, setView] = useState({ name: 'home' })
  const [libraryTab, setLibraryTab] = useState('keep')
  const [player, setPlayer] = useState(null)
  const [sites, setSites] = useState(null)
  const [keyword, setKeyword] = useState('')
  const [notice, setNotice] = useState('')
  const [reloadSeq, setReloadSeq] = useState(0)   // 手动刷新：递增强制当前页重挂载重拉
  const [floating, setFloating] = useState(false)
  const kit = useKit()

  /* 挂载位置：订阅宿主 placement-change（非宿主环境或旧宿主无此 API 时保持 false） */
  useEffect(() => {
    const host = window.enest
    if (typeof host?.ui?.onPlacementChange !== 'function') return
    const sync = (placement) => setFloating(placement === 'float')
    const off = host.ui.onPlacementChange(event => sync(event?.placement))
    if (typeof host.ui.getPlacement === 'function') host.ui.getPlacement().then(sync).catch(() => {})
    return () => { off?.() }
  }, [])

  /* 悬浮窗里没有浏览界面可退：播放器退出 = 先还原到主窗（视图迁回后播放页仍在） */
  const exitFloatToHost = useCallback(() => {
    window.enest?.ui?.exitFloat?.().catch(() => {})
  }, [])

  const refreshSites = useCallback(async () => {
    try {
      const list = await call('site.list')
      setSites(Array.isArray(list) ? list : [])
      try {
        const current = await call('config.current')
        setNotice(current?.notice ?? '')
      } catch { /* 未配置时静默 */ }
    } catch {
      // 初次读取失败时展示配置入口，刷新失败时保留已有站点。
      setSites(current => current ?? [])
    }
  }, [])

  useEffect(() => { void refreshSites() }, [refreshSites])

  const openVod = useCallback((item, from = 'home') => {
    // 兼容列表项 vod_id 与收藏/历史条目 vodId 两种字段形态
    const vodId = item.vodId ?? item.vod_id
    const siteKey = item.siteKey
    setView({ name: 'detail', siteKey, vodId: String(vodId), siteName: item.siteName ?? sites?.find(s => s.key === siteKey)?.name ?? '', from })
  }, [sites])

  const openPlayer = useCallback((params) => { setPlayer(params) }, [])
  const closePlayer = useCallback(() => { setPlayer(null) }, [])

  const resumeHistory = useCallback(async (h) => {
    try {
      const detail = await call('site.detail', [h.siteKey, h.vodId])
      const flagIndex = Math.max(0, detail.flags.findIndex(f => f.flag === h.flag))
      setPlayer({
        siteKey: h.siteKey, siteName: h.siteName, vodId: h.vodId, vodName: h.vodName || detail.vod_name,
        flags: detail.flags, flagIndex, episodeIndex: h.episodeIndex || 0,
        cover: h.vodPic || detail.vod_pic, resumeSec: h.positionSec || 0,
      })
    } catch (e) {
      kit?.toast(`续播失败：${e?.message || e}`, 'error')
    }
  }, [kit])

  const doSearch = useCallback((kwArg) => {
    const kw = String(kwArg ?? keyword).trim()
    if (!kw) return
    void saveSearchKeyword(kw).catch(() => {})
    setView({ name: 'collect', keyword: kw, sites })
  }, [keyword, sites])

  /* 悬浮窗形态：只渲染播放器（视图已被宿主迁入置顶小窗，浏览页留给主窗形态） */
  if (floating) {
    return (
      <div className="tb-app tb-app-floating" data-floating="true">
        {player ? (
          <Suspense fallback={loadingPlayer}><PlayerPage params={player} floating onExit={exitFloatToHost}
            onSwitchEpisode={i => setPlayer(p => p ? { ...p, episodeIndex: i } : p)}
            onSwitchFlag={i => setPlayer(p => p ? { ...p, flagIndex: i } : p)} /></Suspense>
        ) : (
          // 边界：视图在悬浮窗里但当前没有播放页（如重载后）——给一个还原入口，不留黑屏
          <div className="pk-empty-state">
            <span>当前没有播放内容</span>
            <button className="tb-player-icon-btn" onClick={exitFloatToHost}>还原到主窗口</button>
          </div>
        )}
      </div>
    )
  }

  const activePage = view.name === 'collect' ? 'home' : view.name === 'detail' ? view.from : view.name

  return (
    <div className="tb-app">
      <nav className="tb-rail" aria-label="影视仓页面">
        <div className="tb-rail-search">
          <SearchBox keyword={keyword} setKeyword={setKeyword} onSearch={doSearch} onOpenVod={openVod} />
        </div>
        <div className="tb-rail-inner">
          {RAIL.map(item => (
            <button
              key={item.name}
              data-page={item.name}
              type="button"
              className={`tb-rail-btn glass-nav-item${activePage === item.name ? ' pk-active' : ''}`}
              aria-current={activePage === item.name ? 'page' : undefined}
              aria-label={item.label}
              title={item.label}
              onClick={() => setView({ name: item.name })}
            >
              <span className="tb-rail-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(item.icon) }} />
              <span className="tb-rail-label">{item.label}</span>
            </button>
          ))}
        </div>

        <MoreMenu label="更多" ariaLabel="更多页面和操作" buttonClassName="tb-rail-more" items={[
          ...RAIL.filter(item => ['live', 'cloud'].includes(item.name)).map(item => ({
            key: item.name, label: item.label, onSelect: () => setView({ name: item.name }),
          })),
          { key: 'config', label: '设置', onSelect: () => setView({ name: 'config' }) },
          { key: 'reload', label: '刷新当前页', hidden: !!player, onSelect: () => { setReloadSeq(s => s + 1); void refreshSites() } },
        ]} />
        <div className="tb-rail-actions">
          <button
            type="button"
            className={`tb-rail-btn glass-nav-item${view.name === 'config' ? ' pk-active' : ''}`}
            aria-current={view.name === 'config' ? 'page' : undefined}
            aria-label="设置"
            title="设置"
            onClick={() => setView({ name: 'config' })}
          >
            <span className="tb-rail-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('settings') }} />
            <span className="tb-rail-label">设置</span>
          </button>
          {!player && <button
            type="button"
            className="tb-rail-btn glass-nav-item"
            aria-label="刷新当前页"
            title="刷新当前页"
            onClick={() => { setReloadSeq(s => s + 1); void refreshSites() }}
          >
            <span className="tb-rail-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('refresh') }} />
            <span className="tb-rail-label">刷新</span>
          </button>}
        </div>
      </nav>

      {/* 内容区 */}
      <main className="tb-main" key={reloadSeq}>
        {notice && view.name === 'home' ? <div className="tb-error tb-notice-banner">{notice}</div> : null}

        {view.name === 'home' ? <HomePage sites={sites} onOpenVod={openVod} onGoConfig={() => setView({ name: 'config' })} onPlayResume={resumeHistory} onGoCategory={(sectionKey) => setView({ name: 'vod', sectionKey })} /> : null}
        {view.name === 'vod' ? <VodPage params={view} onOpenVod={item => { setView({ name: 'detail', siteKey: item.siteKey || item.sources?.[0]?.siteKey, vodId: String(item.vodId ?? item.vod_id ?? item.sources?.[0]?.vodId), siteName: item.siteName ?? item.sources?.[0]?.siteName ?? '', from: 'vod' }) }} /> : null}
        {view.name === 'collect' ? <CollectPage params={view} onOpenVod={openVod} onBack={() => setView({ name: 'home' })} /> : null}
        {view.name === 'detail' ? <DetailPage params={{ ...view, onOpenVod: item => openVod(item, view.from) }} onBack={() => setView({ name: view.from })} onPlay={openPlayer} /> : null}
        {view.name === 'live' ? <div className="tb-live-mount"><Suspense fallback={loadingPlayer}><LivePage onBack={() => setView({ name: 'home' })} onGoConfig={() => setView({ name: 'config' })} /></Suspense></div> : null}
        {view.name === 'cloud' ? <CloudPage /> : null}
        {view.name === 'library' ? (
          <ListPage key={libraryTab} mode={libraryTab} onModeChange={setLibraryTab}
            onOpenVod={item => openVod(item, 'library')} onPlayResume={resumeHistory} />
        ) : null}
        {view.name === 'config' ? <ConfigPage onConfigChanged={refreshSites} /> : null}
      </main>

      {player ? <Suspense fallback={loadingPlayer}><PlayerPage params={player} onExit={closePlayer} onSwitchEpisode={i => setPlayer(p => p ? { ...p, episodeIndex: i } : p)} onSwitchFlag={i => setPlayer(p => p ? { ...p, flagIndex: i } : p)} /></Suspense> : null}
    </div>
  )
}
