import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
// 玻璃层必须排在 kit 之后：kit 的 #root 与控件规则会覆盖前面的声明。
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
import './css/glass.css'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'


const kit = window.PluginKit?.useAppearanceLayout({
  plugin: 'game-box',
  family: 'collection',
  scope: '#root',
  regions: { navigation: '.gh-nav', main: '.gh-view' },
})

lockGlassLayout(kit)

const root = document.getElementById('root')
if (!root) throw new Error('game-box root element is missing')
createRoot(root).render(createElement(App))
