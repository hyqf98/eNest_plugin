/**
 * entry.js — 插件构建入口：聚合 kit 样式、挂载 React 壳、初始化外观布局、启动 workbench 引擎
 */
import '@enest/plugin-kit/workbench.css'
import '@enest/workbench-market/settings-directory.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import './ui/pk-ui.css'
import '@enest/plugin-kit/paper-workbench.css'
import './css/main.css'
import './css/workbench.css'
import './css/settings.css'
// 工作台外观在业务样式与 kit 之后加载。
import './css/glass.css'
import '@enest/plugin-kit/dashboard.css'
import './css/home.css'
// AI 助手面板样式（三个插件共用，--dbai-* 前缀）：在工作台外观之后。
import '@enest/ai-assistant/styles.css'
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
