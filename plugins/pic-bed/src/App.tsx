import { PAGES, useApp, type NavId } from './js/state'
import { UploadView } from './views/UploadView'
import { GalleryView } from './views/GalleryView'
import { SettingsView } from './views/SettingsView'
import { Spinner, Empty } from './components/base'
import { GearSix, CloudArrowUp, Images, UploadSimple } from '@phosphor-icons/react'
import { Glyph } from './components/Glyph'
import { TooltipProvider } from './ui'

const PAGE_ICONS = { upload: UploadSimple, gallery: Images } as const
const SETTINGS_SECTIONS = [
  { id: 'beds', label: '图床设置' },
  { id: 'service', label: '上传服务' },
] as const

/** 服务状态条：和导航项同高，一眼能看出本机上传服务开没开 */
function ServiceStatus() {
  const app = useApp()
  const state = app.service?.state
  const running = state === 'running'
  const label = running
    ? `上传服务运行中 · ${app.service?.address}`
    : state === 'starting' ? '上传服务启动中' : state === 'failed' ? '上传服务启动失败' : '上传服务未开启'
  return (
    <button
      type="button"
      className={running ? 'pb-rail-status is-on' : 'pb-rail-status'}
      title={label}
      onClick={() => { app.setSettingsPanel('service'); app.setNav('settings') }}
    >
      <span className="pb-dot" aria-hidden="true" />
      <span className="pb-rail-label">{running ? '服务运行中' : '服务未开启'}</span>
    </button>
  )
}

export function App() {
  // Tooltip 必须在 Provider 内使用；全插件只在这里挂一次
  return (
    <TooltipProvider>
      <Shell />
    </TooltipProvider>
  )
}

/*
 * 顶部放导航、服务状态与设置入口，主区全宽显示上传、相册或设置。
 * 主区是一张完整的玻璃卡，视图内容直接落在卡内。
 */
function Shell() {
  const app = useApp()
  if (!app.ready) {
    return <div className="pb-boot">{app.bootError ? <Empty title="启动失败" body={app.bootError} /> : <Spinner label="正在连接后端…" />}</div>
  }
  return (
    <div className="pb-app">
      <Rail />
      <main className="pb-main" key={app.nav}>
        {app.nav === 'settings' ? <SettingsView /> : app.nav === 'gallery' ? <GalleryView /> : <UploadView />}
      </main>
    </div>
  )
}

function Rail() {
  const app = useApp()
  return (
    <header className="pb-rail" role="navigation" aria-label="图床管理导航">
      <div className="pb-rail-brand">
        <span className="pb-rail-mark" aria-hidden="true"><Glyph icon={Images} size={16} /></span>
        <span className="pb-rail-name">图床</span>
      </div>

      <nav className="pb-rail-group" aria-label="页面">
        {PAGES.map(page => (
          <button
            key={page.id}
            aria-label={page.label}
            title={page.label}
            type="button"
            className={page.id === app.nav ? 'pb-rail-item is-active' : 'pb-rail-item'}
            aria-current={page.id === app.nav ? 'page' : undefined}
            onClick={() => { if (page.id !== app.nav) app.setNav(page.id) }}
          >
            <span className="pb-rail-glyph"><Glyph icon={PAGE_ICONS[page.id as keyof typeof PAGE_ICONS]} size={16} /></span>
            <span className="pb-rail-label">{page.label}</span>
            {page.id === 'upload' && app.activeCount > 0 && <span className="pb-upload-count">{app.activeCount}</span>}
          </button>
        ))}
      </nav>

      <div className="pb-rail-group pb-rail-group--settings">
        <span className="pb-rail-heading">设置</span>
        {SETTINGS_SECTIONS.map(section => (
          <button
            key={section.id}
            title={section.label}
            aria-label={section.label}
            aria-current={app.nav === 'settings' && app.settingsPanel === section.id ? 'page' : undefined}
            type="button"
            className={app.nav === 'settings' && app.settingsPanel === section.id ? 'pb-rail-item is-active' : 'pb-rail-item'}
            onClick={() => { app.setSettingsPanel(section.id); app.setNav('settings') }}
          >
            <span className="pb-rail-glyph">
              <Glyph icon={section.id === 'service' ? CloudArrowUp : GearSix} size={16} />
            </span>
            <span className="pb-rail-label">{section.label}</span>
          </button>
        ))}
      </div>

      <div className="pb-rail-foot">
        <ServiceStatus />
      </div>
    </header>
  )
}

export type { NavId }
