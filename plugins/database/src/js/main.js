/** 只有打开视图时才启动动画和工作台。后台同步连接索引时跳过整个界面。 */
import { databaseIndexedView } from './launch-index.js'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'

export async function loadView() {
  const status = document.getElementById('workbench-loading')
  status.hidden = false
  try {
    // 先挂载 React 容器，再让编辑器和连接树读取元素，首绘完成后开放交互。
    await import('../view.js')
    const { boot } = await import('./app/boot.js')
    await boot()
    status.remove()
    document.getElementById('root').inert = false
  } catch (error) {
    databaseIndexedView.fail(error)
    status.className = 'pk-empty-state'
    status.setAttribute('role', 'alert')
    status.textContent = pluginErrorMessage(error, '数据库工作台加载失败，请重新打开插件。')
    throw error
  }
}
