import { AppProvider, useApp, type NavId } from './js/state'
import { LibraryView } from './views/Library/LibraryView'
import { DetailView } from './views/Detail/DetailView'
import { DownloadsView } from './views/Downloads/DownloadsView'
import { MyGamesView } from './views/MyGames/MyGamesView'
import { PanSouView } from './views/PanSou/PanSouView'
import { SettingsView } from './views/Settings/SettingsView'
import { Spinner, Empty } from './components/base'
import {
  AppWindow, Books, Cloud, DesktopTower, DownloadSimple, GameController,
  GearSix, PuzzlePiece, SlidersHorizontal,
} from '@phosphor-icons/react'
import { Glyph, type GlyphComponent } from './components/Glyph'
import { TooltipProvider } from './ui'

export function App() {
  // Tooltip 必须在 Provider 内使用；全插件只在这里挂一次，详情页与设置页共享
  return (
    <TooltipProvider>
      <AppProvider>
        <Shell />
      </AppProvider>
    </TooltipProvider>
  )
}

// 主导航直达各栏目，切换视图时只重置右侧内容。详情独占窗口，返回后还在原栏目。
const destinations: Record<NavId, { label: string; icon: GlyphComponent }> = {
  pc: { label: 'PC 游戏', icon: DesktopTower },
  console: { label: '主机游戏', icon: GameController },
  software: { label: 'PC 软件', icon: AppWindow },
  trainer: { label: '修改器', icon: SlidersHorizontal },
  mod: { label: 'MOD', icon: PuzzlePiece },
  pansou: { label: '网盘搜索', icon: Cloud },
  my: { label: '我的游戏', icon: Books },
  downloads: { label: '下载管理', icon: DownloadSimple },
  settings: { label: '设置', icon: GearSix },
}

const discover: NavId[] = ['pc', 'console', 'software', 'trainer', 'mod', 'pansou']

function Shell() {
  const app = useApp()
  if (!app.ready) {
    return <div className="gh-boot">{app.bootError ? <Empty title="启动失败" body={app.bootError} /> : <Spinner label="正在打开游戏盒子…" />}</div>
  }
  if (app.detailId) return <DetailView itemId={app.detailId} />
  return (
    <div className="gh-app">
      <nav className="gh-nav" aria-label="游戏盒子导航">
        <div className="gh-nav-group" role="group" aria-label="发现">
          <span className="gh-group-label" aria-hidden="true">发现</span>
          {discover.map(id => <NavItem key={id} id={id} />)}
        </div>
        <div className="gh-nav-group" role="group" aria-label="个人库">
          <span className="gh-group-label" aria-hidden="true">个人库</span>
          <NavItem id="my" />
          <NavItem id="downloads" />
        </div>
        <NavItem id="settings" />
      </nav>
      <main className="gh-view" key={app.nav} aria-label={destinations[app.nav].label}>
        <ActiveView />
      </main>
    </div>
  )
}

function NavItem({ id }: { id: NavId }) {
  const { nav, setNav, activeCount, auth } = useApp()
  const { label, icon } = destinations[id]
  const downloading = id === 'downloads' && activeCount > 0
  const expired = id === 'settings' && auth.state === 'expired'
  const hint = expired ? '天翼云盘登录已过期' : downloading ? String(activeCount) + ' 个进行中的任务' : ''
  const name = hint ? label + '（' + hint + '）' : label
  return (
    <button
      type="button"
      className="gh-nav-item"
      title={name}
      aria-label={name}
      aria-current={nav === id ? 'page' : undefined}
      onClick={() => setNav(id)}
    >
      <Glyph icon={icon} size={19} />
      <span className="gh-nav-name">{label}</span>
      {downloading && <span className="gh-nav-count" aria-hidden="true">{activeCount}</span>}
      {expired && <span className="gh-auth-expired" aria-hidden="true" />}
    </button>
  )
}

function ActiveView() {
  const { nav } = useApp()
  switch (nav) {
    case 'pc':
    case 'console':
    case 'software':
    case 'trainer':
    case 'mod':
      return <LibraryView section={nav} title={destinations[nav].label} />
    case 'pansou':
      return <PanSouView />
    case 'my':
      return <MyGamesView />
    case 'downloads':
      return <DownloadsView />
    case 'settings':
      return <SettingsView />
    default:
      return null
  }
}

export type { NavId }
