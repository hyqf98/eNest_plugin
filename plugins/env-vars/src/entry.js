import './style.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
// 玻璃拟态外观层：共享令牌与材质类，在业务样式之后加载。
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'env-vars', family: 'collection', scope: '#root',
  regions: { navigation: '.scopes', toolbar: 'header', main: '.table-col', status: '.status' }
})
lockGlassLayout(kit)
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'

createRoot(document.getElementById('root')).render(createElement(App))
import './css/glass.css'
import './ui/pk-ui.css'
