/**
 * completion-bridge.js — SQL 补全在编辑器里的桥接：候选展示/过滤、触发时机、请求与取消、补全浮层渲染与定位、候选项接受（含模板字段展开的二次校验）。
 * 类方法函数接收 SqlEditor 实例 editor（原类方法体原样搬出，this → editor）。
 */

import { completionEmptyMarkup, completionItemsMarkup } from './templates.js'
import { requestCompletion, ensureCompletionColumns, validateCompletionItem, filterItems, applyCompletionItem, kindMeta, completionContextKey, getCompletionBehavior } from '../../completion.js'

import { projectionSources, completionTriggerCharacters } from './constants.js'
export { projectionSources, completionTriggerCharacters } from './constants.js'
/** 按来源过滤候选；queryTemplate 以 id 前缀识别 */
export const filterCompletionSources = (items = [], sources) => sources?.length ? items.filter(item => sources.some(source => source === 'queryTemplate' ? item.id?.startsWith('template:') : source === item.source)) : items

/** Keep the candidate's name, type and description inside the same compact row. */
export function completionPresentation(item) {
  if (item.presentation) return item.presentation
  if (projectionSources.includes(item.source) || item.kind === 'snippet') {
    const sql = item.editPlan?.text || item.insertText || ''
    return { type: '', description: sql.replace(/\s+/g, ' ').trim() || item.detail || '' }
  }
  return { type: '', description: item.detail || item.doc || '' }
}

export { escape } from './templates.js'

export function scheduleCompletion(editor, isManual) {
  clearTimeout(editor.completionTimer)
  if (editor.composing) return
  const behavior = getCompletionBehavior(editor.completionScope())
  // Table profiles are resolved by the engine, after parsing the current SQL.
  // Keep scheduling enabled so leaving a manual-only table can restore suggestions.
  editor.completionTimer = setTimeout(() => editor.triggerCompletion(isManual), isManual ? 0 : behavior.delayMs)
}

export async function triggerCompletion(editor, force, { sources } = {}) {
  if (editor.composing) return
  const ta = editor.el.ta
  const sql = ta.value
  const cursor = ta.selectionStart
  const ch = cursor > 0 ? sql[cursor - 1] : ''
  const isWord = /[A-Za-z0-9_$\u4e00-\u9fff]/.test(ch)
  const isTrigger = completionTriggerCharacters.includes(ch)
  const behavior = getCompletionBehavior(editor.completionScope())
  if (!force && !isTrigger && !isWord) {
    editor.closeCompletion()
    return
  }
  const sessionKey = editor.getSessionKey()
  const dialect = editor.getDialect() || editor.dialect
  const scope = editor.completionScope(), key = completionContextKey(scope), sequence = ++editor.completionSequence
  editor.completionAbortController?.abort()
  const controller = new AbortController()
  editor.completionAbortController = controller
  try {
    const res = await requestCompletion({
      sessionKey,
      sql,
      cursor,
      dialect,
      ...scope
    }, { waitForMetadata: true, signal: controller.signal })
    if (sequence !== editor.completionSequence || ta.value !== sql || ta.selectionStart !== cursor || key !== completionContextKey(editor.completionScope())) return
    const prefix = editor._prefixAt(sql, cursor)
    const resolvedBehavior = res.config || behavior
    if (!force && (resolvedBehavior.automatic === false || !isTrigger && prefix.length < resolvedBehavior.minPrefixLength)) return editor.closeCompletion()
    const available = filterCompletionSources(res.items, sources)
    const items = sources?.length || res._unified || force && !prefix ? available : filterItems(available, prefix)
    if (!force && !items.length) return editor.closeCompletion()
    editor.completionState = {
      open: true,
      items,
      index: Math.max(0, items.findIndex(item => !item.nonInsert)),
      replace: res.replace || { from: cursor, to: cursor },
      local: !!res._local,
      source: sql,
      contextKey: key,
      cursor,
      sources,
      behavior: resolvedBehavior,
      emptyMessage: res.reason || (sources?.length ? '将光标放在 SELECT 的星号或字段处' : '无建议')
    }
    editor._renderCompletion()
  } catch (e) {
    if (sequence !== editor.completionSequence || ta.value !== sql || key !== completionContextKey(editor.completionScope())) return
    // 自动触发静默；手动 Ctrl+Space 才提示
    if (force) {
      const msg = e?.code === 'HOST_LAG' || e?.code === 'NO_API' ? '补全暂不可用' : String(e.message || e)
      editor.completionState = { open: true, items: [], emptyMessage: msg, source: sql, contextKey: key, cursor }
      editor._renderCompletion()
      return
    }
    editor.closeCompletion()
  } finally {
    if (editor.completionAbortController === controller) editor.completionAbortController = null
  }
}

