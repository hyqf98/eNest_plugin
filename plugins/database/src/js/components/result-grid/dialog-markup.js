/** Local-edit dialog markup. Validation, buffer writes and focus restoration stay in editing.js. */
import { helpDisclosure } from '../../helpDisclosure.js'

/** labels are pre-escaped by the caller using the existing batch-editor escape policy. */
export function batchEditorMarkup(labels, column) {
  return `<div class="form-grid"><label>字段<select data-batch-column>${labels.map((label, index) => `<option value="${index}" ${index === column ? 'selected' : ''}>${label}</option>`).join('')}</select></label><label>操作<select data-batch-mode><option value="value">设为指定值</option><option value="null">设为 NULL</option></select></label><label class="span2">值<input data-batch-value autocomplete="off"></label></div><p data-batch-error role="status"></p><div class="form-actions"><button class="btn" data-batch-cancel>取消</button><button class="btn primary" data-batch-apply>应用到本地</button></div>`
}

export function pasteDialogMarkup() {
  return `<textarea class="wb-sql-preview" data-grid-paste aria-label="待粘贴表格内容" placeholder="Excel 或 TSV" rows="8"></textarea>${helpDisclosure('粘贴范围与空值', '从当前单元格开始，仅修改当前页已有行列。NULL 按文本保留；设为空值请使用批量编辑。')}<p data-batch-error role="status"></p><div class="form-actions"><button class="btn" data-paste-cancel>取消</button><button class="btn primary" data-paste-apply>应用到本地</button></div>`
}
