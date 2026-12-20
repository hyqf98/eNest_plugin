import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'lan-share', family: 'flow', scope: '#root',
  regions: { navigation: '.mode-seg', toolbar: '.app-head', main: '.stage', auxiliary: '.side', status: '#status' }
})
lockGlassLayout(kit)
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'

// 玻璃层必须最后
import './css/glass.css'

createRoot(document.getElementById('root')).render(createElement(App))
import './ui/pk-ui.css'
