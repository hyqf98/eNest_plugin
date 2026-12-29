/** 冷启动托盘时没有应用内任务，只答复空快照，不加载界面、后端或内核。 */
const api = window.enest || window.zapi
let view
let snapshot
let disposed = false

async function prepareView({ code, mode } = {}) {
  if (disposed) return
  view ??= import('./view.js').catch(error => {
    view = undefined
    if (!disposed) document.getElementById('root').textContent = '驾驶舱加载失败，请重新打开'
    throw error
  })
  const ui = await view
  if (!disposed) ui.present({ code, mode })
}

async function readTasks() {
  if (!window.DshState) return { total: 0, quick: 0, web: 'idle', tasks: [] }
  return api.backend.call('taskSnapshot', []).catch(() => null)
}

const offEnter = api?.onEnter?.(event => { void prepareView(event).catch(() => {}) })
const offAction = api?.tray?.onAction(({ source, id }) => {
  if (source === 'card' && id === 'tasks') void prepareView({ code: 'cockpit' }).catch(() => {})
})
const offQuery = api?.tray?.onCardQuery(async ({ reqId, cardId }) => {
  if (disposed || cardId !== 'tasks') return
  const data = snapshot === undefined ? await readTasks() : snapshot
  snapshot = undefined
  if (!disposed) await api.tray.respondCard(reqId, data).catch(() => false)
})
api?.launch?.registerHandlers({
  prepareView,
  async command(request) {
    if (request.code !== 'tray.card') throw new Error('不支持的功能')
    snapshot = undefined
    const data = await readTasks()
    request.signal.throwIfAborted()
    if (!disposed) snapshot = data
    return { type: 'done' }
  }
}).catch(() => {})

function dispose() {
  if (disposed) return
  disposed = true
  offEnter?.()
  offQuery?.()
  offAction?.()
  void view?.then(ui => ui.close()).catch(() => {})
}
api?.onDestroy?.(dispose)
window.addEventListener('pagehide', dispose, { once: true })
if (!api) document.getElementById('root').textContent = '请在 eNest 中打开 DSH 驾驶舱'
else if (!api.launch || api.launch.getContext() === 'view') void prepareView({ code: api.getEnterCode?.() }).catch(() => {})
