/**
 * statusBar.js — IDE 底部状态栏
 * 左侧四段可点击区域（连接 / 事务 / 后台任务 / 库·上限）+ 右端齿轮与收起钮。
 * 只做展示和菜单触发，业务动作全部由 main.js 通过 context 注入。
 */
import { svgIcon } from './icons.js'

export function createStatusBar(root, ctx) {
  if (!root) return null
  root.innerHTML = `
    <button type="button" class="ide-status-item" data-sb="connection" aria-haspopup="menu"><span class="dot"></span><strong data-el="connName">未连接</strong><span data-el="connMeta"></span></button>
    <button type="button" class="ide-status-item" data-sb="transaction" aria-haspopup="menu"><span data-el="txn">自动提交</span></button>
    <button type="button" class="ide-status-item optional" data-sb="tasks" aria-haspopup="menu"><span data-el="tasks">空闲</span></button>
    <button type="button" class="ide-status-item optional" data-sb="database" aria-haspopup="dialog"><span data-el="db">未选择库</span></button>
    <button type="button" class="ide-status-item optional" data-sb="limit" aria-haspopup="dialog"><span data-el="limit"></span></button>
    <span class="ide-status-spacer"></span>
    <button type="button" class="ide-status-item ide-status-icon" data-sb="toggleRight" title="显示或隐藏工具窗口" aria-label="显示或隐藏工具窗口">${svgIcon('pinRight', { size: 14 })}</button>
    <button type="button" class="ide-status-item ide-status-icon" data-sb="settings" title="设置" aria-label="设置">${svgIcon('gear', { size: 14 })}</button>
  `
  const el = Object.fromEntries([...root.querySelectorAll('[data-el]')].map((node) => [node.dataset.el, node]))
  const item = (name) => root.querySelector(`[data-sb="${name}"]`)

  root.addEventListener('click', (event) => {
    const target = event.target.closest('[data-sb]')
    if (!target) return
    const action = target.dataset.sb
    if (action === 'settings') return ctx.openSettings?.()
    if (action === 'toggleRight') return ctx.toggleRight?.()
    if (action === 'database') return ctx.chooseDatabase?.()
    if (action === 'limit') return ctx.openLimit?.()
    if (action === 'connection') return ctx.connectionMenu?.(target)
    if (action === 'transaction') return ctx.transactionMenu?.(target)
    if (action === 'tasks') return ctx.tasksMenu?.(target)
  })

  function render(snapshot) {
    const { connection, connected, busy, readOnly, session, transaction, taskCount, database, maxRows, rightOpen } = snapshot
    const connItem = item('connection')
    const dot = connItem.querySelector('.dot')
    dot.className = `dot ${busy ? 'busy' : connected ? 'on' : ''}`
    el.connName.textContent = connection?.name || '未连接'
    el.connMeta.textContent = connection ? [connection.driverLabel, readOnly ? '只读' : ''].filter(Boolean).join(' · ') : ''
    connItem.title = [connection?.name, connection?.driverLabel, connected ? '已连接' : '未连接', readOnly ? '只读' : ''].filter(Boolean).join(' · ')
    connItem.disabled = !connection

    const txnItem = item('transaction')
    el.txn.textContent = transaction?.label || '自动提交'
    txnItem.classList.toggle('warn', !!transaction?.active)
    txnItem.disabled = !session || !connected
    txnItem.title = transaction?.active ? transaction.label : '自动提交，点击管理事务'

    const taskItem = item('tasks')
    el.tasks.textContent = taskCount ? `${taskCount} 个任务运行中` : '空闲'
    taskItem.classList.toggle('warn', !!taskCount)

    el.db.textContent = database || '未选择库'
    el.limit.textContent = `上限 ${maxRows || 1000} 行`
    item('limit').title = '工作台最大返回行数，点击修改'
    item('toggleRight').setAttribute('aria-pressed', String(!!rightOpen))
  }

  return { render, el, root }
}
