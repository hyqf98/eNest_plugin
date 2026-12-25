/**
 * editorAssist.js — 输入框建议浮层（attachSuggestions）与 JSON 编辑器增强（attachJsonEditor：格式化 / 换行 / Tab / 状态）
 */
import { inspectJson, jsonSuggestions, newlineEdit } from './editorSuggestions.js'
import { commands, isComposing } from './commands.js'
import { highlightText, rankSuggestions } from './completionMatch.js'
import { jsonCompletionContext } from './jsonContext.js'
import { jsonRuleSuggestions } from './completionRules.js'

let nextId = 0
function insertText(input, item) {
  input.focus()
  input.setSelectionRange(item.from ?? input.selectionStart, item.to ?? input.selectionEnd)
  // Native editing keeps browser undo/redo available; fallback supports non-Chromium previews.
  if (!document.execCommand('insertText', false, item.text)) {
    input.setRangeText(item.text, input.selectionStart, input.selectionEnd, 'end')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  if (Number.isInteger(item.caret)) input.setSelectionRange(item.caret, item.caret)
}
function caretRect(input) {
  const rect = input.getBoundingClientRect()
  const multiline = input.tagName === 'TEXTAREA'
  if (!multiline) return { left: rect.left, top: rect.top, bottom: rect.bottom }
  const style = getComputedStyle(input)
  const mirror = document.createElement('div')
  mirror.className = 'mw-caret-mirror'
  mirror.classList.toggle('is-multiline', multiline)
  for (const property of ['font', 'letterSpacing', 'padding', 'border', 'tabSize', 'direction', 'textAlign', 'textIndent', 'wordSpacing']) mirror.style[property] = style[property]
  mirror.style.width = `${input.clientWidth + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth)}px`
  const content = document.createTextNode(input.value + '\u200b')
  mirror.append(content)
  document.body.append(mirror)
  const range = document.createRange()
  range.setStart(content, input.selectionStart); range.collapse(true)
  const caret = range.getBoundingClientRect(), origin = mirror.getBoundingClientRect()
  const position = {
    left: Math.max(rect.left, Math.min(rect.right, rect.left + caret.left - origin.left - input.scrollLeft)),
    top: rect.top + caret.top - origin.top - input.scrollTop,
    bottom: rect.top + caret.bottom - origin.top - input.scrollTop
  }
  mirror.remove()
  return position
}

/** One anchored list, shared by Topic/name inputs and JSON editing; no secondary dialog. */
export function attachSuggestions(input, { getItems, getProviderItems, label = '输入建议', auto = true, getPreferences, isActive = () => input.isConnected && !input.closest('[hidden]') } = {}) {
  const list = document.createElement('div')
  list.className = 'mw-suggestions'
  list.id = `mw-suggestions-${++nextId}`
  list.role = 'listbox'
  list.setAttribute('aria-label', label)
  list.hidden = true
  document.body.append(list)
  input.setAttribute('aria-autocomplete', 'list')
  input.setAttribute('aria-controls', list.id)
  input.setAttribute('aria-expanded', 'false')
  let items = [], selected = 0, composing = false, snapshot = null, pending = null
  let listeners = null
  const close = () => {
    listeners?.abort()
    listeners = null
    pending = null
    snapshot = null
    items = []
    selected = 0
    list.hidden = true
    input.setAttribute('aria-expanded', 'false')
    input.removeAttribute('aria-activedescendant')
  }
  const isCurrent = request => input.isConnected && !input.closest('[hidden]') && isActive() && !composing && document.activeElement === input && input.value === request.value && input.selectionStart === request.caret && input.selectionEnd === request.caret
  const position = () => {
    const rect = caretRect(input)
    const width = Math.min(414, window.innerWidth - 16)
    list.style.width = width + 'px'
    list.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + 'px'
    const below = window.innerHeight - rect.bottom - 12
    const above = rect.top - 12
    const flip = below < Math.min(252, list.scrollHeight) && above > below
    list.style.maxHeight = Math.max(0, Math.min(252, flip ? above : below)) + 'px'
    list.style.top = flip ? 'auto' : rect.bottom + 4 + 'px'
    list.style.bottom = flip ? window.innerHeight - rect.top + 4 + 'px' : 'auto'
  }
  const highlight = () => {
    [...list.children].forEach((node, index) => node.setAttribute('aria-selected', String(index === selected)))
    const row = list.children[selected]
    if (row) { input.setAttribute('aria-activedescendant', row.id); row.scrollIntoView({ block: 'nearest' }) }
  }
  const accept = index => {
    const item = items[index]
    if (!item || !snapshot || !isCurrent(snapshot)) { close(); return }
    close(); insertText(input, item); close()
  }
  const appendItems = (request, suggestions) => {
    if (!suggestions.length) return
    const offset = items.length
    items.push(...suggestions)
    snapshot = request
    if (!offset) list.replaceChildren()
    suggestions.forEach((item, index) => {
      const position = offset + index
      const row = document.createElement('div')
      row.className = 'mw-suggestion'
      row.id = `${list.id}-${position}`
      row.role = 'option'
      row.setAttribute('aria-selected', 'false')
      row.title = [item.label, item.detail].filter(Boolean).join(' · ')
      const name = document.createElement('span')
      name.className = 'suggestion-name'
      highlightText(name, item.label, item.nameMatch)
      const detail = document.createElement('span')
      detail.className = 'suggestion-detail'
      highlightText(detail, item.detail || '', item.detailMatch)
      row.append(name, detail)
      row.addEventListener('pointerdown', event => {
        if (event.button !== 0) return
        event.preventDefault()
        accept(position)
      })
      list.append(row)
    })
    if (!offset) {
      list.hidden = false
      input.setAttribute('aria-expanded', 'true')
    }
    position()
    highlight()
  }
  const show = explicit => {
    close()
    const request = { value: input.value, caret: input.selectionStart }
    if (!isCurrent(request)) return
    const local = (getItems?.(request.value, request.caret, explicit) || []).slice(0, 12)
    const canRequest = explicit && getProviderItems && getPreferences?.()?.builtins !== false && local.length < 12
    if (!local.length && !canRequest) return
    // 只在候选打开或等待驱动时监听全局事件，分屏中其他编辑器无需参与。
    listeners = new AbortController()
    const { signal } = listeners
    window.addEventListener('resize', close, { signal })
    window.addEventListener('blur', close, { signal })
    document.addEventListener('scroll', onScroll, { capture: true, signal })
    document.addEventListener('pointerdown', event => {
      if (!list.contains(event.target) && input !== event.target) close()
    }, { capture: true, signal })
    document.addEventListener('mw-productivity-changed', close, { signal })
    document.addEventListener('mw-navigation-changed', close, { signal })
    input.addEventListener('selectionchange', () => { if (!isCurrent(request)) close() }, { signal })
    appendItems(request, local)
    if (!canRequest) return
    pending = request
    Promise.resolve().then(() => getProviderItems(request.value, request.caret)).then(extra => {
      if (pending !== request || !isCurrent(request)) return
      const key = item => JSON.stringify([item.text, item.from, item.to])
      const seen = new Set(local.map(key))
      const additions = []
      const valid = extra.filter(item => typeof item?.label === 'string' && typeof item.text === 'string' &&
        Number.isInteger(item.from) && Number.isInteger(item.to) && item.from >= 0 &&
        item.from <= request.caret && item.to >= request.caret && item.to <= request.value.length)
      for (const candidate of valid) {
        const item = { ...candidate, detail: candidate.text + ' · 驱动' }
        const prefix = request.value.slice(item.from, request.caret)
        const [match] = rankSuggestions([item], prefix)
        const id = key(item)
        if (!seen.has(id)) { additions.push(match || item); seen.add(id) }
        if (local.length + additions.length >= 12) break
      }
      appendItems(request, additions)
    }).catch(() => {}).finally(() => {
      if (pending !== request) return
      pending = null
      if (!items.length) close()
    })
  }
  const onInput = () => auto && getPreferences?.()?.autoSuggest !== false ? show(false) : close()
  const onKey = event => {
    if (isComposing(event) || composing) return
    if (list.hidden) {
      if (pending && ['Escape', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Tab', 'Enter'].includes(event.key)) close()
      return
    }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
    // 仅无修饰键的确认操作接受候选，显式配置的快捷键交给命令注册表。
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === 'PageDown' || event.key === 'PageUp') {
      event.preventDefault()
      event.stopPropagation()
      const rows = Math.max(1, Math.floor(list.clientHeight / list.firstElementChild.offsetHeight))
      selected = Math.max(0, Math.min(items.length - 1, selected + (event.key === 'PageDown' ? rows : -rows)))
      highlight()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      selected = (selected + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      highlight()
      return
    }
    if (!event.shiftKey && (event.key === 'Enter' || event.key === 'Tab')) { event.preventDefault(); event.stopPropagation(); accept(selected); return }
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Tab'].includes(event.key)) close()
  }
  const onScroll = event => { if (event.target === document || event.target.contains?.(input)) close() }
  const compositionStart = () => { composing = true; input.dataset.mwComposing = 'true'; close() }
  const compositionEnd = () => { composing = false; delete input.dataset.mwComposing; onInput() }
  const unregister = commands.register('mw.complete', { element: input, isActive: () => isActive() && !composing, run: () => show(true) })
  input.addEventListener('input', onInput); input.addEventListener('keydown', onKey); input.addEventListener('blur', close); input.addEventListener('click', close)
  input.addEventListener('compositionstart', compositionStart); input.addEventListener('compositionend', compositionEnd)
  return { close, show: () => show(true), destroy() {
    close()
    input.removeEventListener('input', onInput); input.removeEventListener('keydown', onKey); input.removeEventListener('blur', close); input.removeEventListener('click', close)
    input.removeEventListener('compositionstart', compositionStart); input.removeEventListener('compositionend', compositionEnd)
    delete input.dataset.mwComposing
    unregister()
    list.remove()
  } }
}

export function attachJsonEditor(input, status, { getPreferences = () => ({}), connection = {}, isActive = () => input.isConnected && !input.closest('[hidden]') } = {}) {
  let keys = []
  const update = () => {
    const result = inspectJson(input.value)
    if (result.valid) keys = [...new Set([...result.keys, ...keys])].slice(0, 200)
    if (!status) return
    status.textContent = result.valid ? 'JSON 格式有效' : ''
    status.dataset.state = result.valid ? 'valid' : 'idle'
  }
  input.addEventListener('input', update)
  const suggestions = attachSuggestions(input, { label: 'JSON 建议', isActive, getPreferences, getItems: (value, caret, explicit) => {
    const context = jsonCompletionContext(value, caret)
    if (!context || (!explicit && !context.prefix && !context.quoted && context.role === 'key')) return []
    if (!context.quoted && ['"', '[', '{'].includes(value[context.from])) return []
    const preferences = getPreferences(), seen = new Set()
    const items = [...jsonRuleSuggestions(value, caret, preferences, connection, context), ...(preferences.builtins !== false ? jsonSuggestions(value, caret, keys, context) : [])]
    return items.filter(item => { const key = `${item.from}:${item.text}`; if (seen.has(key)) return false; seen.add(key); return true })
  } })
  const format = () => {
    try {
      const text = JSON.stringify(JSON.parse(input.value), null, 2)
      suggestions.close()
      insertText(input, { from: 0, to: input.value.length, text })
      update()
      return true
    } catch (error) {
      if (status) { status.textContent = `无法格式化：${error.message}`; status.dataset.state = 'error' }
      return false
    }
  }
  const onKey = event => {
    if (event.defaultPrevented || isComposing(event) || input.dataset.mwComposing) return
    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault(); insertText(input, newlineEdit(input.value, input.selectionStart, input.selectionEnd)); suggestions.close()
    } else if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      event.preventDefault(); insertText(input, { text: '  ' }); suggestions.close()
    }
  }
  input.addEventListener('keydown', onKey)
  const unregister = commands.register('mw.formatJson', { element: input, isActive, run: format })
  document.addEventListener('mw-productivity-changed', update)
  update()
  return { format, show: suggestions.show, close: suggestions.close, destroy() { unregister(); suggestions.destroy(); input.removeEventListener('input', update); input.removeEventListener('keydown', onKey); document.removeEventListener('mw-productivity-changed', update) } }
}
