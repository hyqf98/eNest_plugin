/**
 * app/term-search.js — 终端内搜索浮层（Mod+F）：惰性创建 DOM、「当前/总数」计数与看门狗降级
 *
 * 浮层挂在当前活动终端的 #term-wrap 内；addon-search 可用时由 onDidChangeResults 异步刷新计数，
 * 未加载时 350ms 内无回调则降级为方向箭头。
 */
import { $, toast, activeSession } from './core.js'
import { termFocus } from './sessions.js'

export const termSearch = { el: null, input: null, info: null, owner: null, visible: false }
let searchCountTimer = null

/** 惰性创建搜索浮层 DOM（class 沿用 term-search 命名风格） */
export function ensureTermSearchEl() {
  const wrap = $('term-wrap')
  if (!wrap) return null
  if (termSearch.el) {
    if (termSearch.el.parentElement !== wrap) wrap.append(termSearch.el)
    return termSearch.el
  }
  const el = document.createElement('div')
  el.className = 'term-search'
  el.hidden = true
  el.innerHTML =
    '<input type="search" placeholder="搜索终端…" aria-label="搜索终端" />' +
    '<span class="term-search-info" aria-live="polite"></span>' +
    '<button class="icon-btn" data-act="prev" title="上一个" aria-label="上一个">↑</button>' +
    '<button class="icon-btn" data-act="next" title="下一个" aria-label="下一个">↓</button>' +
    '<button class="icon-btn" data-act="close" title="关闭" aria-label="关闭">×</button>'
  wrap.appendChild(el)
  termSearch.el = el
  termSearch.input = el.querySelector('input')
  termSearch.info = el.querySelector('.term-search-info')
  el.onclick = (ev) => {
    const act = ev.target?.closest('[data-act]')?.dataset?.act
    if (act === 'prev') runTermSearch('prev')
    else if (act === 'next') runTermSearch('next')
    else if (act === 'close') closeTermSearch()
  }
  termSearch.input.addEventListener('input', event => { if (!event.isComposing) runTermSearch('input') })
  termSearch.input.addEventListener('compositionend', () => runTermSearch('input'))
  termSearch.input.addEventListener('keydown', (ev) => {
    if (ev.isComposing) return
    if (ev.key === 'Enter') {
      ev.preventDefault()
      runTermSearch(ev.shiftKey ? 'prev' : 'next')
    } else if (ev.key === 'Escape') {
      ev.preventDefault()
      ev.stopPropagation()
      closeTermSearch()
    }
  })
  // 搜索只属于打开它的终端。焦点切到其他分屏时撤下旧标记，不抢回输入焦点。
  window.addEventListener('ssh-workspace-change', () => {
    if (termSearch.visible && termSearch.owner !== activeSession()) closeTermSearch(false)
  })
  return el
}

/** 给当前激活终端挂搜索计数回调（addon 可能尚未注入，每次浮层创建时重挂） */
export function applySearchCountHook() {
  const s = activeSession()
  if (!s?.term?.setOnSearchResults) return
  s.term.setOnSearchResults((r) => {
    if (!termSearch.visible || termSearch.owner !== s || !termSearch.info) return
    clearTimeout(searchCountTimer)
    const count = r && r.resultCount
    if (!count) {
      termSearch.info.textContent = '无匹配'
      return
    }
    const idx = (r.resultIndex >= 0 ? r.resultIndex : 0) + 1
    termSearch.info.textContent = idx + '/' + count
  })
}

export function openTermSearch() {
  const s = activeSession()
  if (!s?.term) {
    toast('请先连接终端', 'warn')
    return
  }
  const el = ensureTermSearchEl()
  if (!el) return
  if (termSearch.owner && termSearch.owner !== s) closeTermSearch(false)
  termSearch.owner = s
  applySearchCountHook()
  el.hidden = false
  termSearch.visible = true
  const q = termSearch.input.value
  if (q) runTermSearch('next')
  else termSearch.info.textContent = s.term.hasSearch?.() ? '' : '基础模式'
  termSearch.input.focus({ preventScroll: true })
  termSearch.input.select()
}

export function closeTermSearch(restoreFocus = true) {
  termSearch.owner?.term?.setOnSearchResults?.(null)
  termSearch.owner?.term?.clearSearch?.()
  termSearch.owner = null
  if (termSearch.el) termSearch.el.hidden = true
  termSearch.visible = false
  clearTimeout(searchCountTimer)
  if (restoreFocus) termFocus()
}

/** 「当前/总数」计数看门狗：回调未在窗口内到达则降级为方向箭头，避免停在「…」 */
function armSearchCountWatchdog(dir) {
  clearTimeout(searchCountTimer)
  searchCountTimer = setTimeout(() => {
    if (termSearch.visible && termSearch.info && termSearch.info.textContent === '…') {
      termSearch.info.textContent = dir === 'prev' ? '↑' : '↓'
    }
  }, 350)
}

export function runTermSearch(dir) {
  const s = termSearch.owner
  if (!s?.term || s !== activeSession()) return
  clearTimeout(searchCountTimer)
  const q = termSearch.input.value
  if (!q) {
    s.term.clearSearch?.()
    termSearch.info.textContent = ''
    return
  }
  // 先写等待态。搜索扩展也可能同步回报计数，不能在返回后覆盖读数。
  termSearch.info.textContent = '…'
  const result = dir === 'prev' ? s.term.searchPrev(q) : s.term.search(q, { incremental: dir === 'input' })
  if (!result?.ok) termSearch.info.textContent = '无匹配'
  else if (termSearch.info.textContent === '…') armSearchCountWatchdog(dir)
}
