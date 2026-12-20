import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
import './css/glass.css'

const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'timestamp', family: 'instrument', scope: '#root',
  regions: { navigation: 'nav', toolbar: 'header', main: '.converter', auxiliary: '.clock-panel', status: 'footer' }
})
lockGlassLayout(kit)

import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import './ui/pk-ui.css'

createRoot(document.getElementById('root')).render(createElement(App))
