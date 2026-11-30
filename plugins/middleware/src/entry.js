import '@enest/plugin-kit/workbench.css'
import '@enest/workbench-market/settings-directory.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import './ui/pk-ui.css'
import '@enest/plugin-kit/paper-workbench.css'
import './css/main.css'
import './css/workbench.css'
import './css/settings.css'
import '@enest/plugin-kit'
window.PluginKit.useAppearanceLayout({
  plugin: 'middleware', family: 'workbench', scope: '#root',
  regions: { navigation: '.mw-side', main: '.content' }
})
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import './js/workbench.js'

createRoot(document.getElementById('root')).render(createElement(App))
