import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
window.PluginKit.useAppearanceLayout({
  plugin: 'skill-manager', family: 'editor', scope: '#root',
  regions: { navigation: '.sm-rail', toolbar: '.sm-top', main: '.sm-main', status: '.sm-files' }
})
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import './ui/pk-ui.css'

createRoot(document.getElementById('root')).render(createElement(App))