export function prefixAt(editor, sql, cursor) {
  let i = cursor
  while (i > 0 && /[A-Za-z0-9_$\u4e00-\u9fff]/.test(sql[i - 1])) i--
  return sql.slice(i, cursor)
}

export function renderCompletion(editor) {
  const st = editor.completionState
  const popup = editor.el.popup
  editor.el.ta.removeAttribute('aria-activedescendant')
  if (!st?.open || !st.items?.length) {
    if (st?.open) {
      popup.hidden = false
      popup.innerHTML = completionEmptyMarkup(st.emptyMessage || '无建议')
      editor._placePopup()
    } else {
      popup.hidden = true
    }
    return
  }
  popup.hidden = false
  // 方向键和鼠标只切换上一个、当前候选，保留滚动条及可读的函数提示。
  if (editor.renderedCompletion !== st) {
    editor.renderedCompletion = st
    popup.innerHTML = completionItemsMarkup(st.items.map(it => ({
      ...it, display: { ...completionPresentation(it), mark: kindMeta(it.kind).mark }
    })), st.index)
    popup.scrollTop = 0
    editor._placePopup()
  }
  const active = popup.children[st.index]
  const previous = popup.querySelector('.comp-item.active')
  if (previous !== active) {
    previous?.classList.remove('active')
    previous?.setAttribute('aria-selected', 'false')
    active?.classList.add('active')
    active?.setAttribute('aria-selected', 'true')
  }
  if (active) {
    editor.el.ta.setAttribute('aria-activedescendant', active.id)
    if (active.offsetTop < popup.scrollTop) popup.scrollTop = active.offsetTop
    else if (active.offsetTop + active.offsetHeight > popup.scrollTop + popup.clientHeight) {
      popup.scrollTop = active.offsetTop + active.offsetHeight - popup.clientHeight
    }
  }
}

export function placePopup(editor) {
  const ta = editor.el.ta
  const popup = editor.el.popup
  const cursor = ta.selectionStart
  const before = ta.value.slice(0, cursor)
  const lines = before.split('\n')
  const line = lines.length - 1
  const taStyle = getComputedStyle(ta)
  const lh = parseFloat(taStyle.lineHeight) || 20
  const padT = parseFloat(taStyle.paddingTop) || 8
  const padL = parseFloat(taStyle.paddingLeft) || 8
  editor.completionMeasure ||= document.createElement('canvas').getContext('2d')
  editor.completionMeasure.font = `${taStyle.fontStyle} ${taStyle.fontWeight} ${taStyle.fontSize} ${taStyle.fontFamily}`
  const tabSize = parseInt(taStyle.tabSize, 10) || 2
  let column = 0
  const text = [...lines.at(-1)].map(char => { const width = char === '\t' ? tabSize - column % tabSize : 1; column += width; return char === '\t' ? ' '.repeat(width) : char }).join('')
  const rect = ta.getBoundingClientRect()
  const textWidth = editor.completionMeasure.measureText(text).width + (parseFloat(taStyle.letterSpacing) || 0) * [...text].length
  const left = rect.left + padL + textWidth - ta.scrollLeft
  const caretTop = rect.top + padT + line * lh - ta.scrollTop
  const below = Math.max(0, innerHeight - caretTop - lh - 12), above = Math.max(0, caretTop - 12)
  const preferred = Math.min(300, popup.scrollHeight)
  const placeBelow = below >= Math.min(preferred, 112) || below >= above
  const height = Math.min(preferred, placeBelow ? below : above)
  popup.style.maxHeight = `${height}px`
  popup.style.maxWidth = `${Math.min(480, innerWidth - 16)}px`
  popup.style.left = `${Math.max(8, Math.min(left, innerWidth - popup.offsetWidth - 8))}px`
  popup.style.top = `${Math.max(8, placeBelow ? caretTop + lh + 4 : caretTop - height - 4)}px`
}

