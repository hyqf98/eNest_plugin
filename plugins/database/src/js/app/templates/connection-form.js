/** Connection dialog markup only; handlers, validation and host capabilities stay in app/connection-form.js. */
import { CONNECTION_ENV_OPTIONS } from '@db/constants.js'
import { helpDisclosure } from '@db/helpDisclosure.js'
import { esc } from './html.js'

export function connectionFormMarkup(c, dialects, locked) {
  const value = (key) => esc(c.options?.[key] ?? c[key] ?? '')
  return `
    <div class="form-grid">
      <label>名称<input data-k="name" value="${value('name')}"></label>
      <label>环境<select data-k="env">${Object.entries(CONNECTION_ENV_OPTIONS).map(([id, label]) => `<option value="${id}" ${c.env === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      <div class="form-driver" data-el="driver-field"><label>数据库类型<select data-k="driver" ${locked ? 'disabled' : ''}>${dialects.map((d) => `<option value="${esc(d.id)}" ${c.driver === d.id ? 'selected' : ''}>${esc(d.label || d.id)}</option>`).join('')}</select></label>${!locked ? '<button type="button" class="btn" data-act="driver-market">驱动市场</button>' : ''}</div>
      <label data-f="net">数据库 / Keyspace<input data-k="database" value="${value('database')}"></label>
      <p class="span2 form-driver-help muted" data-description hidden></p>
      <label data-f="net">主机<input data-k="host" value="${value('host')}"></label>
      <label data-f="net">端口<input data-k="port" type="number" min="1" max="65535" value="${value('port')}"></label>
      <label data-f="net">用户名<input data-k="username" value="${value('username')}" autocomplete="off"></label>
      <label data-f="net">密码 / Token<input data-k="secret" type="password" autocomplete="new-password"${c.secretRef ? ' placeholder="已保存，留空保留"' : ''}></label>
      <div class="span2 row form-file" data-f="file"><label>数据库文件<input data-k="fileLabel" readonly value="${esc(c.fileLabel || c.filePath || c.sqlitePath || '')}"></label><button type="button" class="btn" data-act="pick-sqlite">选择文件</button><button type="button" class="btn" data-act="create-sqlite">新建文件</button></div>
      <div class="span2 form-grid" data-el="driver-fields"></div>
      <div class="form-check-row span2"><label><input data-k="readOnly" type="checkbox" ${c.readOnly ? 'checked' : ''}> 只读</label><label><input data-k="favorite" type="checkbox" ${c.favorite ? 'checked' : ''}> 收藏</label></div>
      <details class="span2"><summary>高级选项与备注</summary><div class="form-advanced-content"><label>备注<input data-k="note" value="${value('note')}"></label><div data-el="kv"></div><button type="button" class="btn" data-act="kv-add">添加选项</button>${helpDisclosure('选项填写说明', '值支持文本、数字、布尔值与 JSON。密码和 Token 请填写在凭据字段，不要写入高级选项。')}</div></details>
    </div><footer class="form-actions wb-connection-footer"><p class="hint" data-el="form-hint" role="status"></p><button type="button" class="btn" data-act="test">测试连接</button>${c.secretRef ? '<button type="button" class="btn" data-act="clear-secret">清除密码</button>' : ''}<div class="wb-connection-submit"><button type="button" class="btn" data-act="close">取消</button><button type="button" class="btn primary" data-act="save">保存</button></div></footer>`
}

export function connectionOptionsMarkup(rows) {
  return rows.map((row, i) => `<div class="kv-row"><input data-index="${i}" data-part="key" value="${esc(row.key)}" placeholder="选项名"><input data-index="${i}" data-part="value" value="${esc(row.value)}" placeholder="值"><button class="btn" data-remove="${i}" aria-label="删除选项">×</button></div>`).join('')
}

export function connectionDriverFieldMarkup(field, initial) {
  const key = esc(field.key), label = esc(field.label)
  return field.type === 'checkbox' ? `<label class="form-option-check"><input type="checkbox" data-driver-option="${key}" ${initial === true ? 'checked' : ''}> ${label}</label>` : `<label>${label}<input type="${field.type === 'number' ? 'number' : 'text'}" data-driver-option="${key}" value="${esc(initial ?? '')}" placeholder="${esc(field.placeholder || '')}"></label>`
}
