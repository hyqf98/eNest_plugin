/** SidePanel HTML only. Tree traversal, registry lookups and focus/state changes stay in render.js. */
import { ICON, svg, svgFilled, connectionIcon } from '../../icons.js'
import { objectColor, connectionColor } from '../../palette.js'
import { ENV_LABEL, DATABASE_SETTINGS_SECTIONS } from '../../constants.js'

/** HTML 文本转义（与全插件其它 esc/escape 副本实现一致：& < > " 四个字符） */

export function esc(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function railMarkup() {
  // 性能入口不在左竖条：它在右侧独立竖条上（和连接列对称），见 renderRightRail
  return `<div class="ide-rail-logo" aria-hidden="true">${svgFilled('connection')}</div><button type="button" class="ide-rail-button" data-shell-nav="home" data-tip="工作入口" aria-label="工作入口" title="工作入口">${svgFilled('home')}</button><button type="button" class="ide-rail-button" data-shell-nav="connections" data-tip="连接与对象" aria-label="连接与对象" title="连接与对象">${svgFilled('connection')}</button><button type="button" class="ide-rail-button" data-shell-nav="queries" data-tip="工作标签" aria-label="工作标签" title="工作标签">${svgFilled('console')}</button><button type="button" class="ide-rail-button" data-shell-nav="assistant" data-tip="助手与历史" aria-label="助手与历史" title="助手与历史">${svgFilled('sparkles')}</button><div class="ide-rail-spacer"></div><div class="ide-rail-divider"></div><button type="button" class="ide-rail-button" data-shell-nav="settings" data-tip="设置" aria-label="设置" title="设置">${svgFilled('settings')}</button><button type="button" class="ide-rail-button rail-collapse" data-nav-collapse data-tip="收起当前工具列" aria-label="收起当前工具列" title="收起当前工具列">${svgFilled('chevronRight')}</button>`
}

export function sidePanelMarkup() {
  const settingMeta = {
    'settings-appearance': ['外观', '跟随 eNest', 'settings'],
    'settings-editor': ['编辑器与查询', '字号、换行、执行', 'console'],
    'settings-layout': ['布局与数据', '分栏、表格、行数', 'table'],
    'settings-drivers': ['数据库驱动', '已安装驱动', 'connection'],
    'settings-shortcuts': ['快捷键', '录制与冲突', 'edit'],
    'settings-ai': ['AI 助手', '连接、写入确认', 'sparkles'],
    'settings-completion': ['SQL 补全', '表与字段提示', 'function'],
  }
  return `<div class="nav-shell">
      <div class="nav-browser">
        <div class="nav-toolbar"><label class="nav-search-box">${svg('search')}<input class="nav-search" data-el="search" type="search" placeholder="搜索连接或对象" aria-label="搜索连接或已加载对象" autocomplete="off"></label><button type="button" class="nav-icon-button" data-new-group aria-label="新建分组" title="新建分组">${svg('folder')}</button><button type="button" class="nav-icon-button" data-new aria-label="新建连接" title="新建连接">${svg('plus')}<span>新建连接</span></button></div>
        <div class="nav-connections" data-el="list" role="tree" aria-label="数据库连接与对象"></div>
      </div>
      <div class="ide-side-pane" data-el="sessionsPanel" hidden></div>
      <div class="ide-side-pane" data-el="driversPanel" hidden></div>
      <div class="nav-settings" data-el="settingsPanel" hidden>
        <header class="settings-context-head"><div><span>数据库插件</span><h2>设置</h2></div><span class="settings-save-pill">自动保存</span></header>
        <nav class="nav-settings-list wb-prefs-nav" aria-label="数据库设置目录">${DATABASE_SETTINGS_SECTIONS.map(([id, title]) => {
          const [label, meta, icon] = settingMeta[id] || [title, '', 'settings']
          return `<button type="button" data-settings-jump="${id}" aria-controls="${id}"><span class="row-icon">${svg(icon)}</span><span class="row-copy"><strong>${esc(label)}</strong><span>${esc(meta)}</span></span></button>`
        }).join('')}</nav>
        <footer class="settings-context-foot"><span>设置自动保存</span><span>仅影响本插件</span></footer>
      </div>
    </div>`
}

export function connectionGroupsMarkup({ searchHtml, groups, searchQuery, connectionCount, collapsedGroups = new Set() }) {
  return searchHtml + (groups.length
    ? groups.flatMap(({ group, groupId, groupLabel, groupIcon, connectionsHtml }) => {
      const count = (connectionsHtml.match(/class="nav-connection[" ]/g) || []).length
      const label = groupLabel || (group === 'favorite' ? '收藏' : ENV_LABEL[group] || group)
      // 默认连接不成组：没有分组标题，直接平铺，和自定义分组混排在同一层
      if (!groupId) return [connectionsHtml]
      const collapsible = !!groupId && !searchQuery
      const collapsed = collapsible && collapsedGroups.has(groupId)
      return [`<section class="nav-group${collapsed ? ' is-collapsed' : ''}" role="group" aria-label="${esc(label)}"${groupId ? ` data-connection-group="${esc(groupId)}"` : ''}><div class="nav-group-label"${collapsible ? ` data-group-label tabindex="0" role="button" aria-expanded="${!collapsed}"` : groupId ? ' data-group-label tabindex="0"' : ''}>${collapsible ? `<span class="nav-disclosure${collapsed ? '' : ' open'}" aria-hidden="true">${svg('chevron')}</span>` : ''}${groupIcon ? `<span class="nav-group-icon"><img src="${esc(groupIcon)}" alt=""></span>` : ''}<span>${esc(label)}</span><span class="nav-count">${count}</span></div>${collapsed ? '' : connectionsHtml}</section>`]
    }).join('')
    : searchQuery
      ? ''
      : connectionCount
        ? '<div class="nav-tree-state" role="status">未匹配连接或已加载对象</div>'
        : `<div class="empty-mini"><div class="empty-icon">${svg('connection')}</div><strong>还没有保存连接</strong><p>建立连接后即可浏览对象和运行查询。</p><div class="empty-mini-actions"><button type="button" class="btn sm primary" data-new>${svg('plus')}<span>新建连接</span></button><button type="button" class="btn sm" data-driver-market>浏览数据库驱动</button></div></div>`)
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
  if (kind === 'unsupported') return `<div class="nav-tree-state" role="status">${esc(message)}</div>`
  if (kind === 'driver') return '<div class="nav-tree-state" role="status"><span>驱动不可用</span><button type="button" class="nav-small-button" data-driver-market>打开驱动市场</button></div>'
  if (kind === 'loading') return '<div class="nav-tree-state loading" role="status">正在读取对象…</div>'
  if (kind === 'error') return `<div class="nav-tree-state error" role="status"><span>${esc(message)}</span><button type="button" class="nav-small-button" data-load-node="${esc(key)}">重试</button></div>`
  if (kind === 'unloaded') return `<div class="nav-tree-state"><button type="button" class="nav-small-button" data-load-node="${esc(key)}">读取对象</button></div>`
  return `<div class="nav-tree-state">${query ? '没有匹配的已加载对象' : '没有可见对象'}</div>`
}

