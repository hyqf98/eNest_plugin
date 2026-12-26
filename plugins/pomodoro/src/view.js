/** 番茄钟的界面依赖和样式只在首次打开时加载。 */
import './css/main.css'
import './ui/pk-ui.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
import './css/glass.css'

import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'

export function mount(root, props) {
  const kit = window.PluginKit.useAppearanceLayout({
    plugin: 'pomodoro', family: 'instrument', scope: '#root',
    regions: { navigation: '.segmented', toolbar: 'header', main: '.focus-panel', auxiliary: '.journal', status: '#hint' }
  })
  const unlock = lockGlassLayout(kit)
  const app = createRoot(root)
  app.render(createElement(App, props))
  return () => {
    app.unmount()
    unlock()
    kit.destroy()
  }
}
