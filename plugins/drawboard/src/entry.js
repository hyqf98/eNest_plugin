import '@enest/lxgw-font/local.css'
import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'drawboard', family: 'instrument', scope: '#root',
  regions: { toolbar: '.db-tabs', main: '.db-stage', auxiliary: '.db-aside', status: '.db-status' }
})
lockGlassLayout(kit)
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import './ui/pk-ui.css'

// 玻璃层必须最后
import './css/glass.css'

createRoot(document.getElementById('root')).render(createElement(App))
