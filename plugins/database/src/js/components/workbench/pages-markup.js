/** Pure HTML builders. Callers provide display data; storage, events and async work stay in controllers. */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { svgIcon } from '@db/icons.js'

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

export function welcomeMarkup({ hasConnections, title, description, recent, history = [], mode }) {
  if (!hasConnections) {
    return `<section class="ide-welcome ide-welcome-empty">
      <div class="ide-home-empty-card">
        <div class="ide-home-empty-icon">${svgIcon('connection', { size: 28 })}</div>
        <span class="ide-welcome-eyebrow">工作入口</span>
        <h1>从第一条数据库连接开始。</h1>
        <p>添加连接后可以浏览对象、编写查询并查看结果。连接只保存在本机，由 eNest 的密钥库保护账号信息。</p>
        <div class="ide-home-empty-actions">
          <button type="button" class="btn primary" data-empty-new>${svgIcon('plus', { size: 15 })}<span>建立连接</span></button>
          <button type="button" class="btn" data-empty-driver>${svgIcon('connection', { size: 15 })}<span>安装驱动</span></button>
        </div>
        <div class="ide-home-steps">
          <span><i>1</i>选择数据库类型</span>
          <span><i>2</i>测试连接</span>
          <span><i>3</i>运行第一条查询</span>
        </div>
      </div>
    </section>`
  }
  const recentHtml = recent.length
    ? recent.map((conn) => `<button type="button" class="ide-recent-card" data-recent-connection="${esc(conn.id)}"><span class="ide-recent-mark">${esc((conn.driver || 'DB').slice(0, 2).toUpperCase())}</span><span class="ide-recent-main"><strong>${esc(conn.name || conn.id)}</strong><small>${esc([conn.driverLabel, conn.env === 'prod' ? '生产' : conn.env === 'staging' ? '预发' : conn.env === 'test' ? '测试' : '开发', conn.host || conn.database || ''].filter(Boolean).join(' · '))}</small></span><span class="ide-recent-arrow">›</span></button>`).join('')
    : '<div class="ide-home-section-empty">还没有保存的连接</div>'
  const historyHtml = history.length
    ? history.map((item) => `<button type="button" class="ide-history-mini" data-home-history="${esc(item.id)}"><i class="${item.error ? 'danger' : 'ok'}"></i><span><strong>${esc(item.title)}</strong><small>${esc([item.error ? '执行失败' : item.rowCount != null ? `${item.rowCount} 行` : '', item.dateLabel].filter(Boolean).join(' · '))}</small></span><time>${esc(item.dateLabel?.split(' ')[0] || '')}</time></button>`).join('')
    : '<div class="ide-home-section-empty">运行查询后，最近历史会出现在这里</div>'
  return `<section class="ide-welcome ide-welcome-ready">
    <header class="ide-home-hero">
      <div><span class="ide-welcome-eyebrow">工作入口</span><h1>${title}</h1><p>${description} 连接只会在你选择后打开。</p></div>
      <span class="ide-home-shortcut"><span>命令面板</span><kbd>⌘ ⇧ P</kbd></span>
    </header>
    <div class="ide-home-action-grid">
      <button type="button" class="ide-home-action primary" data-empty-query><span class="ide-home-action-icon">${svgIcon('plus', { size: 18 })}</span><span><strong>新建查询</strong><small>从当前连接开始编辑</small></span></button>
      <button type="button" class="ide-home-action" data-empty-new><span class="ide-home-action-icon">${svgIcon('connection', { size: 18 })}</span><span><strong>建立连接</strong><small>在完整工作区完成配置</small></span></button>
      ${mode === 'shell' ? `<button type="button" class="ide-home-action" data-empty-import><span class="ide-home-action-icon">${svgIcon('documents', { size: 18 })}</span><span><strong>导入数据</strong><small>在主区完成 CSV 导入</small></span></button><button type="button" class="ide-home-action" data-empty-compare><span class="ide-home-action-icon">${svgIcon('compare', { size: 18 })}</span><span><strong>数据比较</strong><small>对照结构与数据的差异</small></span></button>` : ''}
    </div>
    <div class="ide-home-columns">
      <section class="ide-home-section"><div class="ide-welcome-section-head"><h2>最近连接</h2><button type="button" class="btn ghost sm" data-home-connections>全部连接 ›</button></div><div class="ide-recent-list">${recentHtml}</div></section>
      <section class="ide-home-section"><div class="ide-welcome-section-head"><h2>最近的查询</h2><button type="button" class="btn ghost sm" data-home-all-history>查询历史 ›</button></div><div class="ide-history-mini-list">${historyHtml}</div></section>
    </div>
    <p class="ide-welcome-hint"><kbd>⌘/Ctrl + Enter</kbd> 执行当前语句 · <kbd>⌘/Ctrl + T</kbd> 新建查询 · 连接与历史不会自动恢复</p>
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
