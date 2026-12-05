/**
 * context-menu.js — Topic·队列页行右键菜单：Topic / RabbitMQ 队列 / 交换机 / 绑定 四套
 * menuItem 统一合并能力门禁（crud）与写保护（writeGuard），产出 showContextMenu 可用项。
 * 返回的 rowCtx(s) 按 kind/segment 选菜单；mqtt 订阅关系返回 undefined（simpleGrid 不渲染行操作列）。
 */
import { gate, confirmDanger, showContextMenu } from '@mw/components.js'
import { bindField } from './state.js'

/** 创建菜单控制器；dialogs = createDialogs 返回的弹窗集合，reload = 表格刷新 */
export function createContextMenu(s, dialogs, reload) {
  const { api } = s.ctx

  function menuItem(label, icon, opts = {}) {
    const g = s.crud()
    const wg = opts.danger || opts.write ? s.writeGuard() : { blocked: false }
    let disabled = false
    let reason = ''
    if (opts.write && !g.enabled) { disabled = true; reason = g.reason }
    if ((opts.danger || opts.write) && wg.blocked) { disabled = true; reason = wg.reason }
    if (opts.disabled) { disabled = true; reason = opts.reason ?? '不可用' }
    return { label, icon, danger: opts.danger, disabled, reason, onClick: opts.onClick }
  }

  function topicCtx(e, row) {
    showContextMenu(e.clientX, e.clientY, [
      menuItem('查看消息', '📄', { onClick: () => dialogs.gotoMessages(row.name) }),
      menuItem('编辑配置…', '⚙', { write: true, onClick: () => dialogs.editTopicConfigs(row) }),
      'hr',
      s.presentation.topicForm === 'partitioned' ? menuItem('扩容分区…', '＋', { write: true, onClick: () => dialogs.growPartitions(row) }) : null,
      menuItem('清空消息…', '🧹', { danger: true, onClick: () => dialogs.purgeTopic(row) }),
      menuItem('删除 Topic…', '🗑', { danger: true, onClick: () => dialogs.deleteTopic(row) })
    ].filter((x) => x !== null && x !== false))
  }

  function rmqQueueCtx(e, row) {
    const dlqGate = gate(s.ctx.caps, 'dlqTemplates')
    showContextMenu(e.clientX, e.clientY, [
      menuItem('查看消息', '📄', { onClick: () => dialogs.gotoMessages(row.name) }),
      menuItem('编辑参数…', '⚙', { write: true, onClick: () => dialogs.editRmqQueue(row) }),
      'hr',
      menuItem('配置死信…', '💀', {
        write: true,
        disabled: !dlqGate.enabled,
        reason: dlqGate.reason,
        onClick: () => dialogs.openDlqTemplate(row)
      }),
      menuItem('延迟队列模板…', '⏱', {
        write: true,
        disabled: !dlqGate.enabled,
        reason: dlqGate.reason,
        onClick: () => dialogs.openDelayTemplate()
      }),
      'hr',
      menuItem('清空消息…', '🧹', { danger: true, onClick: () => dialogs.purgeTopic(row) }),
      menuItem('删除队列…', '🗑', { danger: true, onClick: () => dialogs.deleteTopic(row) })
    ])
  }

  function rmqExchangeCtx(e, row) {
    showContextMenu(e.clientX, e.clientY, [
      menuItem('删除交换机…', '🗑', { danger: true, onClick: async () => {
        const wg = s.writeGuard()
        if (wg.blocked) return api.toast(wg.reason, 'warn')
        const ok = await confirmDanger({
          title: '删除交换机',
          message: `将删除交换机「${row.name}」，其绑定关系一并失效，不可恢复。`,
          requireText: String(row.name),
          confirmLabel: '删除'
        })
        if (!ok) return
        try {
          await api.mw('exchange.delete', { sessionKey: s.ctx.sessionKey, name: row.name })
          api.toast('已删除交换机', 'success')
          reload()
        } catch (err) { api.toast(err?.message || String(err), 'error') }
      } })
    ])
  }

  function rmqBindingCtx(e, row) {
    showContextMenu(e.clientX, e.clientY, [
      menuItem('删除绑定…', '🗑', { danger: true, onClick: async () => {
        const wg = s.writeGuard()
        if (wg.blocked) return api.toast(wg.reason, 'warn')
        const label = `${bindField(row, 'source')}→${bindField(row, 'destination')}`
        const ok = await confirmDanger({
          title: '删除绑定',
          message: `将删除绑定「${label}」（Routing Key：${bindField(row, 'routingKey') ?? ''}）。`,
          requireText: String(label),
          confirmLabel: '删除'
        })
        if (!ok) return
        try {
          await api.mw('binding.delete', {
            sessionKey: s.ctx.sessionKey,
            source: bindField(row, 'source'),
            destination: bindField(row, 'destination'),
            routingKey: bindField(row, 'routingKey'),
            propertiesKey: bindField(row, 'propertiesKey')
          })
          api.toast('已删除绑定', 'success')
          reload()
        } catch (err) { api.toast(err?.message || String(err), 'error') }
      } })
    ])
  }

  /** 当前分段对应的右键菜单 */
  return function rowCtx() {
    if (s.isMqtt) return undefined
    if (s.isRmq && s.segment === 'exchanges') return rmqExchangeCtx
    if (s.isRmq && s.segment === 'bindings') return rmqBindingCtx
    if (s.isRmq) return rmqQueueCtx
    return topicCtx
  }
}
