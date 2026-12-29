/**
 * commands.js — 工作台命令系统：命令注册表、快捷键归一化与冲突检测、按键分发、命令面板、快捷键设置页绑定。
 * 所有函数接收 DatabaseWorkbench 实例 wb（原类方法体原样搬出，this → wb）。
 */

import { createDialog } from '@enest/plugin-kit/workbench'
import { rt } from '../../runtime.js'
import { state, setUiPref } from '../../store.js'
import { activeWorkspaceTab } from '../../workspaceState.js'
import { normalizeShortcut } from './shared.js'
import { SHORTCUT_SCOPE_LABEL } from '../../constants.js'
import { paletteMarkup, commandOptionsMarkup, shortcutGroupsMarkup } from './commands-markup.js'

export function makeCommands(wb) {
  const query = () => activeWorkspaceTab()?.kind === 'query'
  const hasResults = () => ['query', 'object'].includes(activeWorkspaceTab()?.kind) && !!state.results.get(activeWorkspaceTab()?.editorId)?.tabs?.length
  const register = (id, label, shortcut, run, enabled, group = '工作台', scope = 'workbench') => wb.registry.register({
    id, label, shortcut, group, scope, inEditor: scope !== 'grid', enabled,
    run: async () => { try { return await run() } catch (error) { wb.ctx.message(error.message || String(error), 'error') } }
  })
  const canRun = () => query() && !!wb.ctx.connection() && !state.runtime.executing && (wb.mode !== 'quick' || wb.ctx.session()?.origin === 'quick')
  register('run', '执行选区或当前语句', 'Mod+Enter', () => wb.ctx.execute({ mode: 'selection' }), canRun, '查询', 'query')
  register('runF5', '执行当前语句或选区（F5）', 'F5', () => wb.ctx.execute({ mode: 'current' }), canRun, '查询', 'query')
  register('runAll', '执行整篇查询', 'Mod+Shift+Enter', () => wb.ctx.execute({ mode: 'all' }), () => canRun() && wb.mode === 'shell', '查询', 'query')
  register('cancel', '取消当前标签的查询', 'Alt+Escape', () => wb.ctx.cancel(), wb.ctx.canCancelQuery, '查询')
  register('save', '保存查询文档', 'Mod+S', () => wb.ctx.save(), query, '查询', 'query')
  register('templates', '查询模板与原生语法', 'Mod+Shift+Space', () => wb.openTemplates(), query, '查询', 'query')
  register('format', '格式化整篇查询', 'Mod+Shift+F', () => wb.ctx.editor().formatDocument(), query, '编辑器', 'editor')
  register('formatSelection', '格式化选中内容', 'Mod+Alt+Shift+F', () => wb.ctx.editor().formatDocument(true), query, '编辑器', 'editor')
  register('comment', '切换行注释', 'Mod+/', () => wb.ctx.editor().toggleComment(), query, '编辑器', 'editor')
  register('indent', '增加缩进', 'Mod+]', () => wb.ctx.editor().indentSelection(1), query, '编辑器', 'editor')
  register('outdent', '减少缩进', 'Mod+[', () => wb.ctx.editor().indentSelection(-1), query, '编辑器', 'editor')
  register('completion', '显示查询补全', 'Mod+Space', () => wb.ctx.editor().triggerCompletion(true), query, '编辑器', 'editor')
  register('expandColumns', '展开全部／常用字段', '', () => wb.ctx.editor().expandColumns(), query, '编辑器', 'editor')
  register('find', '查找查询文本', 'Mod+F', () => wb.ctx.editor().openFind(), query, '编辑器', 'editor')
  register('replace', '查找与替换', 'Mod+Alt+H', () => wb.ctx.editor().openFind(true), query, '编辑器', 'editor')
  register('export', '导出当前结果', 'Mod+Shift+E', () => wb.ctx.export(), hasResults, '结果')
  register('toggleResults', '放大或还原结果', 'Mod+Alt+R', () => {
    const button = document.querySelector('[data-bottom=maximize]')
    if (!button) throw new Error('当前没有可放大的结果')
    button.click()
  }, hasResults, '结果')
  const gridCommands = [
    ['selectAll', '选择当前结果全部行', 'Mod+A'], ['insertRow', '插入一行', 'Mod+Alt+N'],
    ['duplicateRow', '复制选中行', 'Mod+D'], ['deleteRows', '标记删除选中行', 'Delete'],
    ['revertRows', '还原选中行修改', 'Mod+Alt+Backspace'], ['editRows', '批量编辑选中行', 'Mod+Alt+B'],
    ['paste', '粘贴表格数据', 'Mod+V'], ['commit', '预览并提交行修改', 'Mod+Enter'],
    ['exportSelected', '导出选中行', 'Mod+Alt+E']
  ]
  for (const [id, label, shortcut] of gridCommands) register(`grid.${id}`, label, shortcut, () => wb.ctx.gridAction?.(id), () => hasResults() && wb.ctx.gridAvailable?.(id) === true, '结果', 'grid')
  register('newQuery', '新建查询', 'Mod+T', () => wb.ctx.newQuery())
  register('compare', '比较数据与结构', 'Mod+Shift+D', () => wb.openComparison(), () => wb.mode === 'shell')
  register('settings', '插件设置与快捷键', 'Mod+,', () => wb.navigate('settings'))
  register('palette', '搜索工作台命令', 'Mod+Shift+P', () => wb.openPalette())
  register('resources', '打开资源中心', 'Mod+Shift+R', () => wb.navigate('resources'), () => wb.mode === 'shell')
  register('documents', '打开查询文档', '', () => wb.navigate('documents'))
  register('history', '打开查询历史', '', () => wb.navigate('history'))
}

