import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
// 玻璃拟态外观层：共享令牌与材质类，在业务样式之后加载。
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
import './css/glass.css'
import './css/library.css'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ErrorBoundary } from './js/ErrorBoundary'

const kit = window.PluginKit?.useAppearanceLayout({
  plugin: 'media-browser',
  family: 'collection',
  scope: '#root',
  regions: { navigation: '.mb-side', main: '.mb-main' },
})

lockGlassLayout(kit)

const root = document.getElementById('root')
if (!root) throw new Error('media-browser root element is missing')
createRoot(root).render(createElement(ErrorBoundary, null, createElement(App)))
