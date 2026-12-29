/** 命令页与计时页共用控制器，阶段回执、旧记录迁移与编辑仍在同一条队列中。 */
import '@enest/plugin-kit/loading.css'
import { createPomodoroController } from './timer/pomodoro.js'
import { readIdleMinutes } from './timer/durations.js'
import { pomodoroCard } from './tray.mjs'

const api = window.enest || window.zapi
const timer = createPomodoroController(api)
let view
let unmount
let disposed = false
let snapshot

function loadView() {
  if (disposed) return Promise.resolve(null)
  if (view) return view
  const root = document.getElementById('root')
  root.innerHTML = '<div class="pk-loading-state is-overlay" role="status">正在加载番茄钟…</div>'
  view = import('./view.js').then(({ mount }) => {
    if (disposed) return null
    return new Promise(onReady => {
      unmount = mount(root, { timer, onReady })
    })
  }).catch(() => {
    view = undefined
    if (!disposed) root.textContent = '加载失败，请重新打开番茄钟'
    return null
  })
  return view
}

const offEnter = api?.onEnter?.(async ({ payload }) => {
  const app = await loadView()
  const text = typeof payload === 'string' ? payload : payload?.type === 'text' ? payload.text : ''
  if (!disposed && typeof text === 'string' && text) app?.enter(text.slice(0, 500))
})

// 从隐藏主窗点开卡片时，卡片动作可能先于窗口进入事件到达。
const offAction = api?.tray?.onAction?.(({ source, id }) => {
  if (source === 'card' && id === 'timer') void loadView()
})

async function currentCard() {
  const app = await view
  const [state, minutes] = await Promise.all([timer.get(), app ? undefined : readIdleMinutes(api)])
  return pomodoroCard(state, Date.now(), app ? app.idleMinutes() : minutes)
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
api?.onBeforeClose?.(async () => {
  await view
  await timer.flush()
})
api?.onDestroy?.(() => {
  disposed = true
  offEnter?.()
  offAction?.()
  offQuery?.()
  unmount?.()
})
if (api?.launch?.getContext?.() !== 'command') void loadView()
