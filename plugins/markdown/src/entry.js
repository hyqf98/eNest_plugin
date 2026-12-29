import './css/main.css'
import './css/inline-editor.css'
import './css/table-editor.css'
import './css/motion.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
import 'katex/dist/katex.min.css'
window.PluginKit.useAppearanceLayout({
  plugin: 'markdown', family: 'editor', scope: '#root',
  regions: { main: '.md-editor-pane', auxiliary: '.md-sidebar', status: '.md-statusbar' }
})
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

const root = createRoot(document.getElementById('root'))
root.render(createElement(App))

// 关闭时卸载编辑器，正在恢复的草稿失效后不会再挂载界面。
function dispose() {
  window.removeEventListener('pagehide', dispose)
  offDestroy?.()
  root.unmount()
}
const offDestroy = (window.enest || window.zapi)?.onDestroy?.(dispose)
window.addEventListener('pagehide', dispose, { once: true })
