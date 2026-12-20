import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ErrorBoundary } from './jsx/ErrorBoundary'
// 玻璃层必须最后：kit 和业务样式都会覆盖它
import './css/glass.css'

const kit = window.PluginKit?.useAppearanceLayout({
  plugin: 'video-editor',
  family: 'workbench',
  scope: '#root',
  regions: { main: '.ve-stage', aside: '.ve-side' },
})
lockGlassLayout(kit)

const root = document.getElementById('root')
if (!root) throw new Error('video-editor root element is missing')
createRoot(root).render(createElement(ErrorBoundary, null, createElement(App)))
