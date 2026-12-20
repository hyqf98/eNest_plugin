import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
import './css/glass.css'
const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'unit-convert', family: 'instrument', scope: '#root',
  regions: { navigation: '.tabs', toolbar: '.uc-head', main: '.pane', auxiliary: '.presets', status: 'footer' }
})
// 玻璃外观是插件自选的呈现，不跟宿主的 layout.variant 走。
lockGlassLayout(kit)
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import './ui/pk-ui.css'

createRoot(document.getElementById('root')).render(createElement(App))
