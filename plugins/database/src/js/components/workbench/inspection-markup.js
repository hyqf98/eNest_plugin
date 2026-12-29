/** Pure workbench markup. No DOM, events, storage or asynchronous work. */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { svg as navIcon, svgIcon } from '../../icons.js'
import { INSPECT_TABS } from '../../constants.js'
import { helpDisclosure } from '../../helpDisclosure.js'
import { tableHtml } from './shared.js'

export function resourcesMarkup({ auto, connectionName, resourceKind }) {
  // 顶行：左子分类分段控件，右连接名 / 自动刷新 / 刷新钮。以前刷新钮单独占一行，和子分类错位。
  return `<div class="wb-observe"><div class="wb-observe-toolbar"><nav class="wb-subtabs wb-observe-tabs" role="tablist" aria-label="资源中心分类">${Object.entries(INSPECT_TABS).map(([id, label]) => `<button type="button" role="tab" aria-selected="${resourceKind === id}" data-kind="${id}" class="${resourceKind === id ? 'active' : ''}">${label}</button>`).join('')}</nav><div class="wb-observe-actions">${connectionName ? `<span class="muted">${esc(connectionName)}</span>` : ''}${auto ? `<span class="wb-observe-auto">${navIcon('history')}自动刷新</span>` : ''}<button class="btn icon" data-refresh title="刷新" aria-label="刷新">${svgIcon('refresh')}</button></div></div><div data-inspection aria-live="polite"><div class="pk-loading-state" role="status">正在读取资源…</div></div></div>`
}

export function observationMarkup({ result, sampledTime, metricsHtml, rowsHtml }) {
  return `<div class="wb-observe-meta"><span class="wb-observe-source">${result.source === 'enest-client' ? '本插件客户端' : '数据库服务器'}</span><span>采样 ${sampledTime}</span><span class="spacer"></span><button class="btn" data-export-inspection>导出 JSON</button></div>${metricsHtml}${rowsHtml}${result.note ? `<p class="wb-setting-note">${esc(result.note)}</p>` : ''}`
}

export function observeEmptyMarkup(title, desc, actions = []) {
  return `<div class="wb-observe-card">${navIcon('resources')}<strong>${esc(title)}</strong>${desc ? `<p>${esc(desc)}</p>` : ''}${actions.map((action) => `<button type="button" class="btn primary" data-observe-connect>${esc(action.label)}</button>`).join('')}</div>`
}

export function objectStructureMarkup(policy) {
  return `<section data-definition></section>`
}

export function structureMarkup() {
  return `<div class="wb-page-title"><h1>结构与关系</h1></div><div class="wb-structure-layout"><aside data-objects><div class="pk-loading-state" role="status">正在读取对象…</div></aside><section data-definition><div class="pk-empty-state is-compact"><span>未选择对象</span></div></section></div>`
}

export function structureObjectsMarkup(objects) {
  return `<input class="wb-search" placeholder="筛选表或视图" aria-label="筛选对象"><div class="wb-object-list">${objects.map((node) => `<button data-object="${esc(node.name || node.label)}">${esc(node.name || node.label)}<small>${esc(node.type || 'table')}</small></button>`).join('') || '<p class="pk-empty-state is-compact"><span>没有可见对象</span></p>'}</div>`
}

export function keyScannerMarkup() {
  return '<label class="wb-field">键模式<input data-pattern value="*" aria-label="键模式"></label><button class="btn" data-scan>扫描</button><div class="wb-object-list"></div><button class="btn" data-scan-more hidden>继续扫描</button><p class="muted" data-scan-status></p>'
}

export function scannedKeysMarkup(keys) {
  return [...keys].map((key) => `<button data-object="${esc(key)}">${esc(key)}</button>`).join('')
}

export function definitionLoadingMarkup() {
  return '<div class="pk-loading-state" role="status">正在读取结构…</div>'
}

export function definitionConnectMarkup() {
  return '<div class="pk-empty-state is-compact"><strong>尚未读取结构</strong><button class="btn primary" data-read-definition>连接并读取</button></div>'
}

export function extendedDefinitionMarkup({ policy, table, detailsHtml }) {
  return `<div class="wb-section-heading"><h2>${esc(policy.label)} · ${esc(table)}</h2>${policy.browse ? '<button class="btn" data-browse>打开数据</button>' : ''}<button class="btn" data-object-definition>在查询中打开定义</button>${policy.template ? '<button class="btn" data-invocation>生成调用模板</button>' : ''}<button class="btn" data-refresh-definition>重新读取</button></div>${detailsHtml}`
}

export function keyDefinitionMarkup({ table, metadata, ttl }) {
  return `<div class="wb-section-heading"><h2>${esc(table)}</h2><button class="btn" data-browse>读取值</button><button class="btn icon" data-key-refresh title="刷新" aria-label="刷新">${svgIcon('refresh')}</button></div>${tableHtml([{ name: '属性' }, { name: '值' }], [['类型', metadata.type || '未返回'], ['TTL', ttl]])}${helpDisclosure('读取范围', '列表、集合和流只读取有限范围。使用原生查询可继续读取。')}`
}

