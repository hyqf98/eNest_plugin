/**
 * index.js — 消息浏览器页入口：装配 filters（筛选条）/ viewer（详情面板）/ tail（实时监听）+ 左表右详情布局 + 销毁
 * 页面对象 { id, render(root, ctx), destroy }，由 pages/index.js 路由懒加载。
 * destroy 回收：命令注册、输入建议、短窗监听、监听流（tail.stop 会话已关时静默）。
 */
import { fmt, el, escapeHtml, simpleGrid } from '@mw/components.js'
import { short, preview80, createState } from './state.js'
import { createViewer } from './viewer.js'
import { createTail } from './tail.js'
import { createFilters } from './filters.js'

export default {
  id: 'messages',

  render(root, ctx) {
    const s = createState(ctx)
    const viewer = createViewer(s)

    /* —— 左表 + 右详情 —— */
    const columns = [
      { key: 'offset', title: 'OFFSET', num: true, width: '96px', render: (m) => m.offset != null ? fmt.num(m.offset) : escapeHtml(short(m.messageId ?? '—', 18)) },
      { title: '时间', mono: true, width: '175px', render: (m) => escapeHtml(fmt.datetimeMs(m.timestamp)) },
      { key: 'key', title: 'Key', mono: true, width: '140px', render: (m) => escapeHtml(short(m.key ?? '', 16)) },
      { key: 'payload', title: '内容预览', mono: true, width: '320px', render: (m) => escapeHtml(preview80(m)) }
    ]
    const grid = simpleGrid({
      columns,
      rowKey: (m) => m.__rid,
      onRowClick: (m) => { s.selected = m; viewer.renderDetail(m); viewer.setDetailVisible(true) },
      onRowCtx: (e, m) => {
        s.selected = m; viewer.renderDetail(m)
        viewer.showMsgMenu(e, m)
      },
      emptyText: '尚未查询'
    })
    const tablePane = el('div', { class: 'msg-table' }, [grid.root])

    const filters = createFilters(s, { root, grid, viewer })
    const tail = createTail(s, { grid, viewer, ...filters, locateRef: () => s.locate })
    // 筛选条「开始监听」按钮经 s.startTail 延迟绑定到 tail 控制器
    s.startTail = tail.startTail

    const { api } = s.ctx
    root.append(tail.liveBar, filters.filterBar, filters.requestState, filters.loading, el('div', { class: 'msg-split' }, [tablePane, viewer.viewer]))
    api.session.get('messages.topic').then(topic => {
      if (!topic || s.destroyed || s.partitionGeneration || filters.topicInput.value) return
      filters.topicInput.value = topic
      if (s.partitioned) filters.loadPartitions(topic)
    }).catch(() => {})
    viewer.renderEmptyDetail()

    // 失效会话的订阅不能跟随重连，用户已填好的查询条件留在原面板。
    this.onDisconnect = () => { void tail.stopTail(false) }
    this.__stop = () => {
      s.destroyed = true
      s.queryGeneration++; s.partitionGeneration++
      filters.removeQueryCommand()
      filters.topicAssist.destroy()
      filters.shortWindow.removeEventListener('change', filters.syncOptions)
      return tail.stopTail(true)
    }
  },

  destroy() {
    this.__stop?.()            // tail.stop（会话已关时静默）+ 取消订阅 + 清空 live 状态
  }
}
