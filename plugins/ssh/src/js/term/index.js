/**
 * index.js — 终端适配组合根，按窗口共享搜索加载器并按会话隔离终端状态
 */
import { createTerminalAppearance } from './appearance.js'
import { createFallbackTerminal } from './fallback.js'
import { createSearchAddonLoader } from './search-addon.js'
import { stripAnsi } from './text.js'
import { createXtermTerminal } from './xterm.js'

export function createTerminalApi(global) {
  const { cssVar, termThemeFromCss, estimateSize } = createTerminalAppearance(global)
  const loadSearchAddon = createSearchAddonLoader(global)

  function createTerminal(container, handlers) {
    const opts = global.SshStore?.state?.ui || {}
    const fontSize = Number(opts.fontSize) || 13
    const fontFamily =
      cssVar('--mono', 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", "PingFang SC", monospace')

    const TermCtor = global.Terminal
    const FitClass =
      (global.FitAddon && (global.FitAddon.FitAddon || global.FitAddon)) ||
      global.FitAddon ||
      null

    container.innerHTML = ''

    if (typeof TermCtor === 'function') {
      return createXtermTerminal(global, container, handlers, { TermCtor, FitClass, fontSize, fontFamily, cssVar, termThemeFromCss, loadSearchAddon })
    }
    return createFallbackTerminal(global, container, handlers, estimateSize)
  }

  return { createTerminal, termThemeFromCss, stripAnsi, loadSearchAddon }
}
