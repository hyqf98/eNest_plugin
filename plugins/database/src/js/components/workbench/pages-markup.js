/** Pure HTML builders. Callers provide display data; storage, events and async work stay in controllers. */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'

export function databaseLoadingMarkup() {
  return '<p class="muted">正在读取数据库…</p>'
}

export function objectBarMarkup({ tab, connectionName, loading, browse, quick }) {
  const identity = `<div class="wb-object-identity"><strong>${esc(tab.objectName)}</strong><span>${esc([connectionName, tab.database, tab.schema].filter(Boolean).join(' / '))}</span></div>`
  if (!browse) return identity
  if (quick) return `${identity}<button class="btn" data-object-refresh ${loading ? 'disabled' : ''}>${loading ? '读取中…' : '重新读取'}</button>`
  return `${identity}<div class="wb-segmented" role="tablist" aria-label="对象视图"><button role="tab" aria-selected="${tab.view !== 'structure'}" data-object-view="data">数据</button><button role="tab" aria-selected="${tab.view === 'structure'}" data-object-view="structure">结构</button></div>`
}

export function objectStateMarkup({ loading, error }) {
  return `<strong class="pk-empty-title">${loading ? '正在读取数据…' : error ? '无法读取数据' : '尚未读取数据'}</strong>${!loading && error ? `<p class="pk-empty-hint">${esc(error)}</p>` : ''}`
}

export function quickSessionMarkup() {
  return '<span class="wb-session-note" role="status">桌面控制台，请在桌面执行</span><span class="spacer"></span><button class="btn" data-action="newQuick" title="创建空白、独立、只读的快捷控制台">新建快捷查询</button>'
}

export function welcomeMarkup({ hasConnections, title, description, recent, mode }) {
  const recentHtml = recent.length ? `<div class="ide-welcome-recent">${recent.map((conn) => `<button type="button" data-recent-connection="${esc(conn.id)}"><strong>${esc(conn.name || conn.id)}</strong><span>${esc([conn.driverLabel, conn.host || conn.database || ''].filter(Boolean).join(' · '))}</span></button>`).join('')}</div>` : ''
  return `<section class="ide-welcome"><h1>${title}</h1><p>${description}</p><div class="ide-welcome-actions">${hasConnections ? '<button type="button" class="btn primary" data-empty-query>新建查询</button>' : ''}<button type="button" class="btn ${hasConnections ? '' : 'primary'}" data-empty-new>新建连接</button>${mode === 'shell' ? '<button type="button" class="btn ghost" data-empty-library>文档与历史</button>' : ''}</div>${recentHtml}<p class="ide-welcome-hint"><kbd>⌘/Ctrl + Enter</kbd> 执行当前语句 · <kbd>⌘/Ctrl + T</kbd> 新建查询 · <kbd>⌘/Ctrl + Shift + P</kbd> 命令面板</p></section>`
}

export function libraryMarkup({ sections, sub, labels }) {
  return `<div class="wb-library-toolbar"><nav class="wb-library-tabs" role="tablist" aria-label="文档与历史">${sections.map(([id, label, count]) => `<button type="button" role="tab" id="db-library-${id}" aria-selected="${sub === id}" aria-controls="db-library-results" tabindex="${sub === id ? 0 : -1}" data-library-tab="${id}">${label}<span class="wb-library-count">${count}</span></button>`).join('')}</nav><input class="wb-search" type="search" placeholder="${labels.search}" aria-label="${labels.search}"></div><div class="wb-library" id="db-library-results" role="tabpanel" aria-labelledby="db-library-${sub}"></div>`
}

export function libraryRowsMarkup({ filtered, hasItems, labels }) {
  return filtered.map((item) => `<article class="wb-library-row"><button data-open-document="${esc(item.id)}"><strong>${esc(item.title.slice(0, 100))}</strong><span>${esc(item.connectionName)}${item.date ? ` · ${item.dateLabel}` : ''}</span><code>${esc(item.sql?.slice(0, 220) || '空白查询')}</code></button></article>`).join('') || `<div class="pk-empty-state" role="status"><strong class="pk-empty-title">${hasItems ? '没有匹配的' : '暂无'}${labels.name}</strong></div>`
}

export function databaseOptionsMarkup(databases) {
  return `<div class="wb-command-list">${databases.map((db) => `<button data-db="${esc(db.name || db.label)}">${esc(db.name || db.label)}</button>`).join('') || '<p>当前驱动未返回数据库列表。</p>'}</div>`
}

export function queryTemplatesMarkup(templates) {
  return `<div class="wb-command-list">${templates.map((item, index) => `<button data-template="${index}">${esc(item.label)}</button>`).join('')}</div>`
}
