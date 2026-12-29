/**
 * view.js — SSH 插件 React 视图入口：先按原级联顺序加载样式，再挂载 App
 *
 * 级联顺序是像素级一致的命门：原版 index.html 中业务 CSS 以 <link> 先于 plugin-kit CSS 加载，
 * React 化后必须在本文件最先 import 复刻该顺序。css/index.css 用 @import 聚合业务样式，
 * 之后才是 kit 样式、kit 运行时、React 挂载，最后是派生的 pk-ui.css 与纸面主题层。
 */
import '@enest/lxgw-font/local.css'
import './css/index.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/workbench.css'
import '@enest/plugin-kit/dashboard.css'
import '@enest/plugin-kit'
window.PluginKit.useAppearanceLayout({
  plugin: 'ssh', family: 'workbench', scope: '#root',
  regions: { navigation: '#side-body', toolbar: '.session-tabs', main: '.workspace', auxiliary: '#panel-sftp', status: '.wb-statusbar' }
})
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'

createRoot(document.getElementById('root')).render(createElement(App))
import './ui/pk-ui.css'
// 玻璃拟态外观层：在业务样式与 kit 之后接管三栏几何与材质，纸面主题层之前。
import './css/glass.css'
// AI 助手面板样式（三个插件共用，--dbai-* 前缀）：在玻璃层之后、纸面主题之前。
import '@enest/ai-assistant/styles.css'
// 纸感手绘主题层最后加载：令牌桥用 !important 接管宿主内联 token。
import './css/paper-theme.css'
