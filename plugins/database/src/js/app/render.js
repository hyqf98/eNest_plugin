/**
 * render.js — 工作台编排层的渲染与壳子状态：Tab 条标题、状态栏与主操作钮、编辑器内容同步、
 * 右工具窗口与右竖条（变更 / DDL / 代码提示 / 资源中心 / 文档历史 / AI）、侧栏折叠、本地 toast。
 * 跨文件的 UI 回调经 rt.ui 注入（由 app/wire.js 汇合），避免模块间循环 import。
 */

import { rt } from '@db/runtime.js'
import { RIGHT_TOOLS, CHANGE_STATUS_LABEL } from '@db/constants.js'
import { svgIcon, svgFilled } from '@db/icons.js'
import { state, getResultState, setUiPref } from '@db/store.js'
import { driverLabel } from '@db/components/side-panel/treeModel.js'
import { kindMeta } from '@db/completion.js'
import { initAiLauncher } from '@db/ai/launcher.mjs'
import { currentSession, currentEditor, currentConnection, currentConnected, currentDialect, quickDesktopPreview } from '@db/services/context.js'
import { openTableData } from '@db/services/results.js'
import { execute, canCancelQuery, cancelQuery, commitChanges } from '@db/services/execute.js'
import { activeWorkspaceTab, getWorkspace } from '@db/workspaceState.js'
import { openCtxMenu } from '@db/ctxMenu.js'
import { DbHost } from '@db/api.js'
import { rightToolHeadMarkup, changesMarkup, completionDocMarkup, ddlMarkup } from '@db/app/templates/right-panel.js'
import { openAssistantWithContext } from '@db/ai/launcher.mjs'

export function renderAll() {
  renderEditorTabs()
  renderToolbar()
  renderEditorValue()
  rt.ui.renderResultTabs()
  renderRightPanel()
  rt.side?.render()
  rt.workbench?.update()
  rt.shell?.update?.()
}

export function renderEditorTabs() {
  if (!rt.workbench) return
  for (const tab of getWorkspace().tabs) {
    if (tab.kind !== 'query') continue
    const session = state.sessions.find((item) => item.id === tab.consoleId)
    const document = session?.editors.find((item) => item.id === tab.editorId)
    if (document) tab.title = document.title
  }
  rt.workbench.renderTabs()
}

export function renderEditorValue() {
  const ed = currentEditor()
  if (!rt.editor) return
  const sql = ed?.sql || ''
  rt.editor.activateDocument(ed?.id, sql, ed?.cursor)
  rt.editor.setDialect(currentDialect())
}

/** 顶部连接 chip 已迁到底部状态栏；这里同时刷新状态栏与 Tab 条右侧的主操作按钮 */
export function renderToolbar() {
  const conn = currentConnection()
  const s = currentSession()
  const open = currentConnected()
  const busy = !!state.runtime.executing
  rt.dom.app?.classList.toggle('statusbar-hidden', state.ui.statusBarVisible === false)
  rt.statusBar?.render({
    connection: conn ? { name: conn.name || '连接', driverLabel: driverLabel(conn.driver) } : null,
    connected: open, busy,
    readOnly: !!conn?.readOnly || s?.origin === 'quick',
    session: s,
    transaction: s ? { active: !!s.transactionActive, label: rt.workbench?.transactionLabel?.(s) } : null,
    taskCount: busy ? 1 : 0,
    database: s?.database || conn?.database || '',
    maxRows: state.ui.maxRows || 1000,
    rightOpen: !!state.ui.rightOpen
  })
  renderPrimaryAction()
  rt.workbench?.update()
  rt.shell?.update?.()
}

