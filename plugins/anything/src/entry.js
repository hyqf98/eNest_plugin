import './style.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import './css/glass.css'
import '@enest/plugin-kit'
window.PluginKit.useAppearanceLayout({
  plugin: 'anything', family: 'collection', scope: '#root',
  regions: { navigation: '.searchbar', toolbar: 'header', main: '.results-col', auxiliary: '#preview', status: '.status' }
})
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'

import './ui/pk-ui.css'

const root = createRoot(document.getElementById('root'))
root.render(createElement(App))

// 退出时同步清理探测、搜索和预览的回调。
function dispose() {
  window.removeEventListener('pagehide', dispose)
  offDestroy?.()
  root.unmount()
}
const offDestroy = (window.enest || window.zapi)?.onDestroy?.(dispose)
window.addEventListener('pagehide', dispose, { once: true })
import './ui/pk-ui.css'
