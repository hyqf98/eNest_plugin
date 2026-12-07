import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit'
window.PluginKit.useAppearanceLayout({
  plugin: 'chinese-calendar', family: 'collection', scope: '#root',
  regions: { navigation: '.side', toolbar: '.cal-header', main: '.cal-main', auxiliary: '.almanac', status: 'footer' }
})
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import { startHolidayRefresh } from './services/holidayRefresh.js'
import './ui/pk-ui.css'

createRoot(document.getElementById('root')).render(createElement(App))

// 法定节假日联网刷新此前写好了却没人调用：下一年数据永远补不上，只能靠内置表（覆盖到 2027-10）。
// 启动时先恢复上次缓存让今年数据立即生效，再按 12 小时间隔后台刷新。
void startHolidayRefresh()
