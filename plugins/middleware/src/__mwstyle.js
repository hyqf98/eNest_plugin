// 临时文件（用完删除）：验收页的样式入口。照抄 entry.js 第 4-14 行的样式导入，让 vite 按包的导出映射解析，
// 不含业务脚本和还没就绪的 AI 共享包样式。
import '@enest/plugin-kit/workbench.css'
import '@enest/workbench-market/settings-directory.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import './ui/pk-ui.css'
import '@enest/plugin-kit/paper-workbench.css'
import './css/main.css'
import './css/workbench.css'
import './css/settings.css'
import './css/glass.css'
