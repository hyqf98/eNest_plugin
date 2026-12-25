import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
// 玻璃拟态外观层：共享令牌与材质类，在业务样式之后加载。
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'chinese-calendar', family: 'collection', scope: '#root',
  regions: { navigation: '.side', toolbar: '.cal-header', main: '.cal-main', auxiliary: '.almanac', status: 'footer' }
})
lockGlassLayout(kit)
import './css/glass.css'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import { startHolidayRefresh } from './services/holidayRefresh.js'
import { calendarCard } from './tray.mjs'
import './ui/pk-ui.css'

// 托盘只读本地节日表和缓存。等用户打开日历后才启动桌面视图、天气与节假日联网刷新。
const trayApi = window.enest || window.zapi
let mounted = false
function showCalendar() {
  if (mounted) return
  mounted = true
  createRoot(document.getElementById('root')).render(createElement(App))
  void startHolidayRefresh()
}

if (trayApi?.launch?.getContext?.() !== 'command') showCalendar()
else trayApi.onEnter?.(showCalendar)

if (trayApi?.tray?.onCardQuery) {
  let snapshot = null
  trayApi.tray.onCardQuery(async ({ reqId }) => {
    const data = snapshot
    snapshot = null
    await trayApi.tray.respondCard(reqId, data)
  })
  trayApi.launch?.registerHandlers?.({
    prepareView: showCalendar,
    async command(request) {
      if (request.code !== 'tray.card') throw new Error('不支持的功能')
      const data = await calendarCard(trayApi.storage)
      request.signal.throwIfAborted()
      snapshot = data
      return { type: 'done' }
    },
  }).catch(() => {})
}
