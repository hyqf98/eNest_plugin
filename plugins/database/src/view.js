/**
 * view.js — 数据库插件视图入口：按固定级联顺序注入样式，渲染 IDE 外壳后启动命令式业务核心。
 * 业务 CSS 先于 plugin-kit 注入（复刻原 <link> 在 head、kit CSS 后置的级联顺序，
 * kit 的 `button{font:inherit}` 等规则需能覆盖业务基础样式——顺序不可调换）：
 * css/index.css（全部 kit 前业务样式）→ kit 样式 → pk-ui.css → 助手样式 → 工作台外观 → 侧滑与连接表单。
 */
import './css/index.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/workbench.css'
import '@enest/workbench-market/settings-directory.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit'
import { lockGlassLayout } from '@enest/plugin-kit/glass'
const kit = window.PluginKit.useAppearanceLayout({
  plugin: 'database', family: 'workbench', scope: '#root',
  regions: { navigation: '.ide-rail,.side', toolbar: '.ide-tabbar,.ide-tool-head', main: '.mid-col,.ide-bottom', auxiliary: '.right-panel' }
})
// 数据库插件的玻璃层是自包含的 redesign.css，只需要锁住外观属性
lockGlassLayout(kit)
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { App } from './jsx/App.jsx'
import { databaseIndexedView } from '@db/launch-index.js'

flushSync(() => createRoot(document.getElementById('root')).render(createElement(App)))

// 命令式业务核心（backend API 调用 / Monaco 集成 / 树与结果网格）原样复用，
// 等 React 渲染出静态外壳后再启动，保证 main.js 的 boot() 能查到全部容器。
import('./js/main.js').catch(error => databaseIndexedView.fail(error))
import './ui/pk-ui.css'
import '@enest/ai-assistant/styles.css'
import './css/redesign.css'
import './css/side-sheets.css'
import './css/connection-form.css'
