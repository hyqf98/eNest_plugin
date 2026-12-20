import './css/main.css'
import './ui/pk-ui.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
import './css/glass.css'

const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'pomodoro', family: 'instrument', scope: '#root',
  regions: { navigation: '.segmented', toolbar: 'header', main: '.focus-panel', auxiliary: '.journal', status: '#hint' }
})
lockGlassLayout(kit)

import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'

createRoot(document.getElementById('root')).render(createElement(App))
