// 宽窗保留用户的收起偏好，窄窗临时浮出文字，避免挤压壁纸网格。
import { useEffect, useState } from 'react'
import type { I18nKey } from '../i18n'
import { Button } from '../ui'
import { Icon } from './common'

const destinations = [
  ['discover', 'nav.discover', 'search'],
  ['library', 'nav.library', 'folder'],
  ['favorites', 'nav.favorites', 'star'],
  ['engines', 'nav.engines', 'engine'],
  ['settings', 'nav.settings', 'settings'],
] as const

export type Nav = typeof destinations[number][0]

interface SidebarProps {
  nav: Nav
  t: (key: I18nKey) => string
  hasEngine: boolean
  onNavigate: (nav: Nav) => void
  onHome: () => void
}

export function Sidebar({ nav, t, hasEngine, onNavigate, onHome }: SidebarProps) {
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 680px)').matches)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [preferredCollapsed, setPreferredCollapsed] = useState<boolean>()
  const collapsed = narrow ? !drawerOpen : Boolean(preferredCollapsed)
  const toggleLabel = t(collapsed ? 'action.expand' : 'action.collapse')

  useEffect(() => {
    const media = window.matchMedia('(max-width: 680px)')
    const resize = () => {
      setNarrow(media.matches)
      setDrawerOpen(false)
    }
    media.addEventListener('change', resize)
    const storage = (window.enest || window.zapi)?.storage
    void Promise.resolve(storage?.get?.('ui.railCollapsed')).then(value => {
      setPreferredCollapsed(current => current ?? (value === true))
    }).catch(() => {})
    return () => media.removeEventListener('change', resize)
  }, [])

  function toggle() {
    if (narrow) {
      setDrawerOpen(!drawerOpen)
      return
    }
    setPreferredCollapsed(!collapsed)
    const storage = (window.enest || window.zapi)?.storage
    void Promise.resolve(storage?.set?.('ui.railCollapsed', !collapsed)).catch(() => {})
  }

  return (
    <div className="wh-sidebar" data-collapsed={collapsed} data-narrow={narrow}>
      {drawerOpen && <div className="wh-rail-scrim" onClick={() => setDrawerOpen(false)} />}
      <nav className="wh-rail" aria-label={t('app.name')}
        onKeyDown={event => { if (event.key === 'Escape') setDrawerOpen(false) }}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDrawerOpen(false) }}>
        <Button variant="ghost" className="wh-rail-item wh-rail-home" aria-label={t('feature.title')} title={collapsed ? t('feature.title') : undefined}
          onClick={() => { setDrawerOpen(false); onHome() }}>
          <Icon name="wallpaper" size={18} />
          <span>{t('feature.title')}</span>
        </Button>
        <div className="wh-rail-nav" id="wh-rail-nav">
          {destinations.filter(([id]) => id !== 'engines' || hasEngine).map(([id, label, icon]) => (
            <Button key={id} variant="ghost" className="wh-rail-item" data-nav={id} title={collapsed ? t(label) : undefined}
              aria-label={t(label)} aria-current={nav === id ? 'page' : undefined}
              onClick={() => { setDrawerOpen(false); onNavigate(id) }}>
              <Icon name={icon} size={18} />
              <span>{t(label)}</span>
            </Button>
          ))}
        </div>
        <Button variant="ghost" className="wh-rail-item wh-rail-collapse" onClick={toggle}
          aria-controls="wh-rail-nav" aria-expanded={!collapsed} aria-label={toggleLabel} title={toggleLabel}>
          <Icon name="sidebar" size={18} />
          <span>{toggleLabel}</span>
        </Button>
      </nav>
    </div>
  )
}
