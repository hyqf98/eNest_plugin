import './css/main.css'
import './css/views.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import './css/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { AppProvider } from './js/state'

const kit = window.PluginKit?.useAppearanceLayout({
  plugin: 'pic-bed',
  family: 'collection',
  scope: '#root',
  regions: { navigation: '.pb-rail', main: '.pb-main' },
})

lockGlassLayout(kit)

const root = document.getElementById('root')
if (!root) throw new Error('pic-bed root element is missing')
createRoot(root).render(createElement(AppProvider, null, createElement(App)))
