/**
 * table.js — Topic·队列页表格：列定义（pageColumns 描述符驱动，缺声明回落两列通用表）/ 数据加载 / 关键字筛选 / 计数
 * load() 按 segment 调不同 action（topics.list / exchanges.list / bindings.list），绑定行补 __key。
 * 描述符未就绪时的兜底列与空态文案保持与旧版一致。
 */
import { fmt, simpleGrid, columnsFromSpec } from '@mw/components.js'
import { pageColumnsOf } from '@mw/kinds.js'
import { RMQ_SEGMENT_EMPTY, RMQ_SEGMENT_UNIT } from '@mw/constants.js'
import { bindField } from './state.js'

/** 创建表格控制器；host = .mw-grid-host，loading = .enest-progress，count = .count，root = 页面根，rowCtx = 当前分段右键菜单选择器 */
export function createTable(s, { root, host, loading, count, rowCtx }) {
  const { api } = s.ctx

  function specEmptyText() {
    if (s.isMqtt) return '暂无订阅关系'
    if (s.isRmq) return RMQ_SEGMENT_EMPTY[s.segment] ?? '暂无数据'
    return '暂无 Topic'
  }

  function rebuildGrid(columns, emptyText, { onRowCtx } = {}) {
    s.grid = simpleGrid({
      columns,
      rowKey: (r) => r.__key ?? r.name ?? JSON.stringify(r),
      onRowCtx,
      emptyText
    })
    host.innerHTML = ''
    host.appendChild(s.grid.root)
    applyFilter()
  }

  /* —— 各 kind/segment 的列定义（pageColumns 描述符驱动；缺声明回落老逻辑兜底） —— */
  function buildGrid() {
    const segmentKey = s.isMqtt ? 'subscriptions'
      : s.isRmq ? (s.segment === 'topics' ? 'queues' : s.segment)
      : 'topics'
    const spec = pageColumnsOf(s.kind, segmentKey)
    if (spec && spec.length) {
      rebuildGrid(columnsFromSpec(spec), specEmptyText(), { onRowCtx: rowCtx() })
      return
    }
    // 兜底（描述符未就绪）：两列通用表
    rebuildGrid([
      { key: 'name', title: '名称', mono: true, width: '40%' },
      { key: 'messageCount', title: '消息数', num: true, render: (r) => fmt.compact(r.messageCount) }
    ], specEmptyText(), { onRowCtx: rowCtx() })
  }

  /* —— 数据加载 —— */
  async function load() {
    if (loading.parentNode !== root) root.insertBefore(loading, host)
    try {
      let rows = []
      if (s.isMqtt) {
        const res = await api.mw('topics.list', { sessionKey: s.ctx.sessionKey })
        rows = (Array.isArray(res) ? res : res?.items ?? res?.topics ?? [])
          .filter((r) => r.entity === 'subscription')
      } else if (s.isRmq && s.segment === 'exchanges') {
        const res = await api.mw('exchanges.list', { sessionKey: s.ctx.sessionKey })
        rows = Array.isArray(res) ? res : res?.items ?? []
      } else if (s.isRmq && s.segment === 'bindings') {
        const res = await api.mw('bindings.list', { sessionKey: s.ctx.sessionKey })
        rows = (Array.isArray(res) ? res : res?.items ?? []).map((r, i) => ({ __key: `b${i}`, ...r }))
      } else {
        const res = await api.mw('topics.list', { sessionKey: s.ctx.sessionKey })
        rows = (Array.isArray(res) ? res : res?.items ?? res?.topics ?? [])
          .filter((r) => !r.entity || r.entity === 'topic' || r.entity === 'queue')
      }
      if (s.destroyed) return
      s.allRows = s.clampRows(rows)
      applyFilter()
    } catch (err) {
      if (s.destroyed) return
      api.toast(err?.message || String(err), 'error')
      s.allRows = []
      applyFilter()
    } finally {
      loading.remove()
    }
  }

  function applyFilter() {
    const keyword = s.keyword
    const rows = keyword
      ? s.allRows.filter((r) => String(r.name ?? bindField(r, 'source') ?? '').toLowerCase().includes(keyword)
        || String(bindField(r, 'routingKey') ?? '').toLowerCase().includes(keyword))
      : s.allRows
    s.grid?.update(rows, keyword && s.allRows.length ? '没有符合筛选条件的结果' : undefined)
    const unit = s.isMqtt ? '条订阅' : s.isRmq ? (RMQ_SEGMENT_UNIT[s.segment] ?? '项') : '个 Topic'
    count.innerHTML = `共 <b>${fmt.num(rows.length)}</b> ${unit}`
  }

  return { buildGrid, load, applyFilter }
}
