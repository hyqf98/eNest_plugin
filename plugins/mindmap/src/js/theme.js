/**
 * theme.js —— 从壳注入的 CSS 变量里读出画布要用的主题色
 * 壳把令牌写在 :root 的内联样式上（kit 的外观适配器负责同步）。
 * 画布上的 SVG 可以直接用 var(--accent)，但分支色派生与导出图片需要具体的颜色值，
 * 所以这里用 getComputedStyle 读出来。读不到时用与 kit 兜底一致的值。
 */

/* 读不到变量时用的兜底值，与 plugin-kit 的兜底一致。 */
const FALLBACK = {
  light: { surface: '#ffffff', text: '#292c2e', text2: '#666c70', accent: '#bd542b', border: 'rgba(41, 44, 46, 0.09)', bg: '#f6f6f4' },
  dark: { surface: '#1e2126', text: '#eef0f3', text2: '#c3c8d0', accent: '#e98654', border: 'rgba(255, 255, 255, 0.1)', bg: '#17191b' },
}

const read = (root, name) => root?.getPropertyValue?.(name)?.trim() || ''

const rootElement = () => (typeof document !== 'undefined' ? document.documentElement : null)

/**
 * 读出当前主题。
 * 深浅模式取自 <html data-theme>：kit 的外观适配器会把它写成 light 或 dark。
 * @param root  通常不传，内部用 getComputedStyle 读 :root；测试时可以传一个带 getPropertyValue 的对象
 * @returns {{ dark, surface, text, text2, accent, border, bg, fontFamily }}
 */
export function readTheme(root = null) {
  const el = rootElement()
  const computed = root || (el && typeof getComputedStyle === 'function' ? getComputedStyle(el) : null)
  const dark = el?.dataset.theme === 'dark'
  const base = dark ? FALLBACK.dark : FALLBACK.light
  return {
    dark,
    accent: read(computed, '--accent') || base.accent,
    surface: read(computed, '--surface') || base.surface,
    text: read(computed, '--text') || base.text,
    text2: read(computed, '--text-2') || base.text2,
    border: read(computed, '--border') || base.border,
    bg: read(computed, '--bg') || base.bg,
    fontFamily: read(computed, '--font'),
  }
}

/** 导出图片用的精简主题（render.mjs 的入参）。 */
export function exportTheme(theme) {
  return { surface: theme.surface, text: theme.text, text2: theme.text2, dark: theme.dark }
}

/** 主题色的派生值是否变化到了需要重算场景的程度（分支色靠强调色与深浅决定）。 */
export function sceneThemeKey(theme) {
  return `${theme.dark ? 'd' : 'l'}:${theme.accent}:${theme.surface}`
}
