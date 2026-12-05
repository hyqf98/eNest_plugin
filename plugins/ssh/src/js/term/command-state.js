/**
 * command-state.js — 每个终端的 OSC 提示符、输入回显屏障、命令快照与修订状态
 */
export function createCommandState(term, container, handlers) {
  // OSC shell integration is session-local. Never infer password/TUI input as commands.
  let prompt = null, promptOpen = false
  let cwd = ''
  let commandRevision = 0, promptId = 0, parsing = 0, composing = false, pendingEcho = null, disposed = false
  const notifyCommandState = reason => handlers?.onCommandState?.({ reason, revision: commandRevision })
  const markPrompt = () => {
    prompt?.marker?.dispose()
    const buffer = term.buffer.active
    prompt = { row:buffer.baseY + buffer.cursorY, column:buffer.cursorX, marker:term.registerMarker?.(0) }
  }
  const clearPrompt = () => { prompt?.marker?.dispose(); prompt = null }
  term.parser.registerOscHandler(133, (data) => {
    const [kind, identity] = data.split(';'), expected = handlers?.promptToken?.()
    if (handlers?.promptToken && (!expected || identity !== expected)) return true
    commandRevision++
    if (kind === 'A') { promptId++; promptOpen = true; clearPrompt(); pendingEcho = null }
    else if (kind === 'B' && (promptOpen || !expected)) { if (!promptOpen) promptId++; promptOpen = true; markPrompt(); pendingEcho = null }
    else if (kind === 'C' || kind === 'D') { promptOpen = false; clearPrompt(); pendingEcho = null }
    return true
  })
  term.parser.registerOscHandler(7, (data) => {
    try {const url=new URL(data);cwd=url.protocol==='file:'&&!url.search&&!url.hash?decodeURIComponent(url.pathname):''} catch {cwd=''}
    return true
  })
  const readBufferCommand = () => {
    const buffer = term.buffer.active
    if (!prompt || buffer.type === 'alternate' || prompt.marker?.isDisposed) return null
    const row = buffer.baseY + buffer.cursorY, startRow = prompt.marker?.line ?? prompt.row
    if (row < startRow || row - startRow > 20) return null
    let text = '', cursor = 0, endRow = row
    while (endRow - startRow < 20 && buffer.getLine(endRow + 1)?.isWrapped) endRow++
    for (let y = startRow; y <= endRow; y++) {
      const line = buffer.getLine(y)
      if (!line) return null
      const start = y === startRow ? prompt.column : 0
      let end = term.cols
      if (buffer.getLine(y + 1)?.isWrapped) {
        // xterm leaves a null-width-one cell when a wide glyph cannot fit at the right edge.
        // It is layout padding, not a typed space. Keep real spaces and wide-glyph continuation cells.
        while (end > start) {
          const cell = line.getCell?.(end - 1)
          if (!cell || cell.getWidth() !== 1 || cell.getCode() !== 0) break
          end--
        }
      }
      if (y <= row) cursor += line.translateToString(false, start, y === row ? buffer.cursorX : end).length
      text += line.translateToString(false, start, end)
    }
    // Spaces before the cursor are input, including the space that opens subcommand suggestions.
    text = text.slice(0, Math.max(cursor, text.trimEnd().length))
    return { text, cursor: Math.min(cursor, text.length), cwd, promptId, revision: commandRevision }
  }
  const readCommand = () => !parsing && !composing && !pendingEcho ? readBufferCommand() : null
  const signature = snapshot => snapshot ? JSON.stringify([snapshot.promptId, snapshot.text, snapshot.cursor]) : ''
  const invalidateCommand = () => { clearPrompt(); promptOpen = false; pendingEcho = null; commandRevision++; notifyCommandState('invalidated') }
  const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
  const expectEcho = snapshots => {
    const unique = [...new Map(snapshots.map(snapshot => [signature(snapshot), snapshot])).values()].slice(0, 16)
    pendingEcho = { expected: unique[0], alternatives: unique.slice(1) }
  }
  const noteInput = data => {
    const before = pendingEcho?.expected || readBufferCommand()
    const expected = pendingEcho?.expected ? [pendingEcho.expected, ...(pendingEcho.alternatives || [])] : before ? [before] : []
    commandRevision++
    // Submission, interrupts and multiline paste retire the prompt before remote output arrives.
    if (/[\r\n\x03\x04]/.test(data)) { invalidateCommand(); return }
    if (before && before.cursor === before.text.length && !/[\x00-\x1f\x7f-\x9f]/.test(data)) {
      expectEcho(expected.map(snapshot => ({ ...snapshot, text: snapshot.text + data, cursor: snapshot.cursor + data.length })))
    } else if (before && before.cursor === before.text.length && data === '\x7f') {
      // Readline implementations delete either one code point or one complete grapheme.
      // Accept only those exact echoed outcomes; never clear the barrier on arbitrary output.
      expectEcho(expected.flatMap(snapshot => {
        const endings = [[...snapshot.text].slice(0, -1).join('')]
        if (graphemes && snapshot.text) {
          const last = [...graphemes.segment(snapshot.text)].at(-1)
          endings.push(snapshot.text.slice(0, last.index))
        }
        return endings.map(text => ({ ...snapshot, text, cursor: text.length }))
      }))
    } else if (pendingEcho) {
      // A navigation key racing unacknowledged text has no trustworthy append target.
      invalidateCommand(); return
    } else pendingEcho = { previous: signature(before) }
    notifyCommandState('input')
  }
  const afterWrite = () => {
    parsing = Math.max(0, parsing - 1)
    if (disposed || parsing) return
    const current = readBufferCommand()
    if (pendingEcho && current) {
      if (pendingEcho.expected && [pendingEcho.expected, ...(pendingEcho.alternatives || [])].some(expected => signature(current) === signature(expected)) || pendingEcho.previous !== undefined && signature(current) !== pendingEcho.previous) pendingEcho = null
    }
    notifyCommandState('output')
  }
  const onCompositionStart = () => { composing = true; commandRevision++; notifyCommandState('composition') }
  const onCompositionEnd = () => { composing = false; commandRevision++; notifyCommandState('composition') }
  const onPaste = () => { commandRevision++; notifyCommandState('paste') }
  container.addEventListener('compositionstart', onCompositionStart, true)
  container.addEventListener('compositionend', onCompositionEnd, true)
  container.addEventListener('paste', onPaste, true)
  term.attachCustomKeyEventHandler(event => handlers?.onKeyEvent?.(event) !== false)
  term.onScroll(() => { commandRevision++; notifyCommandState('scroll') })

  function write(data) {
    commandRevision++; parsing++; notifyCommandState('output-pending')
    try {
      term.write(typeof data === 'string' ? data : new Uint8Array(data), afterWrite)
    } catch {
      try { term.write(String(data), afterWrite) } catch { afterWrite() }
    }
  }

  function reconcileResize(previousCols, cols, before) {
    if (previousCols !== cols) {
      if (before && !before.text && term.buffer.active.type === 'normal') {
        markPrompt(); commandRevision++; notifyCommandState('resize')
      } else { clearPrompt(); pendingEcho = null; commandRevision++; notifyCommandState('resize') }
    }
  }

  function dispose() {
    disposed = true; invalidateCommand()
    container.removeEventListener('compositionstart', onCompositionStart, true)
    container.removeEventListener('compositionend', onCompositionEnd, true)
    container.removeEventListener('paste', onPaste, true)
  }

  return {
    readCommand, invalidateCommand, noteInput, write, reconcileResize, dispose,
    commandOrigin() { return prompt && { line: prompt.marker?.line ?? prompt.row, column: prompt.column } },
    getCwd() { return cwd },
  }
}
