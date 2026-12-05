/**
 * fallback.js — 无 xterm 时的流式终端、字符转发与本地搜索
 */
import { stripAnsi } from './text.js'

export function createFallbackTerminal(global, container, handlers, estimateSize) {
  /* —— fallback：pre 输出 + 隐藏 input 键入 —— */
  const pre = global.document.createElement('pre')
  pre.className = 'term-fallback'
  pre.tabIndex = 0
  pre.setAttribute('aria-label', '终端输出（降级模式）')
  const hidden = global.document.createElement('textarea')
  hidden.setAttribute('aria-hidden', 'true')
  hidden.className = 'term-fallback-input'
  container.appendChild(pre)
  container.appendChild(hidden)

  let buffer = ''
  const MAX = 200000

  /* —— 降级模式本地搜索计数：文本包含式命中 + 序号推进 —— */
  const fallbackSearch = { onResults: null, idx: 0, count: 0, lastQ: '' }
  function fallbackCount(q) {
    const text = stripAnsi(buffer).toLowerCase()
    const needle = String(q).toLowerCase()
    if (!needle) return 0
    let n = 0
    let pos = text.indexOf(needle)
    while (pos !== -1) {
      n++
      pos = text.indexOf(needle, pos + needle.length)
    }
    return n
  }
  function fallbackReport(q, dir) {
    if (q !== fallbackSearch.lastQ) {
      fallbackSearch.lastQ = q
      fallbackSearch.idx = 0
      fallbackSearch.count = fallbackCount(q)
    }
    if (!fallbackSearch.count) {
      fallbackSearch.idx = 0
    } else if (dir === 'prev') {
      fallbackSearch.idx = (fallbackSearch.idx - 1 + fallbackSearch.count) % fallbackSearch.count
    } else {
      fallbackSearch.idx = (fallbackSearch.idx + 1) % fallbackSearch.count
    }
    if (typeof fallbackSearch.onResults === 'function') {
      fallbackSearch.onResults({
        resultIndex: fallbackSearch.count ? fallbackSearch.idx : -1,
        resultCount: fallbackSearch.count,
      })
    }
  }

  function render() {
    let text = stripAnsi(buffer)
    if (text.length > MAX) text = text.slice(-MAX)
    pre.textContent = text
    pre.scrollTop = pre.scrollHeight
  }

  function append(data) {
    buffer += typeof data === 'string' ? data : String(data)
    render()
  }

  function send(data) {
    if (handlers && handlers.onData) handlers.onData(data)
  }

  function resizeNow() {
    if (!container.clientWidth || !container.clientHeight) return
    const size = estimateSize(pre.parentElement || container)
    if (handlers && handlers.onResize) handlers.onResize(size.cols, size.rows)
  }

  const roFallback = (() => {
    try {
      const r = new global.ResizeObserver(() => resizeNow())
      r.observe(container)
      return r
    } catch {
      global.addEventListener('resize', resizeNow)
      return null
    }
  })()

  const onKeyDown = (ev) => {
    // 字符级转发，兼容密码提示
    if (ev.key === 'Enter') {
      ev.preventDefault()
      append('\n')
      send('\r')
      return
    }
    if (ev.key === 'Backspace') {
      ev.preventDefault()
      send('\x7f')
      return
    }
    if (ev.key === 'Tab') {
      ev.preventDefault()
      send('\t')
      return
    }
    if (ev.key === 'ArrowUp') { ev.preventDefault(); send('\x1b[A'); return }
    if (ev.key === 'ArrowDown') { ev.preventDefault(); send('\x1b[B'); return }
    if (ev.key === 'ArrowRight') { ev.preventDefault(); send('\x1b[C'); return }
    if (ev.key === 'ArrowLeft') { ev.preventDefault(); send('\x1b[D'); return }
    if (ev.ctrlKey && ev.key.length === 1) {
      ev.preventDefault()
      const code = ev.key.toUpperCase().charCodeAt(0)
      if (code >= 64 && code <= 95) send(String.fromCharCode(code - 64))
      return
    }
    if (ev.metaKey || ev.altKey) return
    if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey) {
      ev.preventDefault()
      send(ev.key)
    }
  }

  pre.addEventListener('keydown', onKeyDown)
  pre.addEventListener('paste', (ev) => {
    ev.preventDefault()
    const text = (ev.clipboardData || global.clipboardData).getData('text')
    if (text) send(text)
  })
  pre.addEventListener('click', () => pre.focus())
  global.requestAnimationFrame(() => resizeNow())

  return {
    kind: 'fallback',
    el: container,
    write: append,
    writeln(data) { append(String(data) + '\n') },
    focus() { pre.focus() },
    clear() { buffer = ''; render() },
    fit: resizeNow,
    getSize() { return estimateSize(pre.parentElement || container) },
    setTheme() { /* CSS 变量已生效 */ },
    setFontSize(px) {
      pre.style.fontSize = px + 'px'
      resizeNow()
    },
    getSelection() {
      try { return String(global.getSelection() || '') } catch { return '' }
    },
    search(q, opts) {
      if (!q) return { ok: false }
      const ok = stripAnsi(buffer).toLowerCase().includes(String(q).toLowerCase())
      fallbackReport(q, (opts && opts.dir) || 'next')
      return { ok }
    },
    searchPrev(q) {
      if (!q) return { ok: false }
      const ok = stripAnsi(buffer).toLowerCase().includes(String(q).toLowerCase())
      fallbackReport(q, 'prev')
      return { ok }
    },
    clearSearch() {
      /* 降级模式无高亮；仅重置计数游标 */
      fallbackSearch.idx = 0
      fallbackSearch.count = 0
      fallbackSearch.lastQ = ''
    },
    hasSearch() { return false },
    /** 降级模式的计数回调（与 addon 模式 setOnSearchResults 同构） */
    setOnSearchResults(fn) {
      fallbackSearch.onResults = typeof fn === 'function' ? fn : null
    },
    searchNext(q) {
      if (!q) return false
      return stripAnsi(buffer).toLowerCase().includes(String(q).toLowerCase())
    },
    dispose() {
      try { roFallback && roFallback.disconnect() } catch { /* ignore */ }
      pre.removeEventListener('keydown', onKeyDown)
      container.innerHTML = ''
    },
    raw: null,
  }
}
