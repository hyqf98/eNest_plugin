/**
 * state.js — 消息浏览器页的页面级共享状态与纯工具
 * render() 原是一个巨型闭包；拆分后 filters / viewer / tail 通过同一个 state 对象读写 rows / selected / tail 等共享变量。
 * MAX_ROWS 同时是 quick 模式数据钳制上限与监听缓冲上限。
 */
import { descriptorOf, presentationOf, topicLabelOf } from '@mw/kinds.js'
import { normalizeQueryMode } from '@mw/protocol.js'

export const MAX_ROWS = 200 // quick 模式数据钳制上限，同时是监听缓冲上限

export function short(value, n = 40) {
  const s = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value)
  return s.length > n ? s.slice(0, n) + '…' : s
}

export function preview80(m) {
  const flat = String(m.payload ?? '').replace(/\s+/g, ' ').trim()
  return flat.length > 80 ? flat.slice(0, 80) + '…' : flat
}

export function localInputValue(ts) {
  const d = new Date(ts)
  const p = (x) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 给每行打上稳定 rowKey（messageId|offset|timestamp|序号） */
export function stampRids(list) {
  return list.map((message, index) => ({ ...message, __rid: `${message.messageId ?? ''}|${message.offset ?? ''}|${message.timestamp ?? ''}|${index}` }))
}

/** 创建页面状态；partitioned / routesToQueue / modes 由驱动 ui 描述推导，整页只算一次 */
export function createState(ctx) {
  const conn = ctx.conn
  const kind = conn.kind
  const presentation = presentationOf(kind)
  return {
    ctx, conn, kind, presentation,
    label: topicLabelOf(kind),
    partitioned: ctx.caps?.partitions?.state === 'available' && presentation.topicForm === 'partitioned',
    routesToQueue: presentation.publishModel === 'queue-route',
    modes: (ctx.queryModes ?? descriptorOf(kind)?.messageQueryModes ?? []).map(normalizeQueryMode),
    locate: null, // 由 filters 创建后回填为 modes[0]
    rows: [],
    selected: null,
    destroyed: false,
    queryGeneration: 0,
    queryPending: false,
    partitionGeneration: 0,
    topicNames: [],
    tail: null // { tailId, unsub, paused, count, topic }
  }
}
