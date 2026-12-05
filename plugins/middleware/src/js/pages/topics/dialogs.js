/**
 * dialogs.js — Topic·队列页的全部弹窗：新建 Topic/队列/交换机、扩容分区、编辑配置/队列参数、清空、删除、死信/延迟模板
 * 所有写操作先过 writeGuard（只读连接 / quick 模式），再经 api.mw 调后端；成功后回调 reload 刷新表格。
 */
import { gate, confirmDanger, infoDialog, dialogButtons } from '@mw/components.js'
import { DELAY_ROUTES } from '@mw/constants.js'
import { topicLabelOf } from '@mw/kinds.js'

import {
  createConfigFields, createDelayFields, createDlqFields, createExchangeFields,
  createGrowFields, createNameField, createPartitionedFields, createQueueCountFields,
  createQueueEditor, createQueueFields
} from './templates.js'

/** 创建弹窗控制器；reload = 表格刷新回调 */
export function createDialogs(s, reload) {
  const { api } = s.ctx
  const { isRmq, presentation } = s

  async function gotoMessages(topic) {
    // 附着 topic 到会话，消息页 render 时读取
    try {
      await api.session.set('attachTopic', topic)
      await api.session.set('messages.topic', topic)
    } catch { /* 会话存储失败仍可跳转 */ }
    s.ctx.switchPage('messages')
  }

  /* —— 危险操作 —— */
  async function purgeTopic(row) {
    const wg = s.writeGuard()
    if (wg.blocked) return api.toast(wg.reason, 'warn')
    const ok = await confirmDanger({
      title: '清空消息',
      message: `将清空「${row.name}」的全部消息，无法恢复。`,
      requireText: String(row.name),
      confirmLabel: '清空'
    })
    if (!ok) return
    try {
      await api.mw('topic.purge', { sessionKey: s.ctx.sessionKey, name: row.name })
      api.toast('已提交清空', 'success')
      reload()
    } catch (err) { api.toast(err?.message || String(err), 'error') }
  }

  async function deleteTopic(row) {
    const wg = s.writeGuard()
    if (wg.blocked) return api.toast(wg.reason, 'warn')
    const ok = await confirmDanger({
      title: isRmq ? '删除队列' : '删除 Topic',
      message: `将删除「${row.name}」及其全部数据，无法恢复。`,
      requireText: String(row.name),
      confirmLabel: '删除'
    })
    if (!ok) return
    try {
      await api.mw('topic.delete', { sessionKey: s.ctx.sessionKey, name: row.name })
      api.toast('已删除', 'success')
      reload()
    } catch (err) { api.toast(err?.message || String(err), 'error') }
  }

  /* —— 扩容分区（kafka）—— */
  function growPartitions(row) {
    const cur = Number(row.partitions) || 0
    const dlg = infoDialog({ title: `扩容分区 · ${row.name}`, width: 420 })
    const { input } = createGrowFields(dlg, cur)
    dialogButtons(dlg, {
      submitLabel: '扩容',
      onSubmit: async () => {
        const target = Number(input.value)
        if (!Number.isInteger(target) || target <= cur) { input.focus(); return }
        try {
          await api.mw('partitions.grow', { sessionKey: s.ctx.sessionKey, name: row.name, partitions: target })
          api.toast(`分区已扩至 ${target}`, 'success')
          dlg.close()
          reload()
        } catch (err) { api.toast(err?.message || String(err), 'error') }
      }
    })
    setTimeout(() => input.focus(), 30)
  }

  /* —— 编辑配置 —— */
  async function editTopicConfigs(row) {
    if (isRmq) return editRmqQueue(row)
    try {
      const res = await api.mw('configs.describe', { sessionKey: s.ctx.sessionKey, name: row.name })
      const raw = res?.configs ?? res?.entries ?? res?.config ?? res
      let entries = []
      if (Array.isArray(raw)) entries = raw.map((c) => [c.name ?? c.key, c.value])
      else if (raw && typeof raw === 'object') entries = Object.entries(raw)
      const dlg = infoDialog({ title: `编辑配置 · ${row.name}`, width: 560 })
      const { inputs } = createConfigFields(dlg, entries)
      dialogButtons(dlg, {
        submitLabel: '保存变更',
        onSubmit: async () => {
          const changed = {}
          for (const [key, { input, origin }] of Object.entries(inputs)) {
            if (input.value !== origin) changed[key] = input.value
          }
          if (!Object.keys(changed).length) { dlg.close(); return }
          try {
            await api.mw('configs.alter', { sessionKey: s.ctx.sessionKey, name: row.name, configs: changed })
            api.toast('配置已保存', 'success')
            dlg.close()
          } catch (err) { api.toast(err?.message || String(err), 'error') }
        }
      })
    } catch (err) { api.toast(err?.message || String(err), 'error') }
  }

  function editRmqQueue(row) {
    const dlg = infoDialog({ title: `编辑队列参数 · ${row.name}`, width: 460 })
    const { autoDelete, argsInput } = createQueueEditor(dlg, row)
    dialogButtons(dlg, {
      submitLabel: '保存',
      onSubmit: async () => {
        let arguments_
        try { arguments_ = argsInput.value.trim() ? JSON.parse(argsInput.value) : {} } catch { return api.toast('arguments 不是合法 JSON', 'error') }
        try {
          await api.mw('topic.update', {
            sessionKey: s.ctx.sessionKey, name: row.name,
            autoDelete: autoDelete.get(), arguments: arguments_
          })
          api.toast('队列参数已保存', 'success')
          dlg.close()
          reload()
        } catch (err) { api.toast(err?.message || String(err), 'error') }
      }
    })
  }

  /* —— 新建 —— */
  function openCreate() {
    const g = s.crud()
    if (!g.enabled) return api.toast(g.reason, 'warn')
    const wg = s.writeGuard()
    if (wg.blocked) return api.toast(wg.reason, 'warn')
    if (isRmq && s.segment === 'exchanges') return createExchange()
    if (isRmq) return createQueue()
    if (presentation.topicForm === 'partitioned') return createKafkaTopic()
    if (presentation.topicForm === 'queue-count') return createRocketTopic()
    const dialog = infoDialog({ title: `新建${topicLabelOf(s.kind)}`, width: 440 })
    const { name } = createNameField(dialog)
    dialogButtons(dialog, { submitLabel: '创建', onSubmit: async () => {
      const value = name.value.trim()
      if (!value) return api.toast('请输入名称', 'warn')
      try { await api.mw('topic.create', { name: value }); dialog.close(); void reload() }
      catch (error) { void api.toast(error.message, 'error') }
    } })
  }

  function createKafkaTopic() {
    const dlg = infoDialog({ title: '新建 Topic', width: 480 })
    const { name, partitions, replicas, configs } = createPartitionedFields(dlg)
    dialogButtons(dlg, {
      submitLabel: '创建',
      onSubmit: async () => {
        if (!name.value.trim()) { name.focus(); return }
        let cfg = {}
        if (configs.value.trim()) {
          try { cfg = JSON.parse(configs.value) } catch { return api.toast('配置不是合法 JSON', 'error') }
        }
        try {
          await api.mw('topic.create', {
            sessionKey: s.ctx.sessionKey, name: name.value.trim(),
            partitions: Number(partitions.value) || 1,
            replicationFactor: Number(replicas.value) || 1,
            configs: cfg
          })
          api.toast('Topic 已创建', 'success')
          dlg.close()
          reload()
        } catch (err) { api.toast(err?.message || String(err), 'error') }
      }
    })
    setTimeout(() => name.focus(), 30)
  }

  function createRocketTopic() {
    const dlg = infoDialog({ title: '新建 Topic', width: 460 })
    const { name, queueNum, type } = createQueueCountFields(dlg)
    dialogButtons(dlg, {
      submitLabel: '创建',
      onSubmit: async () => {
        if (!name.value.trim()) { name.focus(); return }
        try {
          await api.mw('topic.create', {
            sessionKey: s.ctx.sessionKey, name: name.value.trim(),
            queueNum: Number(queueNum.value) || 8,
            type: type.value
          })
          api.toast('Topic 已创建', 'success')
          dlg.close()
          reload()
        } catch (err) { api.toast(err?.message || String(err), 'error') }
      }
    })
    setTimeout(() => name.focus(), 30)
  }

  function createQueue() {
    const dlg = infoDialog({ title: '新建队列', width: 460 })
    const { name, durable, autoDelete, args } = createQueueFields(dlg)
    dialogButtons(dlg, {
      submitLabel: '创建',
      onSubmit: async () => {
        if (!name.value.trim()) { name.focus(); return }
        let arguments_
        try { arguments_ = args.value.trim() ? JSON.parse(args.value) : {} } catch { return api.toast('arguments 不是合法 JSON', 'error') }
        try {
          await api.mw('topic.create', {
            sessionKey: s.ctx.sessionKey, name: name.value.trim(),
            durable: durable.get(), autoDelete: autoDelete.get(), arguments: arguments_
          })
          api.toast('队列已创建', 'success')
          dlg.close()
          reload()
        } catch (err) { api.toast(err?.message || String(err), 'error') }
      }
    })
    setTimeout(() => name.focus(), 30)
  }

  function createExchange() {
    const dlg = infoDialog({ title: '新建交换机', width: 460 })
    const { name, type, durable, autoDelete } = createExchangeFields(dlg)
    dialogButtons(dlg, {
      submitLabel: '创建',
      onSubmit: async () => {
        if (!name.value.trim()) { name.focus(); return }
        try {
          await api.mw('exchange.create', {
            sessionKey: s.ctx.sessionKey, name: name.value.trim(),
            type: type.value, durable: durable.get(), autoDelete: autoDelete.get()
          })
          api.toast('交换机已创建', 'success')
          dlg.close()
          reload()
        } catch (err) { api.toast(err?.message || String(err), 'error') }
      }
    })
    setTimeout(() => name.focus(), 30)
  }

  /* —— RabbitMQ 死信/延迟模板 —— */
  async function openDlqTemplate(row) {
    const wg = s.writeGuard()
    if (wg.blocked) return api.toast(wg.reason, 'warn')
    const dlg = infoDialog({ title: `配置死信 · ${row.name}`, width: 480 })
    const { exchange, dlq, routingKey } = createDlqFields(dlg, row)
    dialogButtons(dlg, {
      submitLabel: '一键配置',
      onSubmit: async () => {
        if (!exchange.value.trim() || !dlq.value.trim()) { exchange.focus(); return }
        try {
          const res = await api.mw('queue.template', {
            sessionKey: s.ctx.sessionKey, template: 'dlq', queue: row.name,
            exchange: exchange.value.trim(), dlq: dlq.value.trim(), routingKey: routingKey.value.trim()
          })
          api.toast(`已配置死信（${res?.created?.length ?? 0} 项变更）`, 'success')
          dlg.close()
          reload()
        } catch (err) { api.toast(err?.message || String(err), 'error') }
      }
    })
    setTimeout(() => exchange.focus(), 30)
  }

  async function openDelayTemplate() {
    const wg = s.writeGuard()
    if (wg.blocked) return api.toast(wg.reason, 'warn')
    const delayGate = gate(s.ctx.caps, 'delayQueue')
    const dlg = infoDialog({ title: '延迟队列模板', width: 520 })
    const { queue, routeButtons, ttl, ttlRow } = createDelayFields(dlg, delayGate)
    let route = 'ttl' // 'ttl' | 'plugin'
    routeButtons.forEach((button, index) => button.addEventListener('click', (e) => {
      const r = DELAY_ROUTES[index]
      route = r.key
      e.currentTarget.parentNode.querySelectorAll('button').forEach((b) => b.classList.remove('on'))
      e.currentTarget.classList.add('on')
      ttlRow.classList.toggle('mw-hidden', r.key !== 'ttl')
    }))
    dialogButtons(dlg, {
      submitLabel: '创建',
      onSubmit: async () => {
        if (!queue.value.trim()) { queue.focus(); return }
        if (route === 'ttl' && !(Number(ttl.value) > 0)) { ttl.focus(); return }
        try {
          const res = await api.mw('queue.template', {
            sessionKey: s.ctx.sessionKey,
            template: 'delay',
            queue: queue.value.trim(),
            ttlMs: Number(ttl.value) || 60000,
            usePlugin: route === 'plugin'
          })
          api.toast(`延迟队列已创建（${res?.created?.length ?? 0} 项）`, 'success')
          dlg.close()
          reload()
        } catch (err) { api.toast(err?.message || String(err), 'error') }
      }
    })
    setTimeout(() => queue.focus(), 30)
  }

  return { gotoMessages, purgeTopic, deleteTopic, growPartitions, editTopicConfigs, editRmqQueue, openCreate, openDlqTemplate, openDelayTemplate }
}
