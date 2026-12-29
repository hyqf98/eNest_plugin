/**
 * task-pages.js — 完整窗口里的长任务宿主：连接配置、表设计、导入、历史与资源都在工作标签中保留草稿。
 * 页面只在第一次激活时挂载；切到其他标签时保留原 DOM，关闭标签时释放运行时上下文。
 */
import { openWorkspaceTab } from '../../workspaceState.js'
import { mountSyncPage } from './sync-page.js'
import { getConnection } from '../../store.js'
import { mountConnectionForm } from '../../app/connection-form.js'
import { mountTableDesigner } from '../../tableDesigner.js'
import { mountImportWizard } from '../../importExport.js'
import { renderAssistantTask } from '../../ai/assistant-task.mjs'

function tabTitle(tab, fallback) {
  return tab?.title || fallback
}

export function openConnectionTask(wb, existing, seed) {
  const base = existing ? `connection:${existing.id}` : 'connection:new'
  const id = !existing && seed && wb.pages.has(base) ? `connection:new:${Date.now().toString(36)}` : base
  wb.connectionSeeds.set(id, seed || null)
  const tab = openWorkspaceTab({
    id,
    kind: 'connection',
    title: existing ? `编辑 ${existing.name || '连接'}` : '新建连接',
    connectionId: existing?.id,
  }, { activate: true })
  wb.page = 'connection'
  wb.render()
  return tab
}

export function openImportTask(wb, context) {
  const id = `import:${context?.session?.id || context?.connection?.id || 'draft'}:${Date.now().toString(36)}`
  wb.importContexts.set(id, { ...context, tabId: id })
  const tab = openWorkspaceTab({
    id,
    kind: 'import',
    title: `导入${context?.resultTab?.tableRef?.table ? ` · ${context.resultTab.tableRef.table}` : ''}`,
    connectionId: context?.connection?.id,
    consoleId: context?.session?.id,
    editorId: context?.editor?.id,
    database: context?.session?.database,
    schema: context?.session?.schema,
  }, { activate: true })
  wb.page = 'import'
  wb.render()
  return tab
}

export function openTableDesignTask(wb, { table, detail, context, readOnly }) {
  const target = table?.table || 'new'
  const base = `tableDesign:${context?.connection?.id || ''}:${table?.database || ''}:${table?.schema || ''}:${target}`
  const previous = wb.tableDesignTasks.get(base)
  const id = wb.pages.has(base) && previous && previous.context?.tabId !== context?.tabId
    ? `${base}:${Date.now().toString(36)}`
    : base
  const tab = openWorkspaceTab({
    id,
    kind: 'tableDesign',
    title: table?.table ? `设计 ${table.table}` : '设计新表',
    connectionId: context?.connection?.id,
    consoleId: context?.session?.id,
    editorId: context?.editor?.id,
    database: table?.database || context?.session?.database,
    schema: table?.schema || context?.session?.schema,
    tableName: table?.table || '',
  }, { activate: true })
  wb.tableDesignTasks.set(id, { table, detail, context: { ...context, tabId: id }, readOnly, tabId: id })
  wb.page = 'tableDesign'
  wb.render()
  return tab
}

export function renderTaskPage(wb, tab, page) {
  if (page.classList.contains('db-task-mounted')) return
  if (tab.kind === 'connection') {
    const existing = tab.connectionId ? getConnection(tab.connectionId) : null
    const controller = mountConnectionForm(page, existing, wb.connectionSeeds.get(tab.id), {
      embedded: true,
      onClose: () => { wb.connectionSeeds.delete(tab.id); void wb.closeTab(tab.id) },
      onSaved: () => { wb.connectionSeeds.delete(tab.id) },
    })
    page.__dbDispose = controller.dispose || controller.close
    page.__dbBeforeClose = controller.beforeClose
    page.classList.add('db-task-mounted')
  } else if (tab.kind === 'tableDesign') {
    const input = wb.tableDesignTasks.get(tab.id)
    if (!input) {
      renderExpiredTask(page, tabTitle(tab, '表设计'), '表设计任务来自上一次会话，连接和草稿没有自动恢复。请从对象结构重新打开。', () => wb.closeTab(tab.id))
      return
    }
    const controller = mountTableDesigner(page, {
      sessionKey: input.context?.sessionKey || wb.ctx.sessionKey(),
      table: input.table || {},
      detail: input.detail,
      readOnly: !!input.readOnly || !!input.context?.connection?.readOnly || input.context?.session?.origin === 'quick',
      taskContext: { consoleId: input.context?.session?.id, editorId: input.context?.editor?.id, tabId: tab.id },
      isCurrent: () => wb.ctx.contextValid(input.context),
      onApplied: () => {},
      onClose: () => { void wb.closeTab(tab.id) },
    })
    page.__dbDispose = controller.dispose || controller.close
    page.__dbBeforeClose = controller.beforeClose
    page.classList.add('db-task-mounted')
  } else if (tab.kind === 'sync') {
    const controller = mountSyncPage(page, { seed: tab.syncSeed || {}, onClose: () => { void wb.closeTab(tab.id) } })
    page.__dbDispose = controller.dispose
    page.__dbBeforeClose = controller.beforeClose
    page.classList.add('db-task-mounted')
  } else if (tab.kind === 'import') {
    const context = wb.importContexts.get(tab.id)
    if (!context) {
      renderExpiredTask(page, 'CSV 导入', '导入任务只保留标签位置。文件句柄和连接不会自动恢复，请重新发起导入。', () => wb.closeTab(tab.id))
      return
    }
    const controller = mountImportWizard(page, {
      ...context,
      onNavigate: async (target) => {
        wb.importContexts.delete(tab.id)
        await wb.closeTab(tab.id)
        wb.navigate(target)
      },
      consoleId: context.session?.id,
      editorId: context.editor?.id,
      tabId: tab.id,
      isCurrent: () => wb.ctx.contextValid(context),
      defaultTable: context.resultTab?.tableRef ? [context.resultTab.tableRef.schema, context.resultTab.tableRef.table].filter(Boolean).join('.') : '',
      onViewData: (tableRef) => wb.ctx.browse({ name: tableRef.table, type: 'table', database: tableRef.database || context.session?.database, schema: tableRef.schema || context.session?.schema }, context.connection, 'data', true),
      onClose: () => { wb.importContexts.delete(tab.id); void wb.closeTab(tab.id) },
    })
    page.__dbDispose = controller.dispose || controller.close
    page.__dbBeforeClose = controller.beforeClose
    page.classList.add('db-task-mounted')
  } else if (tab.kind === 'assistant') {
    const sessionHost = document.getElementById('assistant-sessions')
    renderAssistantTask(wb, tab, page, { sessionHost })
  }
}

export function renderExpiredTask(host, title, message, onClose) {
  host.innerHTML = `<div class="db-task-page"><div class="db-task-empty pk-empty-state"><strong>${escapeHtml(title)}任务已结束</strong><p>${escapeHtml(message)}</p><button type="button" class="btn" data-close-expired>关闭标签</button></div></div>`
  host.querySelector('[data-close-expired]').onclick = () => void onClose()
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]))
}
