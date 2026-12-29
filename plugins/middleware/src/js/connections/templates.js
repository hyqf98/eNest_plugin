/**
 * templates.js — 连接抽屉与驱动字段的 HTML 模板，不包含提交、凭据或事件逻辑。
 */
import { escapeHtml as esc } from '@mw/components.js'
import { ENV_OPTIONS } from '@mw/constants.js'
import { pathValue } from '@mw/kinds.js'

import { getByPath } from './fields.js'

export function connectionFormTemplate(kinds, fields, c, editing) {
  return `
    <div class="form-row">
      <span class="form-label" id="mw-connection-driver">连接类型</span>
      <div class="type-seg" data-el="typeSeg" role="group" aria-labelledby="mw-connection-driver">
        ${kinds.map(driver => `<button type="button" data-kind="${esc(driver.kind)}" aria-pressed="${c.kind === driver.kind}" title="${esc(driver.label)}${driver.defaultPort ? ` · ${esc(driver.defaultPort)}` : ''}"><span>${esc(driver.label)}</span>${driver.defaultPort ? `<small>${esc(String(driver.defaultPort))}</small>` : ''}</button>`).join('')}
      </div>
    </div>
    <div class="form-cols connection-identity">
      <div class="form-row"><label for="mw-connection-name">连接名称 <span class="req" aria-hidden="true">*</span></label>
        <input type="text" id="mw-connection-name" data-fk="name" value="${esc(c.name)}" placeholder="如 生产消息集群" aria-required="true" autofocus />
      </div>
      <div class="form-row"><label for="mw-connection-env">环境</label>
        <select id="mw-connection-env" data-fk="env" aria-label="环境">${ENV_OPTIONS.map(option => `<option value="${option.value}" ${c.env === option.value ? 'selected' : ''}>${option.label}</option>`).join('')}</select>
      </div>
    </div>
    <div data-el="kindFields">${renderFieldsHtml(fields, c, editing)}</div>
    <div class="switch-row"><button type="button" class="switch ${c.readOnly ? 'on' : ''}" id="mw-connection-readonly" data-fk="readOnly" role="switch" aria-checked="${!!c.readOnly}"></button>
      <label class="sl" for="mw-connection-readonly">只读连接</label>
    </div>
    <details class="connection-optional"${c.note ? ' open' : ''}>
      <summary>备注（可选）</summary>
      <div class="form-row"><textarea id="mw-connection-note" data-fk="note" rows="2" aria-label="连接备注">${esc(c.note ?? '')}</textarea></div>
    </details>`
}

export function connectionActionsTemplate(fromHome = false) {
  return `<div class="connection-status" role="status" data-el="testTip" hidden></div>
    <div class="mw-dialog-actions">
      <button type="button" class="btn" data-act="test">测试连接</button>
      <button type="button" class="btn" data-act="cancel">取消</button>
      <button type="button" class="btn primary" data-act="save">${fromHome ? '保存' : '保存并连接'}</button>
    </div>`
}

/** 按 connectionFields 声明渲染字段组 HTML；相邻两个 half 字段并排成 form-cols */
export function renderFieldsHtml(fields, c, editing) {
  const chunks = []
  let i = 0
  while (i < fields.length) {
    const field = fields[i]
    const next = fields[i + 1]
    const html = renderFieldHtml(field, c, editing)
    if (field.half && next?.half) {
      const nextHtml = renderFieldHtml(next, c, editing)
      chunks.push(`<div class="form-cols">${html}${nextHtml}</div>`)
      i += 2
    } else {
      chunks.push(html)
      i += 1
    }
  }
  return chunks.join('')
}

function renderFieldHtml(field, c, editing) {
  const current = getByPath(c, field)
  const id = `mw-driver-field-${esc(field.key)}`
  const label = `<label for="${id}">${esc(field.label)}${field.required ? ' <span class="req" aria-hidden="true">*</span>' : ''}</label>`
  const attrs = `id="${id}" data-fk="${esc(field.key)}"${field.required ? ' aria-required="true"' : ''}`
  if (field.type === 'switch') {
    const on = current !== undefined ? !!current : !!field.default
    return `<div class="switch-row"><button type="button" class="switch ${on ? 'on' : ''}" ${attrs} role="switch" aria-checked="${on}"></button>
      <div class="sl">${label}</div></div>`
  }
  if (field.type === 'select') {
    const value = current !== undefined && current !== null ? String(current) : String(field.default ?? '')
    return `<div class="form-row">${label}
      <select ${attrs} aria-label="${esc(field.label)}">${(field.options ?? []).map((o) => `<option value="${esc(o.value)}" ${value === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
      </div>`
  }
  if (field.type === 'password') {
    const hasRef = Boolean(pathValue(c, field.secretRefPath ?? 'secretRef'))
    return `<div class="form-row">${label}
      <input type="password" ${attrs} placeholder="${editing && hasRef ? '留空保持不变' : ''}" autocomplete="new-password" />
      </div>`
  }
  if (field.type === 'number') {
    return `<div class="form-row">${label}
      <input type="number" ${attrs} value="${current !== undefined && current !== null ? esc(String(current)) : (field.default !== undefined ? esc(String(field.default)) : '')}" ${field.min !== undefined ? `min="${field.min}"` : ''} />
      </div>`
  }
  return `<div class="form-row">${label}
    <input type="text" ${attrs} value="${current !== undefined && current !== null ? esc(String(current)) : ''}" placeholder="${esc(field.placeholder ?? '')}" autocomplete="off" />
    </div>`
}
