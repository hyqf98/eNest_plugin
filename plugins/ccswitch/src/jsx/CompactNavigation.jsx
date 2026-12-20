import { pkIcon } from '@enest/plugin-kit/icons'
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup,
  DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, SettingsGear,
} from '../ui/index.jsx'

export function CompactNavigation({ appName, page, pages, apps, appsReady, actions, primary, onApp, onPage, onSettings }) {
  const currentPage = pages.find(item => item.id === page)?.label ?? '供应商'
  const installed = appsReady ? apps.filter(app => app.installed) : []
  const unavailable = appsReady ? apps.filter(app => !app.installed) : []
  return (
    <nav className="pk-float-tools cc-compact-nav" aria-label="供应商切换导航">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button" className="pk-btn pk-btn-ghost cc-nav-trigger" aria-label={`切换应用或页面，当前：${appName} · ${currentPage}`}>
            <span className="cc-nav-app">{appName}</span>
            <span className="cc-nav-page">{currentPage}</span>
            <span className="cc-nav-caret" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('chevronDown', 14) }} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="cc-nav-menu" align="start" aria-label="应用与功能">
          {installed.length > 0 && (
            <DropdownMenuGroup aria-label="可用应用">
              <DropdownMenuLabel>应用</DropdownMenuLabel>
              {installed.map(app => <DropdownMenuCheckboxItem key={app.id} checked={app.current} onSelect={() => onApp(app)}>{app.name}</DropdownMenuCheckboxItem>)}
            </DropdownMenuGroup>
          )}
          <DropdownMenuGroup aria-label="功能">
            <DropdownMenuLabel>功能</DropdownMenuLabel>
            {pages.map(item => <DropdownMenuCheckboxItem key={item.id} checked={page === item.id} onSelect={() => onPage(item.id)}>{item.label}</DropdownMenuCheckboxItem>)}
          </DropdownMenuGroup>
          {actions.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup aria-label={`${currentPage}工具`}>
                <DropdownMenuLabel>{currentPage}工具</DropdownMenuLabel>
                {actions.map(item => (
                  <DropdownMenuItem key={item.key} danger={item.danger} onSelect={item.onSelect}>
                    <span className="pk-menu-check" aria-hidden="true" /><span className="pk-menu-label">{item.label}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </>
          )}
          {unavailable.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup aria-label="未安装或未初始化的应用">
                <DropdownMenuLabel>未安装或未初始化</DropdownMenuLabel>
                {unavailable.map(app => <DropdownMenuCheckboxItem key={app.id} checked={app.current} disabled>{app.name}</DropdownMenuCheckboxItem>)}
              </DropdownMenuGroup>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {primary && <button type="button" className="pk-btn pk-btn-sm pk-btn-primary" aria-label={primary.label} onClick={primary.onClick}>{primary.text}</button>}
      <SettingsGear className="pk-set-inline" onClick={onSettings} />
    </nav>
  )
}
