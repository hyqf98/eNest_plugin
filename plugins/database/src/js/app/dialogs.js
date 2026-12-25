/**
 * dialogs.js — 对话框：通用请求/确认框、批量提交确认、SQL 预览、导出结果（范围/列/格式）、导入向导、服务器筛选。
 * 跨文件的 UI 回调经 rt.ui 注入（由 app/wire.js 汇合）。
 */

import { rt } from '@db/runtime.js'
import { state, createEditorTab } from '@db/store.js'
import { api } from '@db/api.js'
import { createDialog } from '@enest/plugin-kit/workbench'
import { exportResult, copyResult, createImportWizard } from '@db/importExport.js'
import { currentSession, openCurrentQuery, operationContext, contextValid, currentResultState } from '@db/services/context.js'
import { fetchTablePage } from '@db/services/results.js'
import { FILTER_OPERATORS } from '@db/constants.js'
import { requestDialogMarkup, groupDialogMarkup, batchChangesMarkup, exportDialogMarkup, serverFiltersMarkup, serverFilterRowsMarkup } from '@db/app/templates/dialogs.js'
import { pickIconDataUrl } from '@db/iconUpload.js'
import { openAdaptivePanel } from '@db/sideSheet.js'

export function requestDialog({ title, message = '', value, preview, confirm = '确认' }) {
  return new Promise((resolve) => {
    let resolved = false
    const done = (result) => { if (!resolved) { resolved = true; resolve(result) } }
    const modal = createDialog({ title, content: requestDialogMarkup({ title, message, value, preview, confirm }), onClose: () => done(null) })
    const accept = () => { done(value !== undefined ? modal.body.querySelector('[data-value]').value : true); modal.close() }
    modal.body.querySelector('[data-confirm]').onclick = accept
    modal.body.querySelector('[data-cancel]').onclick = modal.close
    modal.body.querySelector('[data-value]')?.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); accept() } })
    const input = modal.body.querySelector('[data-value]')
    const initial = input || modal.body.querySelector('[data-cancel]')
    initial?.focus(); input?.select()
  })
}

/** 新建分组：名称 + 可选上传图标，返回 { name, icon } 或 null */
export function requestGroupDialog({ title = '新建连接分组', message = '', value = '', icon = '', confirm = '创建分组' } = {}) {
  return new Promise((resolve) => {
    let pickedIcon = icon || ''
    let result = null
    // 嵌套在连接表单时，待共享对话框恢复父窗口焦点后再选中新分组。
    const modal = createDialog({
      title, className: 'db-connection-group-dialog',
      content: groupDialogMarkup({ title, message, value, icon: pickedIcon, confirm }),
      onClose: () => resolve(result),
    })
    const preview = modal.body.querySelector('[data-group-icon-preview]')
    const paint = () => {
      const safe = /^data:image\/(png|jpeg|webp|gif);base64,/.test(pickedIcon)
      preview.innerHTML = safe ? `<img class="nav-icon nav-icon-custom" src="${pickedIcon.replace(/"/g, '&quot;')}" alt="">` : ''
    }
    paint()
    modal.body.querySelector('[data-pick-group-icon]').onclick = async () => {
      const data = await pickIconDataUrl()
      if (!data) return
      pickedIcon = data
      paint()
    }
    modal.body.querySelector('[data-clear-group-icon]').onclick = () => { pickedIcon = ''; paint() }
    const input = modal.body.querySelector('[data-value]')
    input.maxLength = 40
    input.addEventListener('input', () => input.setCustomValidity(''))
    const accept = () => {
      const name = input.value.trim()
      const duplicate = state.connectionGroups.some(group => group.name.toLocaleLowerCase() === name.toLocaleLowerCase())
      if (!name || duplicate) {
        input.setCustomValidity(name ? '分组已存在，请换一个名称' : '请填写分组名称')
        input.reportValidity()
        return
      }
      result = { name, icon: pickedIcon || undefined }
      modal.close()
    }
    modal.body.querySelector('[data-confirm]').onclick = accept
    modal.body.querySelector('[data-cancel]').onclick = modal.close
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); accept() }
    })
    input.focus()
  })
}

