/** 托盘使用按需快照。首次打开主窗口时再装载 React、硬件详情和连续采样。 */
import '@enest/plugin-kit/loading.css'
import { backendMethods, call } from './js/backend'
import { currentDisplay, loadDisplay, motionReduced, observeDisplay, setForeground } from './js/display'
import { formatClock, formatRate, waterSurface } from './js/format'
import type { FastFrame } from './shared/contracts'

const api = window.enest
const preferences = loadDisplay()
const stopObserving = observeDisplay()
const trayCode = 'tray.card'
let view: Promise<typeof import('./js/view')> | undefined
let snapshot: FastFrame | null = null
let disposed = false

async function prepareView(code?: string) {
  if (!view) {
    const root = document.getElementById('root')
    if (root) root.innerHTML = '<div class="pk-loading-state is-overlay" role="status">正在加载任务管理器…</div>'
    view = import('./js/view').catch(error => {
      view = undefined
      if (root && !disposed) root.textContent = '加载失败，请重新打开任务管理器'
      throw error
    })
  }
  const [ui] = await Promise.all([view, preferences])
  if (!disposed) ui.present(code === trayCode)
}

function cardData(frame: FastFrame) {
  const { usedBytes, totalBytes } = frame.memory
  const memory = usedBytes != null && totalBytes ? usedBytes / totalBytes * 100 : null
  return {
    time: formatClock(frame.at),
    at: frame.at,
    cpu: frame.cpu.percent,
    memory,
    memorySurface: waterSurface(memory),
    gpu: frame.gpu.percent,
    read: formatRate(frame.disk.readBytesPerSec),
    write: formatRate(frame.disk.writeBytesPerSec),
    receive: formatRate(frame.network.receivedBytesPerSec),
    send: formatRate(frame.network.sentBytesPerSec),
    fps: currentDisplay().fps,
    animate: currentDisplay().animate && !motionReduced(),
  }
}

const offQuery = api?.tray?.onCardQuery(async ({ cardId, reqId }) => {
  if (cardId !== 'performance' || disposed) return
  const data = snapshot && cardData(snapshot)
  snapshot = null
  await api.tray.respondCard(reqId, data).catch(() => false)
})
const offAction = api?.tray?.onAction(({ id, source }) => {
  if (source === 'card' && id === 'performance') void prepareView(trayCode)
})
const offEnter = api?.onEnter?.(({ code }) => {
  setForeground(true)
  void prepareView(code)
})
const offOut = api?.onOut?.(() => setForeground(false))

void api?.launch?.registerHandlers({
  async command(request) {
    if (request.code !== trayCode) throw new Error('不支持的功能')
    // 命令阶段能容纳首次启动后端和两次计数器读取，随后在卡片短时限内直接答复。
    snapshot = null
    const [frame] = await Promise.all([call<FastFrame>(backendMethods.sampleOverview), preferences])
    request.signal.throwIfAborted()
    if (!disposed) snapshot = frame
    return { type: 'done' }
  },
  prepareView: request => prepareView(request.code),
}).catch(() => undefined)

if (!api?.launch || api.launch.getContext() === 'view') void prepareView(api?.getEnterCode?.())
function dispose() {
  if (disposed) return
  disposed = true
  setForeground(false)
  offEnter?.()
  offOut?.()
  offQuery?.()
  offAction?.()
  stopObserving()
  void view?.then(ui => ui.close()).catch(() => undefined)
}
api?.onDestroy?.(dispose)
window.addEventListener('pagehide', dispose, { once: true })
