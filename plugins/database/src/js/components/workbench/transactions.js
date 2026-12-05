/**
 * transactions.js — 事务状态：状态栏事务段文案与「开始 / 提交 / 回滚」菜单。
 * 所有函数接收 DatabaseWorkbench 实例 wb（原类方法体原样搬出，this → wb）。
 */

import { openCtxMenu } from '../../ctxMenu.js'
import { state } from '../../store.js'

export function transactionLabel(wb, session) {
  const pending = wb.ctx.transactionPending?.(session) || 0
  if (session?.transactionActive && pending === -2) return '事务状态待核实，请重试事务操作'
  if (session?.transactionActive && pending < 0) return '事务中 · 写入已部分回滚，请检查后提交'
  return session?.transactionActive ? pending ? `事务中 · ${pending} 项待提交` : '事务进行中' : '自动提交'
}

/** 状态栏事务段：以锚点元素为基准弹出 开始 / 提交 / 回滚 菜单 */
export function openTransactionMenu(wb, anchor, session, connection) {
  if (wb.mode !== 'shell' || !session || !anchor) return
  const capability = state.runtime.dialects.find(driver => driver.id === connection?.driver)?.capabilities?.transaction
  const reason = state.runtime.executing ? '请等待当前任务完成' : !wb.ctx.isConnected() ? '请先连接并读取此对象' : connection?.readOnly || session.origin === 'quick' ? '当前会话只读' : capability?.state !== 'available' ? capability?.reason || '当前驱动不支持事务' : ''
  const rect = anchor.getBoundingClientRect(), labels = { begin: '开始事务', commit: '提交事务', rollback: '回滚事务' }
  // 状态栏在窗口底部：给菜单顶部坐标，openCtxMenu 会把它钳回视口内（即向上弹出）
  const menu = openCtxMenu({ clientX: rect.left, clientY: rect.top }, Object.entries(labels), async operation => {
    anchor.focus()
    try { await wb.ctx.transaction(operation, session); wb.update(); wb.ctx.message({ begin: '事务已开始', commit: '事务已提交', rollback: '事务已回滚' }[operation], 'success') } catch (error) { wb.ctx.message(error.message, 'error') }
  })
  menu.querySelectorAll('[data-k]').forEach(button => { const unavailable = reason || (button.dataset.k === 'begin' ? session.transactionActive ? '此控制台已有活动事务' : '' : !session.transactionActive ? '此控制台没有活动事务' : ''); button.disabled = !!unavailable; button.title = unavailable })
  menu.querySelector('button:not(:disabled)')?.focus()
  menu.addEventListener('keydown', event => { if (event.key === 'Escape') { anchor.focus(); return }; if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return; event.preventDefault(); const buttons = [...menu.querySelectorAll('button:not(:disabled)')], index = buttons.indexOf(document.activeElement); buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length]?.focus() })
}
