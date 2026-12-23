/**
 * subnav.js — 主区顶部的上下文条：连接名标签 / iOS 式分段控件（页面切换）/ 驱动设置 / 扩展视图 / 只读与延迟。
 * 这一条不再是独立卡片：tabs.js 在标签条 #conn-tabs 里留一个 .conn-tabs-context 容器，本模块把内容渲染进去，
 * 于是标签（左）和分段控件（靠右）共用同一张玻璃卡。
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

/** 分段控件里页面切换的角色：tablist / tab，和外面工作标签的 role=tab 不是同一组，靠 aria-label 区分 */
export function renderContext(connection, task, deps) {
  const root = document.getElementById('subnav')
  if (!root) return
  root.replaceChildren()
  root.hidden = !connection
  if (!connection) return
  root.append(el('span', { class: 'context-connection', title: `${connection.name} · ${kindLabel(connection.kind)}` }, connection.name))
  const pages = el('div', { class: 'subnav-segmented', role: 'tablist', 'aria-label': '页面切换' })
  for (const page of visiblePages(connection.kind)) {
    const active = page.id === task.pageId
    pages.append(el('button', {
      class: active ? 'on' : '', role: 'tab', 'aria-selected': String(active), 'data-page': page.id,
      onclick: () => deps.activateWithPage(connection.id, page.id)
    }, page.title))
  }
  root.append(pages)
  const descriptor = descriptorOf(connection.kind)
  const appMode = deps.appMode()
  const extras = []
  if (appMode === 'shell' && hasDriverSettings(descriptor)) extras.push(el('button', { class: 'subnav-extra', 'data-subnav-extra': 'driver', onclick: () => {
    void showDriverSettings(descriptor, () => deps.applyDriverSettings(descriptor.kind)).catch(error => api.toast(error.message, 'error'))
  } }, '驱动设置'))
  for (const view of extensionViews(descriptor)) extras.push(el('button', { class: 'subnav-extra', 'data-subnav-extra': 'view', onclick: () => {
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
  if (extras.length) {
    const tools = el('div', { class: 'subnav-tools' })
    tools.append(...extras)
    root.append(tools)
  }
  root.append(el('div', { class: 'subnav-right' }, [
    appMode === 'quick' || connection.readOnly ? el('span', { class: 'subnav-readonly' }, '只读') : null,
    connectionLatency(deps.sessionKeyFor(connection.id))
  ]))
}
