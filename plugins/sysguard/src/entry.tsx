import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './js/App'
import './ui/pk-ui.css'

/** 外观布局：页签区与顶栏交给宿主，主体和状态栏是插件自己的区域 */
window.PluginKit?.useAppearanceLayout({
  plugin: 'sysguard',
  family: 'instrument',
  scope: '#root',
  regions: { navigation: '.tm-tabs', toolbar: '.tm-top', main: '.tm-body', status: '.tm-status' },
})

const root = document.getElementById('root')
if (!root) throw new Error('sysguard root element is missing')
createRoot(root).render(createElement(App))
