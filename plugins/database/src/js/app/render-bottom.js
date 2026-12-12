/**
 * render-bottom.js — 底部工具窗口渲染：结果 Tab 与「消息」页切换、窗口标题栏（含服务器分页器槽位）、消息摘要、窗口可见性、Quick 结果条、服务器分页器。
 * 跨文件的 UI 回调经 rt.ui 注入（由 app/wire.js 汇合）。
 */

import { rt } from '@db/runtime.js'
import { state, getResultState, setUiPref } from '@db/store.js'
import { exportResult } from '@db/importExport.js'
import { clipboardWrite } from '@db/api.js'
import { currentEditor, currentConnection, quickDesktopPreview } from '@db/services/context.js'
import { captureVisibleGrid, loadResultIntoGrid, fetchTablePage } from '@db/services/results.js'
import { activeWorkspaceTab } from '@db/workspaceState.js'
import { bottomHeadMarkup, renderMessages, quickResultBarMarkup, quickFilterMarkup, serverPagerMarkup } from '@db/app/templates/bottom-panel.js'

export function renderResultTabs() {
  captureVisibleGrid()
  const ed = currentEditor()
  const rs = ed ? getResultState(ed.id) : null
  const tabs = rs?.tabs || []
  const hasData = tabs.length > 0
  // 「消息」视图是单个编辑器的查看状态：切到别的编辑器 / 新一轮执行时回到网格
  if (rs && rs.bottomView !== rt.bottomView) { if (rs.bottomView === undefined) rt.bottomView = 'results'; else rt.bottomView = rs.bottomView }
  // 结果列表：执行并拿到数据后才显示底部工具窗口
  setResultsVisible(hasData)
  // 旧的内嵌 .result-tabs 行不再使用（Tab 已进窗口标题栏）
  rt.dom.results?.querySelector('.result-tabs')?.remove()
  if (!hasData) {
    loadResultIntoGrid()
    return
  }
  loadResultIntoGrid()
  renderBottomHead()
}

export function renderBottomHead() {
  const head = rt.dom.bottomHead
  if (!head) return
  if (rt.dom.bottom?.hidden) { head.innerHTML = ''; return }
  const ed = currentEditor()
  const rs = ed ? getResultState(ed.id) : null
  const tabs = rs?.tabs || []
  const active = tabs[rs?.activeTab || 0]
  // 窗口标题栏只放窗口级信息：未提交变更数、截断提示。行数 / 耗时 / 表名由网格自己的 grid-bar 显示，不重复。
  const meta = []
  if (active?.result?.truncated) meta.push(`<span class="ide-meta-warn">已达行数上限</span>`)
  const dirty = rt.grid?.pendingChanges?.().length || 0
  if (dirty) meta.push(`<span class="ide-meta-warn">${dirty} 项未提交</span>`)
  head.innerHTML = bottomHeadMarkup({ tabs, activeTab: rs.activeTab, bottomView: rt.bottomView, meta, objectData: rt.workbench?.page === 'object' && activeWorkspaceTab()?.kind === 'object' })
  // 标题栏重建后把服务器分页器填回槽位（renderServerPager 自己会找这个槽位）
  if (tabs[rs.activeTab]?.browse) renderServerPager(tabs[rs.activeTab])
  // 「消息」视图：网格 / 分页器隐藏，只显示执行摘要与错误
  const messages = rt.dom.results.querySelector('.ide-messages')
  if (rt.bottomView === 'messages') {
    if (!messages) {
      const panel = document.createElement('div'); panel.className = 'ide-messages'
      rt.dom.results.append(panel)
    }
    rt.dom.results.querySelector('.ide-messages').innerHTML = renderMessages(rs, ed)
    rt.dom.results.classList.add('ide-showing-messages')
  } else {
    rt.dom.results.classList.remove('ide-showing-messages')
    messages?.remove()
  }
  head.querySelectorAll('[data-rt]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.rt === 'messages') { rt.bottomView = 'messages'; rs.bottomView = 'messages'; renderBottomHead(); return }
    rt.bottomView = 'results'; rs.bottomView = 'results'
    rs.activeTab = Number(b.dataset.rt)
    loadResultIntoGrid()
    renderResultTabs()
  }))
  head.querySelector('[data-bottom=hide]')?.addEventListener('click', () => {
    state.ui.bottomHidden = true
    setUiPref('bottomHidden', true)
    applyBottomVisibility()
  })
}

export function applyBottomVisibility() {
  const ed = currentEditor(), rs = ed ? getResultState(ed.id) : null
  const hasData = !!(rs?.tabs?.length)
  const page = rt.workbench?.page
  const tab = activeWorkspaceTab()
  if (rs?.revealOnActivate && page === 'query' && tab?.editorId === ed.id) {
    rs.revealOnActivate = false
    if (hasData && state.ui.bottomHidden) setUiPref('bottomHidden', false)
  }
  // 对象数据 Tab 没有编辑器，窗口必须显示（用户隐藏的是查询 Tab 下的结果窗口）；结构子视图下不显示数据窗口
  const objectData = tab?.kind === 'object' && page === 'object'
  const show = hasData && (objectData || (page === 'query' && !state.ui.bottomHidden))
  if (!show || rt.workbench?.mode !== 'quick') document.querySelector('#app').dataset.quickResults = ''
  if (rt.dom.bottom) rt.dom.bottom.hidden = !show
  if (rt.dom.resizerBottom) rt.dom.resizerBottom.hidden = !show
  renderBottomHead()
}

