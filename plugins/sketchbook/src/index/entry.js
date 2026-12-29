/**
 * 主题样式台只预览本包 ThemePackV2；全局快照只提供 light/dark。
 * 预览配色只保存到插件私有存储，不激活主题、不写入宿主设置。
 */
import { mountWorkbench } from './workbench.js'
import { applyAppearance, observeDocumentVisibility, releaseFonts } from '../shared/applyAppearance.js'
import { createPreviewAppearance, loadPreviewTheme } from '../shared/previewTheme.js'

const api = window.enest || window.zapi
const PREVIEW_MODE_KEY = 'sketchbook.preview-mode.v1'
const container = document.getElementById('root')
if (!container) throw new Error('#root is missing')

const stopVisibility = observeDocumentVisibility()
const systemMode = matchMedia('(prefers-color-scheme: dark)')
let hostMode = systemMode.matches ? 'dark' : 'light'
let hasHostMode = false
let previewMode = null
let previewPalette
let pack
let offAppearance
let workbench
let disposed = false
let revision = -1
let offDestroy
let pendingModeWrite = Promise.resolve()

const applyLaunchMode = mode => {
  if (disposed || !['quick', 'shell'].includes(mode)) return
  document.documentElement.dataset.launchMode = mode
}
const offLaunchMode = api?.onModeChange?.(applyLaunchMode)
const offEnter = api?.onEnter?.(event => applyLaunchMode(event?.mode))
applyLaunchMode(api?.getLaunchMode?.() || new URLSearchParams(location.search).get('mode') || 'shell')

const renderPreview = () => {
  if (disposed || !pack) return
  const appearance = createPreviewAppearance(pack, previewMode ?? hostMode)
  // 桌面试色仅在当前窗口生效，避免改写主题包或宿主外观。
  if (previewPalette) appearance.background = { ...appearance.background, palette: previewPalette }
  applyAppearance(appearance)
  workbench?.sync(appearance)
}
const followSystem = () => {
  if (hasHostMode) return
  hostMode = systemMode.matches ? 'dark' : 'light'
  renderPreview()
}
systemMode.addEventListener('change', followSystem)

// 先订阅再水合；仅消费模式，不把当前全局主题的 tokens/fonts/components 带进样式台。
if (api?.theme?.getAppearance) {
  const accept = appearance => {
    if (disposed || !appearance || appearance.revision < revision) return
    if (appearance.mode !== 'light' && appearance.mode !== 'dark') return
    revision = appearance.revision
    hasHostMode = true
    hostMode = appearance.mode
    renderPreview()
  }
  offAppearance = api.theme.onAppearanceChange?.(accept)
  void api.theme.getAppearance().then(accept).catch(() => undefined)
}

const savedMode = Promise.resolve().then(() => api?.storage?.get(PREVIEW_MODE_KEY)).catch(() => null)
void Promise.all([loadPreviewTheme(), savedMode]).then(([theme, mode]) => {
  if (disposed) return
  pack = theme
  previewMode = mode === 'light' || mode === 'dark' ? mode : null
  workbench = mountWorkbench(container, {
    palettes: pack.palettes,
    previewMode,
    onPalette(next) {
      previewPalette = next
      renderPreview()
    },
    async onMode(next) {
      previewMode = next
      renderPreview()
      if (!api?.storage?.commit) return
      const write = pendingModeWrite.then(() => api.storage.commit([{ op: 'set', key: PREVIEW_MODE_KEY, value: next ?? 'follow' }]))
      pendingModeWrite = write.catch(() => {})
      return write
    },
  })
  renderPreview()
}).catch(() => {
  if (disposed) return
  pack = null
  workbench?.dispose()
  workbench = null
  const message = document.createElement('p')
  message.setAttribute('role', 'alert')
  message.textContent = '无法读取素描本主题声明，请重新打开样式台。'
  container.replaceChildren(message)
})

const dispose = () => {
  if (disposed) return
  disposed = true
  offLaunchMode?.()
  offEnter?.()
  offDestroy?.()
  offAppearance?.()
  window.removeEventListener('pagehide', dispose)
  systemMode.removeEventListener('change', followSystem)
  stopVisibility()
  workbench?.dispose()
  container.replaceChildren()
  releaseFonts()
  delete document.documentElement.dataset.launchMode
}
offDestroy = api?.onDestroy?.(dispose)
window.addEventListener('pagehide', dispose, { once: true })
if (import.meta.hot) import.meta.hot.dispose(dispose)