/** Tab 条右侧主操作：查询 Tab = 执行当前语句；对象 Tab = 重新读取；其他 Tab 不显示 */
export function renderPrimaryAction() {
  const button = rt.dom.primaryAction
  if (!button) return
  const tab = activeWorkspaceTab()
  const kind = tab?.kind
  const busy = !!state.runtime.executing
  const quick = rt.workbench?.mode === 'quick'
  if (!['query', 'object'].includes(kind) || (quick && (kind !== 'query' || quickDesktopPreview()))) { button.hidden = true; return }
  button.hidden = false
  if (kind === 'query') {
    const running = canCancelQuery()
    button.disabled = busy && !running
    button.innerHTML = `${running ? svgIcon('running') : svgIcon('play', { fill: true })}<span>${running ? '取消查询' : '执行'}</span>`
    button.className = `btn ide-primary-action${running ? ' running' : ''}`
    button.title = running ? '取消正在执行的查询 (Alt+Escape)' : '执行选区或当前语句 (⌘/Ctrl + Enter)'
    button.onclick = () => running ? void cancelQuery() : void execute({ mode: 'selection' })
  } else {
    const results = tab && state.results.get(tab.editorId)
    // 只留图标：这一排已经有连接名和「数据 / 结构」切换，再放一个带字的按钮会把工具栏撑高
    button.innerHTML = svgIcon('refresh', { strokeWidth: 1.6 })
    button.className = `btn icon ide-primary-action${results?.loading ? ' running' : ''}`
    button.title = results?.loading ? '读取中…' : '重新读取当前对象数据'
    button.setAttribute('aria-label', results?.loading ? '读取中' : '重新读取当前对象数据')
    button.disabled = !!results?.loading
    button.onclick = () => { const c = currentConnection(); if (tab && c) void openTableData({ name: tab.objectName, type: tab.objectType, origin: tab.origin, database: tab.database, schema: tab.schema }, c, tab.view || 'data', true) }
  }
}

