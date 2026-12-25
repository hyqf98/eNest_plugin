/**
 * lightweight.js — 轻量 textarea SQL 编辑器（SqlEditor）：高亮层叠加、行号、光标行、按键分发、滚动同步。
 * 本文件只保留实例状态、DOM 构建与事件绑定、取值/设值/光标换算、高亮与执行范围解析；
 * 文本编辑原语在 ./text-edits.js，补全桥接在 ./completion-bridge.js，查找替换面板在 ./find-replace.js（原 editor.js 按职责拆出）。
 * Monaco 版（components/editor/index.js）继承本类并覆盖渲染/编辑相关方法。
 */
import { highlightHtml, highlightJsonHtml } from '../../tokenizer.js'
import { resolveExecutionRange } from '../../executionRange.js'
import { driverEditorMode } from '../../driverDirectory.js'
import { getCompletionBehavior } from '../../completion.js'
import { toast } from '../../api.js'
import * as textEdits from './text-edits.js'
import * as completionBridge from './completion-bridge.js'
import * as findReplace from './find-replace.js'
import { editorMarkup } from './templates.js'

export { newlineEdit, indentEdit, commentEdit } from './text-edits.js'
export { projectionSources, completionTriggerCharacters, filterCompletionSources, completionPresentation } from './completion-bridge.js'

export class SqlEditor {
  constructor(root, opts = {}) {
    this.root = root
    this.onChange = opts.onChange || (() => {})
    this.onExecute = opts.onExecute || (() => {})
    this.onExecuteAll = opts.onExecuteAll || (() => {})
    this.onSave = opts.onSave || (() => {})
    this.getSessionKey = opts.getSessionKey || (() => '')
    this.getDialect = opts.getDialect || (() => this.dialect)
    this.getCompletionScope = opts.getCompletionScope || (() => ({}))
    this.completionSequence = 0
    this.completionTimer = null
    this.completionState = null
    this.completionAcceptanceSequence = 0
    this.dialect = 'sql'
    this.perfMode = false
    this._build()
    this._bind()
  }

  _build() {
    this.root.innerHTML = editorMarkup()
    this.el = {
      gutter: this.root.querySelector('[data-el=gutter]'),
      hl: this.root.querySelector('[data-el=hl]'),
      ta: this.root.querySelector('[data-el=ta]'),
      curline: this.root.querySelector('[data-el=curline]'),
      popup: this.root.querySelector('[data-el=popup]'),
      aiBar: this.root.querySelector('[data-el=aiBar]')
    }
  }

  querySelector(sel) {
    return this.root.querySelector(sel)
  }

  _bind() {
    const ta = this.el.ta
    ta.addEventListener('input', event => this._handleInput(event))
    ta.addEventListener('compositionstart', () => { this.composing = true; this.closeCompletion() })
    ta.addEventListener('compositionend', () => { this.composing = false; this._scheduleCompletion(false) })
    ta.addEventListener('scroll', () => this._syncScroll())
    ta.addEventListener('keyup', (e) => {
      if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        if (this.completionState?.open) {
          e.preventDefault()
          return
        }
        this._highlight()
      }
    })
    ta.addEventListener('keydown', (e) => this._handleKeydown(e))
    ta.addEventListener('click', () => {
      if (this.completionState?.open) this.closeCompletion()
      this._highlight()
    })
    ta.addEventListener('blur', () => {
      // 点击补全项前延迟关闭
      setTimeout(() => {
        if (document.activeElement !== ta && !this.el.popup.contains(document.activeElement)) this.closeCompletion()
      }, 120)
    })

