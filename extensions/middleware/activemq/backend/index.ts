/** ActiveMQ Classic / Artemis 驱动：Jolokia REST（:8161/console/jolokia，Basic 认证）。
 * Classic 经 hawtio console 内置 jolokia；Artemis 可用 native agent（:8774/jolokia）。
 * 队列/主题 = Broker MBean 的 Destinations；浏览/发送 = Queue/Topic MBean 的 browse/sendTextMessage。
 * DLQ：Classic 默认 ActiveMQ.DLQ（共享）或 IndividualDeadLetterQueue 策略；Artemis 为 ExpiryQueue/DLQ。 */
import manifest from '../extension.json'
import type {
  MwClient,
  MwConnectionConfig,
  MwConsumerGroup,
  MwConsumerGroupDetail,
  MwMessage,
  MwMessageQueryInput,
  MwMessageSendInput,
  MwOverview,
  MwTopic,
  MwTrace,
  MwBindingCreateInput,
  MwTopicCreateInput,
  MwDriverDescriptor
} from '../../../../packages/middleware-driver/mw-workbench'
import type { MwDriver, MwDriverContext, MwDriverHandle, MwTestResult } from '../../../../packages/middleware-driver/types'
import { unsupported } from '../../../../packages/middleware-driver/types'
import { mwHttp, type MwHttpOptions } from '../../../../packages/middleware-driver/httpRequest'

const descriptor = manifest.descriptor as unknown as MwDriverDescriptor





interface AmqRuntime {
  base: string
  username: string
  password: string
  brokerMBean: string
  signal: AbortSignal
}

function rt(h: MwDriverHandle): AmqRuntime {
  return h.runtime as unknown as AmqRuntime
}

function auth(h: MwDriverHandle) {
  return { basicAuth: { username: rt(h).username, password: rt(h).password }, insecureTls: h.config.tlsRejectUnauthorized === false }
}

class JolokiaError extends Error {
  constructor(readonly status: number, reason?: string) {
    super(`Jolokia ${status}${reason ? `：${reason.slice(0, 240)}` : ''}`)
  }
}

async function jolokiaValue<T>(url: string, options: MwHttpOptions): Promise<T> {
  const response = await mwHttp(url, options)
  if (response.status < 200 || response.status >= 300) throw new JolokiaError(response.status)
  const body = JSON.parse(response.body)
  if (!Number.isInteger(body?.status)) throw new Error('Jolokia 未返回有效状态')
  if (body.status !== 200 || body.error) throw new JolokiaError(body.status, typeof body.error === 'string' ? body.error : undefined)
  return body.value
}

