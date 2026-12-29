/** SidePanel HTML only. Tree traversal, registry lookups and focus/state changes stay in render.js. */
import { ICON, svg, svgFilled, connectionIcon } from '../../icons.js'
import { objectColor, connectionColor } from '../../palette.js'
import { DATABASE_SETTINGS_SECTIONS } from '../../constants.js'

/** HTML 文本转义（与全插件其它 esc/escape 副本实现一致：& < > " 四个字符） */

export function esc(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function railMarkup() {
  return `<button type="button" class="ide-rail-button" data-shell-nav="home" data-tip="工作入口" aria-label="工作入口" title="工作入口">${svgFilled('home')}</button><button type="button" class="ide-rail-button" data-shell-nav="connections" data-tip="连接与对象" aria-label="连接与对象" title="连接与对象">${svgFilled('connection')}</button><button type="button" class="ide-rail-button" data-shell-nav="queries" data-tip="工作标签" aria-label="工作标签" title="工作标签">${svgFilled('console')}</button><button type="button" class="ide-rail-button" data-shell-nav="assistant" data-tip="助手与历史" aria-label="助手与历史" title="助手与历史">${svgFilled('sparkles')}</button><div class="ide-rail-spacer"></div><div class="ide-rail-divider"></div><button type="button" class="ide-rail-button" data-shell-nav="settings" data-tip="设置" aria-label="设置" title="设置">${svgFilled('settings')}</button><button type="button" class="ide-rail-button rail-collapse" data-nav-collapse data-tip="收起当前工具列" aria-label="收起当前工具列" title="收起当前工具列">${svgFilled('chevronRight')}</button>`
}

export function sidePanelMarkup() {
  const settingIcons = {
    'settings-appearance': 'settings',
    'settings-editor': 'console',
    'settings-layout': 'table',
    'settings-drivers': 'connection',
    'settings-shortcuts': 'edit',
    'settings-ai': 'sparkles',
    'settings-completion': 'function'
  }
  return `<div class="nav-shell">
      <div class="nav-browser">
        <div class="nav-toolbar"><label class="nav-search-box">${svg('search')}<input class="nav-search" data-el="search" type="search" placeholder="搜索连接或对象" aria-label="搜索连接或已加载对象" autocomplete="off"></label><button type="button" class="nav-icon-button" data-new-group aria-label="新建分组" title="新建分组">${svg('folder')}</button><button type="button" class="nav-icon-button" data-new aria-label="新建连接" title="新建连接">${svg('plus')}<span>新建连接</span></button></div>
        <div class="nav-connections" data-el="list" role="tree" aria-label="数据库连接与对象"></div>
      </div>
      <div class="ide-side-pane" data-el="sessionsPanel" hidden></div>
      <div class="ide-side-pane" data-el="driversPanel" hidden></div>
      <div class="nav-settings" data-el="settingsPanel" hidden>
        <nav class="nav-settings-list" aria-label="设置分类">${DATABASE_SETTINGS_SECTIONS.map(([id, title]) =>
          `<button type="button" data-settings-jump="${id}" aria-controls="${id}">${svg(settingIcons[id])}<span>${esc(title)}</span></button>`
        ).join('')}</nav>
      </div>
    </div>`
}

export function connectionGroupsMarkup({ searchHtml, groups, searchQuery, connectionCount, collapsedGroups = new Set() }) {
  return searchHtml + (groups.length
    ? groups.flatMap(({ groupId, groupLabel, groupIcon, count, connectionsHtml }) => {
      if (!groupId) return [connectionsHtml]
      const label = esc(groupLabel || '未命名分组')
      const collapsed = !searchQuery && collapsedGroups.has(groupId)
      const icon = groupIcon
        ? `<span class="nav-group-icon"><img src="${esc(groupIcon)}" alt=""></span>`
        : `<span class="nav-group-folder" aria-hidden="true">${svg('folder')}</span>`
      return [`<section class="nav-group${collapsed ? ' is-collapsed' : ''}" role="group" aria-label="${label}" data-connection-group="${esc(groupId)}">
        <button type="button" class="nav-group-label" data-group-label aria-expanded="${!collapsed}">
          ${searchQuery ? '' : `<span class="nav-disclosure${collapsed ? '' : ' open'}" aria-hidden="true">${svg('chevron')}</span>`}
          ${icon}<span class="nav-group-name">${label}</span><span class="nav-count">${count}</span>
        </button>${collapsed ? '' : connectionsHtml}
      </section>`]
    }).join('')
    : searchQuery
      ? ''
      : connectionCount
        ? '<div class="nav-tree-state pk-empty-state is-compact" role="status"><span>未匹配连接或已加载对象</span></div>'
        : `<div class="empty-mini pk-empty-state"><div class="empty-icon pk-empty-icon">${svg('connection')}</div><strong>还没有保存连接</strong><p>建立连接后即可浏览对象和运行查询。</p><div class="empty-mini-actions"><button type="button" class="btn sm primary" data-new>${svg('plus')}<span>新建连接</span></button><button type="button" class="btn sm" data-driver-market>浏览数据库驱动</button></div></div>`)
}

export function sessionsMarkup(tabs, activeId) {
  return `<div class="ide-side-pane-head"><span>会话</span><span class="spacer"></span><button type="button" class="nav-icon-button" data-nav="connections" aria-label="返回连接">${svg('chevron')}</button></div><div class="ide-side-pane-body">${tabs.length ? tabs.map((tab) => {
    const running = tab.running, transaction = tab.transaction
    return `<button type="button" class="ide-side-row ${activeId === tab.id ? 'active' : ''}" data-session-row="${esc(tab.id)}" title="${esc(tab.title)}">${tab.iconHtml}<span class="ide-side-row-copy"><strong>${esc(tab.title)}</strong><span>${esc(tab.description)}</span></span>${running ? '<span class="enest-runner" aria-hidden="true"></span>' : transaction ? '<span class="dot" aria-label="事务中"></span>' : ''}</button>`
  }).join('') : '<div class="pk-empty-state is-compact"><span>尚未打开控制台</span></div>'}</div>`
}

export function driversMarkup(drivers) {
  return `<div class="ide-side-pane-head"><span>驱动</span><span class="spacer"></span><button type="button" class="nav-icon-button" data-nav="connections" aria-label="返回连接">${svg('chevron')}</button></div><div class="ide-side-pane-body">${drivers.map((driver) => `<button type="button" class="ide-side-row" data-driver-settings="${esc(driver.id)}"><span class="nav-icon d-${esc(driver.cls)}">${svg('connection')}</span><span class="ide-side-row-copy"><strong>${esc(driver.label)}</strong><span>${esc(driver.detail || '')}</span></span></button>`).join('') || '<div class="pk-empty-state is-compact"><span>尚未安装数据库驱动</span></div>'}</div><div class="ide-side-pane-foot"><button type="button" class="nav-small-button" data-driver-market>打开驱动市场</button></div>`
}

export function searchResultsMarkup(search, selectedKey) {
  if (!search || !search.query) return ''
  if (!search.items.length && search.loading) return '<div class="pk-loading-state is-compact" role="status">正在搜索未展开的对象…</div>'
  if (!search.items.length) return '<div class="nav-tree-state pk-empty-state is-compact" role="status"><span>未找到匹配的对象</span></div>'
  return `<section class="nav-group nav-search-results" role="group" aria-label="搜索结果"><div class="nav-group-label">搜索结果 <span class="nav-count">${search.items.length}</span></div>${search.items.map(({ conn, node }) => {
    const selected = selectedKey === node.key, icon = ICON[node.type] ? node.type : 'table'
    return `<div class="nav-tree-row nav-search-row${selected ? ' active' : ''}" data-node-key="${esc(node.key)}" data-search-hit="${esc(conn.id)}"><span class="nav-disclosure-placeholder"></span><button type="button" class="nav-object-main" role="treeitem" data-object="${esc(node.name)}" data-node-key="${esc(node.key)}" data-focus-key="${esc(node.key)}" aria-level="1" aria-selected="${selected}" tabindex="-1" title="${esc(`${conn.name} · ${node.database || ''} · ${node.label}`)}"><span class="nav-object-icon nav-kind-${esc(node.type)}" style="--object:${esc(objectColor(node.type, node.label))}">${svg(icon)}</span><span class="nav-object-label">${esc(node.label)}</span><span class="nav-object-type">${esc([node.database, conn.name].filter(Boolean).join(' · '))}</span></button></div>`
  }).join('')}</section>`
}

export function connectionMarkup({ conn, key, open, meta, active, connected, metadata, address, unavailable, status, childrenHtml, hasMore, loading }) {
  return `<div class="nav-connection${active ? ' active' : ''}" data-connection="${esc(conn.id)}">
    <div class="nav-connection-row${active ? ' active' : ''}" data-connection-id="${esc(conn.id)}" style="--engine:${esc(connectionColor(conn))}">
      <button type="button" class="nav-disclosure${open ? ' open' : ''}" data-expand-connection="${esc(conn.id)}" aria-label="${open ? '收起' : '展开'} ${esc(conn.name)}" aria-expanded="${open}">${svg('chevron')}</button>
      <button type="button" class="nav-connection-main" role="treeitem" data-select-connection="${esc(conn.id)}" data-focus-key="${esc(key)}" aria-level="1" aria-expanded="${open}" aria-selected="${active}" tabindex="-1" title="${esc([conn.name, meta.label, address, status].filter(Boolean).join(' · '))}"><span class="nav-engine">${connectionIcon(conn.driver, conn.icon)}</span><span class="nav-connection-copy"><span class="nav-connection-heading"><span class="nav-connection-name">${esc(conn.name || conn.id)}</span>${conn.readOnly ? '<span class="nav-readonly">只读</span>' : ''}</span><span class="nav-connection-detail">${esc(meta.label)} <span aria-hidden="true">·</span> ${esc(unavailable ? status : address)}</span></span></button>
    </div>${open ? `<div class="nav-connection-children" role="group" data-children-key="${esc(key)}">${childrenHtml}${hasMore ? `<button type="button" class="nav-scan-more" data-scan-more="${esc(conn.id)}" ${loading ? 'disabled' : ''}>继续扫描键</button>` : ''}</div>` : ''}
  </div>`
}

export function treeStateMarkup(kind, { message, key, query } = {}) {
  if (kind === 'unsupported') return `<div class="nav-tree-state pk-empty-state is-compact" role="status"><span>${esc(message)}</span></div>`
  if (kind === 'driver') return '<div class="nav-tree-state pk-empty-state is-compact" role="status"><span>驱动不可用</span><button type="button" class="nav-small-button" data-driver-market>打开驱动市场</button></div>'
  if (kind === 'loading') return '<div class="pk-loading-state is-compact" role="status">正在读取对象…</div>'
  if (kind === 'error') return `<div class="nav-tree-state error pk-empty-state is-compact" role="status"><span>${esc(message)}</span><button type="button" class="nav-small-button" data-load-node="${esc(key)}">重试</button></div>`
  if (kind === 'unloaded') return `<div class="nav-tree-state"><button type="button" class="nav-small-button" data-load-node="${esc(key)}">读取对象</button></div>`
  return `<div class="nav-tree-state pk-empty-state is-compact"><span>${query ? '没有匹配的已加载对象' : '没有可见对象'}</span></div>`
}

export function treeRowMarkup({ node, key, depth, open, selected, icon, childrenHtml }) {
    // 有备注才弹提示（文字没被截断也要弹）；没有备注就不设任何提示属性
    const tip = node.comment ? `${node.label} · ${node.comment}` : ''
    return `<div class="nav-tree-row${selected ? ' active' : ''}" data-node-key="${esc(node.key)}" style="--nav-depth:${depth};--object:${esc(objectColor(node.type, node.label))}">
      ${node.expandable ? `<button type="button" class="nav-disclosure${open ? ' open' : ''}" data-toggle="${esc(node.key)}" aria-label="${open ? '收起' : '展开'} ${esc(node.label)}" aria-expanded="${open}">${svg('chevron')}</button>` : '<span class="nav-disclosure-placeholder"></span>'}
      <button type="button" class="nav-object-main" role="treeitem" data-object="${esc(node.name)}" data-node-key="${esc(node.key)}" data-focus-key="${esc(node.key)}" data-parent-key="${esc(key)}" aria-level="${depth + 1}" ${node.expandable ? `aria-expanded="${open}"` : ''} aria-selected="${selected}" tabindex="-1"${tip ? ` data-tip="${esc(tip)}" data-tip-always` : ''}><span class="nav-object-icon nav-kind-${esc(node.type)}">${svg(icon)}</span><span class="nav-object-label">${esc(node.label)}</span></button>
    </div>${open && node.expandable ? `<div class="nav-tree-children" role="group" data-children-key="${esc(node.key)}">${childrenHtml}</div>` : ''}`
}
