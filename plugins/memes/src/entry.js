import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
// 玻璃拟态外观层：共享令牌与材质类，在 kit 样式之后、业务玻璃层之前加载。
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import './css/glass.css'
window.PluginKit.useAppearanceLayout({
  plugin: 'memes', family: 'collection', scope: '#root',
  regions: { toolbar: '.mm-top', main: '.mm-body' }
})
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'

createRoot(document.getElementById('root')).render(createElement(App))
