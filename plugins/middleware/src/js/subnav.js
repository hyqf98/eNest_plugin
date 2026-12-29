/** 页面切换与驱动操作。连接、只读和延迟集中在底部状态栏。 */
import { el, showContextMenu } from '@mw/components.js'
import { descriptorOf } from '@mw/kinds.js'
import api from '@mw/api.js'
import store from '@mw/store.js'
import { hasDriverSettings, extensionViews } from '@enest/workbench-market'
import { showDriverSettings, showSessionView } from '@mw/extensions.js'
import { bindTaskApi, visiblePages } from '@mw/workspace.js'

let context

function selectPage(pages, pageId, connectionId) {
  for (const button of pages.children) {
    // 同一连接只保留一个查询页，已打开时按钮切回它，保留原筛选和位置。
    if (button.dataset.page === 'messages') {
      const opened = store.tasks.some(task => task.connectionId === connectionId && task.pageId === 'messages')
      button.textContent = opened ? '消息查询' : '新建查询'
    }
    const active = button.dataset.page === pageId
    button.classList.toggle('on', active)
    button.setAttribute('aria-selected', String(active))
    button.tabIndex = active ? 0 : -1
  }
}

// 方向键仅移动焦点，按回车或空格后才创建任务并读取数据。
function moveFocus(event) {
  if (event.isComposing || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const buttons = [...event.currentTarget.children]
  let index = buttons.indexOf(event.target)
  if (index < 0) return
  event.preventDefault()
  if (event.key === 'Home') index = 0
  else if (event.key === 'End') index = buttons.length - 1
  else index = (index + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length
  buttons[index].focus()
}

export function renderContext(connection, task, deps) {
  const root = document.getElementById('subnav')
  if (!root) return
  root.hidden = !connection
  if (!connection) {
    root.replaceChildren()
    context = null
    return
  }
  const descriptor = descriptorOf(connection.kind)
  const appMode = deps.appMode()
  if (context?.connection === connection && context.descriptor === descriptor && context.appMode === appMode) {
    selectPage(context.pages, task.pageId, connection.id)
    return
  }
  const pages = el('div', { class: 'subnav-segmented', role: 'tablist', 'aria-label': '页面切换', onkeydown: moveFocus })
  for (const page of visiblePages(connection.kind)) {
    pages.append(el('button', {
      role: 'tab', 'data-page': page.id,
      onclick: () => deps.activateWithPage(connection.id, page.id)
    }, page.title))
  }
  context = { connection, descriptor, appMode, pages }
  selectPage(pages, task.pageId, connection.id)
  root.replaceChildren(pages)
  root.scrollLeft = 0
  const extras = []
  if (appMode === 'shell' && hasDriverSettings(descriptor)) extras.push({ label: '驱动设置', onClick: () => {
    void showDriverSettings(descriptor, () => deps.applyDriverSettings(descriptor.kind)).catch(error => api.toast(error.message, 'error'))
  } })
  for (const view of extensionViews(descriptor)) extras.push({ label: view.title, onClick: () => {
    // 与旧版一致：surface 与模式在点击那一刻捕获，避免渲染后切换 surface 导致旧回调误用
    const panels = deps.panels()
    const visibleMode = deps.appMode()
    const selected = store.activeTask
    const isCurrent = () => panels === deps.panels() && store.activeTask === selected &&
      store.getConnection(connection.id) === connection && descriptorOf(connection.kind) === descriptor
    void deps.ensureSession(connection.id).then(() => {
      if (!isCurrent()) return
      const scopedApi = bindTaskApi(api, deps.sessionKeyFor(connection.id), { isAlive: isCurrent, mode: visibleMode, readOnly: connection.readOnly, kind: connection.kind })
      return showSessionView(descriptor, view, scopedApi, isCurrent)
    }).catch(error => api.toast(error.message, 'error'))
  } })
  if (extras.length) {
    const more = el('button', {
      class: 'subnav-extra', type: 'button', 'aria-haspopup': 'menu', 'aria-label': '更多驱动操作',
      onclick: () => {
        const rect = more.getBoundingClientRect()
        showContextMenu(rect.left, rect.bottom + 4, extras)
      }
    }, '更多 ⋯')
    root.append(el('div', { class: 'subnav-tools' }, [more]))
  }
}
