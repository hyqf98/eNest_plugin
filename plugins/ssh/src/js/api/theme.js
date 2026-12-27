/** 默认配色由 PluginKit 同步。用户关闭跟随时才在终端内应用系统明暗色板。 */
import { FALLBACK_PALETTE } from './theme-palette.js'

export function createThemeApi(api, global) {
  const root = global.document.documentElement
  const system = global.matchMedia?.('(prefers-color-scheme: dark)')
  let unsubscribe
  let systemChange
  let generation = 0

  function dispose() {
    generation++
    if (typeof unsubscribe === 'function') unsubscribe()
    unsubscribe = undefined
    if (systemChange) system?.removeEventListener('change', systemChange)
    systemChange = undefined
  }
  api?.onDestroy?.(dispose)

  function applyPalette({ mode, tokens }) {
    if (mode === 'light' || mode === 'dark') {
      if (root.dataset.theme !== mode) root.dataset.theme = mode
      if (root.style.colorScheme !== mode) root.style.colorScheme = mode
    }
    for (const [key, value] of Object.entries(tokens || {})) {
      if (key.startsWith('--') && typeof value === 'string' && root.style.getPropertyValue(key) !== value) {
        root.style.setProperty(key, value)
      }
    }
  }

  async function initTheme(onChange, { followShellTheme = true } = {}) {
    const restoring = Boolean(systemChange)
    dispose()
    const subscribe = api?.theme?.onAppearanceChange || api?.ui?.onThemeChange
    if (!followShellTheme) {
      const useSystemPalette = () => {
        const mode = system?.matches ? 'dark' : 'light'
        applyPalette({ mode, tokens: FALLBACK_PALETTE[mode] })
      }
      systemChange = () => {
        useSystemPalette()
        onChange()
      }
      // 宿主会在每次切换主题时重写根元素，随后恢复用户在本插件中选择的配色。
      system?.addEventListener('change', systemChange)
      unsubscribe = subscribe?.(systemChange)
      useSystemPalette()
      return
    }

    const shared = Boolean(api?.theme?.onAppearanceChange)
    unsubscribe = subscribe?.(appearance => {
      generation++
      if (!shared) applyPalette(appearance)
      onChange()
    })
    if (shared && !restoring) return

    // 只有从本地色板切回或兼容旧宿主时才单独读取。切换偏好、退出或收到较新的事件后作废。
    if (restoring) {
      for (const key of Object.keys(FALLBACK_PALETTE.light)) root.style.removeProperty(key)
      root.style.removeProperty('color-scheme')
    }
    const pending = generation
    try {
      const current = await (api?.theme?.getAppearance?.() ?? api?.theme?.getTokens?.() ?? api?.ui?.getThemeTokens?.())
      if (current && pending === generation) applyPalette(current)
    } catch { /* 独立预览采用共享样式中的默认色板。 */ }
  }

  return { initTheme }
}