export function confirmBatchChanges(context, changes, preview) {
  const counts = { insert: 0, update: 0, delete: 0 }
  changes.forEach(change => counts[change.type]++)
  const active = !!context.session?.transactionActive
  const transactional = state.runtime.dialects.find(driver => driver.id === context.connection.driver)?.capabilities?.transaction?.state === 'available'
  const message = active ? '本次变更写入当前控制台的事务。全部成功后仍需提交事务；失败时回滚本批次，保留事务中此前的操作。' : transactional ? '本批次使用一个事务提交。任一行失败则回滚整批，表格保留修改供检查和重试。' : '此驱动未报告事务能力。按顺序提交，遇到错误停止；已经成功的操作可能无法回滚。'
  return new Promise(resolve => {
    let settled = false
    const done = value => { if (!settled) { settled = true; resolve(value) } }
    const modal = createDialog({ title: active ? '写入当前事务' : '批量提交数据变更', className: 'db-batch-dialog', content: batchChangesMarkup({ context, counts, message, preview, active, transactional }), onClose: () => done(false) })
    modal.body.querySelector('[data-confirm]').onclick = () => { done(true); modal.close() }
    modal.body.querySelector('[data-cancel]').onclick = () => modal.close()
    modal.body.querySelector('[data-cancel]')?.focus()
  })
}

export function showSqlPreview(kind) {
  const preview = rt.grid.sqlPreview()
  if (kind === 'editor') {
    const s = currentSession()
    if (createEditorTab(s, `changes-${Date.now().toString(36)}.sql`, preview)) {
      openCurrentQuery(); rt.ui.renderAll()
      return
    }
  }
  void requestDialog({ title: 'SQL 预览', preview, confirm: '关闭' })
}

export function openExportMenu(initialScope = 'all') {
  rt.grid.captureState()
  const context = operationContext(), tableRef = rt.grid.tableRef && { ...rt.grid.tableRef }
  const scopes = Object.fromEntries(['all', 'page', 'selected'].map(scope => [scope, structuredClone(rt.grid.getExportData(scope))]))
  const hasPending = rt.grid.hasPendingChanges(), remote = !!context.resultTab?.browse
  const columns = scopes.all.cols
  if (!columns.length) return rt.ui.showLocalToast('没有可导出的结果', 'info')
  const chosen = new Set(columns.map((_name, index) => index))
  const groups = [
    { title: '导出为文件', formats: [['csv', 'CSV 文件'], ['tsv-file', 'TSV 文件'], ['json', 'JSON 文件'], ['sql', 'SQL INSERT 文件'], ['md', 'Markdown 文件']] },
    { title: '复制到剪贴板', formats: [['tsv-copy', '复制 TSV（Excel）'], ['json-copy', '复制 JSON'], ['sql-copy', '复制 SQL'], ['md-copy', '复制 Markdown']] }
  ]
  const modal = openAdaptivePanel({ title: '导出结果', className: 'wb-export-dialog', content: exportDialogMarkup({ remote, scopes, tableRef, hasPending, columns, exportBom: state.ui.exportBom, groups }) })
  const root = modal.body, select = root.querySelector('[data-export-scope]')
  select.value = initialScope in scopes ? initialScope : 'all'
  const update = () => {
    root.querySelector('[data-export-summary]').textContent = `${scopes[select.value].rows.length} 行 · ${chosen.size} 列${remote ? ' · 不会读取服务器其他页' : ''}`
    root.querySelector('[data-column-count]').textContent = `${chosen.size} / ${columns.length}`
    root.querySelectorAll('[data-f]').forEach(button => { button.disabled = !chosen.size || !scopes[select.value].rows.length })
  }
  select.onchange = update
  root.querySelectorAll('[data-export-column]').forEach(input => input.onchange = () => { if (input.checked) chosen.add(Number(input.dataset.exportColumn)); else chosen.delete(Number(input.dataset.exportColumn)); update() })
  root.querySelectorAll('[data-columns]').forEach(button => button.onclick = () => { const all = button.dataset.columns === 'all'; chosen.clear(); root.querySelectorAll('[data-export-column]').forEach(input => { input.checked = all; if (all) chosen.add(Number(input.dataset.exportColumn)) }); update() })
  root.querySelectorAll('[data-f]').forEach(button => button.onclick = async () => {
    const indices = [...chosen].sort((a, b) => a - b), source = scopes[select.value]
    const cols = indices.map(index => source.cols[index]), rows = source.rows.map(row => indices.map(index => row[index]))
    const raw = button.dataset.f, format = raw.replace(/-(copy|file)$/, '')
    const options = { ...state.ui, filename: root.querySelector('[data-export-name]').value, driver: context.connection?.driver || 'sql', delimiter: root.querySelector('[data-export-delimiter]').value === 'tab' ? '\t' : root.querySelector('[data-export-delimiter]').value, exportBom: root.querySelector('[data-export-bom]').checked, headers: root.querySelector('[data-export-headers]').checked, transaction: root.querySelector('[data-export-transaction]').checked }
    button.disabled = true
    try {
      if (raw.endsWith('-copy')) { await copyResult(format, cols, rows, tableRef, options); modal.close() }
      else { const result = await exportResult(format, cols, rows, tableRef, options, { file: true }); if (result?.ok !== false && !result?.canceled) modal.close(); else if (result?.error) root.querySelector('[data-export-error]').textContent = result.error?.message || String(result.error) }
    } catch (error) { root.querySelector('[data-export-error]').textContent = error.message }
    finally { update() }
  })
  update()
}

