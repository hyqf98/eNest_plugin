import './style.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import './ui/pk-ui.css'
import '@enest/plugin-kit/glass.css'
import './css/glass/canvas.css'
import './css/glass/overview.css'
import './css/glass/content.css'
import './css/glass/controls.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'dev-env', family: 'collection', scope: '#root',
  regions: { navigation: '.environment-actions', toolbar: 'header', main: '.workspace', status: '.status' }
})
lockGlassLayout(kit)
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'

createRoot(document.getElementById('root')).render(createElement(App))
