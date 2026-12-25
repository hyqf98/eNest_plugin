/** 渲染偏好由主界面与托盘共用。命令唤起时只读轻量设置，不加载视图。 */
import { sampleInterval, type SampleInterval } from '../shared/contracts'

export const FRAME_RATES = [0, 120, 90, 60, 30, 15]
export interface DisplayOptions { fps: number; animate: boolean; intervalMs: SampleInterval }
const KEY = 'display.motion'
let options: DisplayOptions = { fps: 0, animate: true, intervalMs: 1000 }
let committed = options
let saving = Promise.resolve()
const media = matchMedia('(prefers-reduced-motion: reduce)')
const listeners = new Set<() => void>()
let foreground = true
let restricted = media.matches

export function subscribeDisplay(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function notify() {
  for (const listener of listeners) listener()
}

export function currentDisplay() { return options }
export function inactive() { return !foreground || document.hidden }
export function motionReduced() { return restricted }

export function setForeground(value: boolean) {
  foreground = value
  notify()
}

export function observeDisplay() {
  const root = document.documentElement
  let lowMotion = false
  function update() {
    restricted = media.matches || lowMotion || root.dataset.anim === 'low'
    notify()
  }
  // 仅托盘唤起时尚未加载 PluginKit，主题级减少动态效果同样适用。
  const theme = window.enest?.theme
  let revision = -1
  function setLevel(appearance: Awaited<ReturnType<typeof theme.getAppearance>>) {
    if (!appearance || appearance.revision < revision) return
    revision = appearance.revision
    lowMotion = appearance.animation?.effective === 'low'
    update()
  }
  const offTheme = theme?.onAppearanceChange?.(setLevel)
  void theme?.getAppearance?.().then(setLevel).catch(() => undefined)
  const observer = new MutationObserver(update)
  observer.observe(root, { attributes: true, attributeFilter: ['data-anim'] })
  document.addEventListener('visibilitychange', notify)
  media.addEventListener('change', update)
  update()
  return () => {
    observer.disconnect()
    offTheme?.()
    document.removeEventListener('visibilitychange', notify)
    media.removeEventListener('change', update)
  }
}

export async function loadDisplay() {
  const saved = await window.enest?.storage?.get(KEY).catch(() => null)
  if (!saved || typeof saved !== 'object') return
  const { fps, animate, intervalMs } = saved as Partial<DisplayOptions>
  options = { fps: fps && FRAME_RATES.includes(fps) ? fps : 0, animate: animate !== false, intervalMs: sampleInterval(intervalMs) }
  committed = options
  notify()
}

/** 按点击顺序提交，最后一次写入失败时恢复已落盘的选项。 */
export function saveDisplay(patch: Partial<DisplayOptions>): Promise<void> {
  const next = { ...options, ...patch }
  options = next
  notify()
  const task = saving.then(async () => {
    await window.enest.storage.commit([{ op: 'set', key: KEY, value: next }])
    committed = next
  })
  saving = task.catch(() => {
    if (options === next) {
      options = committed
      notify()
    }
  })
  return task
}