export function openImportWizard() {
  const context = operationContext()
  if (context.connection?.readOnly || context.surface === 'quick' || context.session?.origin === 'quick') { rt.ui.showLocalToast('此控制台只读，不能导入', 'warn'); return }
  if (rt.workbench?.mode === 'shell' && rt.workbench.openImportTask) return rt.workbench.openImportTask(context)
  const tableRef = rt.grid?.tableRef || currentResultState()?.tableRefOverride || null
  const defaultTable = tableRef
    ? [tableRef.schema, tableRef.table].filter(Boolean).join('.')
    : ''
  return createImportWizard(rt.dom.modalRoot, {
    sessionKey: context.sessionKey,
    consoleId: context.session?.id, editorId: context.editor?.id, tabId: context.tabId,
    isCurrent: () => contextValid(context),
    hostReady: !!api?.db,
    tableRef,
    defaultTable
  })
}

export function openServerFilters(tab) {
  let rows = structuredClone(tab.browse.request.filters || [])
  const names = tab.result.columns.map((col) => col.name)
  const operators = FILTER_OPERATORS
  const resultOpen = () => [...state.results.values()].some((result) => result.tabs?.includes(tab))
  const modal = openAdaptivePanel({ title: '服务器筛选', className: 'wb-filter-sheet', content: serverFiltersMarkup() })
  const render = () => {
    modal.body.querySelector('[data-filters]').innerHTML = serverFilterRowsMarkup(rows, names, operators)
    modal.body.querySelectorAll('[data-prop]').forEach((input) => input.oninput = () => { let value = input.value; if (input.dataset.prop === 'value') { try { value = JSON.parse(value) } catch { /* text value */ } } rows[input.closest('[data-filter-index]').dataset.filterIndex][input.dataset.prop] = value })
    modal.body.querySelectorAll('[data-remove-filter]').forEach((button) => button.onclick = () => { rows.splice(Number(button.dataset.removeFilter), 1); render() })
  }
  modal.body.querySelector('[data-add-filter]').onclick = () => { rows.push({ column: names[0], operator: 'eq', value: '' }); render() }
  modal.body.querySelector('[data-apply-filter]').onclick = async () => {
    if (!resultOpen()) { modal.body.querySelector('[data-error]').textContent = '来源结果已关闭，请从当前结果重新打开筛选'; return }
    const invalid = rows.find((row) => row.operator === 'in' && !Array.isArray(row.value))
    if (invalid) { modal.body.querySelector('[data-error]').textContent = '属于列表的值需要填写 JSON 数组，例如 [1,2,3]'; return }
    const applied = await fetchTablePage(tab, { filters: rows, offset: 0 })
    if (!resultOpen()) { modal.close(); return }
    if (applied) modal.close()
  }
  render()
}
