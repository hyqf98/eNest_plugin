/**
 * statusbar.js — 底部状态栏（#statusbar）：左边是当前连接名 · 驱动类型 · 只读状态，
 * 右边是会话延迟 · 后台任务数。数据全部来自 store 与 connectionLatency，不做任何请求。
 * 由 tabs.js 的 renderAll() 末尾调用；DOM 节点由 App.jsx 提供，这里只替换内容。
 */
import { el } from '@mw/components.js'
import { kindLabel } from '@mw/kinds.js'
import store from '@mw/store.js'
import { connectionLatency } from '@mw/connectionLatency.js'

export function renderStatusbar({ connection, task, settings, sessionKey, quick, shown } = {}) {
  const root = document.getElementById('statusbar')
  if (!root) return
  root.replaceChildren()
  root.hidden = !task
  if (!task) return

  const left = el('div', { class: 'mw-statusbar-left' })
  if (settings) {
    left.append(el('span', { class: 'mw-statusbar-item is-muted' }, '插件设置'))
  } else if (connection) {
    left.append(
      el('span', { class: 'mw-statusbar-item mw-statusbar-connection', title: connection.name }, connection.name),
      el('span', { class: 'mw-statusbar-dot', 'aria-hidden': 'true' }, '·'),
      el('span', { class: 'mw-statusbar-item' }, kindLabel(connection.kind)),
    )
    if (quick || connection.readOnly) {
      left.append(el('span', { class: 'mw-statusbar-dot', 'aria-hidden': 'true' }, '·'), el('span', { class: 'mw-statusbar-item is-readonly' }, '只读'))
    }
  } else {
    left.append(el('span', { class: 'mw-statusbar-item is-muted' }, '未打开连接'))
  }

  const right = el('div', { class: 'mw-statusbar-right' })
  if (connection && sessionKey) {
    // 后台任务数：同一连接下当前未显示的工作页
    const background = store.tasks.filter(item => item.connectionId === connection.id && item.id !== task?.id && !shown?.has(item.id)).length
    if (background > 0) right.append(el('span', { class: 'mw-statusbar-item', title: '同一连接下其它打开的页面' }, `后台任务 ${background}`))
    right.append(connectionLatency(sessionKey))
  }
  root.append(left, right)
}
