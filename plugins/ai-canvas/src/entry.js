import '@enest/lxgw-font/local.css'
import '@xyflow/react/dist/style.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import './css/main.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'ai-canvas', family: 'flow', scope: '#root',
  regions: { toolbar: '.ac-toolbar', main: '.ac-stage', auxiliary: '.ac-rail', status: '.ac-status' }
})
lockGlassLayout(kit)
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import './ui/pk-ui.css'

// 玻璃层必须最后
import './css/glass.css'

createRoot(document.getElementById('root')).render(createElement(App))
