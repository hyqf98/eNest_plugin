/** 主窗口和 Quick 共用一棵日历组件树。外观、联网刷新与页面一起释放。 */
import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
import './css/glass.css'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import { startHolidayRefresh } from './services/holidayRefresh.js'
import './ui/pk-ui.css'

export function mountCalendar(element, isForeground) {
  const kit = window.PluginKit.useAppearanceLayout({
    plugin: 'chinese-calendar', family: 'collection', scope: '#root',
    regions: { navigation: '.side', toolbar: '.cal-header', main: '.cal-main', auxiliary: '.almanac', status: 'footer' }
  })
  const unlock = lockGlassLayout(kit)
  const root = createRoot(element)
  root.render(createElement(App, { isForeground }))
  const controller = new AbortController()
  void startHolidayRefresh({ signal: controller.signal })
  return () => {
    controller.abort()
    root.unmount()
    unlock()
    kit.destroy()
  }
}
