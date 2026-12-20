import './css/main.css'
import './css/inline-editor.css'
import './css/table-editor.css'
import './css/motion.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
import 'katex/dist/katex.min.css'
const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'markdown', family: 'editor', scope: '#root',
  regions: { main: '.md-editor-pane', auxiliary: '.md-sidebar', status: '.md-statusbar' }
})
lockGlassLayout(kit)
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import { applyTheme, builtinThemeCss } from './render/theme.js'
import './ui/pk-ui.css'

// Sidebar 等组件需要直接派发文档变更（避免 props drilling）
Object.defineProperty(window, '__mdView', {
  get() { return window.__mdViewRef?.current ?? null },
  configurable: true,
})

const initialTheme = document.documentElement.dataset.theme === 'dark' ? 'enest-minimal-dark' : 'enest-minimal'
applyTheme(initialTheme, builtinThemeCss(initialTheme))
// 玻璃层必须最后
import './css/glass.css'

createRoot(document.getElementById('root')).render(createElement(App))
