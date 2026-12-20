import './css/main.css'
import './css/mindmap.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit/glass.css'
import '@enest/plugin-kit'
// 外观布局在 appearance.js 里登记（只登记一次），App 从同一个模块订阅变化。
import './appearance.js'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './jsx/App.jsx'
import './ui/pk-ui.css'
// 玻璃层必须最后：pk-ui.css 和业务样式都会覆盖它
import './css/glass.css'

createRoot(document.getElementById('root')).render(createElement(App))
