import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
// 玻璃拟态外观层：共享令牌与材质类，在 kit 样式之后、业务玻璃层之前加载。
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
import './css/glass.css'
const appearance = window.PluginKit.useAppearanceLayout({
  plugin: 'memes', family: 'collection', scope: '#root',
  regions: { toolbar: '.mm-top', main: '.mm-body' }
})
lockGlassLayout(kit)
// 玻璃外观是插件自选的呈现，不跟宿主的 layout.variant 走。
// kit 的 applyAppearance 每次收到外观都会把 data-appearance-layout 写回 variant，
// 所以在它之后设一次，并在每次外观变化时重新设回去。
appearance.onChange(() => {  })
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'

createRoot(document.getElementById('root')).render(createElement(App))
