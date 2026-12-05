/**
 * state.js — Topic·队列页的页面级共享状态与门禁工具
 * render() 原是一个巨型闭包，所有子函数共享这里的变量；拆分后各子模块通过同一个 state 对象读写。
 * state.segment：queues | exchanges | bindings | topics | subscriptions
 */
import { gate } from '@mw/components.js'
import { presentationOf } from '@mw/kinds.js'

/** 创建页面状态；isRmq / isMqtt 由驱动 ui.topicsModel 推导，整页只算一次 */
export function createState(ctx) {
  const kind = ctx.conn?.kind
  const presentation = presentationOf(kind)
  const isRmq = presentation.topicsModel === 'queues'
  const isMqtt = presentation.topicsModel === 'subscriptions'
  const s = {
    ctx, kind, presentation, isRmq, isMqtt,
    segment: isRmq ? 'queues' : 'topics',
    allRows: [],
    keyword: '',
    grid: null,
    destroyed: false
  }
  s.crud = () => gate(ctx.caps, 'topicCrud')
  s.writeGuard = () => {
    if (ctx.conn?.readOnly) return { blocked: true, reason: '只读连接，写操作被宿主拦截' }
    if (ctx.mode === 'quick') return { blocked: true, reason: 'quick 模式只读' }
    return { blocked: false }
  }
  s.clampRows = (rows) => (ctx.mode === 'quick' ? rows.slice(0, 200) : rows)
  return s
}

/** 行取值：先顶层后 extras，缺省破折号 */
export function bindField(row, field) {
  return row[field] ?? row.extras?.[field] ?? '—'
}
