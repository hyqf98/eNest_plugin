import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import './css/glass.css'

window.PluginKit.useAppearanceLayout({
  plugin: 'timestamp', family: 'instrument', scope: '#root',
  regions: { navigation: '.time-mode', toolbar: '.time-tools', main: '.pane-scroll', auxiliary: '.clock-panel', status: 'footer' }
})

import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import './ui/pk-ui.css'

createRoot(document.getElementById('root')).render(createElement(App))
