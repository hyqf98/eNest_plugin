/** 侧栏与窄窗对话框共用一份应用列表，功能页跟随当前应用。 */
import { useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import {
  Dialog, DialogClose, DialogContent, DialogOverlay, DialogTitle, DialogTrigger,
  Button, MoreMenu,
} from '../ui/index.jsx'

function Icon({ name, size = 16 }) {
  return <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(name, size) }} />
}

function AppMark({ app }) {
  const initials = app.id === 'codex' ? 'Co' : app.name.split(' ').map(part => part[0]).join('')
  return <span className="cc-app-mark" aria-hidden="true" style={{ '--app-color': app.color }}>{initials}</span>
}

function AppList({ apps, appsReady, onApp }) {
  if (!appsReady) return <div className="pk-loading-state is-compact" role="status">正在检测应用…</div>
  const installed = apps.filter(app => app.installed)
  const unavailable = apps.filter(app => !app.installed)
  return (
    <div className="cc-apps" role="group" aria-label="选择应用">
      {installed.length > 0 && <div className="cc-section-name">本机应用</div>}
      {installed.map(app => (
        <button key={app.id} type="button" className="cc-nav-row" aria-pressed={app.current} onClick={() => onApp(app)}>
          <AppMark app={app} />{app.name}
          {app.current && <Icon name="check" size={14} />}
        </button>
      ))}
      {unavailable.length > 0 && (
        <details open={!installed.length}>
          <summary className="cc-section-name">未初始化<span>{unavailable.length}</span><Icon name="chevronRight" size={13} /></summary>
          {unavailable.map(app => <div key={app.id} className="cc-nav-row" aria-disabled="true"><AppMark app={app} />{app.name}</div>)}
        </details>
      )}
    </div>
  )
}

export function Navigation({ compact, app, apps, appsReady, pages, page, pageLabel, actions, primary, onApp, onPage, onSettings }) {
  const [open, setOpen] = useState(false)
  const navigation = (
    <nav className="cc-navigation" aria-label="应用与功能">
      <div className="cc-pages">
        {pages.map(({ id, glyph, label }) => (
          <button key={id} type="button" className="cc-nav-row" aria-current={page === id ? 'page' : undefined}
            data-page={id} onClick={() => { setOpen(false); onPage(id) }}>
            <Icon name={glyph} size={17} />{label}
          </button>
        ))}
      </div>
      <AppList apps={apps} appsReady={appsReady} onApp={item => { setOpen(false); onApp(item) }} />
    </nav>
  )
  return (
    <>
      {!compact && navigation}
      <header className="cc-heading">
        {compact ? (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <button type="button" className="cc-nav-trigger" aria-label={'切换应用或功能，当前为' + app.name + ' ' + pageLabel}>
                <Icon name="list" /><strong>{app.name}</strong><span>{pageLabel}</span>
              </button>
            </DialogTrigger>
            <DialogOverlay />
            <DialogContent className="cc-nav-dialog" aria-describedby={undefined}>
              <div className="cc-dialog-head">
                <DialogTitle>应用与功能</DialogTitle>
                <DialogClose className="pk-btn pk-btn-sm" aria-label="关闭">关闭</DialogClose>
              </div>
              {navigation}
            </DialogContent>
          </Dialog>
        ) : (
          <h1><AppMark app={app} />{app.name}<Icon name="chevronRight" size={14} />{pageLabel}</h1>
        )}
        <div className="cc-nav-actions">
          {actions.length > 0 && <MoreMenu key={page} label="更多" ariaLabel={pageLabel + '页更多操作'} items={actions} />}
          {primary && (
            <button type="button" className="pk-btn pk-btn-primary" id={primary.id} aria-label={primary.label} onClick={primary.onClick}>
              {compact ? primary.text : primary.label}
            </button>
          )}
          <Button size="sm" onClick={onSettings}>设置</Button>
        </div>
      </header>
    </>
  )
}

/** 首次打开时解释缺少配置的原因，并直接给出已经可以管理的应用。 */
export function ApplicationGuide({ app, apps, onApp, onRefresh }) {
  const available = apps.filter(item => item.installed)
  return (
    <section className="cc-guide" style={{ '--app-color': app.color }}>
      <div className="cc-guide-art" aria-hidden="true">
        <Icon name="terminal" size={32} />
        <Icon name="tools" size={32} />
        <AppMark app={app} />
      </div>
      <h2>{app.name} 尚未初始化</h2>
      <p>请先安装并运行一次 {app.name}，再重新检测配置。</p><Button onClick={onRefresh}>重新检测</Button>
      {available.length > 0 && (
        <div className="cc-available">
          <h3>可直接管理的应用</h3>
          {available.map(item => (
            <button type="button" key={item.id} className="cc-nav-row" onClick={() => onApp(item)}>
              <AppMark app={item} />{item.name}<Icon name="chevronRight" size={15} />
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