export function tableDefinitionMarkup(table, detail) {
  const columns = detail.columns || []
  const indexes = detail.indexes || []
  const foreignKeys = detail.foreignKeys || []
  const columnRows = columns.map((col, index) => {
    const primary = Boolean(col.primaryKey || col.pk)
    const nullable = col.nullable === true
    const type = col.dataType || col.type || '未知类型'
    const note = [col.comment || col.description || '', col.defaultValue ?? col.default ? `默认 ${col.defaultValue ?? col.default}` : ''].filter(Boolean).join(' · ')
    return `<tr class="db-field-row" tabindex="0" data-field-index="${index}" data-field-name="${esc(col.name)}" data-field-type="${esc(type)}" data-field-nullable="${nullable}" data-field-primary="${primary}" data-field-note="${esc(note)}" aria-label="字段 ${esc(col.name)}"><td><span class="db-field-name">${primary ? `<span class="db-field-key">${navIcon('key')}</span>` : ''}${esc(col.name)}</span></td><td><span class="db-field-type">${esc(type)}</span></td><td><span class="db-field-constraint ${primary ? 'key' : nullable ? 'nullable' : ''}">${primary ? '主键' : nullable ? '可空' : '非空'}</span></td><td title="${esc(note)}">${esc(note || '—')}</td></tr>`
  }).join('')
  const indexRows = indexes.map((index, idx) => `<div class="db-index-row" tabindex="0" role="button" data-index="${idx}" data-index-name="${esc(index.name || '')}" data-index-definition="${esc(`${index.unique ? 'UNIQUE ' : ''}INDEX (${Array.isArray(index.columns) ? index.columns.join(', ') : index.columns || ''})`)}"><strong>${esc(index.name || `索引 ${idx + 1}`)}</strong><span>${esc(Array.isArray(index.columns) ? index.columns.join(', ') : index.columns || '')}${index.unique ? ' · 唯一' : ''}</span></div>`).join('')
  const relations = foreignKeys.map((fk, idx) => `<div class="db-relation-row" tabindex="0" role="button" data-relation="${idx}" data-target="${esc(fk.referencedTable || fk.targetTable || '引用表')}" data-source-columns="${esc((fk.columns || []).join(', '))}" data-target-columns="${esc((fk.referencedColumns || []).join(', '))}"><strong>${esc(fk.referencedTable || fk.targetTable || '引用表')}</strong><span>${esc((fk.columns || []).join(', '))} → ${esc((fk.referencedColumns || []).join(', '))}</span></div>`).join('')
  // 页内不再重复表名：对象条已经显示「表名 · 连接 / 库」，这里只给一行元信息。
  // 三个区块装进同一张卡片网格：字段表占满一行，索引与关系并排（窄窗自动变单列）。
  return `<div class="db-structure-head"><p class="db-structure-meta"><span>${columns.length} 个字段</span><i></i><span>${indexes.length} 项索引</span>${foreignKeys.length ? `<i></i><span>${foreignKeys.length} 个外键</span>` : ''}</p></div><div class="db-structure-grid"><section class="db-field-section"><div class="db-field-table-wrap"><table class="db-field-table"><colgroup><col style="width:30%"><col style="width:22%"><col style="width:16%"><col style="width:32%"></colgroup><thead><tr><th>字段名</th><th>类型</th><th>约束</th><th>说明</th></tr></thead><tbody>${columnRows || '<tr><td colspan="4"><div class="pk-empty-state is-compact"><span>当前对象没有返回字段信息</span></div></td></tr>'}</tbody></table></div></section><details class="db-constraints-section" ${indexes.length ? '' : 'data-empty'}><summary><span class="db-card-title"><strong>索引与约束</strong><span class="db-section-count">${indexes.length}</span></span><span class="db-disclosure-icon">${navIcon('chevron')}</span></summary><div class="db-index-list">${indexRows || '<p class="pk-empty-state is-compact"><span>当前对象没有返回索引信息</span></p>'}</div></details><details class="db-constraints-section db-relations-section" ${foreignKeys.length ? '' : 'data-empty'}><summary><span class="db-card-title"><strong>关系</strong><span class="db-section-count">${foreignKeys.length}</span></span><span class="db-disclosure-icon">${navIcon('chevron')}</span></summary><div class="db-relation-list">${relations || '<p class="pk-empty-state is-compact"><span>没有返回外键关系</span></p>'}</div></details></div>`
}

export function definitionTagsMarkup(tags) {
  return `<h3>TDengine 标签</h3>${tableHtml([{ name: '标签' }, { name: '类型' }], tags.map((tag) => [tag.name, tag.dataType]), '此对象没有标签')}`
}
