import { showLoading } from '@db/loading.js'
/**
 * tableDesigner.js — 表设计器对话框：新建表 / 增删改字段 / 索引等结构操作预览并交给宿主编译执行。
 */
import { createDialog, escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { DbHost } from './api.js'
import { helpDisclosure } from './helpDisclosure.js'
import { runDatabaseTask } from './operationTask.js'
import { rt } from './runtime.js'

const types = ['integer', 'bigint', 'decimal', 'float', 'varchar', 'text', 'boolean', 'date', 'timestamp', 'json', 'uuid', 'binary']
const operations = { 'create-table': '新建表', 'add-column': '新增字段', 'rename-column': '重命名字段', 'drop-column': '删除字段', 'create-index': '创建索引', 'drop-index': '删除索引' }

/** Structured design requests are compiled by the host; preview text is never executed as input. */
export function mountTableDesigner(root, { sessionKey, table = {}, detail, readOnly, taskContext = {}, isCurrent, onApplied, onClose }) {
  const existing = !!table.table
  const initialColumns = [{ name: '', type: 'integer', nullable: false, primaryKey: true }]
  const initialOperation = existing ? 'add-column' : 'create-table'
  let columns = structuredClone(initialColumns)
  let previewedDesign, previewedPreview, revision = 0, previewSequence = 0, previewing = false, applying = false, dirty = false
  let closed = false
  root.innerHTML = `<div class="db-task-page db-table-design-page"><header class="db-task-head"><div><span class="db-task-eyebrow">${existing ? '表结构变更' : '新对象'}</span><h1>${existing ? `设计 ${esc(table.table)}` : '设计新表'}</h1><p>${existing ? '选择操作并预览 DDL；只在确认后执行。' : '定义字段、约束和主键；预览确认后创建。'}</p></div><div class="db-task-head-actions"><button type="button" class="btn" data-reset>恢复初始</button><button type="button" class="btn" data-close-task>关闭</button></div></header><div class="db-task-card"><div class="form-grid"><label>操作<select data-operation>${Object.entries(operations).filter(([id]) => existing ? id !== 'create-table' : id === 'create-table').map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select></label><label>表名<input data-table value="${esc(table.table || '')}" ${existing ? 'readonly' : ''}></label><label>数据库<input data-database value="${esc(table.database || '')}"></label><label>Schema<input data-schema value="${esc(table.schema || '')}"></label></div><div class="db-design-fields" data-design-fields></div>${helpDisclosure('执行条件', '已有事务必须先提交或回滚，才能执行 DDL。')}<div class="db-task-actions"><button class="btn" data-preview>预览 DDL</button><span class="spacer"></span><button class="btn primary" data-apply disabled>确认执行</button></div><p class="db-task-status" data-status role="status"></p><div class="db-dd-preview" data-preview-output></div></div></div>`
  const value = (name) => root.querySelector(`[data-${name}]`)?.value.trim() || '', status = root.querySelector('[data-status]'), apply = root.querySelector('[data-apply]'), previewButton = root.querySelector('[data-preview]')
  const invalidate = () => {
    revision++; previewedDesign = null; previewedPreview = null; dirty = true
    apply.disabled = true
    root.querySelector('[data-preview-output]').innerHTML = ''
  }
  const renderFields = () => {
    const op = value('operation'), target = root.querySelector('[data-design-fields]'); invalidate()
    if (['create-table', 'add-column'].includes(op)) {
      if (op === 'add-column') columns = columns.slice(0, 1).map((column) => ({ ...column, primaryKey: false }))
      target.innerHTML = `<div class="db-design-fields-head"><h2>字段</h2><span>${columns.length} 个</span></div><div class="wb-design-columns">${columns.map((col, index) => `<div class="wb-design-column" data-column="${index}"><input data-prop="name" value="${esc(col.name)}" aria-label="字段名称" placeholder="字段名称"><select data-prop="type" aria-label="字段类型">${types.map((type) => `<option ${col.type === type ? 'selected' : ''}>${type}</option>`).join('')}</select><input data-prop="length" value="${esc(col.length || '')}" aria-label="长度或精度与小数位" placeholder="长度 / 精度,小数位"><input data-prop="default" value="${esc(col.default || '')}" aria-label="默认值" placeholder="默认值"><label><input data-prop="nullable" type="checkbox" ${col.nullable ? 'checked' : ''}>可空</label>${op === 'create-table' ? `<label><input data-prop="primaryKey" type="checkbox" ${col.primaryKey ? 'checked' : ''}>主键</label><button class="btn icon" data-remove="${index}" aria-label="移除字段">×</button>` : ''}</div>`).join('')}</div>${op === 'create-table' ? '<button class="btn" data-add>添加字段</button>' : ''}`
      target.querySelectorAll('[data-prop]').forEach((input) => input.oninput = () => { const col = columns[Number(input.closest('[data-column]').dataset.column)]; col[input.dataset.prop] = input.type === 'checkbox' ? input.checked : input.value })
      target.querySelector('[data-add]')?.addEventListener('click', () => {
        columns.push({ name: '', type: 'varchar', length: 255, nullable: true })
        renderFields()
        const fields = target.querySelectorAll('[data-column]')
        fields[fields.length - 1]?.querySelector('[data-prop="name"]')?.focus()
      })
      target.querySelectorAll('[data-remove]').forEach((button) => button.onclick = () => { columns.splice(Number(button.dataset.remove), 1); renderFields() })
    } else if (['rename-column', 'drop-column'].includes(op)) target.innerHTML = `<label class="wb-field">字段<select data-existing-column>${(detail?.columns || []).map((col) => `<option>${esc(col.name)}</option>`).join('')}</select></label>${op === 'rename-column' ? '<label class="wb-field">新名称<input data-new-name></label>' : '<p class="wb-form-error">删除字段会删除该字段的数据。</p>'}`
    else if (op === 'create-index') target.innerHTML = '<div class="form-grid"><label>索引名称<input data-index-name></label><label>字段（逗号分隔）<input data-index-columns></label><label><input type="checkbox" data-unique>唯一索引</label></div>'
    else target.innerHTML = `<label class="wb-field">索引<select data-index-name>${(detail?.indexes || []).map((index) => `<option>${esc(index.name)}</option>`).join('')}</select></label>`
  }
  const readColumn = (col) => {
    if (!col.name.trim()) throw new Error('请填写所有字段名称')
    const output = { name: col.name.trim(), type: col.type, nullable: !!col.nullable && !col.primaryKey }
    if (col.length) {
      if (col.type === 'decimal') {
        const [precision, scale] = String(col.length).split(',').map((value) => value.trim())
        if (!/^\d+$/.test(precision || '') || !/^\d+$/.test(scale || '0')) throw new Error('小数类型请填写“精度,小数位”，例如 12,2')
        output.precision = Number(precision); output.scale = Number(scale || 0)
      } else {
        if (!/^\d+$/.test(String(col.length).trim())) throw new Error('字段长度必须是正整数')
        output.length = Number(col.length)
      }
    }
    if (col.default?.trim()) { const raw = col.default.trim(); output.default = /^(CURRENT_TIMESTAMP|CURRENT_DATE|CURRENT_TIME)$/i.test(raw) ? { kind: 'expression', value: raw.toUpperCase() } : { kind: 'literal', value: /^null$/i.test(raw) ? null : /^(true|false)$/i.test(raw) ? raw.toLowerCase() === 'true' : /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw } }
    return output
  }
  const read = () => {
    const operation = value('operation'), ref = { table: value('table'), database: value('database') || undefined, schema: value('schema') || undefined }
    if (!ref.table) throw new Error('请填写表名')
    const design = { operation, table: ref }
    const tableColumns = (detail?.columns || []).map((column) => column.name).filter(Boolean)
    if (operation === 'create-table') {
      if (!columns.length) throw new Error('至少需要一个字段')
      design.columns = columns.map(readColumn)
      const names = design.columns.map((column) => column.name)
      if (new Set(names).size !== names.length) throw new Error('字段名不能重复')
      design.primaryKey = columns.filter((col) => col.primaryKey).map((col) => col.name.trim())
    } else if (operation === 'add-column') {
      design.column = readColumn(columns[0])
      if (tableColumns.includes(design.column.name)) throw new Error(`目标表已存在字段 ${design.column.name}`)
    } else if (operation === 'rename-column') {
      design.column = value('existing-column'); design.newName = value('new-name').trim()
      if (!design.column) throw new Error('请选择要重命名的字段')
      if (!design.newName) throw new Error('请填写新的字段名称')
      if (tableColumns.includes(design.newName)) throw new Error(`目标表已存在字段 ${design.newName}`)
    }
    else if (operation === 'drop-column') design.column = value('existing-column')
    else {
      design.name = value('index-name')
      if (!design.name) throw new Error(operation === 'create-index' ? '请填写索引名称' : '请选择要删除的索引')
      if (operation === 'create-index') {
        design.columns = value('index-columns').split(',').map((name) => name.trim()).filter(Boolean)
        if (!design.columns.length) throw new Error('索引至少需要包含一个字段')
        if (new Set(design.columns).size !== design.columns.length) throw new Error('索引字段不能重复')
        const missing = design.columns.filter((name) => !tableColumns.includes(name))
        if (missing.length) throw new Error(`索引字段不存在：${missing.join('、')}`)
        design.unique = root.querySelector('[data-unique]').checked
      }
    }
    return design
  }
  root.addEventListener('input', invalidate)
  root.querySelector('[data-operation]').onchange = renderFields
  root.querySelector('[data-reset]').onclick = () => {
    root.querySelector('[data-operation]').value = initialOperation
    root.querySelector('[data-table]').value = table.table || ''
    root.querySelector('[data-database]').value = table.database || ''
    root.querySelector('[data-schema]').value = table.schema || ''
    columns = structuredClone(initialColumns)
    renderFields()
    dirty = false
    status.textContent = '已恢复进入页面时的设计'
    apply.disabled = true
  }
  root.querySelector('[data-close-task]').onclick = () => close()
  previewButton.onclick = async () => {
    if (previewing || applying || closed) return
    const ticket = revision, attempt = ++previewSequence
    previewing = true
    previewedDesign = null; previewedPreview = null; apply.disabled = true
    root.querySelector('[data-preview-output]').innerHTML = ''
    previewButton.disabled = true
    showLoading(status, '正在生成 DDL…')
    try {
      if (isCurrent?.() === false) throw new Error('来源连接已断开，请重新打开表设计')
      const design = read()
      const preview = await DbHost.workbench('table.design.preview', { sessionKey, design })
      if (closed) return
      if (isCurrent?.() === false) { status.textContent = '来源连接已断开，请重新打开表设计'; return }
      if (attempt !== previewSequence || ticket !== revision) { status.textContent = '设计已变化，请重新预览'; return }
      if (!preview.previewToken) throw new Error('后端未返回表设计预览凭证，请更新插件后重试')
      previewedDesign = design; previewedPreview = preview
      root.querySelector('[data-preview-output]').innerHTML = `<p class="${preview.destructive ? 'wb-form-error' : 'db-task-note'}">${esc((preview.warnings || []).join(' '))}</p><textarea class="wb-sql-preview" readonly aria-label="DDL 预览">${esc(preview.sql)}</textarea>`
      status.textContent = readOnly ? '当前控制台只读，可查看 DDL，不能执行。' : '请核对 DDL 后确认执行。'
      apply.disabled = !!readOnly
    } catch (error) {
      if (!closed && attempt === previewSequence && ticket === revision) {
        status.textContent = error.message
        previewedDesign = null; previewedPreview = null; apply.disabled = true
      }
    } finally {
      if (attempt === previewSequence) previewing = false
      if (!closed) previewButton.disabled = false
    }
  }
  const applyDesign = async (design, preview, ticket) => {
    if (!previewedDesign || previewedDesign !== design || previewedPreview !== preview || ticket !== revision || readOnly || applying || closed) {
      if (!closed) status.textContent = '设计已变化或预览已失效，请重新预览后再执行。'
      return
    }
    applying = true; root.querySelectorAll('input,select,button').forEach(element => { element.disabled = true }); showLoading(status, '正在执行表设计…')
    try {
      if (isCurrent?.() === false) throw new Error('来源连接已断开，请重新打开表设计')
      await runDatabaseTask({ ...taskContext, kind: 'tableDesign', sessionKey }, () => DbHost.workbench('table.design.apply', { sessionKey, design, previewToken: preview.previewToken, confirmed: true }))
      previewedDesign = null; previewedPreview = null; dirty = false; revision++; previewSequence++
      if (!closed) status.textContent = '表设计已应用'
      try { await onApplied?.() }
      catch (refreshError) {
        if (!closed) status.textContent = `表设计已应用，但后续页面刷新失败：${refreshError?.message || String(refreshError)}`
      }
    } catch (error) {
      if (!closed) {
        status.textContent = `${error.message}。请重新预览后再执行。`
        revision++; previewSequence++; previewedDesign = null; previewedPreview = null
        root.querySelector('[data-preview-output]').innerHTML = ''
        dirty = true
      }
    }
    finally {
      applying = false
      if (!closed) {
        root.querySelectorAll('input,select,button').forEach(element => { element.disabled = false })
        apply.disabled = !previewedDesign || !!readOnly
        root.querySelector('[data-close-task]')?.focus()
      }
    }
  }
  const confirmDesign = () => {
    if (!previewedDesign || !previewedPreview || readOnly) return
    const design = previewedDesign, preview = previewedPreview, ticket = revision, label = operations[design.operation] || design.operation
    const modal = createDialog({
      title: '确认执行表设计',
      className: 'db-design-confirm',
      content: `<p><strong>${esc(label)}</strong> · ${esc([design.table.database || design.table.schema, design.table.table].filter(Boolean).join('.'))}</p><p class="${preview.destructive ? 'wb-form-error' : 'db-task-note'}">${esc((preview.warnings || []).join(' '))}</p><textarea class="wb-sql-preview" readonly aria-label="待执行 DDL">${esc(preview.sql)}</textarea><label class="db-design-confirm-check"><input type="checkbox" data-confirm-design> 我已核对目标对象、DDL 和影响范围</label><div class="form-actions"><button type="button" class="btn" data-cancel>取消</button><span class="spacer"></span><button type="button" class="btn ${preview.destructive ? 'danger' : 'primary'}" data-confirm disabled>执行表设计</button></div>`
    })
    const checkbox = modal.body.querySelector('[data-confirm-design]'), confirm = modal.body.querySelector('[data-confirm]')
    checkbox.onchange = () => { confirm.disabled = !checkbox.checked }
    modal.body.querySelector('[data-cancel]').onclick = modal.close
    confirm.onclick = () => {
      if (ticket !== revision || previewedDesign !== design || previewedPreview !== preview) {
        modal.close()
        status.textContent = '设计已变化，请重新预览后再执行'
        return
      }
      modal.close()
      void applyDesign(design, preview, ticket)
    }
    modal.body.querySelector('[data-cancel]').focus()
  }
  apply.onclick = confirmDesign
  renderFields()
  dirty = false
  const beforeClose = async () => {
    if (closed) return
    if (applying) { showLoading(status, '正在执行表设计，请等待完成'); return false }
    if (dirty) {
      const discard = await rt.ui.requestDialog({
        title: '放弃表设计草稿？',
        message: '当前有未经预览或尚未执行的修改，关闭后不会保留。',
        confirm: '放弃草稿'
      })
      if (!discard) return false
    }
    return true
  }
  const close = async () => {
    if (closed) return
    if (await beforeClose() === false) return
    dirty = false
    closed = true
    onClose?.()
    return true
  }
  return { close, beforeClose, dispose: () => { closed = true }, root }
}
