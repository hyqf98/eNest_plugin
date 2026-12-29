import { EditorSelection, EditorState, StateEffect, StateField, Transaction } from '@codemirror/state'
import { EditorView, ViewPlugin, highlightActiveLine, keymap, placeholder } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab, invertedEffects } from '@codemirror/commands'
import { deleteMarkupBackward, insertNewlineContinueMarkup, insertNewlineContinueMarkupCommand, markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { getSearchQuery, highlightSelectionMatches, SearchQuery, searchKeymap, setSearchQuery } from '@codemirror/search'
import { createInlinePlugin, inlineMarkdownSyntax } from './inlineDecorations.js'
import { initialLiveState, liveField, setComposing, setEditorFocus, setLiveOpts, toggleLive } from './liveBlocks.js'
import { blockAt, parseBlocks } from './blocks.js'
import { fenceOpening } from './clickMap.js'
import { blockPointerSelection } from './blockWidgets.js'
import { tableNavigationKeymap, tableSelection } from './tableUI.js'
import { changedText } from '../js/textChange.js'
import { formatGroups } from './formatOps.js'

const listeners = new WeakMap()
const historySelection = StateEffect.define({ map: (selection, changes) => changes.empty ? selection : undefined })
const preserveEditSelection = invertedEffects.of(transaction => {
  if (!transaction.docChanged || transaction.annotation(tableSelection)) return []
  const saved = transaction.effects.find(effect => effect.is(historySelection))?.value
  if (saved) {
    const target = saved.reverse ?? EditorSelection.single(saved.target.map(transaction.changes.invertedDesc, 1).main.to)
    return [historySelection.of({ target, reverse: saved.target })]
  }
  const target = transaction.startState.selection
  if (transaction.isUserEvent('input.format')) return [historySelection.of({ target, reverse: transaction.newSelection })]
  if (target.ranges.length === 1 && !target.main.empty && (transaction.isUserEvent('input.type') || transaction.isUserEvent('input.paste'))) {
    return [historySelection.of({ target })]
  }
  return []
})

const restoreEditSelection = EditorView.updateListener.of(({ view, transactions }) => {
  const last = transactions.at(-1)
  const saved = last?.effects.find(effect => effect.is(historySelection))?.value
  if (!saved || view.state !== last.state || saved.target.eq(view.state.selection, true)) return
  view.dispatch({ selection: saved.target, annotations: Transaction.addToHistory.of(false), scrollIntoView: true })
})

const setTypewriterEffect = StateEffect.define()
const typewriterField = StateField.define({
  create: () => false,
  update(value, transaction) {
    return transaction.effects.find(effect => effect.is(setTypewriterEffect))?.value ?? value
  },
  provide: field => EditorView.contentAttributes.from(field, enabled => ({ 'data-typewriter': enabled ? 'on' : 'off' }))
})

export function setTypewriter(view, enabled) {
  if (view.state.field(typewriterField) !== enabled) view.dispatch({ effects: setTypewriterEffect.of(enabled) })
}

const typewriterScroll = ViewPlugin.fromClass(class {
  update(update) {
    const { view } = update
    if (!update.selectionSet && !update.docChanged && update.startState.field(typewriterField) === update.state.field(typewriterField)) return
    if (!view.state.field(typewriterField) || !view.state.selection.main.empty) return
    if (update.transactions.some(transaction => transaction.isUserEvent('select.pointer'))) return
    view.requestMeasure({
      key: this,
      read(editor) {
        if (!editor.hasFocus || editor.composing || !editor.state.selection.main.empty || !editor.state.field(typewriterField)) return 0
        const caret = editor.coordsAtPos(editor.state.selection.main.head, editor.state.selection.main.assoc || 1)
        if (!caret) return 0
        const viewport = editor.scrollDOM.getBoundingClientRect()
        return (caret.top + caret.bottom - viewport.top - viewport.bottom) / 2
      },
      write(delta, editor) { if (Math.abs(delta) > 8) editor.scrollDOM.scrollTop += delta }
    })
  }
})

const compositionGuard = ViewPlugin.fromClass(class {
  constructor(view) { this.win = view.dom.ownerDocument.defaultView; this.frame = 0 }
  destroy() { this.win.cancelAnimationFrame(this.frame) }
}, { eventHandlers: {
  compositionstart(_event, view) {
    this.win.cancelAnimationFrame(this.frame)
    view.dispatch({ effects: setComposing.of(true) })
    return false
  },
  compositionend(_event, view) {
    this.win.cancelAnimationFrame(this.frame)
    this.frame = this.win.requestAnimationFrame(() => {
      if (!view.compositionStarted) view.dispatch({ effects: setComposing.of(false) })
    })
    return false
  }
} })

const continueList = insertNewlineContinueMarkupCommand({ nonTightLists: false })

function enterMarkdown(view) {
  const { state } = view
  const { config, blocks } = state.field(liveField)
  if (state.readOnly || config.composing || view.compositionStarted) return false
  if (!config.enabled) return insertNewlineContinueMarkup(view)
  const { main, ranges } = state.selection
  if (!main.empty || ranges.length !== 1) return continueList(view)
  const line = state.doc.lineAt(main.head)
  const block = blockAt(blocks, main.head)
  if (line.to === main.head && block?.type === 'quote' && /^ {0,3}(?:>[ \t]*)+$/.test(line.text)) {
    const start = line.text.lastIndexOf('>')
    const from = line.from + (line.text.slice(0, start).trim() ? start : 0)
    view.dispatch({ changes: { from, to: line.to }, selection: { anchor: from }, scrollIntoView: true, userEvent: 'input' })
    return true
  }
  if (block?.incomplete && block.from === line.from && line.to === main.head) {
    const marker = block.type === 'math' ? '$$' : block.type === 'fence' && fenceOpening(line.text)?.marker
    if (marker) {
      const indent = line.text.slice(0, line.text.indexOf(marker))
      const insert = `\n${indent}\n${indent}${marker}`
      view.dispatch({ changes: { from: line.to, insert }, selection: { anchor: line.to + 1 + indent.length }, scrollIntoView: true, userEvent: 'input' })
      return true
    }
  }
  return continueList(view)
}

const formatKeymap = [
  ...formatGroups.flat(),
  { key: 'Enter', run: enterMarkdown },
  { key: 'Backspace', run: deleteMarkupBackward },
  { key: 'Mod-/', run: view => toggleLive(view) }
]

const searchLabels = EditorState.phrases.of({
  Find: '查找', Replace: '替换为', next: '下一个', previous: '上一个', all: '全选',
  'match case': '区分大小写', regexp: '正则表达式', 'by word': '全词',
  replace: '替换', 'replace all': '全部替换', close: '关闭',
  'current match': '当前匹配', 'on line': '所在行',
})

const searchInput = ViewPlugin.define(view => {
  const commit = event => {
    const input = event.target
    if (event.isComposing || !input.matches?.('.cm-panel.cm-search input:is([name=search], [name=replace])')) return
    const previous = getSearchQuery(view.state)
    if (previous[input.name] === input.value) return
    const query = new SearchQuery({ ...previous, [input.name]: input.value })
    view.dispatch({ effects: setSearchQuery.of(query) })
  }
  const controller = new AbortController()
  view.dom.addEventListener('input', commit, { signal: controller.signal })
  view.dom.addEventListener('compositionend', commit, { signal: controller.signal })
  return { destroy: () => controller.abort() }
})

function createState(doc, { opts, live = true, typewriter = false, editing = false, selection } = {}) {
  return EditorState.create({
    doc, selection,
    extensions: [
      history(), preserveEditSelection, highlightSelectionMatches(), highlightActiveLine(),
      markdown({ base: markdownLanguage, extensions: [inlineMarkdownSyntax], codeLanguages: languages, addKeymap: false }),
      keymap.of([...tableNavigationKeymap, ...formatKeymap, ...historyKeymap, ...searchKeymap, ...defaultKeymap, indentWithTab]),
      EditorView.lineWrapping, placeholder('开始书写…'), searchLabels, searchInput, blockPointerSelection,
      // CodeMirror 自行滚动选区，不读取浏览器的滚动留白。与工具栏和查找面板共用同一安全距离。
      EditorView.scrollMargins.of(view => ({
        bottom: parseFloat(getComputedStyle(view.scrollDOM).scrollPaddingBottom) || 0,
      })),
      liveField.init(state => initialLiveState(state, opts, live, editing)),
      createInlinePlugin(liveField),
      typewriterField.init(() => typewriter), typewriterScroll, compositionGuard,
      EditorView.focusChangeEffect.of((_state, focus) => setEditorFocus.of(focus)),
      EditorView.updateListener.of(update => {
        const setup = listeners.get(update.view)
        if (!setup) return
        if (update.docChanged) setup.onChange?.(update.state.doc.toString(), update.state.field(liveField).blocks)
        if (update.selectionSet) setup.onSelection?.(update.state.selection.main.head)
        const enabled = update.state.field(liveField).config.enabled
        if (enabled !== update.startState.field(liveField).config.enabled) setup.onLiveChange?.(enabled)
      }),
      restoreEditSelection,
      EditorView.contentAttributes.of({ spellcheck: 'false', id: 'write', 'aria-label': 'Markdown 正文', 'aria-multiline': 'true' }),
      EditorView.editorAttributes.from(liveField, field => ({ 'data-md-source': field.config.enabled ? 'off' : 'on' })),
      EditorView.theme({ '&': { height: '100%' }, '.cm-scroller': { fontFamily: 'inherit' }, '.cm-activeLine': { backgroundColor: 'transparent' } })
    ]
  })
}

export function createEditor({ parent, initialText, opts = {}, onChange, onSelection, onLiveChange, live = true, typewriter = false, focus = true }) {
  const state = createState(initialText, { opts, live, typewriter, editing: focus })
  const view = new EditorView({ state, parent })
  listeners.set(view, { onChange, onSelection, onLiveChange })
  if (focus) view.focus()
  return view
}

export function resetEditorDocument(view, text, { preserveSelection = false, opts } = {}) {
  const previous = view.state
  const doc = previous.toText(text)
  const { config } = previous.field(liveField)
  if (preserveSelection && doc.eq(previous.doc)) return
  const selection = preserveSelection ? previous.selection.map(previous.changes(changedText(previous.doc.toString(), doc.toString())), 1) : undefined
  const scrollTop = preserveSelection ? view.scrollDOM.scrollTop : 0
  view.setState(createState(doc, { opts: opts ?? config.opts, live: config.enabled, typewriter: previous.field(typewriterField), editing: view.hasFocus, selection }))
  view.scrollDOM.scrollTop = scrollTop
}

export function updateLiveOpts(view, opts, syncFocus = false) {
  const effects = []
  if (view.state.field(liveField).config.opts !== opts) effects.push(setLiveOpts.of(opts))
  if (syncFocus) effects.push(setEditorFocus.of(view.hasFocus), setComposing.of(false))
  if (effects.length) view.dispatch({ effects })
  view.requestMeasure()
}

export function extractOutline(text, blocks = parseBlocks(text)) {
  return blocks.filter(block => block.type === 'heading').map(block => ({
    level: block.level, text: block.style === 'setext' ? block.text.slice(0, block.text.lastIndexOf('\n')).trim().replace(/\s+/g, ' ') : block.text.replace(/^ {0,3}#{1,6}(?:\s+|$)/, '').replace(/\s+#+\s*$/, '').trim(), from: block.from
  }))
}

export function computeStats(text) {
  const cjk = (text.match(/[\u4e00-\u9fa5]/g) || []).length
  const words = cjk + (text.match(/[A-Za-z0-9_'-]+/g) || []).length
  return { chars: text.length, words, lines: text.split('\n').length, readMinutes: Math.max(1, Math.round(words / 300)) }
}

export { parseBlocks, toggleLive, EditorView, EditorState, markdown }
