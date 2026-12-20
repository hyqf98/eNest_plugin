import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
// 玻璃拟态外观层：共享令牌与材质类，在业务样式之后加载。
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
import './css/glass.css'
const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'comic-house', family: 'collection', scope: '#root',
  regions: { navigation: '.ch-rail', main: '.ch-body' }
})
lockGlassLayout(kit)
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'

createRoot(document.getElementById('root')).render(createElement(App))
