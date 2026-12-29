/** 托盘只读节日表和缓存。打开日历时再加载界面、天气与节假日联网刷新。 */
import '@enest/plugin-kit/loading.css'
import { calendarCard } from './tray.mjs'

const api = window.enest || window.zapi
let snapshot = null
let view
let unmount
let foreground = false
let disposed = false

async function showCalendar(request) {
  if (disposed || unmount) return
  const root = document.getElementById('root')
  if (!root) throw new Error('日历缺少页面容器')
  root.innerHTML = '<div class="pk-loading-state is-overlay" role="status">正在加载中国日历…</div>'
  view ??= import('./view.js').catch(error => {
    view = undefined
    if (!disposed) root.textContent = '加载失败，请重新打开中国日历'
    throw error
  })
  const { mountCalendar } = await view
  request?.signal.throwIfAborted()
  // 打开请求和进入事件可以共用同一次加载，关闭后迟到的结果直接丢弃。
  if (!disposed && !unmount) unmount = mountCalendar(root, () => foreground)
}

function openCalendar() {
  void showCalendar().catch(() => {})
}

const offEnter = api?.onEnter?.(() => {
  foreground = true
  openCalendar()
})
const offOut = api?.onOut?.(() => { foreground = false })
const offQuery = api?.tray?.onCardQuery?.(async ({ reqId }) => {
  const data = snapshot
  snapshot = null
  await api.tray.respondCard(reqId, data).catch(() => false)
})

void api?.launch?.registerHandlers?.({
  prepareView: showCalendar,
  async command(request) {
    if (request.code !== 'tray.card') throw new Error('不支持的功能')
    snapshot = null
    const data = await calendarCard(api.storage)
    request.signal.throwIfAborted()
    if (!disposed) snapshot = data
    return { type: 'done' }
  },
}).catch(() => {})

if (api?.launch?.getContext?.() !== 'command') openCalendar()

function dispose() {
  if (disposed) return
  disposed = true
  snapshot = null
  offEnter?.()
  offOut?.()
  offQuery?.()
  unmount?.()
}
api?.onDestroy?.(dispose)
window.addEventListener('pagehide', dispose, { once: true })
