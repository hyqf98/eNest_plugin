import { PAGES, useApp, type NavId } from './js/state'
import { UploadView } from './views/UploadView'
import { GalleryView } from './views/GalleryView'
import { SettingsView } from './views/SettingsView'
import { Empty } from './components/base'
import { MoreMenu, TooltipProvider } from './ui'

const SETTINGS_SECTIONS = [
  { id: 'beds', label: '图床设置' },
  { id: 'service', label: '上传服务' },
] as const

export function App() {
  // Tooltip 必须在 Provider 内使用；全插件只在这里挂一次
  return (
    <TooltipProvider>
      <Shell />
    </TooltipProvider>
  )
}

/** 图片和管理共用一组导航，状态点跟随对应入口。 */
function Shell() {
  const app = useApp()
  if (!app.ready) {
    return (
      <div className="pb-boot">
        {app.bootError ? <Empty title="启动失败" body={app.bootError} /> : <div className="pk-loading-state" role="status">正在连接后端…</div>}
      </div>
    )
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
  const service = app.service
  const running = service?.state === 'running'
  const status = running ? '运行中' : service?.state === 'starting' ? '启动中' : service?.state === 'failed' ? '启动失败' : '未开启'
  return (
    <nav className="pb-rail" aria-label="图床管理导航">
      <div className="pb-rail-group" role="group" aria-label="图片">
        {PAGES.map(page => (
          <button
            key={page.id}
            aria-label={page.label}
            title={page.label}
            type="button"
            className={page.id === app.nav ? 'pb-rail-item is-active' : 'pb-rail-item'}
            aria-current={page.id === app.nav ? 'page' : undefined}
            onClick={() => { if (page.id !== app.nav) app.navigate(page.id) }}
          >
            <span className="pb-rail-label">{page.label}</span>
            {page.id === 'upload' && app.activeCount > 0 && <span className="pb-upload-count">{app.activeCount}</span>}
          </button>
        ))}
      </div>

      <div className="pb-rail-group pb-rail-group--settings" role="group" aria-label="管理">
        {SETTINGS_SECTIONS.map(section => (
          <button
            key={section.id}
            title={section.id === 'service' ? [section.label, status, running && service?.address].filter(Boolean).join(' · ') : section.label}
            aria-label={section.id === 'service' ? section.label + status : section.label}
            aria-current={app.nav === 'settings' && app.settingsPanel === section.id ? 'page' : undefined}
            type="button"
            className={app.nav === 'settings' && app.settingsPanel === section.id ? 'pb-rail-item is-active' : 'pb-rail-item'}
            onClick={() => { if (app.nav !== 'settings' || app.settingsPanel !== section.id) app.navigate('settings', section.id) }}
          >
            <span className="pb-rail-label">{section.label}</span>
            {section.id === 'service' && service?.state && service.state !== 'stopped' && (
              <span className="pb-rail-status" data-state={service.state} aria-hidden="true" />
            )}
          </button>
        ))}
      </div>
      <div className="pb-rail-more">
        <MoreMenu label="更多" ariaLabel="更多" items={SETTINGS_SECTIONS.map(section => ({
          key: section.id, label: section.id === 'service' ? '上传服务 · ' + status : '图床设置',
          onSelect: () => { if (app.nav !== 'settings' || app.settingsPanel !== section.id) app.navigate('settings', section.id) }
        }))} />
      </div>
    </nav>
  )
}

export type { NavId }
