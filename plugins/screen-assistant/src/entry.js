import './styles/base.css'
import './styles/shell.css'
import './styles/views.css'
import './styles/editor.css'
import './styles/tools.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'

window.PluginKit.useAppearanceLayout({
  plugin: 'screen-assistant',
  family: 'flow',
  scope: '#root',
  regions: { navigation: '.sa-rail', main: '.sa-main', auxiliary: '.sa-lightbox', status: '.sa-status' }
})

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { App } from './App.jsx'
import './ui/pk-ui.css'
// 顶部导航和设置面板共用工具栏样式，导航在设置页首次打开前就要排版。
import '@enest/plugin-kit/tool-settings.css'

// 玻璃层必须最后
import './styles/glass.css'

// 宿主在页面加载完成后立即下发进入事件，首轮只同步挂载监听和拍摄界面。
const root = createRoot(document.getElementById('root'))
flushSync(() => root.render(createElement(App)))
