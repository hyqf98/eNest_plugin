/**
 * xterm.js — xterm 实例挂载、尺寸与外观同步、选择复制及句柄组装
 */
import { createCommandState } from './command-state.js'
import { createTerminalSearch } from './search.js'

export function createXtermTerminal(global, container, handlers, { TermCtor, FitClass, fontSize, fontFamily, cssVar, termThemeFromCss, loadSearchAddon }) {
  const term = new TermCtor({
    cursorBlink: true,
    cursorInactiveStyle: 'none',
    cursorStyle: 'bar',
    cursorWidth: 2,
    minimumContrastRatio: 4.5,
    fontSize,
    // 对齐中文和英文基线，紧凑分屏仍保留可读行距。
    lineHeight: 1.2,
    fontFamily,
    scrollback: 5000,
    convertEol: false,
    theme: termThemeFromCss(),
    allowProposedApi: true,
  })
  let fit = null
  if (typeof FitClass === 'function') {
    try {
      fit = new FitClass()
      term.loadAddon(fit)
    } catch {
      fit = null
    }
  }
  term.open(container)
  const command = createCommandState(term, container, handlers)
  const { readCommand, invalidateCommand, noteInput } = command
  const { dispose: disposeSearch, ...searchHandle } = createTerminalSearch(term, { cssVar, loadSearchAddon })

  let lastSize = ''
  const resizeNow = () => {
    if (!container.clientWidth || !container.clientHeight) return
    const previousCols = term.cols, before = readCommand()
    try {
      if (fit) fit.fit()
    } catch { /* ignore */ }
    const cols = term.cols || 80
    const rows = term.rows || 24
    command.reconcileResize(previousCols, cols, before)
    const size = `${cols}:${rows}`
    if (size !== lastSize) { lastSize = size; handlers?.onResize?.(cols, rows) }
  }

  // 只有读到的值真的变了才写 term.options。每次写入都会让 xterm 重排并改自己的 class，
  // 而 paper-theme 的观察者监听着 body 子树的 class，同值重写会把两边接成死循环。
  let lastAppearance = ''
  const syncAppearance = () => {
    const theme = termThemeFromCss()
    const nextFontFamily = cssVar('--mono', fontFamily)
    const base = parseFloat(cssVar('--font-size-base', '13'))
    const scale = Number.isFinite(base) ? Math.min(1.3, Math.max(.85, base / 13)) : 1
    const nextFontSize = (Number(global.SshStore?.state?.ui?.fontSize) || fontSize) * scale
    const key = JSON.stringify(theme) + '\n' + nextFontFamily + '\n' + nextFontSize + '\n' + (global.document.documentElement.hasAttribute('data-paper') ? 1 : 0)
    if (key === lastAppearance) return
    lastAppearance = key
    term.options.theme = theme
    term.options.fontFamily = nextFontFamily
    term.options.fontSize = nextFontSize
    resizeNow()
  }
  const appearanceObserver = new global.MutationObserver(syncAppearance)
  appearanceObserver.observe(global.document.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme', 'data-scheme', 'data-contrast', 'data-paper', 'data-appearance-layout'] })
  syncAppearance()

  // 延迟 fit，确保布局完成
  global.requestAnimationFrame(() => resizeNow())

  let ro
  try {
    ro = new global.ResizeObserver(() => resizeNow())
    ro.observe(container)
  } catch {
    global.addEventListener('resize', resizeNow)
  }

  term.onData((data) => {
    if (handlers && handlers.onData) handlers.onData(data)
  })

  const selTimer = { t: null }
  term.onSelectionChange(() => {
    clearTimeout(selTimer.t)
    // 搜索扩展用终端选区定位匹配项，只为用户主动选中的内容执行选中复制。
    if (container.parentElement?.querySelector('.term-search:not([hidden])')) return
    if (!global.SshStore?.state?.ui?.selectCopy) return
    selTimer.t = setTimeout(() => {
      try {
        const sel = term.getSelection()
        if (sel && handlers && handlers.onSelection) handlers.onSelection(sel)
      } catch { /* ignore */ }
    }, 120)
  })

  return {
    kind: 'xterm',
    readCommand,
    commandOrigin: command.commandOrigin,
    invalidateCommand,
    noteInput,
    getCwd: command.getCwd,
    cursorRect() {
      const screen = container.querySelector('.xterm-screen')
      if (!screen) return null
      const rect = screen.getBoundingClientRect(), b = term.buffer.active
      return { left: rect.left + b.cursorX * rect.width / term.cols, top: rect.top + (b.baseY + b.cursorY - b.viewportY + 1) * rect.height / term.rows, cellHeight: rect.height / term.rows }
    },
    el: container,
    write: command.write,
    writeln(data) {
      invalidateCommand()
      try { term.writeln(String(data)) } catch { /* ignore */ }
    },
    focus() { try { term.focus() } catch { /* ignore */ } },
    revealCommand() {
      if (!readCommand()) return false
      // xterm updates viewportY and fires onScroll synchronously. Callers must
      // capture the command again afterwards because scrolling changes its revision.
      term.scrollToBottom()
      return true
    },
    clear() { invalidateCommand(); try { term.clear() } catch { /* ignore */ } },
    fit: resizeNow,
    getSize() {
      return { cols: term.cols || 80, rows: term.rows || 24 }
    },
    setTheme() {
      try { syncAppearance() } catch { /* ignore */ }
    },
    setFontSize(px) {
      try {
        const base = parseFloat(cssVar('--font-size-base', '13'))
        term.options.fontSize = px * (Number.isFinite(base) ? Math.min(1.3, Math.max(.85, base / 13)) : 1)
        resizeNow()
      } catch { /* ignore */ }
    },
    getSelection() {
      try { return term.getSelection() } catch { return '' }
    },
    ...searchHandle,
    dispose() {
      command.dispose()
      appearanceObserver.disconnect()
      global.removeEventListener('resize', resizeNow)
      clearTimeout(selTimer.t)
      disposeSearch()
      try { ro && ro.disconnect() } catch { /* ignore */ }
      try { term.dispose() } catch { /* ignore */ }
      container.innerHTML = ''
    },
    raw: term,
  }
}