export function shortcutContext(wb, target) {
  const editor = !!target.closest?.('.editor-host') && !target.closest?.('.find-widget, .db-editor-find, .suggest-input-container') && (target === wb.ctx.editor().el.ta || !!target.closest?.('.monaco-editor') && !!target.matches?.('textarea.inputarea, .native-edit-context'))
  const input = !!target.closest?.('input, textarea, select, [contenteditable="true"], [role="textbox"]')
  return { editor, input, grid: !input && !!wb.ctx.gridFocused?.(), query: activeWorkspaceTab()?.kind === 'query' }
}

export function setCommandBinding(wb, id, chord) {
  const command = wb.registry.commands.get(id)
  const overlap = (other) => command.scope === 'workbench' || other.scope === 'workbench' || (command.scope === 'grid') === (other.scope === 'grid')
  const duplicate = wb.registry.list().find(other => other.id !== id && chord && wb.registry.shortcut(other.id) === chord && overlap(other))
  if (duplicate) throw new Error(`与“${duplicate.label}”（${SHORTCUT_SCOPE_LABEL[duplicate.scope]}）冲突`)
  wb.registry.bindings[id] = chord
}

export function handleShortcut(wb, event) {
  if (event.isComposing || event.defaultPrevented) return false
  const context = wb.shortcutContext(event.target)
  if (context.input && !context.editor) return false
  const matchesScope = command => command.scope === 'editor' ? context.editor && context.query : command.scope === 'grid' ? context.grid : command.scope === 'query' ? context.query && !context.grid : true
  const chord = normalizeShortcut(event), commands = wb.registry.list()
  const bound = commands.find(command => wb.registry.shortcut(command.id) === chord && matchesScope(command))
  if (bound) {
    // Own a configured chord even while disabled: Monaco/browser defaults must not turn it into a different action.
    event.preventDefault(); event.stopPropagation()
    if (['run', 'runF5', 'runAll'].includes(bound.id) && wb.mode === 'quick' && wb.ctx.session()?.origin !== 'quick') wb.ctx.message('此桌面控制台请在桌面继续，或新建独立快捷查询', 'warn')
    else void wb.registry.run(bound.id)
    return true
  }
  if (commands.some(command => command.shortcut === chord && wb.registry.shortcut(command.id) !== chord && matchesScope(command))) {
    event.preventDefault(); event.stopPropagation(); return true
  }
  return false
}

export function openPalette(wb) {
  const modal = createDialog({ title: '工作台命令', content: paletteMarkup() })
  const search = modal.body.querySelector('input')
  const list = modal.body.querySelector('[role=listbox]')
  let active = -1
  let commands = []
  function select(index) {
    list.children[active]?.setAttribute('aria-selected', 'false')
    active = index
    const row = list.children[index]
    if (!row) { search.removeAttribute('aria-activedescendant'); return }
    row.setAttribute('aria-selected', 'true')
    search.setAttribute('aria-activedescendant', row.id)
    row.scrollIntoView({ block: 'nearest' })
  }
  function render() {
    const terms = search.value.toLowerCase().trim().split(/\s+/)
    commands = wb.registry.list().map(command => ({
      ...command, disabled: command.enabled?.() === false, shortcutLabel: wb.registry.shortcut(command.id)
    })).filter(command => {
      const text = [command.label, command.id, command.group, command.shortcutLabel].join(' ').toLowerCase()
      return terms.every(term => text.includes(term))
    })
    list.innerHTML = commandOptionsMarkup(commands, -1) || '<p class="pk-empty-state is-compact"><span>没有匹配的命令</span></p>'
    select(commands.findIndex(command => !command.disabled))
  }
  function run(command) {
    if (!command || command.enabled?.() === false) return
    modal.close()
    void wb.registry.run(command.id)
  }
  search.oninput = render
  search.onkeydown = event => {
    if (event.isComposing || active < 0) return
    if (event.key === 'Enter') {
      event.preventDefault()
      run(commands[active])
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      let index = active
      do { index = (index + step + commands.length) % commands.length } while (commands[index].disabled)
      select(index)
    }
  }
  list.onclick = event => {
    const id = event.target.closest('[data-command]')?.dataset.command
    run(commands.find(command => command.id === id))
  }
  render()
  search.focus()
}

