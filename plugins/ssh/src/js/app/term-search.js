/**
 * app/term-search.js — 终端内搜索浮层（Mod+F）：惰性创建 DOM、「当前/总数」计数与看门狗降级
 *
 * 浮层挂在当前活动终端的 #term-wrap 内；addon-search 可用时由 onDidChangeResults 异步刷新计数，
 * 未加载时 350ms 内无回调则降级为方向箭头。
 */
import { $, toast, activeSession } from './core.js'
import { termFocus } from './sessions.js'

export const termSearch = { el: null, input: null, info: null, visible: false }
let searchCountTimer = null

/** 惰性创建搜索浮层 DOM（class 沿用 term-search 命名风格） */
export function ensureTermSearchEl() {
  if (termSearch.el && document.body.contains(termSearch.el)) return termSearch.el
  const wrap = $('term-wrap')
  if (!wrap) return null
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
  termSearch.input.addEventListener('input', () => runTermSearch('next'))
  termSearch.input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault()
      runTermSearch(ev.shiftKey ? 'prev' : 'next')
    } else if (ev.key === 'Escape') {
      ev.preventDefault()
      ev.stopPropagation()
      closeTermSearch()
    }
  })
  // 「当前/总数」计数：addon 加载后每次 find 都会回调 { resultIndex, resultCount }
  applySearchCountHook()
  return el
}

/** 给当前激活终端挂搜索计数回调（addon 可能尚未注入，每次浮层创建时重挂） */
export function applySearchCountHook() {
  const s = activeSession()
  if (!s?.term?.setOnSearchResults) return
  s.term.setOnSearchResults((r) => {
    if (!termSearch.visible || !termSearch.info) return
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
  applySearchCountHook()
  el.hidden = false
  termSearch.visible = true
  const q = termSearch.input.value
  if (q) runTermSearch('next')
  else termSearch.info.textContent = s.term.hasSearch?.() ? '' : '基础模式'
  setTimeout(() => termSearch.input?.focus(), 20)
}

export function closeTermSearch() {
  const s = activeSession()
  if (s?.term?.clearSearch) s.term.clearSearch()
  if (termSearch.el) termSearch.el.hidden = true
  termSearch.visible = false
  clearTimeout(searchCountTimer)
  termFocus()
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
  const s = activeSession()
  const q = (termSearch.input?.value || '').trim()
  if (!s?.term || !q) {
    if (termSearch.info) termSearch.info.textContent = ''
    return
  }
  const res =
    dir === 'prev'
      ? s.term.searchPrev(q, { caseSensitive: false })
      : s.term.search(q, { caseSensitive: false })
  if (termSearch.info) {
    // 命中时优先显示「当前/总数」：addon 模式由 onDidChangeResults 异步刷新（350ms 看门狗降级）；
    // 降级模式（无 addon）由 term.js 的 fallbackReport 在 search() 内同步上报计数
    if (res && res.ok) {
      if (s.term.hasSearch?.()) {
        termSearch.info.textContent = '…'
        armSearchCountWatchdog(dir)
      } else if (typeof s.term.setOnSearchResults === 'function') {
        applySearchCountHook() // 确保 fallback 计数回调已挂到当前会话
        termSearch.info.textContent = dir === 'prev' ? '↑' : '↓'
      } else {
        termSearch.info.textContent = dir === 'prev' ? '↑' : '↓'
      }
    } else {
      termSearch.info.textContent = '无匹配'
    }
  }
}
