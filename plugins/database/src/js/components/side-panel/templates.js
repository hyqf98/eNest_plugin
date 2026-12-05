/** SidePanel HTML only. Tree traversal, registry lookups and focus/state changes stay in render.js. */
import { ICON, svg } from '../../icons.js'
import { ENV_LABEL, NODE_LABEL, DATABASE_SETTINGS_SECTIONS } from '../../constants.js'

/** HTML 文本转义（与全插件其它 esc/escape 副本实现一致：& < > " 四个字符） */
export function esc(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function railMarkup() {
  return `<button type="button" class="ide-rail-button" data-nav="connections" aria-label="连接" title="连接">${svg('connection')}</button><button type="button" class="ide-rail-button" data-nav="sessions" aria-label="会话" title="会话">${svg('console')}</button><button type="button" class="ide-rail-button" data-nav="drivers" aria-label="驱动" title="驱动">${svg('resources')}</button><div class="ide-rail-spacer"></div><button type="button" class="ide-rail-button" data-nav-collapse aria-label="收起侧栏" title="收起侧栏">${svg('chevron')}</button>`
}

export function sidePanelMarkup() {
  return `<div class="nav-shell">
      <div class="nav-browser">
        <div class="nav-toolbar"><input class="nav-search" data-el="search" type="search" placeholder="搜索连接或对象" aria-label="搜索连接或已加载对象" autocomplete="off"><button type="button" class="nav-icon-button" data-new aria-label="新建连接">${svg('plus')}<span>新建连接</span></button></div>
        <div class="nav-connections" data-el="list" role="tree" aria-label="数据库连接与对象"></div>
      </div>
      <div class="ide-side-pane" data-el="sessionsPanel" hidden></div>
      <div class="ide-side-pane" data-el="driversPanel" hidden></div>
      <div class="nav-settings" data-el="settingsPanel" hidden>
        <nav class="nav-settings-list wb-prefs-nav" aria-label="数据库设置目录">${DATABASE_SETTINGS_SECTIONS.map(([id, title]) => `<button type="button" data-settings-jump="${id}" aria-controls="${id}">${title}</button>`).join('')}</nav>
      </div>
    </div>`
}

export function connectionGroupsMarkup({ searchHtml, groups, searchQuery, connectionCount }) {
  return searchHtml + (groups.length ? groups.map(({ group, connectionsHtml }) => `<section class="nav-group" role="group" aria-label="${esc(group === 'favorite' ? '收藏' : ENV_LABEL[group] || group)}"><div class="nav-group-label">${group === 'favorite' ? '收藏' : esc(ENV_LABEL[group] || group)}</div>${connectionsHtml}</section>`).join('') : (searchQuery ? '' : `<div class="pk-empty-state"><strong class="pk-empty-title" role="status">${connectionCount ? '未匹配连接或已加载对象' : '暂无连接'}</strong>${connectionCount ? '' : '<button type="button" class="nav-small-button" data-driver-market>打开驱动市场</button>'}</div>`))
}

export function sessionsMarkup(tabs, activeId) {
  return `<div class="ide-side-pane-head"><span>会话</span><span class="spacer"></span><button type="button" class="nav-icon-button" data-nav="connections" aria-label="返回连接">${svg('chevron')}</button></div><div class="ide-side-pane-body">${tabs.length ? tabs.map((tab) => {
    const running = tab.running, transaction = tab.transaction
    return `<button type="button" class="ide-side-row ${activeId === tab.id ? 'active' : ''}" data-session-row="${esc(tab.id)}" title="${esc(tab.title)}">${tab.iconHtml}<span class="ide-side-row-copy"><strong>${esc(tab.title)}</strong><span>${esc(tab.description)}</span></span>${running ? svg('running') : transaction ? '<span class="dot" aria-label="事务中"></span>' : ''}</button>`
  }).join('') : '<div class="ide-side-empty">尚未打开控制台</div>'}</div>`
}

export function driversMarkup(drivers) {
  return `<div class="ide-side-pane-head"><span>驱动</span><span class="spacer"></span><button type="button" class="nav-icon-button" data-nav="connections" aria-label="返回连接">${svg('chevron')}</button></div><div class="ide-side-pane-body">${drivers.map((driver) => `<button type="button" class="ide-side-row" data-driver-settings="${esc(driver.id)}"><span class="nav-icon d-${esc(driver.cls)}">${svg('connection')}</span><span class="ide-side-row-copy"><strong>${esc(driver.label)}</strong><span>${esc(driver.detail || '')}</span></span></button>`).join('') || '<div class="ide-side-empty">尚未安装数据库驱动</div>'}</div><div class="ide-side-pane-foot"><button type="button" class="nav-small-button" data-driver-market>打开驱动市场</button></div>`
}

export function searchResultsMarkup(search, selectedKey) {
  if (!search || !search.query) return ''
  if (!search.items.length) return `<div class="nav-tree-state" role="status">${search.loading ? '正在搜索未展开的对象…' : '未找到匹配的对象'}</div>`
  return `<section class="nav-group nav-search-results" role="group" aria-label="搜索结果"><div class="nav-group-label">搜索结果 <span class="nav-count">${search.items.length}</span></div>${search.items.map(({ conn, node }) => {
    const selected = selectedKey === node.key, icon = ICON[node.type] ? node.type : 'table'
    return `<div class="nav-tree-row nav-search-row${selected ? ' active' : ''}" data-node-key="${esc(node.key)}" data-search-hit="${esc(conn.id)}"><span class="nav-disclosure-placeholder"></span><button type="button" class="nav-object-main" role="treeitem" data-object="${esc(node.name)}" data-node-key="${esc(node.key)}" data-focus-key="${esc(node.key)}" aria-level="1" aria-selected="${selected}" tabindex="-1" title="${esc(`${conn.name} · ${node.database || ''} · ${node.label}`)}">${svg(icon)}<span class="nav-object-label">${esc(node.label)}</span><span class="nav-object-type">${esc([node.database, conn.name].filter(Boolean).join(' · '))}</span></button></div>`
  }).join('')}</section>`
}

export function connectionMarkup({ conn, key, open, meta, active, connected, metadata, address, unavailable, status, childrenHtml, hasMore, loading }) {
  return `<div class="nav-connection${active ? ' active' : ''}" data-connection="${esc(conn.id)}">
    <div class="nav-connection-row${active ? ' active' : ''}" data-connection-id="${esc(conn.id)}">
      <button type="button" class="nav-disclosure${open ? ' open' : ''}" data-expand-connection="${esc(conn.id)}" aria-label="${open ? '收起' : '展开'} ${esc(conn.name)}" aria-expanded="${open}">${svg('chevron')}</button>
      <button type="button" class="nav-connection-main" role="treeitem" data-select-connection="${esc(conn.id)}" data-focus-key="${esc(key)}" aria-level="1" aria-expanded="${open}" aria-selected="${active}" tabindex="-1" title="${esc(`${conn.name} · ${meta.label} · ${address} · ${status}`)}"><span class="nav-engine ${meta.cls}">${svg('connection')}</span><span class="nav-connection-copy"><span class="nav-connection-heading"><span class="nav-connection-name">${esc(conn.name || conn.id)}</span>${conn.readOnly ? '<span class="nav-readonly">只读</span>' : ''}</span><span class="nav-connection-detail">${esc(meta.label)} <span aria-hidden="true">·</span> ${esc(unavailable ? status : address)}</span></span><span class="nav-status-dot${connected ? ' online' : metadata ? ' browsing' : ''}" aria-label="${status}"></span></button>
    </div>${open ? `<div class="nav-connection-children" role="group">${childrenHtml}${hasMore ? `<button type="button" class="nav-scan-more" data-scan-more="${esc(conn.id)}" ${loading ? 'disabled' : ''}>继续扫描键</button>` : ''}</div>` : ''}
  </div>`
}

export function treeStateMarkup(kind, { message, key, query } = {}) {
  if (kind === 'unsupported') return `<div class="nav-tree-state" role="status">${esc(message)}</div>`
  if (kind === 'driver') return '<div class="nav-tree-state" role="status"><span>驱动不可用</span><button type="button" class="nav-small-button" data-driver-market>打开驱动市场</button></div>'
  if (kind === 'loading') return '<div class="nav-tree-state loading" role="status">正在读取对象…</div>'
  if (kind === 'error') return `<div class="nav-tree-state error" role="status"><span>${esc(message)}</span><button type="button" class="nav-small-button" data-load-node="${esc(key)}">重试</button></div>`
  if (kind === 'unloaded') return `<div class="nav-tree-state"><button type="button" class="nav-small-button" data-load-node="${esc(key)}">读取对象</button></div>`
  return `<div class="nav-tree-state">${query ? '没有匹配的已加载对象' : '没有可见对象'}</div>`
}

export function treeRowMarkup({ node, key, depth, open, selected, icon, childrenHtml }) {
    return `<div class="nav-tree-row${selected ? ' active' : ''}" data-node-key="${esc(node.key)}" style="--nav-depth:${depth}">
      ${node.expandable ? `<button type="button" class="nav-disclosure${open ? ' open' : ''}" data-toggle="${esc(node.key)}" aria-label="${open ? '收起' : '展开'} ${esc(node.label)}" aria-expanded="${open}">${svg('chevron')}</button>` : '<span class="nav-disclosure-placeholder"></span>'}
      <button type="button" class="nav-object-main" role="treeitem" data-object="${esc(node.name)}" data-node-key="${esc(node.key)}" data-focus-key="${esc(node.key)}" data-parent-key="${esc(key)}" aria-level="${depth + 1}" ${node.expandable ? `aria-expanded="${open}"` : ''} aria-selected="${selected}" tabindex="-1" title="${esc(`${node.label}${node.detail ? ` · ${node.detail}` : ''}`)}">${svg(icon)}<span class="nav-object-label">${esc(node.label)}</span><span class="nav-object-type">${esc(NODE_LABEL[node.type] || node.detail)}</span></button>
    </div>${open && node.expandable ? `<div class="nav-tree-children" role="group">${childrenHtml}</div>` : ''}`
}
