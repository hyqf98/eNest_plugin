/**
 * index.js — 生产环境的 SQL 编辑器（Monaco 版 SqlEditor，继承 ./lightweight.js 的轻量实现）：
 * 每个文档保留一个 Monaco model，Quick 与桌面两种 surface 共用；补全 / 签名 / 格式化 provider、主题随壳子 token 同步、诊断标记、按文档切换模型。
 * 对外导出 SqlEditor（main.js 与单测使用）。
 */
import { SqlEditor as LightweightEditor, completionPresentation, filterCompletionSources, completionTriggerCharacters } from './lightweight.js'
import { resolveExecutionRange } from '../../executionRange.js'
import { requestCompletion, requestSignatureHelp, completionContextKey, getCompletionBehavior } from '../../completion.js'
import { api, toast, clipboardWrite } from '../../api.js'
import { openCtxMenu } from '../../ctxMenu.js'
import { loadMonaco as loadRuntime } from '@enest/plugin-kit/workbench'

import { driverDescriptor, driverEditorMode, driverUsesSqlCompletion } from '../../driverDirectory.js'
const completionKinds = { column: 'Field', table: 'Struct', view: 'Interface', alias: 'Variable', schema: 'Module', database: 'Module', function: 'Function', keyword: 'Keyword', snippet: 'Snippet', value: 'Value', info: 'Text' }
const modelLanguage = driver => {
  const mode = driverEditorMode(driver)
  return mode === 'text' ? 'plaintext' : mode
}

