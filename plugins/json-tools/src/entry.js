import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'json-tools', family: 'editor', scope: '#root',
  regions: { navigation: '.toolbar', toolbar: '.app-head', main: '.editors', auxiliary: '.result-pane', status: 'footer' }
})
lockGlassLayout(kit)
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import './ui/pk-ui.css'
// 玻璃层必须最后：pk-ui.css 和业务样式都会覆盖它
import './css/glass.css'

createRoot(document.getElementById('root')).render(createElement(App))
