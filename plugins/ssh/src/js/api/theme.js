/**
 * theme.js — 宿主主题 token 订阅与本地主题回退
 */
import { has } from './common.js'
import { FALLBACK_PALETTE } from './theme-palette.js'

export function createThemeApi(api, global) {
  const document = global.document

  function applyThemeTokens(tokens, mapBrand) {
    if (!tokens) return
    const root = document.documentElement
    for (const [k, v] of Object.entries(tokens)) {
      if (typeof v === 'string' && k.startsWith('--')) root.style.setProperty(k, v)
    }
    // 宿主未提供 --brand 系列：仅壳子注入时映射到 accent，
    // 使主按钮/激活态跟随壳子强调色；本地兜底色板保持自带品牌蓝
    if (mapBrand) {
      const accent = tokens['--accent']
      if (typeof accent === 'string' && accent) {
        root.style.setProperty('--brand', accent)
        root.style.setProperty('--brand-strong', accent)
      }
      const accentSoft = tokens['--accent-soft']
      if (typeof accentSoft === 'string' && accentSoft) {
        root.style.setProperty('--brand-soft', accentSoft)
      }
    }
    document.documentElement.dataset.themeApplied = '1'
  }

  function clearInlineThemeTokens() {
    const root = document.documentElement
    const keys = [
      '--bg','--surface','--surface-2','--surface-3','--border','--border-strong',
      '--text','--text-2','--text-3','--accent','--accent-soft','--ok','--ok-soft',
      '--danger','--danger-soft','--warn','--warn-soft',
      '--radius-md','--radius-sm','--shadow-soft','--shadow-float','--font','--mono','--term-bg','--term-fg',
      '--brand','--brand-strong','--brand-soft','--accent-contrast','--link'
    ]
    for (const k of keys) root.style.removeProperty(k)
  }

  function systemMode() {
    try {
      return global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
    } catch {
      return 'dark'
    }
  }

  function applyFallbackPalette(mode) {
    const m = mode === 'light' ? 'light' : 'dark'
    applyThemeTokens(FALLBACK_PALETTE[m])
    document.documentElement.dataset.theme = m
  }

  async function initTheme(onChange, opts) {
    const follow =
      opts && typeof opts.followShellTheme === 'boolean'
        ? opts.followShellTheme
        : true

    if (!follow) {
      clearInlineThemeTokens()
      const mode = (opts && opts.preferredMode) || systemMode()
      applyFallbackPalette(mode)
      // 系统主题变化时更新兜底
      try {
        const mq = global.matchMedia('(prefers-color-scheme: dark)')
        const handler = () => applyFallbackPalette(systemMode())
        if (mq.addEventListener) mq.addEventListener('change', handler)
        else if (mq.addListener) mq.addListener(handler)
      } catch (_) { /* ignore */ }
      if (typeof onChange === 'function') onChange({ mode, tokens: FALLBACK_PALETTE[mode] })
      return
    }

    // 兜底 CSS 变量已在 :root；壳子注入后覆盖
    try {
      const get = api?.theme?.getTokens || api?.ui?.getThemeTokens
      if (has(get)) {
        const res = await (api.theme?.getTokens ? api.theme.getTokens() : api.ui.getThemeTokens())
        if (res && res.tokens) applyThemeTokens(res.tokens, true)
        if (res && res.mode) document.documentElement.dataset.theme = res.mode
      }
    } catch (_) { /* fallback palette in CSS */ }
    try {
      const off = api?.ui?.onThemeChange
      if (has(off)) {
        off.call(api.ui, (ev) => {
          applyThemeTokens(ev && ev.tokens, true)
          if (ev && ev.mode) document.documentElement.dataset.theme = ev.mode
          if (typeof onChange === 'function') onChange(ev)
        })
      }
    } catch (_) { /* ignore */ }
  }

  return { initTheme, applyThemeTokens, applyFallbackPalette, systemMode }
}
