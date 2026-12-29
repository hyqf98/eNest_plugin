/** 托盘命令只读本地任务。打开清单或调用工具时才装载界面和编辑逻辑。 */
import '@enest/plugin-kit/loading.css'
import { registerTodosMcp } from './js/mcp.mjs'
import { readTodos } from './js/tasks.js'
import { todoCard } from './tray.mjs'

const api = window.enest || window.zapi
let view
let unmount
let disposed = false
let snapshot

function loadView() {
  if (disposed) return Promise.resolve(null)
  if (view) return view
  const root = document.getElementById('root')
  root.innerHTML = '<div class="pk-loading-state is-overlay" role="status">正在读取清单…</div>'
  view = import('./view.js').then(({ mount }) => {
    if (disposed) return null
    return new Promise(onReady => {
      unmount = mount(root, { onReady })
    })
  }).catch(() => {
    view = undefined
    if (!disposed) root.textContent = '加载失败，请重新打开待办清单'
    return null
  })
  return view
}

// 宿主复用隐藏实例时直接派发进入事件。先接住文本，等任务状态提交后再添加。
const offEnter = api?.onEnter?.(async ({ payload }) => {
  const app = await loadView()
  const text = typeof payload === 'string' ? payload : payload?.type === 'text' ? payload.text : ''
  if (!disposed && typeof text === 'string' && text) app?.addTask(text.slice(0, 500))
})
registerTodosMcp(async () => (await loadView())?.mcp).catch(() => {})

// 从隐藏主窗点开卡片时，卡片动作可能先于窗口进入事件到达。
const offAction = api?.tray?.onAction?.(({ source, id }) => {
  if (source === 'card' && id === 'today') void loadView()
})

async function currentCard() {
  if (view) {
    const app = await view
    return app && todoCard(app.getTasks())
  }
  const { tasks } = await readTodos(api.storage.get)
  return todoCard(tasks)
}

const offQuery = api?.tray?.onCardQuery?.(async ({ reqId }) => {
  // 兼容直接查询已打开插件的宿主。新宿主在命令阶段已取好数据。
  const data = snapshot === undefined ? await currentCard().catch(() => null) : snapshot
  snapshot = undefined
  await api.tray.respondCard(reqId, data).catch(() => false)
})
api?.launch?.registerHandlers?.({
  async prepareView() { await loadView() },
  async command(request) {
    if (request.code !== 'tray.card') throw new Error('不支持的功能')
    snapshot = undefined
    const data = await currentCard().catch(() => null)
    request.signal.throwIfAborted()
    if (!disposed) snapshot = data
    return { type: 'done' }
  },
}).catch(() => {})
api?.onDestroy?.(() => {
  disposed = true
  offEnter?.()
  offAction?.()
  offQuery?.()
  unmount?.()
})
if (api?.launch?.getContext?.() !== 'command') void loadView()
