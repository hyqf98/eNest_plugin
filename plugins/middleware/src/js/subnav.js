/**
 * subnav.js — 工作区子导航（#subnav）：连接标签 / 页面切换 / 驱动设置 / 扩展视图 / 只读与延迟
 * 从 tabs.js 隔离，便于 IDE 壳子改造时整体替换；tabs 内部状态经 deps 注入，不 import tabs.js。
 */
import { el } from '@mw/components.js'
import { kindLabel, descriptorOf } from '@mw/kinds.js'
import api from '@mw/api.js'
import store from '@mw/store.js'
import { hasDriverSettings, extensionViews } from '@enest/workbench-market'
import { showDriverSettings, showSessionView } from '@mw/extensions.js'
import { bindTaskApi, visiblePages } from '@mw/workspace.js'
import { connectionLatency } from '@mw/connectionLatency.js'

export function renderContext(connection, task, deps) {
  const root = document.getElementById('subnav')
  root.replaceChildren()
  root.hidden = !connection
  if (!connection) return
  root.append(el('span', { class: 'context-connection', title: connection.name }, `${connection.name} · ${kindLabel(connection.kind)}`))
  for (const page of visiblePages(connection.kind)) {
    const active = page.id === task.pageId
    root.append(el('button', { class: active ? 'on' : '', 'aria-current': active ? 'page' : undefined, 'data-page': page.id, onclick: () => deps.activateWithPage(connection.id, page.id) }, page.title))
  }
  const descriptor = descriptorOf(connection.kind)
  const appMode = deps.appMode()
  if (appMode === 'shell' && hasDriverSettings(descriptor)) root.append(el('button', { onclick: () => {
    void showDriverSettings(descriptor, () => deps.applyDriverSettings(descriptor.kind)).catch(error => api.toast(error.message, 'error'))
  } }, '驱动设置'))
  for (const view of extensionViews(descriptor)) root.append(el('button', { onclick: () => {
    // 与旧版一致：surface 与模式在点击那一刻捕获，避免渲染后切换 surface 导致旧回调误用
    const panels = deps.panels()
    const visibleMode = deps.appMode()
    const selected = task?.id
    const isCurrent = () => panels === deps.panels() && store.activeTask === selected && descriptorOf(connection.kind) === descriptor
    void deps.ensureSession(connection.id).then(() => {
      if (!isCurrent()) return
      const scopedApi = bindTaskApi(api, deps.sessionKeyFor(connection.id), { isAlive: isCurrent, mode: visibleMode, readOnly: connection.readOnly, kind: connection.kind })
      return showSessionView(descriptor, view, scopedApi, isCurrent)
    }).catch(error => api.toast(error.message, 'error'))
  } }, view.title))
  root.append(el('div', { class: 'subnav-right' }, [
    appMode === 'quick' || connection.readOnly ? el('span', {}, '只读') : null,
    connectionLatency(deps.sessionKeyFor(connection.id))
  ]))
}
