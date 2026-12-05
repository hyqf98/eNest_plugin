/**
 * templates.js — Topic 弹窗字段与说明的视图结构，提交、权限和路由事件保留在 dialogs.js。
 */
import { el, fieldRow, helpDisclosure } from '@mw/components.js'
import { DELAY_ROUTES, EXCHANGE_TYPES, ROCKET_TOPIC_TYPES } from '@mw/constants.js'

import { numInput, switchRow, textInput } from './form-controls.js'

export function createGrowFields(dlg, cur) {
  const input = numInput(cur + 1, { min: String(cur + 1), step: '1', class: 'mw-full-width' })
  dlg.body.appendChild(fieldRow(`目标分区数（当前 ${cur}，只增不减）`, input))
  return { input }
}

export function createConfigFields(dlg, entries) {
  if (!entries.length) {
    dlg.body.appendChild(el('p', { class: 'mw-config-empty' }, '该 Topic 未返回可编辑配置'))
  }
  const inputs = {}
  for (const [key, value] of entries) {
    const input = textInput({ value: String(value ?? ''), 'data-cfg-key': String(key) })
    inputs[key] = { input, origin: String(value ?? '') }
    dlg.body.appendChild(fieldRow(String(key), input))
  }
  return { inputs }
}

export function createQueueEditor(dlg, row) {
  const autoDelete = switchRow('最后一个消费者断开时自动删除', !!row.autoDelete)
  dlg.body.appendChild(el('span', { class: 'chip' }, row.durable ? '持久队列' : '易失队列'))
  dlg.body.appendChild(autoDelete.row)
  const argsInput = el('textarea', {
    rows: '4', spellcheck: 'false',
    placeholder: '{}'
  })
  try { argsInput.value = JSON.stringify(row.extras?.arguments ?? row.arguments ?? {}, null, 2) } catch { argsInput.value = '{}' }
  dlg.body.append(fieldRow('arguments（JSON）', argsInput), helpDisclosure('队列参数说明', [
    el('p', {}, '队列创建后不可修改 durable（持久化标志）。'),
    el('p', {}, 'arguments 示例：{"x-message-ttl":60000}')
  ]))
  return { autoDelete, argsInput }
}

export function createNameField(dialog) {
  const name = textInput()
  dialog.body.append(fieldRow('名称', name))
  return { name }
}

export function createPartitionedFields(dlg) {
  const name = textInput({ placeholder: '如 order-events' })
  const partitions = numInput(3, { min: '1', step: '1' })
  const replicas = numInput(1, { min: '1', step: '1' })
  const configs = el('textarea', { rows: '3', spellcheck: 'false', placeholder: '{\n  "max.message.bytes": 1048576\n}' })
  dlg.body.appendChild(fieldRow('名称', name))
  dlg.body.appendChild(el('div', { class: 'form-cols' }, [
    fieldRow('分区数', partitions),
    fieldRow('副本因子', replicas)
  ]))
  dlg.body.appendChild(fieldRow('初始配置（可选，JSON）', configs))
  return { name, partitions, replicas, configs }
}

export function createQueueCountFields(dlg) {
  const name = textInput({ placeholder: '如 order-events' })
  const queueNum = numInput(8, { min: '1', step: '1' })
  const type = el('select', {}, ROCKET_TOPIC_TYPES.map((t) => el('option', { value: t }, t)))
  dlg.body.appendChild(fieldRow('名称', name))
  dlg.body.appendChild(el('div', { class: 'form-cols' }, [
    fieldRow('队列数（queueNum）', queueNum),
    fieldRow('类型', type)
  ]))
  return { name, queueNum, type }
}

export function createQueueFields(dlg) {
  const name = textInput({ placeholder: '如 order.queue' })
  const durable = switchRow('durable（持久化）', true)
  const autoDelete = switchRow('autoDelete（自动删除）', false)
  const args = el('textarea', { rows: '3', spellcheck: 'false', placeholder: '{\n  "x-message-ttl": 60000\n}' })
  dlg.body.appendChild(fieldRow('名称', name))
  dlg.body.appendChild(durable.row)
  dlg.body.appendChild(autoDelete.row)
  dlg.body.appendChild(fieldRow('arguments（可选，JSON）', args))
  return { name, durable, autoDelete, args }
}

export function createExchangeFields(dlg) {
  const name = textInput({ placeholder: '如 order.exchange' })
  const type = el('select', {}, EXCHANGE_TYPES.map((t) => el('option', { value: t }, t)))
  const durable = switchRow('durable（持久化）', true)
  const autoDelete = switchRow('autoDelete（自动删除）', false)
  dlg.body.appendChild(fieldRow('名称', name))
  dlg.body.appendChild(fieldRow('类型', type))
  dlg.body.appendChild(durable.row)
  dlg.body.appendChild(autoDelete.row)
  return { name, type, durable, autoDelete }
}

export function createDlqFields(dlg, row) {
  const exchange = textInput({ value: `${row.name}.dlx`, placeholder: '死信交换机' })
  const dlq = textInput({ value: `${row.name}.dlq`, placeholder: '死信队列' })
  const routingKey = textInput({ value: row.name, placeholder: '缺省用源队列名' })
  dlg.body.appendChild(fieldRow('死信交换机（direct）', exchange))
  dlg.body.appendChild(fieldRow('死信队列', dlq))
  dlg.body.appendChild(fieldRow('Routing Key', routingKey))
  dlg.body.appendChild(el('div', { class: 'form-note mw-dlq-note' }, [
    el('span', {}, 'ℹ️'),
    el('span', { html: '将创建交换机+队列+绑定，并回写源队列的 <b>x-dead-letter-exchange</b> 参数（既有 arguments 保留）。' })
  ]))
  return { exchange, dlq, routingKey }
}

export function createDelayFields(dlg, delayGate) {
  const queue = textInput({ placeholder: '目标队列名（如 order.delay.queue）' })
  const routeSeg = el('div', { class: 'seg' })
  const routeButtons = DELAY_ROUTES.map(r => ({ ...r, disabled: r.key === 'plugin' ? !delayGate.enabled : undefined })).map((r) => el('button', {
    class: r.key === 'ttl' ? 'on' : '',
    disabled: r.disabled ? '' : undefined,
    title: r.disabled ? delayGate.reason : undefined,

  }, r.label))
  routeSeg.append(...routeButtons)
  dlg.body.appendChild(fieldRow('路线', routeSeg))
  if (!delayGate.enabled) dlg.body.appendChild(el('p', { class: 'mw-field-status' }, delayGate.reason || '仅 TTL 路线可用。'))
  dlg.body.appendChild(fieldRow('目标队列', queue))
  const ttl = numInput(60000, { min: '1', step: '1000', class: 'mw-full-width' })
  const ttlRow = fieldRow('延迟毫秒（TTL 路线）', ttl)
  dlg.body.append(ttlRow, helpDisclosure('延迟路线说明', [
    el('p', {}, 'TTL 路线让消息在缓冲队列等待固定时长，再转入目标队列。'),
    delayGate.enabled ? el('p', {}, '插件路线按每条消息的 x-delay 头设置延迟。') : null
  ]))
  return { queue, routeButtons, ttl, ttlRow }
}