export function renderRightPanel() {
  if (rt.rightClosing) return
  const open = !!state.ui.rightOpen
  rt.dom.rightPanel.hidden = !open
  rt.dom.resizerRight.hidden = !open
  renderRightRail()
  // 关着：列宽立刻收到 0（hidden 后看不到过程，直接清）
  if (!open) { rt.dom.app?.removeAttribute('data-perf-open'); return }
  const changes = rt.grid?.pendingChanges?.() || []
  const ed = currentEditor()
  const rs = ed ? getResultState(ed.id) : null
  const lastItem = rs?.lastCompletion
  const tool = RIGHT_TOOLS[rt.rightMode] ? rt.rightMode : 'changes'
  // 性能浮层自带标题栏（标题 + 自动刷新 + 关闭钮），外层标题栏不再重复一层
  const perf = tool === 'resources'
  rt.dom.rightPanel.toggleAttribute('data-perf', perf)
  // 性能浮层是定宽的独立卡片，不吃 rightWidth 的内联宽度；其他窗口照旧
  rt.dom.rightPanel.style.width = perf ? '' : `${state.ui.rightWidth || 280}px`
  rt.dom.rightHead.hidden = perf
  if (!perf) {
    // 右竖条 + 单窗口：头是当前窗口标题 + 关闭钮，body 由各窗口自己填
    rt.dom.rightHead.innerHTML = rightToolHeadMarkup(RIGHT_TOOLS[tool].label, rt.rightMode === 'changes' ? changes.length : 0)
    rt.dom.rightHead.querySelector('[data-rp=close]').addEventListener('click', () => {
      closeRightTool()
    })
  }
  const body = rt.dom.rightBody
  // AI 面板是常驻 React 实例：离开 AI 窗口前先把它摘下来暂存（否则 innerHTML 覆盖会销毁会话），
  // 其他窗口的 body 内容每次重建。
  if (rt.rightMode !== 'ai') detachAiPanel()
  else if (rt.aiPanelDetached) body.replaceChildren(rt.aiPanelDetached)
  else if (!body.querySelector('.dbai-panel')) body.replaceChildren()
  body.className = `ide-tool-body right-body right-${tool}`
  if (rt.rightMode === 'changes') {
    if (!changes.length) {
      body.innerHTML = '<div class="pk-empty-state" role="status"><strong class="pk-empty-title">暂无待提交变更</strong></div>'
      return
    }
    body.innerHTML = changesMarkup(changes.map(c => ({ ...c, statusLabel: CHANGE_STATUS_LABEL[c.status] || c.status, summary: changeSummary(c) })))
    body.querySelector('[data-c=commit]')?.addEventListener('click', () => void commitChanges())
    body.querySelector('[data-c=revert]')?.addEventListener('click', () => {
      rt.grid.revertAll()
      syncDockFromGrid()
      renderRightPanel()
    })
    body.querySelector('[data-c=sql]')?.addEventListener('click', () => rt.ui.showSqlPreview('preview'))
    body.querySelector('[data-c=ai]')?.addEventListener('click', () => {
      const connection = currentConnection(), changes = rt.grid?.pendingChanges?.() || []
      if (!connection) return showLocalToast('请先选择连接', 'warn')
      void openAssistantWithContext({
        kind: 'changes',
        connectionId: connection.id,
        prompt: '请检查这些待提交变更，指出风险、缺失条件和可能的写入影响。',
        payload: { changes, preview: rt.grid?.sqlPreview?.() || '' },
      }, { mode: 'compose' }).catch((error) => showLocalToast(error.message, 'error'))
    })
    body.querySelectorAll('.change-item').forEach((el) => {
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault()
        const idx = Number(el.dataset.idx)
        openCtxMenu(
          e,
          [
            ['commit', '提交全部'],
            ['revert', '放弃全部'],
            'sep',
            ['discard', '放弃该项', { danger: true }],
            ['script', '生成到编辑器'],
            ['ai', '发送到助手']
          ],
          (k) => {
            if (k === 'commit') void commitChanges()
            else if (k === 'revert') {
              rt.grid.revertAll()
              syncDockFromGrid()
              renderRightPanel()
            } else if (k === 'discard') {
              rt.grid.discardChange(idx)
              syncDockFromGrid()
              renderRightPanel()
            } else if (k === 'script') rt.ui.showSqlPreview('editor')
            else if (k === 'ai' && currentConnection()) {
              const change = changes.find((item) => item.idx === idx)
              void openAssistantWithContext({
                kind: 'changes', connectionId: currentConnection().id,
                prompt: '请检查这条待提交变更。',
                payload: { changes: change ? [change] : [], preview: rt.grid?.sqlPreview?.() || '' },
              }, { mode: 'compose' })
            }
          }
        )
      })
    })
  } else if (rt.rightMode === 'docs') {
    if (lastItem) {
      const meta = kindMeta(lastItem.kind)
      body.innerHTML = completionDocMarkup(lastItem, meta)
    } else {
      body.innerHTML = '<div class="pk-empty-state" role="status"><strong class="pk-empty-title">暂无代码提示</strong></div>'
    }
  } else if (rt.rightMode === 'ddl') {
    // 优先显示右键「查看 DDL」读到的对象；否则回落到当前编辑器上次看过的 DDL
    const source = rt.ddlState || (rs?.ddl ? { title: '', ddl: rs.ddl, loading: false, error: '' } : null)
    body.innerHTML = ddlMarkup(source)
    body.querySelector('[data-ddl-ai]')?.addEventListener('click', () => {
      const connection = currentConnection()
      if (!connection || !source?.ddl) return showLocalToast('当前没有可发送的 DDL', 'warn')
      void openAssistantWithContext({
        kind: 'object', connectionId: connection.id,
        prompt: '请解释这份对象定义，并指出键、索引或依赖上的注意事项。',
        payload: { name: source.title || 'DDL', ddl: source.ddl, columns: [], indexes: [], relations: [] },
      }, { mode: 'compose' }).catch((error) => showLocalToast(error.message, 'error'))
    })
  } else if (rt.rightMode === 'resources' || rt.rightMode === 'library') {
    // 资源中心 / 文档与历史：内容由 workbench 渲染进右窗口（不再占主 Tab）
    rt.workbench?.renderRightTool(rt.rightMode, body)
  } else if (rt.rightMode === 'ai') {
    initAiLauncher({ onError: error => showLocalToast('AI 助手加载失败：' + (error?.message || error), 'warn') })?.mount?.(body)
    rt.aiPanelDetached = null
  }
}

