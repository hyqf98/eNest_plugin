import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'regex', family: 'editor', scope: '#root',
  regions: { navigation: '.flags', toolbar: '.toolbar', main: '.workbench', auxiliary: '.drawer', status: '.error-bar' }
})
lockGlassLayout(kit)
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import './ui/pk-ui.css'
// 玻璃层必须最后：pk-ui.css 和业务样式都会覆盖它
import './css/glass.css'

createRoot(document.getElementById('root')).render(createElement(App))