export function setResultsVisible(visible) {
  if (rt.dom.results) rt.dom.results.hidden = !visible
  applyBottomVisibility()
}

export function renderQuickResultBar(tab) {
  rt.dom.results.querySelector('.wb-quick-results-bar')?.remove()
  rt.dom.results.querySelector('.wb-quick-filter')?.remove()
  if (!tab?.result) document.querySelector('#app').dataset.quickResults = ''
  if (rt.workbench?.mode !== 'quick' || !tab?.result) return
  const remote = !!tab.browse && !quickDesktopPreview()
  const bar = document.createElement('div'); bar.className = 'wb-quick-results-bar'
  const expanded = document.querySelector('#app').dataset.quickResults === 'expanded'
  const resultMeta = [`${remote ? '当前页' : '已加载'} ${tab.result.rows?.length || 0} 行`]
  if (tab.result.durationMs != null) resultMeta.push(`${tab.result.durationMs} ms`)
  if (tab.result.truncated) resultMeta.push('已截断')
  bar.innerHTML = quickResultBarMarkup(resultMeta.join(' · '), remote, expanded)
  rt.dom.results.prepend(bar)
  bar.querySelector('[data-expand-results]').onclick = () => { document.querySelector('#app').dataset.quickResults = expanded ? '' : 'expanded'; renderQuickResultBar(tab); rt.editor.instance?.layout() }
  bar.querySelector('[data-copy-results]').onclick = async () => { const { cols, rows } = rt.grid.getExportData('all'); const stringify = (value) => value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value); await clipboardWrite([cols.map((col) => col.name || col), ...rows].map((row) => row.map(stringify).join('\t')).join('\n')); rt.ui.showLocalToast('已复制当前结果', 'success') }
  bar.querySelector('[data-export-results]').onclick = () => { const { cols, rows } = rt.grid.getExportData('all'); void exportResult('csv', cols, rows, rt.grid.tableRef, { ...state.ui, driver: currentConnection()?.driver }) }
  if (!expanded || !tab.result.columns?.length) return
  const filter = document.createElement('form'); filter.className = 'wb-quick-filter'
  const names = tab.result.columns.map((column) => column.name || column)
  const activeColumn = remote ? tab.quickFilter?.column || names[0] : names[Object.keys(rt.grid.filters)[0] || 0]
  const activeText = remote ? tab.quickFilter?.text || '' : Object.values(rt.grid.filters)[0] || ''
  filter.innerHTML = quickFilterMarkup({ names, activeColumn, remote, activeText })
  bar.after(filter)
  const apply = async () => {
    const column = filter.querySelector('select').value, text = filter.querySelector('input').value.trim()
    if (!remote) { rt.grid.filterLoaded(names.indexOf(column), text); return }
    if (!text) return
    const filters = [...(tab.browse.request.filters || []).filter((item) => item.column !== column || item.operator !== 'contains'), { column, operator: 'contains', value: text }]
    tab.quickFilter = { column, text }
    await fetchTablePage(tab, { filters, offset: 0 })
  }
  filter.onsubmit = (event) => { event.preventDefault(); void apply() }
  if (!remote) {
    filter.querySelector('input').oninput = () => void apply()
    filter.querySelector('select').onchange = () => void apply()
  }
  filter.querySelector('[data-quick-filter-clear]').onclick = async () => {
    if (remote) { tab.quickFilter = null; await fetchTablePage(tab, { filters: [], offset: 0 }) }
    else { filter.querySelector('input').value = ''; rt.grid.filterLoaded(0, ''); filter.querySelector('input').focus() }
  }
}

export function renderServerPager(tab) {
  rt.dom.bottomHead?.querySelector('.wb-server-pager')?.remove()
  rt.dom.results?.querySelector('.wb-server-pager')?.remove()
  if (!tab?.browse || quickDesktopPreview()) return
  // 分页器住在底部窗口标题栏的槽位里；标题栏尚未渲染时先落到 results，由 renderBottomHead 搬走
  const host = rt.dom.bottomHead?.querySelector('[data-el=pager]') || rt.dom.results
  if (!host) return
  const bar = document.createElement('div'); bar.className = 'wb-server-pager'
  const paging = tab.result.page || {}, request = tab.browse.request, rows = tab.result.rows?.length || 0
  const offset = paging.offset ?? request.offset, limit = paging.limit ?? request.limit
  const quickOrigin = tab.browse.surface === 'quick' || state.sessions.find((session) => session.id === tab.browse.consoleId)?.origin === 'quick' || rt.workbench?.mode === 'quick'
  bar.innerHTML = serverPagerMarkup({ offset, rows, paging, request, quickOrigin, limit })
  host.append(bar)
  bar.querySelector('[data-server-prev]').onclick = () => void fetchTablePage(tab, { offset: Math.max(0, offset - (quickOrigin ? Math.min(200, limit) : limit)) })
  bar.querySelector('[data-server-next]').onclick = () => void fetchTablePage(tab, { offset: offset + limit })
  bar.querySelector('[data-server-refresh]').onclick = () => void fetchTablePage(tab)
  bar.querySelector('select').onchange = (event) => void fetchTablePage(tab, { limit: Number(event.target.value), offset: 0 })
  bar.querySelector('[data-server-filter]').onclick = () => rt.ui.openServerFilters(tab)
}
