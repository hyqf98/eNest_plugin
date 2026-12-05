/**
 * index.js — Topic·队列页入口：工具栏（搜索 / RabbitMQ 分段 / 新建 / 刷新 / 计数）+ 装配 table / dialogs / context-menu
 * 页面对象 { id, render(root, ctx), destroy }，由 pages/index.js 路由懒加载。
 * 子模块：state（共享状态与门禁）/ table（列与数据）/ dialogs（全部弹窗）/ context-menu（行右键菜单）。
 */
import { el, capTitle, searchField, helpDisclosure } from '@mw/components.js'
import { RMQ_SEGMENT, RMQ_SEGMENT_LABEL } from '@mw/constants.js'
import { createState } from './state.js'
import { createTable } from './table.js'
import { createDialogs } from './dialogs.js'
import { createContextMenu } from './context-menu.js'

export default {
  id: 'topics',
  render(root, ctx) {
    const s = createState(ctx)

    root.innerHTML = ''

    const loading = el('div', { class: 'loading-bar' })
    const searchLabel = s.isRmq ? '筛选名称' : '筛选 Topic 名称'
    const search = el('input', {
      type: 'search', placeholder: searchLabel, 'aria-label': searchLabel,
      oninput: (e) => { s.keyword = e.target.value.trim().toLowerCase(); table.applyFilter() }
    })
    const newBtn = el('button', {
      class: 'btn primary write',
      title: capTitle(ctx.caps, 'topicCrud', ''),
      onclick: () => dialogs.openCreate()
    }, '新建')
    const refreshBtn = el('button', { class: 'btn ghost', onclick: () => table.load() }, '刷新')
    const count = el('span', { class: 'count' })
    const gridHost = el('div', { class: 'mw-grid-host' })
    const toolbar = el('div', { class: 'toolbar' })

    let seg = null
    if (s.isRmq) {
      seg = el('div', { class: 'seg' }, RMQ_SEGMENT.map((segment) => el('button', {
        class: segment === s.segment ? 'on' : '',
        onclick: (e) => {
          s.segment = segment
          e.currentTarget.parentNode.querySelectorAll('button').forEach((b) => b.classList.remove('on'))
          e.currentTarget.classList.add('on')
          syncToolbar()
          table.buildGrid()
          table.load()
        }
      }, RMQ_SEGMENT_LABEL[segment])))
    }

    function syncToolbar() {
      toolbar.innerHTML = ''
      toolbar.appendChild(searchField(search))
      if (seg) toolbar.appendChild(seg)
      if (showCreate()) toolbar.appendChild(newBtn)
      toolbar.appendChild(refreshBtn)
      toolbar.appendChild(count)
    }
    function showCreate() {
      if (s.isMqtt) return false
      if (s.isRmq && s.segment === 'bindings') return false // 绑定删除走行右键，不提供新建
      return true
    }

    // rowCtx 由 context-menu 提供；buildGrid 在 render 末尾才调用，此时尚未读取
    let rowCtx = () => undefined
    const table = createTable(s, { root, host: gridHost, loading, count, rowCtx: () => rowCtx() })
    const dialogs = createDialogs(s, () => table.load())
    rowCtx = createContextMenu(s, dialogs, () => table.load())

    root.append(toolbar, loading, gridHost)
    syncToolbar()
    if (!s.crud().enabled) {
      newBtn.disabled = true
      newBtn.title = s.crud().reason
    }

    /* —— mqtt：无 topic 管理，降级说明 + 订阅关系 —— */
    if (s.isMqtt) {
      const g = s.crud()
      root.insertBefore(el('div', { class: 'mw-view-notes' }, helpDisclosure('订阅与保留消息', [
        el('p', {}, g.enabled ? '此页面展示订阅关系。' : g.reason || '当前连接不能管理消息主题。'),
        el('p', {}, '前往「消息」查看与清理 Retained 保留消息。')
      ])), gridHost)
    }

    table.buildGrid()
    table.load()
  },
  destroy() { /* 无定时器/监听 */ }
}