    this.el.popup.addEventListener('mousedown', (e) => {
      const item = e.target.closest('[data-idx]')
      if (!item) return
      e.preventDefault()
      void this.acceptCompletion(Number(item.dataset.idx)).catch(error => toast(error.message, 'warn'))
    })
    this.el.popup.addEventListener('mousemove', (e) => {
      const item = e.target.closest('[data-idx]')
      if (!item) return
      const idx = Number(item.dataset.idx)
      if (this.completionState && !this.completionState.items[idx]?.nonInsert && this.completionState.index !== idx) {
        this.completionState.index = idx
        this._renderCompletion()
      }
    })

  }

  setDialect(dialect) {
    this.dialect = dialect || 'sql'
    this._highlight()
  }

  setValue(sql, { cursor, silent } = {}) {
    this.closeCompletion()
    this.el.ta.value = sql || ''
    if (cursor) {
      const pos = this._offsetFromLineCh(cursor)
      try {
        this.el.ta.setSelectionRange(pos, pos)
      } catch {
        /* ignore */
      }
    }
    this.perfMode = (sql || '').length > 200_000
    this._highlight()
    if (!silent) this.onChange(this.getValue(), this.getCursor())
  }

  getValue() {
    return this.el.ta.value
  }

  getCursor() {
    return this.getLineCh(this.el.ta.selectionStart)
  }

  getLineCh(offset) {
    const text = this.el.ta.value.slice(0, offset)
    const lines = text.split('\n')
    return { line: lines.length - 1, ch: lines[lines.length - 1].length }
  }

  _offsetFromLineCh({ line = 0, ch = 0 } = {}) {
    const lines = this.el.ta.value.split('\n')
    let off = 0
    for (let i = 0; i < line && i < lines.length; i++) off += lines[i].length + 1
    return off + ch
  }

  focus() {
    this.el.ta.focus()
  }

  _handleInput(event) {
    this.invalidateCompletionAcceptance()
    const sql = this.getValue()
    this.perfMode = sql.length > 200_000
    this._highlight()
    this.onChange(sql, this.getCursor())
    if (!this.composing && !event?.isComposing) this._scheduleCompletion(false)
  }

  _handleKeydown(e) {
    if (e.defaultPrevented || e.isComposing || this.composing) return
    const mod = e.metaKey || e.ctrlKey
    if (e.key === 'Escape') {
      const wasOpen = this.completionState?.open
      this.closeCompletion()
      if (wasOpen) e.preventDefault()
      return
    }
    // 补全导航
    if (this.completionState?.open) {
      const st = this.completionState
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
        this.closeCompletion()
        return
      }
      // 参数签名属于只读提示，按回车和 Tab 时仍应正常换行、缩进。
      if (st.source !== this.getValue() || st.cursor !== this.el.ta.selectionStart || !st.items[st.index] || st.items[st.index].nonInsert) {
        this.closeCompletion()
      } else if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].includes(e.key)) {
        e.preventDefault()
        const choices = st.items.flatMap((item, index) => item.nonInsert ? [] : [index])
        const at = choices.indexOf(st.index)
        const forward = e.key === 'ArrowDown' || e.key === 'PageDown'
        const offset = forward ? 1 : -1
        const next = e.key.startsWith('Page')
          ? Math.max(0, Math.min(choices.length - 1, at + offset * 8))
          : (at + offset + choices.length) % choices.length
        st.index = choices[next]
        this._renderCompletion()
        return
      }
      const behavior = st.behavior || getCompletionBehavior(this.completionScope())
      if (st.open && !mod && !e.altKey && !e.shiftKey && (e.key === 'Enter' && behavior.acceptOnEnter || e.key === 'Tab' && behavior.acceptOnTab)) {
        e.preventDefault()
        void this.acceptCompletion(st.index).catch(error => toast(error.message, 'warn'))
        return
      }
    }

    if (!this.commandRegistry && mod && e.code === 'Space') {
      e.preventDefault()
      this.triggerCompletion(true)
      return
    }
    if (!this.commandRegistry && mod && e.key === 'Enter') {
      e.preventDefault()
      if (e.shiftKey) this.onExecuteAll()
      else this.onExecute({ mode: 'current' })
      return
    }
    if (!this.commandRegistry && mod && (e.key === 's' || e.key === 'S')) {
      e.preventDefault()
      this.onSave()
      return
    }
    if (!this.commandRegistry && mod && e.key === '/') {
      e.preventDefault()
      this.toggleComment()
      return
    }
    if (!this.commandRegistry && e.key === 'F5') {
      e.preventDefault()
      this.onExecute({ mode: 'current' })
      return
    }
    if (e.key === 'Enter' && !mod && !e.altKey) { e.preventDefault(); this._newline(); return }
    if (e.key === 'Tab' && !mod && !e.altKey) {
      e.preventDefault()
      this._indent(e.shiftKey ? -1 : 1)
      return
    }
  }

  _syncScroll() {
    const { scrollTop, scrollLeft } = this.el.ta
    const scrollParent = this.root.querySelector('.editor-scroll')
    if (scrollParent) {
      // ta 是滚动主体；同步高亮层即可
    }
    this.el.hl.scrollTop = scrollTop
    this.el.hl.scrollLeft = scrollLeft
    this.el.gutter.scrollTop = scrollTop
    if (this.completionState?.open) this._placePopup()
  }

  _highlight() {
    const sql = this.el.ta.value
    const dialect = this.getDialect() || this.dialect
    const mode = driverEditorMode(dialect)
    if (this.perfMode || mode === 'text') this.el.hl.textContent = sql + '\n'
    else this.el.hl.innerHTML = (mode === 'json' ? highlightJsonHtml(sql) : highlightHtml(sql, dialect)) + '\n'
    this.el.gutter.textContent = sql.split('\n').map((_, index) => index + 1).join('\n') + '\n'
    this._highlightCurrentLine()
  }

  _highlightCurrentLine() {
    const cursor = this.getCursor()
    const taStyle = getComputedStyle(this.el.ta)
    const lh = parseFloat(taStyle.lineHeight) || 20
    const pad = parseFloat(taStyle.paddingTop) || 8
    this.el.curline.style.top = `${pad + cursor.line * lh - this.el.ta.scrollTop}px`
    this.el.curline.style.height = `${lh}px`
  }

  getSelectionOrStatement(mode) {
    const ta = this.el.ta
    return resolveExecutionRange(ta.value, { start: ta.selectionStart, end: ta.selectionEnd, cursor: ta.selectionDirection === 'backward' ? ta.selectionStart : ta.selectionEnd, mode, dialect: this.getDialect?.() || this.dialect })
  }

  /* ── 以下方法体已按职责搬到各子模块，这里保留同名委托以维持原型 API ── */
  _replaceRange(...args) { return textEdits.replaceRange(this, ...args) }
  _indent(...args) { return textEdits.indent(this, ...args) }
  indentSelection(...args) { return textEdits.indentSelection(this, ...args) }
  _newline(...args) { return textEdits.newline(this, ...args) }
  toggleComment(...args) { return textEdits.toggleComment(this, ...args) }
  openFind(...args) { return findReplace.openFind(this, ...args) }
  _scheduleCompletion(...args) { return completionBridge.scheduleCompletion(this, ...args) }
  async triggerCompletion(...args) { return completionBridge.triggerCompletion(this, ...args) }
  _prefixAt(...args) { return completionBridge.prefixAt(this, ...args) }
  _renderCompletion(...args) { return completionBridge.renderCompletion(this, ...args) }
  _placePopup(...args) { return completionBridge.placePopup(this, ...args) }
  completionScope(...args) { return completionBridge.completionScope(this, ...args) }
  refreshCompletion(...args) { return completionBridge.refreshCompletion(this, ...args) }
  async acceptCompletion(...args) { return completionBridge.acceptCompletion(this, ...args) }
  invalidateCompletionAcceptance(...args) { return completionBridge.invalidateCompletionAcceptance(this, ...args) }
  showCompletionStatus(...args) { return completionBridge.showCompletionStatus(this, ...args) }
  async acceptCandidate(...args) { return completionBridge.acceptCandidate(this, ...args) }
  applyPreparedCompletion(...args) { return completionBridge.applyPreparedCompletion(this, ...args) }
  expandColumns(...args) { return completionBridge.expandColumns(this, ...args) }
  showTemplates(...args) { return completionBridge.showTemplates(this, ...args) }
  closeCompletion(...args) { return completionBridge.closeCompletion(this, ...args) }
}