export function detachAiPanel() {
  const panel = rt.dom.rightBody?.querySelector('.dbai-panel')
  if (!panel) return
  panel.remove()
  rt.aiPanelDetached = panel
}

/** 右竖条：和左侧连接列对称的一张独立卡，只放一个「性能」按钮，垂直居中。
    点它 = 性能卡在它左边展开 / 收起（网格列从 0 长出来，主区同时让位）。 */
export function renderRightRail() {
  const rail = rt.dom.railRight
  if (!rail) return
  const open = !!state.ui.rightOpen && rt.rightMode === 'resources'
  rail.innerHTML = `<button type="button" class="ide-rail-button rail-perf${open ? ' active' : ''}" data-rt="resources" aria-label="${open ? '收起性能面板' : '展开性能面板'}" title="${open ? '收起性能面板' : '展开性能面板'}" aria-pressed="${open}" aria-expanded="${open}">${svgFilled('chevronRight')}</button>`
  rail.querySelector('[data-rt]').addEventListener('click', () => {
    if (open) rt.ui.closeRightTool?.()
    else openRightTool('resources')
  })
}

export function openRightTool(id) {
  if (!RIGHT_TOOLS[id]) return
  if (rt.rightClosing) {
    clearTimeout(rt.rightCloseTimer)
    rt.rightClosing = false
    rt.dom.rightPanel?.classList.remove('is-leaving')
  }
  if (rt.workbench?.mode === 'shell') {
    if (id === 'ai') { void rt.ui.openAssistantTask?.(); return }
    if (id === 'library') { void rt.workbench.navigate?.('history'); return }
    // resources 不再转成整页：它就是右侧隐藏式浮层本身，走到下面正常打开
  }
  if (!state.ui.rightOpen) rt.rightReturnFocus = document.activeElement
  rt.rightMode = id
  state.ui.rightOpen = true
  setUiPref('rightOpen', true); setUiPref('rightTool', id)
  renderRightPanel()
  rt.shell?.onRightToolOpened?.(id)
  // 性能浮层：打开就排采样定时器（打开不改 page，workbench.render 不会跑到）
  if (id === 'resources') { void rt.workbench?.renderResources?.(); rt.workbench?.scheduleRefresh?.() }
  // 列宽撑开：先让面板以 0 宽挂上 DOM，强制一次重排记下起点，再设属性过渡到目标宽度。
  // 不用 requestAnimationFrame：页面在后台时回调不跑，面板会一直停在 0 宽。
  void rt.dom.rightPanel.getBoundingClientRect()
  rt.dom.app?.setAttribute('data-perf-open', 'true')
}

export function closeRightTool() {
  if (!state.ui.rightOpen) return
  const target = rt.rightReturnFocus
  state.ui.rightOpen = false
  setUiPref('rightOpen', false)
  const panel = rt.dom.rightPanel
  const reduced = document.documentElement.dataset.anim === 'low'
    || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  // 先把列宽收回 0（主区同时让回来），过渡完再真正 hidden
  rt.dom.app?.removeAttribute('data-perf-open')
  const finish = () => {
    if (!rt.rightClosing) return
    clearTimeout(rt.rightCloseTimer)
    rt.rightClosing = false
    panel?.classList.remove('is-leaving')
    renderRightPanel()
    rt.shell?.onRightToolClosed?.()
    if (target?.isConnected) requestAnimationFrame(() => target.focus?.({ preventScroll: true }))
  }
  if (!panel || panel.hidden || reduced) {
    rt.rightClosing = true
    finish()
    return
  }
  rt.rightClosing = true
  panel.classList.add('is-leaving')
  rt.rightCloseTimer = setTimeout(finish, 340)
  rt.rightReturnFocus = null
  rt.shell?.onRightToolClosed?.()
}

