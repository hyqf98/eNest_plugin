/** 连接配置的弹窗与内嵌页面共用标记，事件与宿主调用由上层处理。 */
import { helpDisclosure } from '@db/helpDisclosure.js'
import { esc } from './html.js'
import { connectionIcon, svgIcon } from '../../icons.js'

export function connectionFormMarkup(c, dialects, locked, { embedded = false, groups = [] } = {}) {
  const value = key => esc(c[key] ?? c.options?.[key] ?? '')
  const groupOptions = groups.map(group => `<option value="${esc(group.id)}" ${c.groupId === group.id ? 'selected' : ''}>${esc(group.name)}</option>`).join('')
  const drivers = dialects.map(driver => `<option value="${esc(driver.id)}" ${c.driver === driver.id ? 'selected' : ''}>${esc(driver.label || driver.id)}</option>`).join('')
  return `
    <div class="db-task-page db-connection-page">
      ${embedded ? '<header class="connection-heading"><h1>' + esc(c.name || '新建连接') + '</h1></header>' : ''}
      <div class="db-connection-form">
        <div class="form-grid">
          <div class="connection-with-action">
            <label>连接名称<input placeholder="例如：订单库" data-k="name" autocomplete="off" value="${value('name')}" aria-required="true"></label>
            <button type="button" class="btn" data-act="suggest-name" title="使用数据库名、主机名或文件名" hidden>自动命名</button>
          </div>
          <div class="connection-with-action">
            <label>分组<select data-k="groupId" aria-label="分组"><option value="">未分组</option>${groupOptions}</select></label>
            <button type="button" class="btn connection-add-group" data-act="new-group" aria-haspopup="dialog" aria-label="新建分组" title="新建分组">${svgIcon('plus', { size: 16, strokeWidth: 1.7 })}</button>
          </div>
          <div class="connection-with-action" data-el="driver-field">
            <label>数据库类型<select data-k="driver" aria-label="数据库类型" ${locked ? 'disabled' : ''}>${drivers}</select></label>
            ${!locked ? '<button type="button" class="btn" data-act="driver-market">驱动市场</button>' : ''}
          </div>
          <label data-f="net">数据库<input data-k="database" value="${value('database')}" placeholder="默认数据库"></label>
          <p class="span2 form-driver-help muted" data-description hidden></p>
          <div class="span2 connection-target" data-f="net"><span data-el="driver-symbol"></span><strong data-el="driver-name"></strong><span data-el="driver-port"></span></div>
          <div class="span2 connection-address" data-f="net">
            <label>主机<input data-k="host" value="${value('host')}" placeholder="主机名，也可粘贴 主机:端口" spellcheck="false"></label>
            <label>端口<input data-k="port" type="number" min="1" max="65535" value="${value('port')}"></label>
          </div>
          <label data-f="net">用户名<input data-k="username" value="${value('username')}" autocomplete="off" spellcheck="false"></label>
          <div class="connection-with-action" data-f="net">
            <label>密码或令牌<input data-k="secret" type="password" autocomplete="new-password"${c.secretRef ? ' placeholder="留空保留已保存的密码"' : ''}></label>
            ${c.secretRef ? '<button type="button" class="btn" data-act="clear-secret" aria-label="清除已保存的密码" title="清除已保存的密码">清除</button>' : ''}
          </div>
          <div class="span2 connection-with-action form-file" data-f="file">
            <label>数据库文件<input data-k="fileLabel" readonly value="${esc(c.fileLabel || c.filePath || c.sqlitePath || '')}"></label>
            <button type="button" class="btn" data-act="pick-sqlite">选择文件</button>
            <button type="button" class="btn" data-act="create-sqlite">新建文件</button>
          </div>
          <div class="span2 form-grid" data-el="driver-fields"></div>
          <div class="form-check-row span2">
            <label><input data-k="readOnly" type="checkbox" ${(c.readOnly ?? c.options?.readOnly) ? 'checked' : ''}>只读</label>
            <label><input data-k="favorite" type="checkbox" ${c.favorite ? 'checked' : ''}>收藏</label>
            <div data-el="driver-checks"></div>
          </div>
          <details class="span2 connection-advanced">
            <summary>高级选项与备注</summary>
            <div class="form-advanced-content">
              <label>备注<input data-k="note" value="${value('note')}"></label>
              <div class="form-icon-row">
                <span class="form-color-label">图标</span>
                <span class="form-icon-preview" data-el="icon-preview">${connectionIcon(c.driver, c.icon)}</span>
                <button type="button" class="btn" data-act="pick-icon">上传图标</button>
                <button type="button" class="btn" data-act="reset-icon">用驱动图标</button>
              </div>
              <div data-el="kv"></div>
              <button type="button" class="btn" data-act="kv-add">添加选项</button>
              ${helpDisclosure('选项填写说明', '值支持文本、数字、布尔值和 JSON。密码或令牌请填在凭据栏。')}
            </div>
          </details>
        </div>
      </div>
      <footer class="wb-connection-footer">
        <button type="button" class="btn" data-act="test">测试连接</button>
        <p class="hint" data-el="form-hint" role="status" aria-live="polite"></p>
        <div class="wb-connection-submit">
          <button type="button" class="btn" data-act="close">取消</button>
          <button type="button" class="btn primary" data-act="save">保存</button>
        </div>
      </footer>
    </div>`
}

export function connectionOptionsMarkup(rows) {
  return rows.map((row, i) => `<div class="kv-row"><input data-index="${i}" data-part="key" value="${esc(row.key)}" aria-label="选项名" placeholder="选项名"><input data-index="${i}" data-part="value" value="${esc(row.value)}" aria-label="选项值" placeholder="值"><button type="button" class="btn" data-remove="${i}" aria-label="删除选项">×</button></div>`).join('')
}

export function connectionDriverFieldMarkup(field, initial) {
  const key = esc(field.key), label = esc(field.label)
  return field.type === 'checkbox' ? `<label class="form-option-check"><input type="checkbox" data-driver-option="${key}" ${initial === true ? 'checked' : ''}> ${label}</label>` : `<label>${label}<input type="${field.type === 'number' ? 'number' : 'text'}" data-driver-option="${key}" value="${esc(initial ?? '')}" placeholder="${esc(field.placeholder || '')}"></label>`
}