/** One retained model per document across Quick and desktop surfaces. */
export class SqlEditor extends LightweightEditor {
  constructor(root, options) {
    super(root, options)
    this.onAssistantContext = options?.onAssistantContext || null
    this.models = new Map(); this.viewStates = new Map(); this.surface = 'quick'; this.documentId = 'draft'; this.disposables = []
    this.monacoHost = document.createElement('div'); this.monacoHost.className = 'monaco-host'; this.monacoHost.hidden = true; root.append(this.monacoHost)
    this.el.ta.setAttribute('aria-label', '查询编辑器')
    this.el.aiBar.addEventListener('mousedown', (event) => event.preventDefault())
    this.el.aiBar.addEventListener('click', (event) => {
      const action = event.target.closest('[data-editor-ai]')?.dataset.editorAi
      if (action) void this.triggerAssistant(action)
    })
    this.el.ta.addEventListener('contextmenu', (event) => this.openEditorContextMenu(event))
    for (const type of ['select', 'mouseup', 'keyup', 'input']) {
      this.el.ta.addEventListener(type, () => this._syncAiBar())
    }
    this.el.ta.addEventListener('blur', () => setTimeout(() => {
      if (!this.el.aiBar.contains(document.activeElement)) this.hideAiBar()
    }, 0))
    window.addEventListener('pagehide', () => this.hideAiBar(), { once: true })
  }
  get usingMonaco() { return !!this.instance }
  get fontSize() { return this._fontSize || 13 }
  set fontSize(value) {
    this._fontSize = Math.max(11, Math.min(24, Number(value) || 13))
    this.instance?.updateOptions(this.editorFontOptions())
  }
  editorFontOptions() {
    const base = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--font-size-base'))
    const scale = Number.isFinite(base) ? Math.min(1.3, Math.max(.85, base / 13)) : 1
    const fontSize = this.fontSize * scale
    return { fontSize, suggestFontSize: fontSize, suggestLineHeight: Math.max(28, Math.ceil(fontSize * 1.7)) }
  }
  async setSurface(surface, connected) {
    if (surface === 'quick' && this.usingMonaco) this.syncTextArea()
    this.surface = surface
    if (connected && !this.instance && !this.loading) {
      this.loading = this.enhance().catch((error) => {
        this.root.dataset.editorError = '本地编辑器加载失败，请运行插件构建后重试'
        console.error('Local editor unavailable', error)
      }).finally(() => { this.loading = null })
      await this.loading
    }
    this.monacoHost.hidden = !this.usingMonaco
    this.root.querySelector('.sql-editor').hidden = this.usingMonaco
    if (this.usingMonaco) { this.activateModel(); this.instance.updateOptions({ lineNumbers: surface === 'quick' ? 'off' : 'on', ...this.editorFontOptions(), padding: { top: surface === 'quick' ? 5 : 14, bottom: surface === 'quick' ? 5 : 14 } }); this.instance.layout() }
  }
  async enhance() {
    const { monaco } = await loadRuntime()
    this.monaco = monaco
    this.instance = monaco.editor.create(this.monacoHost, {
      automaticLayout: true, model: null, minimap: { enabled: false }, ...this.editorFontOptions(),
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--mono'),
      lineNumbersMinChars: 3, scrollBeyondLastLine: false, padding: { top: 14, bottom: 14 },
      fixedOverflowWidgets: true, tabSize: 2, insertSpaces: true, wordWrap: 'off',
      autoIndent: 'full', autoClosingBrackets: 'always', autoClosingQuotes: 'languageDefined', formatOnPaste: false,
      accessibilitySupport: 'auto', ariaLabel: '查询编辑器', quickSuggestions: true,
      wordBasedSuggestions: 'off', parameterHints: { enabled: true, cycle: true },
      suggest: { showKeywords: true, snippetsPreventQuickSuggestions: false, showInlineDetails: true, showStatusBar: false, showIcons: true, preview: false },
      theme: getComputedStyle(document.documentElement).colorScheme === 'dark' ? 'vs-dark' : 'vs'
    })
    this.monacoHost.addEventListener('pointerover', event => {
      const row = event.target.closest('.suggest-widget .monaco-list-row')
      if (row) row.title = ['.label-name', '.signature-label', '.details-label'].map(selector => row.querySelector(selector)?.textContent?.trim()).filter(Boolean).join(' · ')
    })
    this.tabAcceptanceDisabled = this.instance.createContextKey('enestSqlTabAcceptanceDisabled', false)
    this.updateCompletionOptions()
    this.instance.addCommand(monaco.KeyCode.Tab, () => { this.instance.trigger('enest.sql', 'hideSuggestWidget', {}); this.completionWanted = false; this.indentSelection(1) }, 'suggestWidgetVisible && enestSqlTabAcceptanceDisabled && !inSnippetMode')
    this.instance.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.Tab, () => { this.instance.trigger('enest.sql', 'hideSuggestWidget', {}); this.completionWanted = false; this.indentSelection(-1) }, 'suggestWidgetVisible && enestSqlTabAcceptanceDisabled && !inSnippetMode')
    this.disposables.push(this.instance.onDidCompositionStart(() => { this.composing = true; this.invalidateCompletionAcceptance(); this.completionWanted = false; this.completionSources = null; this.instance.trigger('enest.sql', 'hideSuggestWidget', {}) }))
    this.disposables.push(this.instance.onDidCompositionEnd(() => { this.composing = false }))
    this.disposables.push(this.instance.onKeyDown(event => {
      if (event.keyCode !== monaco.KeyCode.Escape || this.composing || event.browserEvent.isComposing) return
      this.invalidateCompletionAcceptance(); this.completionWanted = false; this.completionSources = null
    }))
    this.disposables.push(this.instance.onDidBlurEditorText(() => { this.invalidateCompletionAcceptance(); this.completionWanted = false; this.completionSources = null }))
    this.disposables.push(this.instance.onDidChangeCursorSelection(() => this._syncAiBar()))
    this.disposables.push(this.instance.onDidBlurEditorText(() => setTimeout(() => {
      if (!this.el.aiBar.contains(document.activeElement)) this.hideAiBar()
    }, 0)))
    this.disposables.push(this.instance.addAction({
      id: 'enest.ai.explain', label: '解释这段 SQL', contextMenuGroupId: '9_enest', contextMenuOrder: 1,
      run: () => this.triggerAssistant('explain')
    }))
    this.disposables.push(this.instance.addAction({
      id: 'enest.ai.optimize', label: '检查并优化查询', contextMenuGroupId: '9_enest', contextMenuOrder: 2,
      run: () => this.triggerAssistant('optimize')
    }))
    this.disposables.push(this.instance.addAction({
      id: 'enest.ai.ask', label: '发送选区到 AI 助手', contextMenuGroupId: '9_enest', contextMenuOrder: 3,
      run: () => this.triggerAssistant('ask')
    }))
    this.disposables.push(this.instance.onDidChangeCursorPosition(() => { this.invalidateCompletionAcceptance(); this.completionWanted = false; this.completionSources = null }))
    this.disposables.push(this.instance.onDidChangeModelContent(() => {
      if (this.syncing) return
      this.invalidateCompletionAcceptance()
      this.completionWanted = false
      this.completionSources = null
      this.syncTextArea(); this.onChange(this.instance.getValue(), this.getCursor()); this.scheduleDiagnostics()
    }))
    this.disposables.push(this.instance.onDidFocusEditorText(() => api?.ui?.setInputContext?.('editor')))
    const acceptCommand = this.instance.addCommand(0, (_context, item, source, key, replace, snapshot) => {
      this.completionWanted = false
      if (item.nonInsert || this.composing) return
      const model = this.instance.getModel()
      // Monaco first applies our deliberate no-op replacement. It may advance
      // the version by one; no other edit or model switch is allowed here.
      if (model !== snapshot.model || model.getValue() !== source || ![snapshot.modelVersion, snapshot.modelVersion + 1].includes(model.getVersionId())) return
      void this.acceptCandidate(item, source, key, replace, snapshot).catch(error => toast(error.message, 'warn'))
    })
    const rangeAt = (model, from, to) => { const a = model.getPositionAt(from), b = model.getPositionAt(to); return new monaco.Range(a.lineNumber, a.column, b.lineNumber, b.column) }
    const completionProvider = {
      triggerCharacters: completionTriggerCharacters,
      provideCompletionItems: async (model, position, trigger, token) => {
        if (this.composing || model !== this.instance.getModel()) return { suggestions: [] }
        const sql = model.getValue(), cursor = model.getOffsetAt(position), scope = this.completionScope(), version = model.getVersionId(), key = completionContextKey(scope)
        const request = { sql, cursor, dialect: this.getDialect(), ...scope, modelVersion: version }, sources = this.completionSources
        // Monaco reports Invoke for both typed quick suggestions and manual calls.
        // Its retained suggest model supplies the actual trigger mode; capture it
        // before awaiting metadata, while it still belongs to this request.
        const automatic = this.instance.getContribution('editor.contrib.suggestController')?.model.state === 2
        this.completionWanted = true
        const controller = new AbortController()
        const cancellation = token.onCancellationRequested(() => controller.abort())
        this.completionAbortController?.abort()
        this.completionAbortController = controller
        try {
          // Keep Monaco's loading state until referenced columns arrive. Its public
          // trigger action cannot refresh an already-visible empty suggest widget.
          // Metadata is isolated, cached and coalesced; editing cancels this result.
          const result = this.completionNotice ? { items: [this.completionNotice], replace: { from: cursor, to: cursor } } : await requestCompletion(request, { waitForMetadata: true, signal: controller.signal })
          if (controller.signal.aborted || token.isCancellationRequested || !this.completionWanted || model !== this.instance.getModel() || model.getVersionId() !== version || model.getOffsetAt(this.instance.getPosition()) !== cursor || key !== completionContextKey(this.completionScope())) return { suggestions: [] }
          this.updateCompletionOptions(result.config)
          if (automatic && (result.config?.automatic === false || result.context?.prefix?.length < (result.config?.minPrefixLength || 0) && !completionTriggerCharacters.includes(trigger.triggerCharacter))) return { suggestions: [] }
          const replace = result.replace || { from: cursor, to: cursor }
          const typed = replace.from <= cursor ? model.getValueInRange(rangeAt(model, replace.from, cursor)) : ''
          const literalPrefix = ['"', '`', '['].includes(typed[0])
          // Every acceptance is validated before changing text. Refetch after typing so a
          // cached Monaco candidate cannot carry edits for an older document snapshot.
          // Monaco 单独展示当前函数与参数，高亮始终落在可插入的候选上。
          const items = filterCompletionSources(result.items, sources).filter(item => item.source !== 'signature')
          const firstChoice = items.findIndex(item => !item.nonInsert)
          const range = rangeAt(model, replace.from, replace.to)
          const unchangedText = model.getValueInRange(range)
          return { incomplete: true, suggestions: items.map((item, index) => {
            const presentation = completionPresentation(item)
            const documentation = [...new Set([item.detail, item.doc, item.reason].filter(Boolean))].join('\n')
            return { label: { label: item.label, detail: presentation.type ? `  ${presentation.type}` : '', description: presentation.description }, insertText: unchangedText, documentation,
              filterText: sources?.length || item.nonInsert || literalPrefix ? typed || item.label : typeof item.filterText === 'string' ? item.filterText : Array.isArray(item.filterText) ? item.filterText.join(' ') : item.label,
              preselect: index === firstChoice,
              sortText: String(index).padStart(5, '0'),
              kind: monaco.languages.CompletionItemKind[completionKinds[item.kind] || 'Class'], range,
              additionalTextEdits: [],
              command: { id: acceptCommand, title: item.nonInsert ? '提示信息' : '应用 SQL 补全', arguments: [item, sql, key, replace, { model, modelVersion: version, cursor }] }
            }
          }) }
        } catch (error) { if (!controller.signal.aborted) console.warn('SQL completion unavailable', error); return { suggestions: [] } }
        finally { cancellation.dispose(); if (this.completionAbortController === controller) this.completionAbortController = null }
      }
    }
    for (const language of ['sql', 'json', 'plaintext']) this.disposables.push(monaco.languages.registerCompletionItemProvider(language, completionProvider))
    this.disposables.push(monaco.languages.registerSignatureHelpProvider('sql', {
      signatureHelpTriggerCharacters: ['(', ','],
      provideSignatureHelp: async (model, position, token) => {
        if (this.composing || model !== this.instance.getModel() || !driverUsesSqlCompletion(this.getDialect())) return null
        const version = model.getVersionId(), scope = this.completionScope(), key = completionContextKey(scope)
        const value = await requestSignatureHelp({ ...scope, sql: model.getValue(), cursor: model.getOffsetAt(position), dialect: this.getDialect() }).catch(() => null)
        if (!value || this.composing || token.isCancellationRequested || model !== this.instance.getModel() || model.getOffsetAt(position) !== model.getOffsetAt(this.instance.getPosition()) || model.getVersionId() !== version || key !== completionContextKey(this.completionScope())) return null
        return { value, dispose() {} }
      }
    }))
    this.disposables.push(monaco.languages.setLanguageConfiguration('sql', {
      comments: { lineComment: '--', blockComment: ['/*', '*/'] },
      brackets: [['(', ')'], ['[', ']']],
      autoClosingPairs: [{ open: '(', close: ')', notIn: ['string', 'comment'] }, { open: '[', close: ']', notIn: ['string', 'comment'] }, { open: "'", close: "'", notIn: ['string', 'comment'] }, { open: '"', close: '"', notIn: ['string', 'comment'] }],
      onEnterRules: [
        { beforeText: /\(\s*$/, afterText: /^\s*\)/, action: { indentAction: monaco.languages.IndentAction.IndentOutdent } },
        { beforeText: /\(\s*$/, action: { indentAction: monaco.languages.IndentAction.Indent } }
      ]
    }))
    const formattingEdits = async (model, range, token) => {
      if (model !== this.instance.getModel()) return []
      const version = model.getVersionId()
      try {
        await this.loadFormatter()
        if (token.isCancellationRequested || model !== this.instance?.getModel() || model.getVersionId() !== version) return []
        return [{ range, text: this.formatSql(model.getValueInRange(range)) }]
      }
      catch (error) { void toast(`格式化失败：${error.message}`, 'error'); return [] }
    }
    this.disposables.push(monaco.languages.registerDocumentFormattingEditProvider('sql', {
      provideDocumentFormattingEdits: (model, _options, token) => formattingEdits(model, model.getFullModelRange(), token)
    }))
    this.disposables.push(monaco.languages.registerDocumentRangeFormattingEditProvider('sql', {
      provideDocumentRangeFormattingEdits: (model, range, _options, token) => formattingEdits(model, range, token)
    }))
    let appliedTheme
    const syncTheme = () => {
      const app = document.querySelector('#app')
      const style = getComputedStyle(app || document.documentElement), dark = style.colorScheme === 'dark'
      const color = (key, fallback) => { const v = style.getPropertyValue(key).trim(); if (/^#[a-f\d]{3}$/i.test(v)) return '#' + v.slice(1).split('').map((c) => c + c).join(''); if (/^#[a-f\d]{6,8}$/i.test(v)) return v.slice(0, 7); const match = v.match(/rgba?\(\s*(\d+)[, ]+\s*(\d+)[, ]+\s*(\d+)/); return match ? '#' + match.slice(1).map((n) => Number(n).toString(16).padStart(2, '0')).join('') : fallback }
      const bg = color('--surface', dark ? '#202228' : '#ffffff'), fg = color('--text', dark ? '#dedee3' : '#252932'), accent = color('--wb-ring', '#3571dc')
      const base = dark ? 'vs-dark' : 'vs'
      const colors = { 'editor.background': bg, 'editor.foreground': fg, 'editorGutter.background': bg, 'editorLineNumber.foreground': color('--text-3', '#8d9098'), 'editorCursor.foreground': accent, 'editor.selectionBackground': accent + '40', 'editorWidget.background': color('--surface', bg), 'editorWidget.border': color('--border', '#999999'), 'focusBorder': accent }
      const font = { fontFamily: style.getPropertyValue('--mono'), ...this.editorFontOptions() }
      const signature = JSON.stringify([base, colors, font])
      if (appliedTheme === signature) return
      appliedTheme = signature
      monaco.editor.defineTheme('enest-workbench', { base, inherit: true, rules: [], colors })
      monaco.editor.setTheme('enest-workbench')
      this.instance.updateOptions(font)
    }
    syncTheme()
    this.themeObserver = new MutationObserver(syncTheme)
    this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-scheme', 'style'] })
    document.addEventListener('database-workbench-theme', syncTheme)
    this.disposables.push({ dispose: () => document.removeEventListener('database-workbench-theme', syncTheme) })
    this.activateModel()
  }
  updateCompletionOptions(behavior = getCompletionBehavior(this.completionScope())) {
    this.tabAcceptanceDisabled?.set(behavior.acceptOnTab === false)
    // Automatic visibility is scoped to the provider response. Disabling Monaco's
    // editor-wide scheduler here would strand automatic=false on the next table.
    const schedule = getCompletionBehavior(this.completionScope())
    const delay = schedule.delayMs ?? 70
    const enter = !!behavior.acceptOnEnter
    const tab = behavior.acceptOnTab !== false
    const previous = this.completionOptions
    if (previous && previous.delay === delay && previous.enter === enter && previous.tab === tab) return
    this.completionOptions = { delay, enter, tab }
    this.instance?.updateOptions({
      quickSuggestions: true, quickSuggestionsDelay: delay, suggestOnTriggerCharacters: true,
      acceptSuggestionOnEnter: enter ? 'on' : 'off', tabCompletion: tab ? 'on' : 'off',
      suggest: { selectionMode: tab || enter ? 'always' : 'never', snippetsPreventQuickSuggestions: false }
    })
  }
  refreshCompletion(scope) {
    if (!this.usingMonaco) return super.refreshCompletion(scope)
    // Monaco's pending provider already awaits this metadata update. Retriggering
    // here could cancel it or reopen a widget the user has just dismissed.
  }
  scheduleDiagnostics() {
    clearTimeout(this.diagnosticTimer)
    this.diagnosticTimer = setTimeout(async () => {
      const model = this.instance?.getModel()
      if (!model) return
      if (!driverUsesSqlCompletion(this.getDialect())) { this.monaco.editor.setModelMarkers(model, 'enest.sql', []); return }
      const version = model.getVersionId(), scope = this.completionScope(), key = completionContextKey(scope)
      const result = await requestCompletion({ ...scope, sql: model.getValue(), cursor: model.getOffsetAt(this.instance.getPosition()), dialect: this.getDialect(), modelVersion: version }, { channel: 'diagnostics' }).catch(() => null)
      if (!result || model.isDisposed() || model !== this.instance.getModel() || model.getVersionId() !== version || key !== completionContextKey(this.completionScope())) return
      const severity = { hint: this.monaco.MarkerSeverity.Hint, info: this.monaco.MarkerSeverity.Info, warning: this.monaco.MarkerSeverity.Warning, error: this.monaco.MarkerSeverity.Error }
      this.monaco.editor.setModelMarkers(model, 'enest.sql', (result.diagnostics || []).map(item => { const a = model.getPositionAt(item.from), b = model.getPositionAt(item.to); return { message: item.message, code: item.code, severity: severity[item.severity] || severity.hint, startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column } }))
    }, 400)
  }
  applyPreparedCompletion(prepared) {
    if (!this.usingMonaco) return super.applyPreparedCompletion(prepared)
    this.completionNotice = null
    this.instance.trigger('enest.sql', 'hideSuggestWidget', {})
    const model = this.instance.getModel()
    const rangeAt = edit => { const a = model.getPositionAt(edit.from), b = model.getPositionAt(edit.to); return new this.monaco.Range(a.lineNumber, a.column, b.lineNumber, b.column) }
    const snippetController = prepared.plan.snippet && this.instance.getContribution('snippetController2')
    if (snippetController) {
      const escapeSnippet = value => String(value).replace(/[\\$}]/g, '\\$&')
      const edits = [{ range: rangeAt(prepared.plan), template: prepared.plan.snippet, keepWhitespace: true }, ...(prepared.plan.additionalEdits || []).map(edit => ({ range: rangeAt(edit), template: escapeSnippet(edit.text), keepWhitespace: true }))]
      this.instance.pushUndoStop(); snippetController.cancel(); snippetController.insert(edits, { undoStopBefore: false, undoStopAfter: false }); this.instance.pushUndoStop()
      this.instance.focus(); this.completionWanted = false
      return
    }
    const edits = [prepared.plain, ...(prepared.plain.additionalEdits || [])].map(edit => ({ range: rangeAt(edit), text: edit.text }))
    this.instance.pushUndoStop(); this.instance.executeEdits('enest.sqlCompletion', edits); this.instance.pushUndoStop()
    const a = model.getPositionAt(prepared.selection.from), b = model.getPositionAt(prepared.selection.to)
    this.instance.setSelection(new this.monaco.Selection(a.lineNumber, a.column, b.lineNumber, b.column)); this.instance.focus(); this.completionWanted = false
  }
  formatDialect() { return driverDescriptor(this.getDialect())?.editor?.formatDialect || 'sql' }
  activateDocument(id, sql = '', cursor) {
    if (this.instance?.getModel() && this.documentId !== id) this.viewStates.set(this.documentId, this.instance.saveViewState())
    if (this.documentId !== id) this.root.querySelector('.db-editor-find')?.setAttribute('hidden', '')
    this.completionWanted = false
    this.documentId = id || 'draft'
    super.setValue(sql, { cursor, silent: true })
    if (this.instance) this.activateModel(sql)
  }
  activateModel(sql) {
    if (!this.instance) return
    let model = this.models.get(this.documentId)
    // Textarea normalizes CRLF to LF. Once retained, the model is authoritative;
    // a toolbar/surface refresh must not turn that mirror into a full-document edit.
    if (sql === undefined) sql = model?.getValue() ?? this.el.ta.value
    if (!model) { model = this.monaco.editor.createModel(sql, modelLanguage(this.getDialect()), this.monaco.Uri.parse(`enest-query:///${this.documentId}`)); this.models.set(this.documentId, model) }
    else if (model.getValue() !== sql) { this.syncing = true; model.pushStackElement(); model.pushEditOperations([], [{ range: model.getFullModelRange(), text: sql }], () => null); model.pushStackElement(); this.syncing = false }
    if (this.instance.getModel() !== model) { this.instance.setModel(model); this.instance.restoreViewState(this.viewStates.get(this.documentId) || null) }
    this.monaco.editor.setModelLanguage(model, modelLanguage(this.getDialect()))
    this.updateCompletionOptions()
    this.scheduleDiagnostics()
  }
  releaseDocument(id) {
    const model = this.models.get(id)
    if (model && model === this.instance?.getModel()) this.instance.setModel(null)
    model?.dispose()
    this.models.delete(id)
    this.viewStates.delete(id)
  }
  disposeDocument(id) { this.releaseDocument(id) }
  syncTextArea() { if (this.instance?.getModel()) { this.el.ta.value = this.instance.getValue(); const selection = this.instance.getSelection(); this.el.ta.setSelectionRange(this.instance.getModel().getOffsetAt(selection.getStartPosition()), this.instance.getModel().getOffsetAt(selection.getEndPosition())) } }
  getValue() { return this.usingMonaco ? this.instance.getValue() : super.getValue() }
  getCursor() { const position = this.usingMonaco ? this.instance.getPosition() : null; return position ? { line: position.lineNumber - 1, ch: position.column - 1 } : super.getCursor() }
  setValue(sql, options = {}) { super.setValue(sql, { ...options, silent: true }); if (this.instance) this.activateModel(sql); if (!options.silent) this.onChange(sql, this.getCursor()) }
  setDialect(dialect) {
    super.setDialect(dialect)
    const model = this.instance?.getModel()
    if (!model) return
    const language = modelLanguage(dialect)
    if (model.getLanguageId() !== language) this.monaco.editor.setModelLanguage(model, language)
    this.scheduleDiagnostics()
  }
  focus() { if (this.usingMonaco) this.instance.focus(); else super.focus() }
  getSelectedText() {
    if (this.usingMonaco) {
      const model = this.instance?.getModel(), selection = this.instance?.getSelection()
      return model && selection ? model.getValueInRange(selection) : ''
    }
    const { selectionStart, selectionEnd, value } = this.el.ta
    return selectionStart === selectionEnd ? '' : value.slice(selectionStart, selectionEnd)
  }
  getAssistantContext() {
    const documentId = this.documentId
    const source = this.getValue()
    const mo = this.instance, model = mo?.getModel()
    let sql = '', selected = false, start = 0, end = 0
    if (model) {
      const selection = mo.getSelection()
      start = model.getOffsetAt(selection.getStartPosition())
      end = model.getOffsetAt(selection.getEndPosition())
      selected = start !== end
      if (selected) sql = model.getValueInRange(selection)
      else {
        const range = resolveExecutionRange(source, { start, end, cursor: model.getOffsetAt(mo.getPosition()), mode: 'current', dialect: this.getDialect?.() || this.dialect })
        start = range.start
        end = range.end
        sql = range.sql
      }
    } else {
      const ta = this.el.ta
      start = ta.selectionStart
      end = ta.selectionEnd
      selected = start !== end
      if (selected) sql = source.slice(start, end)
      else {
        const range = resolveExecutionRange(source, { start, end, cursor: start, mode: 'current', dialect: this.getDialect?.() || this.dialect })
        start = range.start
        end = range.end
        sql = range.sql
      }
    }
    if (!sql.trim()) throw new Error('当前没有可发送的 SQL，请先选择一段查询或把光标放在语句中')
    const at = (offset) => model ? model.getPositionAt(offset) : this.getLineCh(offset)
    const from = at(start), to = at(end), scope = this.getCompletionScope?.() || {}
    const cursor = model ? mo.getPosition() : this.getCursor()
    return {
      sql,
      dialect: this.getDialect?.() || this.dialect,
      documentId,
      taskId: scope.tabId,
      editorId: documentId,
      selection: {
        start, end, text: selected,
        from: { line: from.lineNumber ?? from.line + 1, column: from.column ?? from.ch + 1 },
        to: { line: to.lineNumber ?? to.line + 1, column: to.column ?? to.ch + 1 },
        cursor: { line: cursor.lineNumber ?? cursor.line + 1, column: cursor.column ?? cursor.ch + 1 }
      },
      database: scope.database || '',
      schema: scope.schema || '',
      connectionId: scope.connectionId || '',
      sessionKey: scope.sessionKey || ''
    }
  }
  async triggerAssistant(action = 'ask') {
    try {
      const context = this.getAssistantContext()
      const modes = {
        explain: { mode: 'send', prompt: '请解释这段 SQL 的目标、执行步骤和潜在风险。' },
        optimize: { mode: 'send', prompt: '请检查并优化这段 SQL，说明修改理由和影响。' },
        ask: { mode: 'compose', prompt: '' }
      }
      const choice = modes[action] || modes.ask
      if (typeof this.onAssistantContext !== 'function') throw new Error('AI 助手尚未就绪')
      this.hideAiBar()
      await this.onAssistantContext(context, choice)
    } catch (error) {
      toast(error?.message || String(error), 'warn')
    }
  }
  hideAiBar() {
    if (this.el.aiBar) this.el.aiBar.hidden = true
  }
  _syncAiBar() {
    const selected = !!this.getSelectedText()
    if (!selected || this.surface === 'quick') return this.hideAiBar()
    if (document.activeElement !== this.el.ta && !(this.usingMonaco && document.activeElement?.closest?.('.monaco-editor'))) return this.hideAiBar()
    this.el.aiBar.hidden = false
    const bar = this.el.aiBar, root = this.root.getBoundingClientRect()
    if (this.usingMonaco && this.instance) {
      const selection = this.instance.getSelection(), end = selection.getEndPosition()
      const point = this.instance.getScrolledVisiblePosition(end)
      if (point) {
        const left = Math.max(56, Math.min(root.width - bar.offsetWidth - 14, point.left + 24))
        const top = Math.max(8, Math.min(root.height - bar.offsetHeight - 8, point.top + point.height + 8))
        bar.style.left = `${Math.round(left)}px`
        bar.style.top = `${Math.round(top)}px`
        return
      }
    }
    bar.style.left = `${Math.max(56, root.width - bar.offsetWidth - 18)}px`
    bar.style.top = '10px'
  }
  openEditorContextMenu(event) {
    event.preventDefault()
    const items = [
      ['ai-explain', '解释这段 SQL'],
      ['ai-optimize', '检查并优化查询'],
      ['ai-ask', '发送到 AI 助手'],
      'sep',
      ['save', '保存会话'],
      ['execute', '执行当前语句'],
      ['format', '格式化'],
      ['comment', '注释或取消注释'],
      ['complete', '代码提示'],
      ['copy', '复制 SQL']
    ]
    openCtxMenu(event, items, async (action) => {
      if (action === 'ai-explain') return this.triggerAssistant('explain')
      if (action === 'ai-optimize') return this.triggerAssistant('optimize')
      if (action === 'ai-ask') return this.triggerAssistant('ask')
      if (action === 'save') return this.onSave()
      if (action === 'execute') return this.onExecute({ mode: 'selection' })
      if (action === 'format') return this.formatDocument(this.getSelectedText() !== '')
      if (action === 'comment') return this.toggleComment()
      if (action === 'complete') return this.triggerCompletion(true)
      if (action === 'copy') return clipboardWrite(this.getAssistantContext().sql)
    })
  }
  toggleComment() { if (driverEditorMode(this.getDialect()) !== 'sql') return; if (this.usingMonaco) this.instance.getAction('editor.action.commentLine').run(); else super.toggleComment() }
  showCompletionStatus(message) {
    if (!this.usingMonaco) return super.showCompletionStatus(message)
    this.triggerCompletion(true, { notice: { kind: 'info', nonInsert: true, label: message, presentation: { type: '', description: '' } } })
  }
  triggerCompletion(force, { sources, notice } = {}) {
    if (!this.usingMonaco) return super.triggerCompletion(force, { sources })
    if (this.composing) return
    // The public action only runs while the widget is hidden. Reopen at the
    // current caret when explicitly switching to the field-expansion list.
    this.instance.trigger('enest', 'hideSuggestWidget', {})
    this.instance.focus()
    this.completionSources = sources || null
    this.completionNotice = notice || null
    this.instance.trigger('enest', 'editor.action.triggerSuggest', {})
  }
  indentSelection(direction = 1) {
    if (this.usingMonaco) return this.instance.getAction(direction > 0 ? 'editor.action.indentLines' : 'editor.action.outdentLines').run()
    super.indentSelection(direction)
  }
  openFind(replace = false) {
    if (this.usingMonaco) { this.instance.focus(); return this.instance.getAction(replace ? 'editor.action.startFindReplaceAction' : 'actions.find').run() }
    return super.openFind(replace)
  }
  async loadFormatter() {
    if (!this.format && driverEditorMode(this.getDialect()) === 'sql') this.format = (await import('sql-formatter')).format
  }
  formatSql(value) {
    const mode = driverEditorMode(this.getDialect())
    if (mode === 'json') return JSON.stringify(JSON.parse(value), null, 2)
    if (mode !== 'sql') throw new Error('纯文本查询不支持自动格式化')
    return this.format(value, { language: this.formatDialect(), keywordCase: 'upper', tabWidth: 2, linesBetweenQueries: 1 })
  }
  async formatDocument(selectionOnly = false) {
    const documentId = this.documentId, source = this.getValue()
    const model = this.instance?.getModel(), selection = this.instance?.getSelection()
    const ta = this.el.ta, start = model ? model.getOffsetAt(selection.getStartPosition()) : ta.selectionStart, end = model ? model.getOffsetAt(selection.getEndPosition()) : ta.selectionEnd
    if (selectionOnly && start === end) throw new Error('请先选择需要格式化的查询文本')
    await this.loadFormatter()
    if (this.documentId !== documentId || this.getValue() !== source || (model && model !== this.instance?.getModel())) throw new Error('查询文档已切换或改变，请重新格式化')
    const from = selectionOnly ? start : 0, to = selectionOnly ? end : source.length
    let text
    try { text = this.formatSql(source.slice(from, to)) } catch (error) { throw new Error(`格式化失败：${error.message}`) }
    if (model) {
      const begin = model.getPositionAt(from), finish = model.getPositionAt(to)
      this.instance.pushUndoStop()
      this.instance.executeEdits('enest.format', [{ range: new this.monaco.Range(begin.lineNumber, begin.column, finish.lineNumber, finish.column), text, forceMoveMarkers: true }])
      this.instance.pushUndoStop()
      if (selectionOnly) { const formattedEnd = model.getPositionAt(from + text.length); this.instance.setSelection(new this.monaco.Selection(begin.lineNumber, begin.column, formattedEnd.lineNumber, formattedEnd.column)) }
      else this.instance.setPosition(model.getPositionAt(Math.min(start, text.length)))
      this.instance.focus()
    } else this._replaceRange(from, to, text, selectionOnly ? from : Math.min(start, text.length), selectionOnly ? from + text.length : Math.min(start, text.length))
  }
  insertText(text) {
    if (this.usingMonaco) { this.instance.pushUndoStop(); this.instance.executeEdits('insert', [{ range: this.instance.getSelection(), text }]); this.instance.pushUndoStop() }
    else this._replaceRange(this.el.ta.selectionStart, this.el.ta.selectionEnd, text)
  }
  getSelectionOrStatement(mode) {
    if (!this.usingMonaco) return super.getSelectionOrStatement(mode)
    const model = this.instance.getModel(), selection = this.instance.getSelection()
    return resolveExecutionRange(model.getValue(), {
      start: model.getOffsetAt(selection.getStartPosition()), end: model.getOffsetAt(selection.getEndPosition()),
      cursor: model.getOffsetAt(this.instance.getPosition()), mode, dialect: this.getDialect?.() || this.dialect
    })
  }
}