export function bindShortcutSettings(wb) {
  const root = wb.pageRoot.querySelector('.wb-shortcuts'), search = root.querySelector('[data-shortcut-search]'), group = root.querySelector('[data-shortcut-group]'), status = root.querySelector('[data-shortcut-status]')
  search.value = wb.shortcutSearch || ''; group.value = wb.shortcutGroup || ''
  const scopes = SHORTCUT_SCOPE_LABEL
  const setStatus = (message, error = false) => { status.textContent = message; status.classList.toggle('error', error) }
  const save = () => { setUiPref('shortcuts', { ...wb.registry.bindings }); wb.updateCommandLabels() }
  const render = () => {
    wb.shortcutSearch = search.value; wb.shortcutGroup = group.value
    const query = search.value.trim().toLowerCase()
    const commands = wb.registry.list().filter(command => (!group.value || command.group === group.value) && `${command.label} ${command.id} ${command.group} ${scopes[command.scope]} ${wb.registry.shortcut(command.id)}`.toLowerCase().includes(query))
    root.querySelector('[data-shortcut-list]').innerHTML = shortcutGroupsMarkup(commands.map(command => ({ ...command, shortcutLabel: wb.registry.shortcut(command.id), customBinding: Object.hasOwn(wb.registry.bindings, command.id) })))
    root.querySelectorAll('[data-key]').forEach(input => {
      const row = input.closest('.db-shortcut-row')
      const feedback = document.createElement('span')
      feedback.className = 'db-key-error'
      feedback.setAttribute('role', 'alert')
      row.append(feedback)
      input.onfocus = () => { input.closest('.db-shortcut-row').classList.add('recording'); setStatus(`正在录制“${wb.registry.commands.get(input.dataset.key).label}”：请按组合键，或按 Escape 退出。`) }
      input.onblur = () => input.closest('.db-shortcut-row').classList.remove('recording')
      input.onkeydown = event => {
        if (event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey) return
        event.preventDefault(); event.stopPropagation()
        if (event.isComposing || ['Control', 'Meta', 'Shift', 'Alt'].includes(event.key)) return
        if (event.key === 'Escape') { row.tabIndex = -1; row.focus({ preventScroll: true }); setStatus('已退出录制。'); return }
        feedback.textContent = ''
        const chord = event.key === 'Backspace' && !event.metaKey && !event.ctrlKey && !event.altKey ? '' : normalizeShortcut(event)
        const command = wb.registry.commands.get(input.dataset.key)
        if (chord && !event.metaKey && !event.ctrlKey && !event.altKey && !/^F\d{1,2}$/.test(event.key)) { setStatus('请使用组合键或功能键，避免占用输入与导航键。', true); return }
        if (['Mod+A', 'Mod+C', 'Mod+V', 'Mod+X', 'Mod+Z', 'Mod+Y', 'Mod+Shift+Z'].includes(chord) && !(command.scope === 'grid' && command.shortcut === chord)) { setStatus('此按键用于文本选择、剪贴板或撤销，请使用其他组合键。', true); return }
        try {
          wb.setCommandBinding(command.id, chord); input.value = wb.registry.shortcut(command.id)
          input.closest('.db-shortcut-row').querySelector('[data-reset-key]').disabled = false
          save(); setStatus(`${command.label}：${chord || '已停用快捷键'}，已保存。`)
        } catch (error) { feedback.textContent = error.message; setStatus(error.message, true) }
      }
    })
    root.querySelectorAll('[data-reset-key]').forEach(button => button.onclick = () => {
      const command = wb.registry.commands.get(button.dataset.resetKey)
      try { wb.setCommandBinding(command.id, command.shortcut || ''); delete wb.registry.bindings[command.id]; save(); render(); (root.querySelector(`[data-key="${CSS.escape(command.id)}"]`) || search).focus({ preventScroll: true }); setStatus(`“${command.label}”已恢复默认。`) } catch (error) { setStatus(`无法恢复：${error.message}`, true) }
    })
  }
  search.oninput = render; group.onchange = render; render()
  root.querySelector('[data-reset-keys]').onclick = async () => {
    if (!await rt.ui.requestDialog({ title: '恢复全部默认快捷键', message: '涉及全部 ' + wb.registry.list().length + ' 条命令，清除 ' + Object.keys(wb.registry.bindings).length + ' 项自定义绑定，包含筛选范围外的命令。', confirm: '恢复默认' })) return
    wb.registry.bindings = {}; save(); render(); setStatus('全部快捷键已恢复默认。')
    const title = root.querySelector('.wb-prefs-cardhead h2')
    if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }) }
  }
}

export function updateCommandLabels(wb) {
  wb.root.querySelectorAll('[data-action]').forEach(button => {
    const id = button.dataset.action, command = wb.registry.commands.get(id)
    if (command) button.title = `${command.label}${wb.registry.shortcut(id) ? ` · ${wb.registry.shortcut(id)}` : ''}`
  })
}