async function discoverBroker(config: MwConnectionConfig, password?: string, signal?: AbortSignal) {
  const base = (config.jolokiaUrl ?? '').replace(/\/$/, '')
  if (!/^https?:\/\//.test(base)) throw new Error('Jolokia 端点必须以 http(s):// 开头')
  const options = { basicAuth: { username: config.username ?? 'admin', password: password ?? 'admin' }, insecureTls: config.tlsRejectUnauthorized === false, timeoutMs: 8000, signal }
  const probe = async (mbean: string) => {
    try {
      const name = await jolokiaValue<unknown>(`${base}/read/${encodeURIComponent(mbean)}/BrokerName`, options)
      return typeof name === 'string' && name.length > 0
    } catch (error) {
      if (error instanceof JolokiaError && error.status === 404) return false
      throw error
    }
  }
  const prefix = 'org.apache.activemq:type=Broker,brokerName='
  for (const name of new Set([config.brokerName, 'localhost'])) {
    if (name && await probe(prefix + name)) return { base, brokerMBean: prefix + name }
  }
  const found = await jolokiaValue<string[]>(`${base}/search/${encodeURIComponent(prefix + '*')}`, options)
  if (Array.isArray(found) && typeof found[0] === 'string' && await probe(found[0])) return { base, brokerMBean: found[0] }
  throw new Error('未找到 Broker MBean：请确认 Jolokia 端点与 brokerName')
}

/** Jolokia 读 MBean 属性 */
async function read(h: MwDriverHandle, mbean: string, attribute: string): Promise<unknown> {
  const r = rt(h)
  return jolokiaValue(`${r.base}/read/${encodeURIComponent(mbean)}/${encodeURIComponent(attribute)}`, { ...auth(h), timeoutMs: 15000, signal: r.signal })
}

/** Jolokia 执行 MBean 操作 */
async function exec(h: MwDriverHandle, mbean: string, operation: string, args: unknown[], signal?: AbortSignal): Promise<unknown> {
  const r = rt(h)
  return jolokiaValue(`${r.base}/exec/${encodeURIComponent(mbean)}/${encodeURIComponent(operation)}/${args.map(a => encodeURIComponent(typeof a === 'string' ? a : JSON.stringify(a))).join('/')}`, { ...auth(h), timeoutMs: 30000, signal: signal ?? r.signal })
}

interface AmqDestination {
  Name?: string
  QueueSize?: number
  ConsumerCount?: number
  EnqueueCount?: number
  DequeueCount?: number
  DispatchedCount?: number
  MessagesSent?: number
  MessagesConsumed?: number
  MemoryPercentUsage?: number
  ['dlq']?: boolean
}

function toMwTopic(name: string, kindIsTopic: boolean, d: AmqDestination): MwTopic {
  const isDlq = /(^|\.)DLQ$/i.test(name) || name === 'ActiveMQ.DLQ' || name === 'ExpiryQueue' || name === 'DLQ'
  return {
    name,
    entity: kindIsTopic ? 'topic' : 'queue',
    // 入队累计量不能充当当前队列积压。
    messageCount: kindIsTopic ? d?.EnqueueCount : d?.QueueSize,
    consumerCount: d?.ConsumerCount,
    type: isDlq ? 'dlq' : (kindIsTopic ? 'topic' : 'queue'),
    internal: isDlq,
    extras: {
      enqueueCount: Number(d?.EnqueueCount ?? d?.MessagesSent ?? 0),
      dispatchedCount: Number(d?.DequeueCount ?? d?.MessagesConsumed ?? 0)
    }
  }
}

export const activemqDriver: MwDriver = {
  ...descriptor,

  async test(config, password) {
    const started = Date.now()
    try {
      await discoverBroker(config, password)
      return { ok: true, message: 'Jolokia 可达', latencyMs: Date.now() - started }
    } catch (error) {
      return { ok: false, message: `ActiveMQ Jolokia 连接失败：${(error as Error).message}`, latencyMs: Date.now() - started }
    }
  },

  async open(config, password, ctx) {
    ctx.signal.throwIfAborted()
    const { base, brokerMBean } = await discoverBroker(config, password, ctx.signal)
    ctx.signal.throwIfAborted()
    const runtime: AmqRuntime = {
      base,
      username: config.username ?? 'admin',
      password: password ?? 'admin',
      brokerMBean,
      signal: ctx.signal
    }
    return {
      kind: 'activemq', raw: null, config, readOnly: false, password,
      capabilities: { ...descriptor.capabilities }, messageQueryModes: [],
      runtime: runtime as unknown as Record<string, unknown>
    }
  },

  async close() { /* Jolokia 无状态，无需清理 */ },

  async overview(h) {
    const version = await read(h, rt(h).brokerMBean, 'Version').catch(() => '')
    const [memoryPercent, storePercent, tempPercent, uptime] = await Promise.all([
      read(h, rt(h).brokerMBean, 'MemoryPercentUsage').catch(() => null),
      read(h, rt(h).brokerMBean, 'StorePercentUsage').catch(() => null),
      read(h, rt(h).brokerMBean, 'TempPercentUsage').catch(() => null),
      read(h, rt(h).brokerMBean, 'UptimeMillis').catch(() => null)
    ])
    const destinations = await read(h, rt(h).brokerMBean, 'Destinations').catch(error => {
      if (!version && [memoryPercent, storePercent, tempPercent, uptime].every(value => value == null)) throw error
      return null
    }) as Record<string, unknown> | null
    let queues = 0, topics = 0, consumers = 0, backlog = 0
    let hasConsumers = true, hasBacklog = true
    if (destinations && typeof destinations === 'object') {
      for (const key of Object.keys(destinations)) {
        const destination = destinations[key] as AmqDestination | undefined
        if (key.includes('destinationType=Queue')) {
          queues++
          if (destination?.QueueSize == null) hasBacklog = false
          else backlog += Number(destination.QueueSize)
        } else if (key.includes('destinationType=Topic')) topics++
        else continue
        if (destination?.ConsumerCount == null) hasConsumers = false
        else consumers += Number(destination.ConsumerCount)
      }
    }
    return {
      kind: 'activemq',
      clusterName: String(version || ''),
      brokers: [{ id: 'broker', host: rt(h).base.replace(/^https?:\/\//, ''), roles: 'broker', alive: true }],
      metrics: {
        version: String(version || '—'),
        ...(memoryPercent == null ? {} : { memoryPercent: Number(memoryPercent) }),
        ...(storePercent == null ? {} : { storePercent: Number(storePercent) }),
        ...(tempPercent == null ? {} : { tempPercent: Number(tempPercent) }),
        ...(destinations ? { queues, topics } : {}),
        ...(destinations && hasConsumers ? { consumers } : {}),
        ...(destinations && hasBacklog ? { backlog } : {}),
        ...(uptime == null ? {} : { uptime: Number(uptime) })
      },
      notes: ['Artemis 的存储占用需 CLI/artemis 数据目录核对；此处读 Jolokia 暴露的百分比']
    } as MwOverview
  },

  async topicsList(h, input) {
    const destinations = await read(h, rt(h).brokerMBean, 'Destinations') as Record<string, AmqDestination>
    if (!destinations || typeof destinations !== 'object') return []
    const out: MwTopic[] = []
    for (const [mbean, d] of Object.entries(destinations)) {
      const nameMatch = mbean.match(/destinationName=([^,]+)/)
      if (!nameMatch) continue
      const name = decodeURIComponent(nameMatch[1])
      const isTopic = mbean.includes('destinationType=Topic')
      if (isTopic && /ActiveMQ\.Advisory/i.test(name)) continue
      if (!input.includeInternal && (/ActiveMQ\.Advisory/i.test(name) || name === 'ActiveMQ.DLQ')) continue
      if (input.search && !name.toLowerCase().includes(input.search.toLowerCase())) continue
      out.push(toMwTopic(name, isTopic, d))
    }
    return out.sort((a, b) => a.name.localeCompare(b.name))
  },

  async topicDescribe(h, topic) {
    const isTopic = await this.topicsList(h, {}).then(list => list.find(t => t.name === topic)?.entity === 'topic')
    const mbean = destinationMBean(h, topic, isTopic)
    const attributes = ['QueueSize', 'ConsumerCount', 'EnqueueCount', 'DequeueCount', 'MemoryPercentUsage', 'DispatchedCount', 'InFlightCount']
    const configs: Record<string, string> = {}
    for (const attr of attributes) {
      const value = await read(h, mbean, attr).catch(() => undefined)
      if (value !== undefined) configs[attr] = String(value)
    }
    return { configs }
  },

  async topicCreate(h, input: MwTopicCreateInput) {
    const mbean = destinationMBean(h, input.name, input.type === 'topic')
    await exec(h, rt(h).brokerMBean, isQueueMBean(mbean) ? 'addQueue(java.lang.String)' : 'addTopic(java.lang.String)', [input.name])
  },

  async topicUpdate() {
    throw new Error('ActiveMQ 目的地属性经 MBean 逐项读写，暂不支持表单编辑')
  },

  async topicDelete(h, name) {
    const isTopic = await this.topicsList(h, {}).then(list => list.find(t => t.name === name)?.entity === 'topic')
    const mbean = destinationMBean(h, name, isTopic)
    await exec(h, rt(h).brokerMBean, isQueueMBean(mbean) ? 'removeQueue(java.lang.String)' : 'removeTopic(java.lang.String)', [name])
  },

  async topicPurge(h, name) {
    const mbean = destinationMBean(h, name, false)
    await exec(h, mbean, 'purge()', [])
  },

  partitionsGrow: async () => unsupported('分区管理'),

  exchangesList: async () => unsupported('交换机管理'),
  exchangeCreate: async () => unsupported('交换机管理'),
  exchangeDelete: async () => unsupported('交换机管理'),
  bindingsList: async () => unsupported('绑定管理'),
  bindingCreate: async () => unsupported('绑定管理'),
  bindingDelete: async () => unsupported('绑定管理'),

  async groupsList(h, input) {
    // 持久订阅者（Topic 的 durable subscribers）
    const durable = await read(h, rt(h).brokerMBean, 'DurableTopicSubscribers').catch(() => null) as Record<string, Record<string, unknown>> | null
    const out: MwConsumerGroup[] = []
    if (durable && typeof durable === 'object') {
      for (const [mbean, sub] of Object.entries(durable)) {
        const nameMatch = mbean.match(/destinationName=([^,]+)/)
        const clientIdMatch = mbean.match(/clientId=([^,]+)/)
        if (!nameMatch || !clientIdMatch) continue
        const topic = decodeURIComponent(nameMatch[1])
        const clientId = decodeURIComponent(clientIdMatch[1])
        const groupId = clientId || topic
        if (input.search && !groupId.toLowerCase().includes(input.search.toLowerCase())) continue
        out.push({
          groupId,
          state: sub?.Active ? 'running' : 'idle',
          members: 1,
          totalLag: Number(sub?.PendingQueueSize ?? 0),
          topics: [topic],
          extras: { topic, clientId, subscriptionName: String(sub?.SubscriptionName ?? '') }
        })
      }
    }
    return out
  },

  async groupDescribe(h, groupId) {
    const subs = await this.groupsList(h, {})
    const mine = subs.filter(s => s.groupId === groupId)
    const first = mine[0]
    if (!first) throw new Error(`持久订阅不存在：${groupId}`)
    const detail: MwConsumerGroupDetail = {
      groupId,
      state: first.state,
      members: mine.map(s => ({ clientId: String(s.extras?.clientId ?? s.groupId), topics: [String(s.extras?.topic ?? '')] })),
      offsets: mine.map(s => ({
        topic: String(s.extras?.topic ?? ''),
        currentOffset: 'n/a',
        logEndOffset: Number(s.totalLag ?? 0),
        lag: Number(s.totalLag ?? 0)
      }))
    }
    return detail
  },

  groupResetOffsets: async () => unsupported('offset 重置'),

  async clientsList(h, input) {
    const clients = await read(h, rt(h).brokerMBean, 'Clients').catch(() => null) as Record<string, Record<string, unknown>> | null
    if (!clients) return []
    const out: MwClient[] = []
    for (const [mbean, c] of Object.entries(clients)) {
      void mbean
      const clientId = String(c?.ClientId ?? c?.ConnectionID ?? '')
      if (!clientId) continue
      if (input.search && !clientId.toLowerCase().includes(input.search.toLowerCase())) continue
      out.push({
        clientId,
        host: String(c?.RemoteAddress ?? ''),
        connectedAt: Number(c?.ConnectedAt ?? 0) || undefined,
        extras: { sessions: Number(c?.SessionCount ?? 0), dispatchQueue: Number(c?.DispatchQueueSize ?? 0) }
      })
    }
    return out
  },

  clientKick: async () => unsupported('断开连接'),

  async messagesQuery(h, input: MwMessageQueryInput) {
    const list = await this.topicsList(h, {})
    const isTopic = list.find(t => t.name === input.topic)?.entity === 'topic'
    const mbean = destinationMBean(h, input.topic, isTopic)
    const count = Math.max(1, Math.min(Number(input.max) || 10, 200))
    const raw = await exec(h, mbean, 'browse()', []) as unknown[]
    const messages = (Array.isArray(raw) ? raw : []) as Array<Record<string, unknown>>
    return messages.slice(0, count).map(m => toAmqMessage(input.topic, m))
  },

  async messageGet(h, input) {
    const rows = await this.messagesQuery(h, { topic: input.topic, from: 'earliest', max: 1 })
    return rows[0] ?? null
  },

  async messageSend(h, input: MwMessageSendInput) {
    const list = await this.topicsList(h, {})
    const isTopic = list.find(t => t.name === input.topic)?.entity === 'topic'
    const mbean = destinationMBean(h, input.topic, isTopic)
    const headers = input.headers ?? {}
    // body, JMSCorrelationID, JMSReplyTo, Type, properties(3 个占位)
    const correlationId = String(headers['JMSCorrelationID'] ?? input.key ?? '')
    const replyTo = String(headers['JMSReplyTo'] ?? input.routingKey ?? '')
    await exec(h, mbean, `sendTextMessage(java.lang.String,java.lang.String,java.lang.String,java.lang.String,java.lang.String)`, [input.payload, correlationId, replyTo, '', ''])
    return { ok: true }
  },

  async messageResend(h, input) {
    return this.messageSend(h, {
      topic: input.targetTopic ?? input.message.topic,
      payload: input.message.payload,
      headers: input.message.headers
    })
  },

  async configsDescribe(h, input) {
    const detail = await this.topicDescribe(h, input.topic)
    return Object.entries(detail.configs ?? {}).map(([name, value]) => ({ name, value: String(value) }))
  },

  async configsAlter() {
    throw new Error('ActiveMQ 目的地配置经 MBean 逐项读写，暂不支持表单编辑')
  },

  traceMessage: async (): Promise<MwTrace> => unsupported('消息轨迹'),
  retainedList: async () => unsupported('retained 管理'),
  retainedDelete: async () => unsupported('retained 管理'),
  queueTemplate: async () => unsupported('死信/延迟模板'),

  async tailStart(h, input, sink) {
    const list = await this.topicsList(h, {})
    const isTopic = list.find(t => t.name === input.topic)?.entity === 'topic'
    const mbean = destinationMBean(h, input.topic, isTopic)
    const seen = new Set<string>()
    const signal = AbortSignal.any([rt(h).signal, input.signal])
    let timer: ReturnType<typeof setTimeout> | undefined
    let active: Promise<void> | undefined
    const poll = async () => {
      if (signal.aborted || stopped) return
      try {
        const raw = await exec(h, mbean, 'browse()', [], signal).catch(() => null) as unknown[] | null
        if (signal.aborted || stopped) return
        const messages = (Array.isArray(raw) ? raw : []) as Array<Record<string, unknown>>
        for (const m of messages) {
          const id = String(m['JMSMessageID'] ?? '')
          if (!id || seen.has(id)) continue
          seen.add(id)
          if (seen.size > 5000) seen.clear()
          const message = toAmqMessage(input.topic, m)
          if (input.filter && !message.payload.includes(input.filter)) continue
          sink(message)
        }
      } catch { /* 轮询失败静默重试 */ }
      if (!signal.aborted && !stopped) timer = setTimeout(run, 2000)
    }
    let stopped = false
    const run = () => { active = poll() }
    input.signal.throwIfAborted()
    run()
    return {
      stop: async () => { stopped = true; clearTimeout(timer); await active }
    }
  }
}

export default activemqDriver

/** Queue/Topic MBean 全名 */
function destinationMBean(h: MwDriverHandle, name: string, isTopic: boolean): string {
  const broker = rt(h).brokerMBean
  const type = isTopic ? 'Topic' : 'Queue'
  return `${broker},destinationName=${encodeURIComponent(name)},destinationType=${type}`
}

function isQueueMBean(mbean: string): boolean {
  return mbean.includes('destinationType=Queue')
}

function toAmqMessage(topic: string, m: Record<string, unknown>): MwMessage {
  const payload = String(m['Text'] ?? m['Body'] ?? m['text'] ?? '')
  const properties = (m['PropertiesText'] ?? '') as string
  const props: Record<string, string> = {}
  if (properties) {
    for (const pair of String(properties).split(/,\s*/)) {
      const idx = pair.indexOf('=')
      if (idx > 0) props[pair.slice(0, idx)] = pair.slice(idx + 1)
    }
  }
  return {
    messageId: String(m['JMSMessageID'] ?? ''),
    topic,
    timestamp: Number(m['JMSTimestamp'] ?? Date.now()),
    key: m['JMSCorrelationID'] ? String(m['JMSCorrelationID']) : undefined,
    payload,
    payloadType: payload.trim().startsWith('{') || payload.trim().startsWith('[') ? 'json' : 'text',
    properties: Object.keys(props).length ? props : undefined,
    redelivered: !!m['JMSRedelivered'],
    extras: {
      JMSDeliveryMode: String(m['JMSDeliveryMode'] ?? ''),
      JMSPriority: Number(m['JMSPriority'] ?? 0),
      JMSExpiration: Number(m['JMSExpiration'] ?? 0),
      mode: 'browse'
    }
  }
}
