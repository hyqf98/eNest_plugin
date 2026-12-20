import './css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'

const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'batch-rename', family: 'flow', scope: '#root',
  regions: { navigation: '.rule-list', toolbar: '.panel-head', main: '.rn-workbench', auxiliary: '.rn-side', status: '#status' }
})
lockGlassLayout(kit)

import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import './ui/pk-ui.css'
import './css/glass.css'

createRoot(document.getElementById('root')).render(createElement(App))
