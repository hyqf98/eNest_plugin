import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'

// 宿主启动后会异步推送主题。颜色跟随宿主，供应商页面始终使用自己的玻璃布局。
const appearance = window.PluginKit.useAppearanceLayout({
  plugin: 'ccswitch', family: 'collection', scope: '#root',
  regions: { navigation: '.cc-app-switcher, .cc-compact-nav', toolbar: '.toolbar', main: '.content', auxiliary: '.drawer-panel', status: '.toasts' }
})
lockGlassLayout(appearance)
import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import './css/glass.css'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'

createRoot(document.getElementById('root')).render(createElement(App))
import './ui/pk-ui.css'