export function treeRowMarkup({ node, key, depth, open, selected, icon, childrenHtml }) {
    // 有备注才弹提示（文字没被截断也要弹）；没有备注就不设任何提示属性
    const tip = node.comment ? `${node.label} · ${node.comment}` : ''
    return `<div class="nav-tree-row${selected ? ' active' : ''}" data-node-key="${esc(node.key)}" style="--nav-depth:${depth};--object:${esc(objectColor(node.type, node.label))}">
      ${node.expandable ? `<button type="button" class="nav-disclosure${open ? ' open' : ''}" data-toggle="${esc(node.key)}" aria-label="${open ? '收起' : '展开'} ${esc(node.label)}" aria-expanded="${open}">${svg('chevron')}</button>` : '<span class="nav-disclosure-placeholder"></span>'}
      <button type="button" class="nav-object-main" role="treeitem" data-object="${esc(node.name)}" data-node-key="${esc(node.key)}" data-focus-key="${esc(node.key)}" data-parent-key="${esc(key)}" aria-level="${depth + 1}" ${node.expandable ? `aria-expanded="${open}"` : ''} aria-selected="${selected}" tabindex="-1"${tip ? ` data-tip="${esc(tip)}" data-tip-always` : ''}><span class="nav-object-icon nav-kind-${esc(node.type)}">${svg(icon)}</span><span class="nav-object-label">${esc(node.label)}</span></button>
    </div>${open && node.expandable ? `<div class="nav-tree-children" role="group" data-children-key="${esc(node.key)}">${childrenHtml}</div>` : ''}`
}
