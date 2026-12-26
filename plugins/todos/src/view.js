/** 待办清单的界面依赖和样式只在首次打开时加载。 */
import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import './css/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import './ui/pk-ui.css'

export function mount(root, props) {
  const kit = window.PluginKit.useAppearanceLayout({
    plugin: 'todos', family: 'collection', scope: '#root',
    regions: { navigation: '.list-navigation', toolbar: 'header', main: '.list-pane', auxiliary: '#detail', status: 'footer' }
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
