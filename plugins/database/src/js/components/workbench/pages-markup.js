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

export function welcomeMarkup({ hasConnections, recent, history, mode, drivers = [] }) {
  const driverTiles = drivers.map(driver => `<button type="button" data-start-driver="${esc(driver.id)}">
    <span class="ide-recent-mark">${connectionIcon(driver.id)}</span>
    <strong>${esc(driver.label || driver.id)}</strong>
    <small>${driver.defaultPort ? '端口 ' + esc(String(driver.defaultPort)) : driver.transport === 'file' ? '本地文件' : '新建连接'}</small>
    ${svgIcon('plus', { size: 16 })}
  </button>`).join('')
  const driverShelf = `<section class="ide-driver-shelf">
    <div class="ide-welcome-section-head"><h2>按类型新建连接</h2><button type="button" class="btn ghost sm" data-empty-driver>驱动市场</button></div>
    <div class="ide-home-drivers">${driverTiles || '<p class="ide-home-section-empty">请在驱动市场启用数据库驱动。</p>'}</div>
  </section>`
  const actions = [
    { icon: 'plus', title: hasConnections ? '新建查询' : mode === 'quick' ? '在桌面离线写查询' : '离线写查询', attr: 'data-empty-query' },
    { icon: 'connection', title: '新建连接', attr: 'data-empty-new' },
    { icon: 'import', title: '导入数据', attr: 'data-empty-import', shell: true },
    { icon: 'swap', title: '数据同步', attr: 'data-empty-sync', shell: true },
    { icon: 'compare', title: '数据比较', attr: 'data-empty-compare', shell: true }
  ]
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
  return `<section class="ide-welcome ide-welcome-ready">
    <header class="ide-starter">
      <h1>${hasConnections ? '数据库工作台' : '连接你的数据库'}</h1>
      <div class="ide-home-action-grid">
      ${actions.filter(action => hasConnections ? mode === 'shell' || !action.shell : !action.shell).map(action => `
        <button type="button" class="ide-home-action" ${action.attr}>
          <span class="ide-home-action-icon">${svgFilled(action.icon)}</span>${action.title}
        </button>`).join('')}
    </div>
    </header>
    ${!hasConnections ? driverShelf : ''}
    <div class="ide-home-columns">
      ${hasConnections ? `<section class="ide-home-section">
        <div class="ide-welcome-section-head"><h2>最近连接</h2><button type="button" class="btn ghost sm" data-home-connections>全部连接 ›</button></div>
        ${recentHtml}
      </section>` : `<section class="ide-home-section">
        <div class="ide-welcome-section-head"><h2>常用工具</h2></div>
        <button class="ide-start-link" type="button" data-documents>${svgIcon('documents')} 查询文档</button>
        <button class="ide-start-link" type="button" data-driver-settings>${svgIcon('settings')} 工作台设置</button>
      </section>`}
      <section class="ide-home-section">
        <div class="ide-welcome-section-head"><h2>最近查询</h2><button type="button" class="btn ghost sm" data-home-all-history>查询历史 ›</button></div>
        ${historyHtml || '<p class="ide-home-section-empty">执行查询后，最近的语句会显示在这里。</p>'}
      </section>
    </div>
    ${hasConnections ? driverShelf : ''}
    <div class="ide-welcome-hint"><span><kbd>⌘/Ctrl + T</kbd> 新建查询</span><span><kbd>⌘/Ctrl + Enter</kbd> 执行当前语句</span></div>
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
    return `<article class="wb-library-row" data-library-item="${esc(item.id)}" tabindex="0" aria-label="${esc(title.slice(0, 80))}，右键或按 Shift 加 F10 打开操作"><button type="button" data-open-document="${esc(item.id)}"><span class="wb-library-row-head"><strong>${esc(title.slice(0, 100))}</strong>${history ? `<span class="wb-library-status ${item.error ? 'error' : 'ok'}"><i></i>${status}</span>` : ''}</span><span class="wb-library-row-meta">${esc(meta)}</span><code>${esc(item.sql?.slice(0, 220) || '空白查询')}</code></button></article>`
  }).join('') || `<div class="pk-empty-state" role="status"><strong class="pk-empty-title">${hasItems ? '没有匹配的' : '暂无'}${labels.name}</strong></div>`
}

export function databaseOptionsMarkup(databases) {
  return `<div class="wb-command-list">${databases.map((db) => `<button data-db="${esc(db.name || db.label)}">${esc(db.name || db.label)}</button>`).join('') || '<p>当前驱动未返回数据库列表。</p>'}</div>`
}

export function queryTemplatesMarkup(templates) {
  return `<div class="wb-command-list">${templates.map((item, index) => `<button data-template="${index}">${esc(item.label)}</button>`).join('')}</div>`
}
