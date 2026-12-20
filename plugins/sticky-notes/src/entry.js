import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
import './ui/pk-ui.css'
// 玻璃层必须最后：pk-ui.css 和业务样式都会覆盖它
import './css/glass.css'

const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'sticky-notes', family: 'collection', scope: '#root',
  regions: { navigation: '.library', toolbar: '.library-tools', main: '.document', auxiliary: '.editor', status: '.editor-foot' }
})
lockGlassLayout(kit)
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'

createRoot(document.getElementById('root')).render(createElement(App))
