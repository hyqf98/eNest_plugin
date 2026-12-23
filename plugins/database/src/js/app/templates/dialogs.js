/** Dialog content without event handlers, mutable application state or host calls. */
import { helpDisclosure } from '@db/helpDisclosure.js'
import { esc } from './html.js'

export function requestDialogMarkup({ title, message, value, preview, confirm }) {
  const danger = /危险|生产环境|删除/.test(title) || /删除|执行/.test(confirm)
  return `<p>${esc(message)}</p>${value !== undefined ? `<input class="wb-search" data-value value="${esc(value)}" aria-label="${esc(title)}">` : ''}${preview !== undefined ? `<textarea class="wb-sql-preview" readonly aria-label="SQL 预览">${esc(preview)}</textarea>` : ''}<div class="form-actions"><button class="btn" data-cancel>取消</button><button class="btn ${danger ? 'danger' : 'primary'}" data-confirm>${esc(confirm)}</button></div>`
}

export function batchChangesMarkup({ context, counts, message, preview, active, transactional }) {
  return `<p>${esc(context.connection.name)} · ${esc(context.session.database || '默认数据库')}</p><div class="db-batch-summary"><span>修改 ${counts.update}</span><span>新增 ${counts.insert}</span><span>删除 ${counts.delete}</span></div><p class="db-batch-note">${message}</p><textarea class="wb-sql-preview" readonly aria-label="SQL 预览">${esc(preview)}</textarea><div class="form-actions"><button class="btn" data-cancel>取消</button><span class="spacer"></span><button class="btn primary" data-confirm>${active ? '写入事务' : transactional ? '事务提交' : '提交变更'}</button></div>`
}

export function exportDialogMarkup({ remote, scopes, tableRef, hasPending, columns, exportBom, groups }) {
  return `
    <div class="db-export-options"><label>数据范围<select data-export-scope><option value="all">${remote ? '服务器当前页（含筛选）' : '已加载的筛选结果'}</option><option value="page">表格当前显示页</option><option value="selected" ${scopes.selected.rows.length ? '' : 'disabled'}>选中的 ${scopes.selected.rows.length} 行</option></select></label>
    <label>文件名称<input data-export-name value="${esc(tableRef?.table || 'result')}" aria-label="导出文件名称"></label></div>
    <p class="muted" data-export-summary role="status"></p>
    ${hasPending ? '<p class="db-export-note">包含当前本地修改，不会因此写入数据库；已标记删除的行不导出。</p>' : ''}
    <details class="db-export-columns"><summary>导出字段 <span data-column-count></span></summary><div class="db-export-column-actions"><button class="btn" data-columns="all">全选</button><button class="btn" data-columns="none">清空</button></div><div class="db-export-column-list">${columns.map((name, i) => `<label><input type="checkbox" data-export-column="${i}" checked><span title="${esc(name)}">${esc(name)}</span></label>`).join('')}</div></details>
    <details><summary>CSV / SQL 选项</summary><div class="db-export-options"><label>CSV 分隔符<select data-export-delimiter><option value=",">逗号</option><option value=";">分号</option><option value="tab">制表符</option></select></label><label class="check"><input type="checkbox" data-export-bom ${exportBom !== false ? 'checked' : ''}>CSV 使用 UTF-8 BOM</label><label class="check"><input type="checkbox" data-export-headers checked>CSV / TSV 包含字段名</label><label class="check"><input type="checkbox" data-export-transaction checked>SQL 文件包含事务语句</label></div></details>
    <div class="export-menu">${groups.map(group => `<div class="field-group-title">${group.title}</div>${group.formats.map(([format, label]) => `<button type="button" class="btn block" data-f="${format}">${label}</button>`).join('')}`).join('')}</div><p data-export-error role="alert"></p>`
}

export function serverFiltersMarkup() {
  return `<div data-filters></div>${helpDisclosure('筛选规则', '所有条件须同时满足。值可输入 JSON 数字、布尔值、null 或数组，其余按文本处理。')}<div class="form-actions"><button class="btn" data-add-filter>添加条件</button><span class="spacer"></span><button class="btn primary" data-apply-filter>应用筛选</button></div><p data-error role="status"></p>`
}

export function serverFilterRowsMarkup(rows, names, operators) {
  return rows.map((row, i) => `<div class="wb-filter-row" data-filter-index="${i}"><select data-prop="column" aria-label="筛选字段">${names.map((name) => `<option ${name === row.column ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select><select data-prop="operator" aria-label="条件">${Object.entries(operators).map(([id, label]) => `<option value="${id}" ${id === row.operator ? 'selected' : ''}>${label}</option>`).join('')}</select><input data-prop="value" aria-label="筛选值" value="${esc(typeof row.value === 'string' ? row.value : JSON.stringify(row.value ?? ''))}"><button class="btn" data-remove-filter="${i}" aria-label="删除条件">×</button></div>`).join('')
}

export function groupDialogMarkup({ title, message, value, icon, confirm }) {
  return `<p>${esc(message)}</p><div class="group-form">
    <div class="form-icon-row"><span class="form-color-label">图标</span><span class="form-icon-preview" data-group-icon-preview>${icon ? `<img class="nav-icon nav-icon-custom" src="${esc(icon)}" alt="">` : ''}</span><button type="button" class="btn" data-pick-group-icon>上传图标</button><button type="button" class="btn" data-clear-group-icon>清除</button></div>
    <label>分组名称<input class="wb-search" data-value value="${esc(value)}" aria-label="${esc(title)}"></label>
  </div><div class="form-actions"><button class="btn" data-cancel>取消</button><button class="btn primary" data-confirm>${esc(confirm)}</button></div>`
}
