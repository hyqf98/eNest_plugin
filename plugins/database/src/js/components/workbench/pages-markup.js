/** Pure HTML builders. Callers provide display data; storage, events and async work stay in controllers. */

import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { svgIcon, svgFilled, connectionIcon } from '@db/icons.js'
import { connectionColor } from '@db/palette.js'

/** 上次连接的相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前；没连过显示空 */
function relativeTime(ts) {
  if (!ts) return '未连接'
  const diff = Date.now() - ts
  if (diff < 60e3) return '刚刚'
  if (diff < 3600e3) return `${Math.floor(diff / 60e3)} 分钟前`
  if (diff < 86400e3) return `${Math.floor(diff / 3600e3)} 小时前`
  if (diff < 30 * 86400e3) return `${Math.floor(diff / 86400e3)} 天前`
  return new Date(ts).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

export function databaseLoadingMarkup() {
  return '<div class="pk-loading-state" role="status">正在读取数据库…</div>'
}

export function objectBarMarkup({ tab, connectionName, loading, browse, quick }) {
  const identity = `<div class="wb-object-identity"><strong>${esc(tab.objectName)}</strong><span>${esc([connectionName, tab.database, tab.schema].filter(Boolean).join(' / '))}</span></div>`
  if (!browse) return identity
  if (quick) return `${identity}<button class="btn" data-object-refresh ${loading ? 'disabled' : ''}>${loading ? '读取中…' : '重新读取'}</button>`
  return `${identity}<div class="wb-segmented" role="tablist" aria-label="对象视图"><button role="tab" aria-selected="${tab.view !== 'structure'}" data-object-view="data">数据</button><button role="tab" aria-selected="${tab.view === 'structure'}" data-object-view="structure">结构</button></div>`
}

export function objectStateMarkup({ loading, error }) {
  if (loading) return '正在读取数据…'
  return `<strong class="pk-empty-title">${error ? '无法读取数据' : '尚未读取数据'}</strong>${error ? `<p class="pk-empty-hint">${esc(error)}</p>` : ''}`
}

export function quickSessionMarkup() {
  return '<span class="wb-session-note" role="status">桌面控制台 · 只读预览</span><span class="spacer"></span><button class="btn" data-action="newQuick" title="创建空白、独立、只读的快捷控制台">新建快捷查询</button>'
}

/** 有可用连接时，桌面把导入、同步和比较放在手边。快捷窗和空工作台优先提供文档与驱动。 */
export function welcomeMarkup({ hasConnections, recent, history, mode, drivers = [] }) {
  const queryTitle = hasConnections ? '新建查询' : mode === 'quick' ? '在桌面离线写查询' : '离线写查询'
  const showDataTools = mode === 'shell' && hasConnections
  const libraryTools = [
    { icon: 'documents', title: '查询文档', attr: 'data-documents' },
    { icon: 'layers', title: '驱动市场', attr: 'data-empty-driver' },
  ]
  const dataTools = [
    { icon: 'import', title: '导入数据', attr: 'data-empty-import' },
    { icon: 'swap', title: '数据同步', attr: 'data-empty-sync' },
    { icon: 'compare', title: '数据比较', attr: 'data-empty-compare' },
  ]
  const actions = [
    { icon: 'connection', title: '新建连接', attr: 'data-empty-new' },
    { icon: 'console', title: queryTitle, attr: 'data-empty-query' },
    ...(showDataTools ? dataTools : []),
  ]
  const links = [
    ...libraryTools,
    { icon: 'settings', title: '工作台设置', attr: 'data-driver-settings' },
  ]
  const shortcuts = actions.map(action => {
    const button = `<button type="button" class="ide-home-action" ${action.attr}>
      <span class="ide-home-action-icon">${svgFilled(action.icon)}</span>${action.title}
    </button>`
    if (action.attr !== 'data-empty-new' || drivers.length < 2) return button
    return `<div class="ide-home-create">
      ${button}
      <button type="button" data-home-drivers aria-haspopup="menu" title="选择数据库类型" aria-label="选择数据库类型">${svgIcon('chevronDown')}</button>
    </div>`
  }).join('')
  const recentHtml = recent.map((conn) => {
    const detail = [conn.driverLabel, conn.groupName, conn.host || conn.database].filter(Boolean).join(' · ')
    return `<button type="button" class="ide-recent-card" data-recent-connection="${esc(conn.id)}" style="--engine:${esc(connectionColor(conn))}">
      <span class="ide-recent-mark">${connectionIcon(conn.driver, conn.icon)}</span>
      <span class="ide-recent-main"><strong>${esc(conn.name || conn.id)}${conn.readOnly ? '<em class="ide-recent-tag">只读</em>' : ''}</strong><small>${esc(detail)}</small></span>
      <time>${esc(relativeTime(conn.lastConnectedAt))}</time>
    </button>`
  }).join('')
  const historyHtml = history.map((item) => {
    const result = item.error ? '执行失败' : item.rowCount != null ? `${item.rowCount} 行` : '执行成功'
    return `<button type="button" class="ide-history-mini" data-home-history="${esc(item.id)}" title="在新查询中打开草稿">
      <i class="${item.error ? 'danger' : 'ok'}"></i>
      <span><strong>${esc(item.title)}</strong><small>${esc([item.connectionName, result, item.dateLabel].filter(Boolean).join(' · '))}</small></span>
    </button>`
  }).join('')
  return `<section class="ide-welcome">
    <header class="ide-starter">
      <h1><img src="./assets/market/icon.svg" alt="" draggable="false">数据库工作台</h1>
      <div class="ide-home-action-grid">${shortcuts}</div>
    </header>
    <div class="ide-home-columns">
      <section class="ide-home-section">
        <div class="ide-welcome-section-head"><h2>最近连接</h2><button type="button" data-home-connections>全部连接${svgIcon('chevron')}</button></div>
        ${recentHtml ? `<div class="ide-home-list">${recentHtml}</div>` : `<p class="pk-empty-state">${svgIcon('connection')}暂无最近连接</p>`}
      </section>
      <section class="ide-home-section">
        <div class="ide-welcome-section-head"><h2>执行历史</h2><button type="button" data-home-all-history>全部历史${svgIcon('chevron')}</button></div>
        ${historyHtml ? `<div class="ide-home-list">${historyHtml}</div>` : `<p class="pk-empty-state">${svgIcon('history')}暂无执行历史</p>`}
      </section>
    </div>
    <footer class="ide-welcome-footer">
      <div class="ide-welcome-hint"><span><kbd>⌘/Ctrl + T</kbd> 新建查询</span><span><kbd>⌘/Ctrl + Enter</kbd> 执行当前语句</span></div>
      <div class="ide-home-links">${links.map(action => `<button type="button" ${action.attr}>${svgIcon(action.icon)}${action.title}</button>`).join('')}</div>
    </footer>
  </section>`
}

export function libraryMarkup({ sections, sub, labels }) {
  return `<div class="wb-library-toolbar"><nav class="wb-library-tabs" role="tablist" aria-label="文档与历史">${sections.map(([id, label, count]) => `<button type="button" role="tab" id="db-library-${id}" aria-selected="${sub === id}" aria-controls="db-library-results" tabindex="${sub === id ? 0 : -1}" data-library-tab="${id}">${label}<span class="wb-library-count">${count}</span></button>`).join('')}</nav><label class="wb-library-search">${svgIcon('search', { size: 14 })}<input class="wb-search" type="search" placeholder="${labels.search}" aria-label="${labels.search}"></label></div><div class="wb-library" id="db-library-results" role="tabpanel" aria-labelledby="db-library-${sub}"></div>`
}

export function libraryRowsMarkup({ filtered, hasItems, labels, sub = 'documents' }) {
  return filtered.map((item) => {
    const history = sub === 'history'
    const status = history ? (item.error ? '失败' : '成功') : ''
    const meta = history
      ? [item.rowCount != null ? `${item.rowCount} 行` : '', item.durationMs != null ? `${item.durationMs} ms` : '', item.dateLabel].filter(Boolean).join(' · ')
      : [item.connectionName, item.dateLabel].filter(Boolean).join(' · ')
    const title = history ? (item.sessionName || item.connectionName || '查询历史') : item.title
    return `<article class="wb-library-row" data-library-item="${esc(item.id)}" tabindex="0" aria-label="${esc(title.slice(0, 80))}，右键或按 Shift 加 F10 打开操作"><button type="button" data-open-document="${esc(item.id)}" title="${history ? '带入草稿' : '打开原标签'}"><span class="wb-library-row-head"><strong>${esc(title.slice(0, 100))}</strong>${history ? `<span class="wb-library-status ${item.error ? 'error' : 'ok'}"><i></i>${status}</span>` : ''}</span><span class="wb-library-row-meta">${esc(meta)}</span><code>${esc(item.sql?.slice(0, 220) || '空白查询')}</code></button></article>`
  }).join('') || `<div class="pk-empty-state" role="status"><strong class="pk-empty-title">${hasItems ? '没有匹配的' : '暂无'}${labels.name}</strong></div>`
}

export function databaseOptionsMarkup(databases) {
  return `<div class="wb-command-list">${databases.map((db) => `<button data-db="${esc(db.name || db.label)}">${esc(db.name || db.label)}</button>`).join('') || '<div class="pk-empty-state is-compact"><span>当前驱动未返回数据库列表。</span></div>'}</div>`
}

export function queryTemplatesMarkup(templates) {
  return `<div class="wb-command-list">${templates.map((item, index) => `<button data-template="${index}">${esc(item.label)}</button>`).join('')}</div>`
}
