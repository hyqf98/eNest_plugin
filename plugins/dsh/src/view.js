/** 只有进入驾驶舱或管理中心时才挂载界面和运行状态订阅。 */
import './css/dsh.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
window.PluginKit.useAppearanceLayout({
  plugin: 'dsh', family: 'workbench', scope: '#root',
  regions: { navigation: '.dsh-settings-navigation', toolbar: '.dsh-settings-header,.shellbar,.cockpit-head', main: '.dsh-settings-main,.activity,.guide,.web-frame', auxiliary: '.sessions', status: '.dsh-settings-header-status,.composer-hint' }
})
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'

// 玻璃层必须最后
import './css/glass.css'

import './ui/pk-ui.css'

let root
export function present(activation) {
  root ??= createRoot(document.getElementById('root'))
  root.render(createElement(App, { activation }))
}

export function close() {
  root?.unmount()
  root = undefined
}
