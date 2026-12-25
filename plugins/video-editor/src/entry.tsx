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
// 共享控件载入后，再应用剪辑工作区的颜色和交互状态。
import './css/glass.css'

const kit = window.PluginKit?.useAppearanceLayout({
  plugin: 'video-editor',
  family: 'workbench',
  scope: '#root',
  regions: { toolbar: '.ve-toolbar', main: '.ve-stage', auxiliary: '.ve-export' },
})
lockGlassLayout(kit)

const root = document.getElementById('root')
if (!root) throw new Error('video-editor root element is missing')
createRoot(root).render(createElement(ErrorBoundary, null, createElement(App)))
