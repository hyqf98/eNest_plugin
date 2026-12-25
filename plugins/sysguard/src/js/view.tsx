/** 前台页面只挂载一次，重复点击托盘时复用原有页面和曲线。 */
import '../css/main.css'
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import '@enest/plugin-kit'
import '../ui/pk-ui.css'
import { createRoot, type Root } from 'react-dom/client'
import { App } from './App'

let root: Root | undefined
let performanceRequest = 0

export function present(performance: boolean) {
  if (root && !performance) return
  if (!root) {
    const element = document.getElementById('root')
    if (!element) throw new Error('任务管理器缺少页面容器')
    window.PluginKit?.useAppearanceLayout({
      plugin: 'sysguard', family: 'instrument', scope: '#root',
      regions: { navigation: '.tm-tabs', toolbar: '.tm-top', main: '.tm-body', status: '.tm-status' },
    })
    root = createRoot(element)
  }
  if (performance) performanceRequest++
  root.render(<App initialTab={performance ? 'performance' : 'processes'} performanceRequest={performanceRequest} />)
}

export function close() { root?.unmount() }
