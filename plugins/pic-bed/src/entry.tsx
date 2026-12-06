import './css/main.css'
import './css/views.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { AppProvider } from './js/state'

window.PluginKit?.useAppearanceLayout({
  plugin: 'pic-bed',
  family: 'collection',
  scope: '#root',
  regions: { navigation: '.pb-nav', main: '.pb-view' },
})

const root = document.getElementById('root')
if (!root) throw new Error('pic-bed root element is missing')
createRoot(root).render(createElement(AppProvider, null, createElement(App)))
