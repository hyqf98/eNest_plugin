/**
 * appearance.js — 终端 CSS token 映射与降级 PTY 尺寸估算
 */
export function createTerminalAppearance(global) {
  function cssVar(name, fallback) {
    try {
      return (
        global.getComputedStyle(global.document.documentElement).getPropertyValue(name).trim() || fallback
      )
    } catch {
      return fallback
    }
  }

  function termThemeFromCss() {
    // 玻璃主题不写 data-paper（见 paper-theme.js），只有纸面主题才写。
    const appearance = !global.document.documentElement.hasAttribute('data-paper')
    const ansi = (n, fallback) => cssVar(`--ansi-${n}`, fallback)
    // 外观布局（玻璃主题）下画布透明：让外层玻璃卡（backdrop-filter）的蓝色透上来，毛玻璃效果靠这层
    const transparent = 'rgba(0, 0, 0, 0)'
    return {
      background: appearance ? transparent : cssVar('--term-bg', '#0b0f14'),
      foreground: cssVar(appearance ? '--text' : '--term-fg', '#e8eef7'),
      cursor: cssVar(appearance ? '--accent' : '--term-cursor', '#e8ecf4'),
      cursorAccent: appearance ? transparent : cssVar('--term-bg', '#0b0f14'),
      selectionBackground: cssVar('--accent-soft', 'rgba(232,236,244,0.22)'),
      black: ansi(0, '#1c2330'),
      red: ansi(1, '#ff6b7a'),
      green: ansi(2, '#3dd68c'),
      yellow: ansi(3, '#f5b942'),
      blue: ansi(4, '#5b8cff'),
      magenta: ansi(5, '#c792ea'),
      cyan: ansi(6, '#56c8d8'),
      white: ansi(7, '#e8eef7'),
      brightBlack: ansi(8, '#6b7789'),
      brightRed: ansi(9, '#ff8b98'),
      brightGreen: ansi(10, '#6ee7b0'),
      brightYellow: ansi(11, '#ffd27a'),
      brightBlue: ansi(12, '#8eb0ff'),
      brightMagenta: ansi(13, '#d7b3f5'),
      brightCyan: ansi(14, '#8adce8'),
      brightWhite: ansi(15, '#ffffff'),
    }
  }

  function estimateSize(el) {
    const w = el.clientWidth || 800
    const h = el.clientHeight || 400
    const fontSize = Number(global.SshStore?.state?.ui?.fontSize) || 13
    const charW = Math.max(7, Math.floor(fontSize * 0.6))
    const charH = Math.max(12, Math.floor(fontSize * 1.25))
    return {
      cols: Math.max(20, Math.floor(w / charW) - 2),
      rows: Math.max(8, Math.floor(h / charH) - 1),
    }
  }

  return { cssVar, termThemeFromCss, estimateSize }
}
