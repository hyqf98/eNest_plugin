/** Connection dialog markup only; handlers, validation and host capabilities stay in app/connection-form.js. */
import { CONNECTION_ENV_OPTIONS } from '@db/constants.js'
import { helpDisclosure } from '@db/helpDisclosure.js'
import { esc } from './html.js'
import { connectionIcon } from '../../icons.js'

export function connectionFormMarkup(c, dialects, locked, { embedded = false, groups = [] } = {}) {
  const value = (key) => esc(c.options?.[key] ?? c[key] ?? '')
  const groupOptions = groups.map((group) => `<option value="${esc(group.id)}" ${c.groupId === group.id ? 'selected' : ''}>${esc(group.name)}</option>`).join('')
  return `
    <div class="db-task-page db-connection-page">
      ${embedded ? `<header class="db-task-head"><div><span class="db-task-eyebrow">连接配置</span><h1>${esc(c.name || (locked ? '编辑连接' : '新建连接'))}</h1><p>${locked ? '修改连接信息，保存前不会替换当前活动任务。' : '选择类型、填写主要信息，再测试或保存。'}</p></div><div class="db-task-head-actions"><button type="button" class="btn" data-act="close">关闭</button></div></header>` : ''}
      <div class="db-task-card db-connection-form">
        <section class="db-form-step">
          <header><span>1</span><div><h2>选择数据库类型</h2><p>已安装的驱动和连接方式。</p></div></header>
          <div class="form-grid">
            <div class="form-driver span2" data-el="driver-field"><label>数据库类型<select data-k="driver" ${locked ? 'disabled' : ''}>${dialects.map((d) => `<option value="${esc(d.id)}" ${c.driver === d.id ? 'selected' : ''}>${esc(d.label || d.id)}</option>`).join('')}</select></label>${!locked ? '<button type="button" class="btn" data-act="driver-market">驱动市场</button>' : ''}</div>
            <p class="span2 form-driver-help muted" data-description hidden></p>
          </div>
        </section>
        <section class="db-form-step">
          <header><span>2</span><div><h2>填写主要信息</h2><p>凭据只保存在宿主密钥库。</p></div></header>
          <div class="form-grid">
            <label>名称<input data-k="name" value="${value('name')}"></label>
            <label>环境<select data-k="env">${Object.entries(CONNECTION_ENV_OPTIONS).map(([id, label]) => `<option value="${id}" ${c.env === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
            <label data-f="net">主机<input data-k="host" value="${value('host')}"></label>
            <label data-f="net">数据库 / Keyspace<input data-k="database" value="${value('database')}"></label>
            <label>分组<select data-k="groupId"><option value="">不放入分组</option>${groupOptions}</select></label>
            <div class="span2 form-icon-row">
              <span class="form-color-label">图标</span>
              <span class="form-icon-preview" data-el="icon-preview">${connectionIcon(c.driver, c.icon)}</span>
              <button type="button" class="btn" data-act="pick-icon">上传图标</button>
              <button type="button" class="btn" data-act="reset-icon">用驱动图标</button>
            </div>
            <div class="span2 form-inline-row">
              <label data-f="net" class="form-inline-port">端口<input data-k="port" type="number" min="1" max="65535" value="${value('port')}"></label>
              <label data-f="net" class="form-inline-user">用户名<input data-k="username" value="${value('username')}" autocomplete="off"></label>
            </div>
            <label data-f="net" class="span2">密码 / Token<input data-k="secret" type="password" autocomplete="new-password"${c.secretRef ? ' placeholder="已保存，留空保留"' : ''}></label>
            <div class="span2 row form-file" data-f="file"><label>数据库文件<input data-k="fileLabel" readonly value="${esc(c.fileLabel || c.filePath || c.sqlitePath || '')}"></label><button type="button" class="btn" data-act="pick-sqlite">选择文件</button><button type="button" class="btn" data-act="create-sqlite">新建文件</button></div>
            <div class="span2 form-grid" data-el="driver-fields"></div>
            <div class="form-check-row span2"><label><input data-k="readOnly" type="checkbox" ${c.readOnly ? 'checked' : ''}> 只读</label><label><input data-k="favorite" type="checkbox" ${c.favorite ? 'checked' : ''}> 收藏</label></div>
            <details class="span2"><summary>高级选项与备注</summary><div class="form-advanced-content"><label>备注<input data-k="note" value="${value('note')}"></label><div data-el="kv"></div><button type="button" class="btn" data-act="kv-add">添加选项</button>${helpDisclosure('选项填写说明', '值支持文本、数字、布尔值与 JSON。密码和 Token 请填写在凭据字段，不要写入高级选项。')}</div></details>
          </div>
        </section>
        <section class="db-form-step db-connection-test-step">
          <header><span>3</span><div><h2>测试连接</h2><p>只验证当前输入，不会保存配置或连接数据库。</p></div></header>
          <div class="db-test-status" data-el="test-result" role="status"><strong>尚未测试</strong><span>可以先测试，也可以直接保存。</span></div>
        </section>
      </div>
      <footer class="form-actions wb-connection-footer"><p class="hint" data-el="form-hint" role="status"></p><button type="button" class="btn" data-act="test">测试连接</button>${c.secretRef ? '<button type="button" class="btn" data-act="clear-secret">清除密码</button>' : ''}<div class="wb-connection-submit"><button type="button" class="btn" data-act="close">取消</button><button type="button" class="btn primary" data-act="save">保存</button></div></footer>
    </div>`
}

export function connectionOptionsMarkup(rows) {
  return rows.map((row, i) => `<div class="kv-row"><input data-index="${i}" data-part="key" value="${esc(row.key)}" placeholder="选项名"><input data-index="${i}" data-part="value" value="${esc(row.value)}" placeholder="值"><button class="btn" data-remove="${i}" aria-label="删除选项">×</button></div>`).join('')
}

export function connectionDriverFieldMarkup(field, initial) {
  const key = esc(field.key), label = esc(field.label)
  return field.type === 'checkbox' ? `<label class="form-option-check"><input type="checkbox" data-driver-option="${key}" ${initial === true ? 'checked' : ''}> ${label}</label>` : `<label>${label}<input type="${field.type === 'number' ? 'number' : 'text'}" data-driver-option="${key}" value="${esc(initial ?? '')}" placeholder="${esc(field.placeholder || '')}"></label>`
}
