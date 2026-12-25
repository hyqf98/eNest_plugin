/**
 * appearance.js — 终端 CSS token 映射与降级 PTY 尺寸估算
 */
const lightAnsi = [
  '#1d2939', '#b52c40', '#087852', '#955700', '#2554bf', '#8a3daf', '#066e80', '#4c586c',
  '#667286', '#cc2742', '#05805b', '#9b6200', '#125add', '#a12f95', '#007688', '#162132'
]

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
    // 终端按实际底色计算对比度。浅色背景下不使用深底用的亮黄、浅绿和白色文本。
    const root = global.document.documentElement
    const paper = root.dataset.paper
    const dark = paper ? ['dark', 'board'].includes(paper) : (root.dataset.theme || root.dataset.scheme) === 'dark'
    const background = cssVar('--term-bg', dark ? '#161c26' : '#ffffff')
    const ansi = (n, fallback) => cssVar(`--ansi-${n}`, dark ? fallback : lightAnsi[n])
    return {
      background,
      foreground: cssVar('--term-fg', dark ? '#e8eef7' : '#1c2638'),
      cursor: cssVar(paper ? '--term-cursor' : '--wb-ring', dark ? '#97c1ff' : '#1556ce'),
      cursorAccent: background,
      selectionBackground: dark ? '#477ac699' : '#76a8ff80',
      selectionInactiveBackground: dark ? '#477ac655' : '#76a8ff4d',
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
    const charH = Math.max(12, Math.floor(fontSize * 1.2))
    return {
      cols: Math.max(20, Math.floor(w / charW) - 2),
      rows: Math.max(8, Math.floor(h / charH) - 1),
    }
  }

  return { cssVar, termThemeFromCss, estimateSize }
}
