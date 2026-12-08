import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ErrorBoundary } from './jsx/ErrorBoundary'

window.PluginKit?.useAppearanceLayout({
  plugin: 'video-editor',
  family: 'workbench',
  scope: '#root',
  regions: { main: '.ve-stage', aside: '.ve-side' },
})

const root = document.getElementById('root')
if (!root) throw new Error('video-editor root element is missing')
createRoot(root).render(createElement(ErrorBoundary, null, createElement(App)))