export function completionScope(editor) { return { ...editor.getCompletionScope(), sessionKey: editor.getSessionKey(), documentId: editor.documentId, dialect: editor.getDialect() } }

export function refreshCompletion(editor, scope) {
  // Active requests already wait for their metadata. Never reopen a dismissed list.
}

export async function acceptCompletion(editor, idx) {
  const st = editor.completionState, item = st?.items?.[idx]
  if (!st?.open || !item || item.nonInsert) return
  if (editor.el.ta.selectionStart !== st.cursor) { editor.closeCompletion(); return }
  editor.closeCompletion()
  await editor.acceptCandidate(item, st.source, st.contextKey, st.replace)
}

export function invalidateCompletionAcceptance(editor) {
  editor.completionAcceptanceSequence++
  editor.completionNotice = null
  editor.completionAbortController?.abort()
  editor.completionAbortController = null
  editor.acceptanceAbortController?.abort()
  editor.acceptanceAbortController = null
}

export function showCompletionStatus(editor, message) {
  editor.completionState = { open: true, index: 0, items: [{ kind: 'info', nonInsert: true, label: message, presentation: { type: '', description: '' } }], cursor: editor.el.ta.selectionStart }
  editor._renderCompletion()
}

export async function acceptCandidate(editor, item, source, contextKey, replace, snapshot = {}) {
  if (item.nonInsert) return
  editor.acceptanceAbortController?.abort()
  const controller = new AbortController()
  editor.acceptanceAbortController = controller
  const sequence = ++editor.completionAcceptanceSequence, scope = editor.completionScope()
  const model = editor.instance?.getModel(), version = model?.getVersionId()
  const cursor = model ? model.getOffsetAt(editor.instance.getPosition()) : editor.el.ta.selectionStart
  const modelVersion = snapshot.modelVersion ?? version
  const current = () => !controller.signal.aborted && sequence === editor.completionAcceptanceSequence && source === editor.getValue() && contextKey === completionContextKey(editor.completionScope()) && (model ? model === editor.instance.getModel() && model.getVersionId() === version && model.getOffsetAt(editor.instance.getPosition()) === cursor : editor.el.ta.selectionStart === cursor)
  const valid = async candidate => current() && await validateCompletionItem(candidate, scope, { modelVersion, documentId: editor.documentId }) && current()
  if (!await valid(item)) return
  if (item.resolve?.kind === 'templateColumns') {
    editor.showCompletionStatus(`正在读取 ${item.resolve.table.name} 的字段…`)
    await ensureCompletionColumns(scope, [item.resolve.table])
    if (!current()) return
    const response = await requestCompletion({ ...scope, sql: source, cursor: snapshot.cursor ?? cursor, modelVersion }, { waitForMetadata: true, channel: 'accept', signal: controller.signal })
    if (!current()) return
    const resolved = response.items?.find(candidate => candidate.id === item.id)
    if (!resolved || resolved.resolve) { editor.showCompletionStatus(response.reason || '字段暂不可用，请稍后重新选择'); return }
    item = resolved
  }
  const { prepareEdits } = await import('@db/sql-intelligence/runtime/editorEdits.js')
  if (!await valid(item)) { if (current()) editor.showCompletionStatus('查询上下文已变化，请重新选择补全'); return }
  const prepared = prepareEdits(source, item, replace)
  if (!current()) return
  editor.applyPreparedCompletion(prepared)
  applyCompletionItem(item)
}

export function applyPreparedCompletion(editor, prepared) {
  // One native replacement keeps compound edits in one undo step.
  editor._replaceRange(0, editor.getValue().length, prepared.result, prepared.selection.from, prepared.selection.to)
  editor.closeCompletion()
}

export function expandColumns(editor) {
  editor.focus()
  return editor.triggerCompletion(true, { sources: projectionSources })
}

export function showTemplates(editor) {
  editor.focus()
  return editor.triggerCompletion(true, { sources: ['queryTemplate'] })
}

export function closeCompletion(editor) {
  editor.invalidateCompletionAcceptance()
  editor.completionSequence++
  editor.completionAbortController?.abort()
  editor.renderedCompletion = null
  editor.el.ta.removeAttribute('aria-activedescendant')
  clearTimeout(editor.completionTimer)
  if (editor.completionState) editor.completionState.open = false
  editor.el.popup.hidden = true
}
