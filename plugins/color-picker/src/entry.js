import './js/color-math.js'
import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
import './css/glass.css'

const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'color-picker', family: 'flow', scope: '#root',
  regions: { toolbar: '.eyedropper', main: '.color-app', status: '#status' }
})
lockGlassLayout(kit)

import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'

createRoot(document.getElementById('root')).render(createElement(App))
