/** Pure workbench markup. No DOM, events, storage or asynchronous work. */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { svg as navIcon, svgIcon } from '../../icons.js'
import { INSPECT_TABS } from '../../constants.js'
import { helpDisclosure } from '../../helpDisclosure.js'
import { tableHtml } from './shared.js'

export function resourcesMarkup({ auto, connectionName, resourceKind }) {
  return `<div class="wb-observe"><div class="wb-observe-actions">${auto ? `<span class="wb-observe-auto">${navIcon('history')}自动刷新</span>` : ''}${connectionName ? `<span class="muted">${esc(connectionName)}</span>` : ''}<button class="btn icon" data-refresh title="刷新" aria-label="刷新">${svgIcon('refresh')}</button></div><nav class="wb-subtabs wb-observe-tabs" role="tablist" aria-label="资源中心分类">${Object.entries(INSPECT_TABS).map(([id, label]) => `<button type="button" role="tab" aria-selected="${resourceKind === id}" data-kind="${id}" class="${resourceKind === id ? 'active' : ''}">${label}</button>`).join('')}</nav><div data-inspection aria-live="polite"><div class="wb-observe-skeleton" aria-hidden="true">${'<div class="wb-observe-sk-row"></div>'.repeat(6)}</div></div></div>`
}

export function observationMarkup({ result, sampledTime, metricsHtml, rowsHtml }) {
  return `<div class="wb-observe-meta"><span class="wb-observe-source">${result.source === 'enest-client' ? '本插件客户端' : '数据库服务器'}</span><span>采样 ${sampledTime}</span><span class="spacer"></span><button class="btn" data-export-inspection>导出 JSON</button></div>${metricsHtml}${rowsHtml}${result.note ? `<p class="wb-setting-note">${esc(result.note)}</p>` : ''}`
}

export function observeEmptyMarkup(title, desc, actions = []) {
  return `<div class="wb-observe-card">${navIcon('resources')}<strong>${esc(title)}</strong>${desc ? `<p>${esc(desc)}</p>` : ''}${actions.map((action) => `<button type="button" class="btn primary" data-observe-connect>${esc(action.label)}</button>`).join('')}</div>`
}

export function objectStructureMarkup(policy) {
  return `<div class="wb-structure-toolbar">${policy.design ? '<button class="btn" data-create-table>设计新表</button>' : ''}</div><section data-definition></section>`
}

export function structureMarkup() {
  return `<div class="wb-page-title"><h1>结构与关系</h1><button class="btn" data-create-table>设计新表</button></div><div class="wb-structure-layout"><aside data-objects><div class="wb-empty">读取对象…</div></aside><section data-definition><div class="wb-empty">未选择对象</div></section></div>`
}

export function structureObjectsMarkup(objects) {
  return `<input class="wb-search" placeholder="筛选表或视图" aria-label="筛选对象"><div class="wb-object-list">${objects.map((node) => `<button data-object="${esc(node.name || node.label)}">${esc(node.name || node.label)}<small>${esc(node.type || 'table')}</small></button>`).join('') || '<p class="muted">没有可见对象</p>'}</div>`
}

export function keyScannerMarkup() {
  return '<label class="wb-field">键模式<input data-pattern value="*" aria-label="键模式"></label><button class="btn" data-scan>扫描</button><div class="wb-object-list"></div><button class="btn" data-scan-more hidden>继续扫描</button><p class="muted" data-scan-status></p>'
}

export function scannedKeysMarkup(keys) {
  return [...keys].map((key) => `<button data-object="${esc(key)}">${esc(key)}</button>`).join('')
}

export function definitionLoadingMarkup() {
  return '<div class="wb-empty">读取结构…</div>'
}

export function definitionConnectMarkup() {
  return '<div class="wb-empty"><strong>尚未读取结构</strong><button class="btn primary" data-read-definition>连接并读取</button></div>'
}

export function extendedDefinitionMarkup({ policy, table, detailsHtml }) {
  return `<div class="wb-section-heading"><h2>${esc(policy.label)} · ${esc(table)}</h2>${policy.browse ? '<button class="btn" data-browse>打开数据</button>' : ''}<button class="btn" data-object-definition>在查询中打开定义</button>${policy.template ? '<button class="btn" data-invocation>生成调用模板</button>' : ''}<button class="btn" data-refresh-definition>重新读取</button></div>${detailsHtml}`
}

export function keyDefinitionMarkup({ table, metadata, ttl }) {
  return `<div class="wb-section-heading"><h2>${esc(table)}</h2><button class="btn" data-browse>读取值</button><button class="btn icon" data-key-refresh title="刷新" aria-label="刷新">${svgIcon('refresh')}</button></div>${tableHtml([{ name: '属性' }, { name: '值' }], [['类型', metadata.type || '未返回'], ['TTL', ttl]])}${helpDisclosure('读取范围', '列表、集合和流只读取有限范围。使用原生查询可继续读取。')}`
}

export function tableDefinitionMarkup(table, detail) {
  return `<div class="wb-section-heading"><h2>${esc(table)}</h2><button class="btn" data-browse>打开数据</button><button class="btn" data-design>表设计</button><button class="btn icon" data-ddl title="在编辑器打开 DDL" aria-label="在编辑器打开 DDL">${svgIcon('edit')}</button></div><h3>字段</h3>${tableHtml([{ name: '名称' }, { name: '类型' }, { name: '可空' }, { name: '默认值' }, { name: '主键' }], (detail.columns || []).map((col) => [col.name, col.dataType || col.type, col.nullable === undefined ? '未知' : col.nullable ? '是' : '否', col.defaultValue ?? col.default, col.primaryKey || col.pk ? 'PK' : '']))}<h3>索引</h3>${tableHtml([{ name: '名称' }, { name: '列' }, { name: '唯一' }], (detail.indexes || []).map((index) => [index.name, index.columns, index.unique ? '是' : '否']), '当前对象没有返回索引信息')}<h3>关系图</h3><div class="wb-er"><article><strong>${esc(table)}</strong>${(detail.columns || []).map((col) => `<div>${col.primaryKey || col.pk ? 'PK · ' : ''}${esc(col.name)}<small>${esc(col.dataType || col.type)}</small></div>`).join('')}</article>${(detail.foreignKeys || []).map((fk) => `<div class="wb-er-edge"><span>${esc((fk.columns || []).join(', '))} → ${esc((fk.referencedColumns || []).join(', '))}</span><span class="wb-er-line"></span></div><article><strong>${esc(fk.referencedTable || fk.targetTable || '引用表')}</strong><p>${esc(fk.name || '外键关系')}</p></article>`).join('')}</div>${!detail.foreignKeys?.length ? '<p class="muted">没有返回外键关系；不会按字段名称推测关系。</p>' : ''}`
}

export function definitionTagsMarkup(tags) {
  return `<h3>TDengine 标签</h3>${tableHtml([{ name: '标签' }, { name: '类型' }], tags.map((tag) => [tag.name, tag.dataType]), '此对象没有标签')}`
}