/** 读取对象 DDL 并在右窗口显示。走导航的只读浏览会话，不借控制台事务。 */
export async function openDdlTool(node, connection) {
  rt.ddlState = { title: [node.database, node.schema, node.name || node.label].filter(Boolean).join('.'), ddl: '', loading: true, error: '' }
  openRightTool('ddl')
  try {
    const sessionKey = await rt.side?.metadataSessionFor?.(connection, node)
    const ddl = await DbHost.schema.ddl({ sessionKey, database: node.database, schema: node.schema, table: node.name || node.label })
    rt.ddlState = { title: rt.ddlState.title, ddl: typeof ddl === 'string' ? ddl : ddl?.ddl || '', loading: false, error: '' }
  } catch (error) {
    rt.ddlState = { title: rt.ddlState.title, ddl: '', loading: false, error: String(error.message || error) }
  }
  if (state.ui.rightOpen && rt.rightMode === 'ddl') renderRightPanel()
}

export function toggleRightPanel() {
  if (state.ui.rightOpen) closeRightTool()
  else openRightTool(rt.rightMode)
}

export function changeSummary(c) {
  if (c.status === 'inserted') {
    return `INSERT → ${JSON.stringify(zipCols(c.current)).slice(0, 140)}`
  }
  if (c.status === 'deleted') return `DELETE WHERE ${JSON.stringify(c.key)}`
  const cols = rt.grid?.columns || []
  const diff = []
  cols.forEach((col, i) => {
    if (c.original?.[i] !== c.current?.[i]) {
      const a = c.original?.[i]
      const b = c.current?.[i]
      diff.push(`${col.name}: ${a == null ? 'NULL' : String(a)} → ${b == null ? 'NULL' : String(b)}`)
    }
  })
  return `UPDATE ${diff.join(', ') || '(无差异)'} WHERE ${JSON.stringify(c.key)}`
}

export function zipCols(values) {
  const o = {}
  ;(rt.grid?.columns || []).forEach((col, i) => {
    o[col.name] = values?.[i]
  })
  return o
}

export function syncDockFromGrid() {
  const dirty = !!(rt.grid && rt.grid.pendingChanges().length)
  if (dirty && !state.ui.rightOpen) openRightTool('changes')
}

export function applySidebarCollapsed(collapsed) {
  state.ui.sidebarCollapsed = !!collapsed
  rt.dom.app?.classList.toggle('sidebar-collapsed', !!collapsed)
  // 侧栏宽度只通过 --side-w 交给网格列，不再直接写 style.width：网格列装不下时会溢出盖住主区
  rt.dom.app?.style.setProperty('--side-w', `${state.ui.leftWidth || 272}px`)
  rt.side?.setCollapsed(!!collapsed)
  setUiPref('sidebarCollapsed', !!collapsed)
  // 收起钮在左竖条上，由 NavigationMotion 维护 aria；这里只同步提示文案
  const toggle = rt.dom.app?.querySelector('#ide-rail [data-nav-collapse]')
  if (toggle) { toggle.title = collapsed ? '展开侧栏' : '收起侧栏'; toggle.setAttribute('aria-label', toggle.title) }
}

export function setSidebarCollapsed(v) {
  applySidebarCollapsed(v)
}

export function showLocalToast(message, type = 'info') {
  if (rt.workbench?.mode === 'quick' && type === 'success') return
  const el = rt.dom.toastLocal
  if (!el) return
  el.textContent = String(message ?? '').slice(0, 200)
  el.dataset.type = type
  el.hidden = false
  el.classList.add('show')
  clearTimeout(showLocalToast._t)
  showLocalToast._t = setTimeout(() => {
    el.classList.remove('show')
    el.hidden = true
  }, 3200)
}
