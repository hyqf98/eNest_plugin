import { PAGES, useApp, type NavId } from './js/state'
import { UploadView } from './views/UploadView'
import { GalleryView } from './views/GalleryView'
import { SettingsView } from './views/SettingsView'
import { Spinner, Empty } from './components/base'
import { GearSix, CloudArrowUp } from '@phosphor-icons/react'
import { Glyph } from './components/Glyph'
import { TooltipProvider } from './ui'

export function App() {
  // Tooltip 必须在 Provider 内使用；全插件只在这里挂一次
  return (
    <TooltipProvider>
      <Shell />
    </TooltipProvider>
  )
}

/*
 * 外壳布局对齐壳的工作区首页：没有左侧菜单列，也不在左上角重复标题（壳的标签栏已经标明当前插件）。
 * 导航只有一层：上传 / 相册；右侧是服务状态与设置入口。
 * 设置是独立的一页：进入后整块内容区都是设置，导航不渲染，返回才回到上一页。
 */
function Shell() {
  const app = useApp()
  if (!app.ready) {
    return <div className="pb-boot">{app.bootError ? <Empty title="启动失败" body={app.bootError} /> : <Spinner label="正在连接后端…" />}</div>
  }
  if (app.nav === 'settings') return <SettingsView />
  return (
    <div className="pb-app">
      <div className="pb-page">
        <NavBar />
        <main className="pb-view" key={app.nav}>
          {app.nav === 'gallery' ? <GalleryView /> : <UploadView />}
        </main>
      </div>
    </div>
  )
}

function NavBar() {
  const app = useApp()
  const running = app.service?.state === 'running'
  const serviceLabel = running ? `上传服务运行中 · ${app.service?.address}` : '上传服务未开启'
  return (
    <header className="pb-nav" role="navigation" aria-label="图床管理导航">
      <div className="pb-nav-bar">
        <div className="pb-seg" role="tablist" aria-label="页面">
          {PAGES.map(page => (
            <button
              key={page.id}
              type="button"
              role="tab"
              aria-selected={page.id === app.nav}
              className="pb-seg-item"
              onClick={() => { if (page.id !== app.nav) app.setNav(page.id) }}
            >
              {page.label}
            </button>
          ))}
        </div>

        <div className="pb-nav-tools">
          <button
            type="button"
            className="pb-nav-tool"
            aria-label={serviceLabel}
            title={serviceLabel}
            onClick={() => { app.setSettingsPanel('service'); app.setNav('settings') }}
          >
            <Glyph icon={CloudArrowUp} size={16} />
            <span className={`pb-dot ${running ? 'is-on' : ''}`} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="pb-nav-tool"
            aria-label="设置"
            title="设置"
            onClick={() => { app.setSettingsPanel('beds'); app.setNav('settings') }}
          >
            <Glyph icon={GearSix} size={16} />
          </button>
        </div>
      </div>
    </header>
  )
}

export type { NavId }
