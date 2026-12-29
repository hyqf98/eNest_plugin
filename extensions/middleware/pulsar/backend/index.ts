/** Apache Pulsar 驱动：管理面 REST（:8080 /admin/v2，Bearer token）+ WebSocket produce/consume（:8080/ws）。
 * topic 形如 persistent://tenant/namespace/topic；分区 topic = partitioned topic。
 * 订阅 = cursor（groupResetOffsets → resetCursor）；消息查询 = exclusive consumer peek。 */
import type WebSocket from 'ws'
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
import { mwHttp, mwHttpJson } from '../../../../packages/middleware-driver/httpRequest'
import { createLazyResource } from '../../../../packages/middleware-driver/lazyResource'

const wsModule = createLazyResource(() => import('ws').then(module => module.default))

const descriptor = manifest.descriptor as unknown as MwDriverDescriptor





interface PulsarRuntime {
  base: string
  token?: string
  tenantPrefix?: string
  signal: AbortSignal
  sockets: Set<WebSocket>
}

function rt(h: MwDriverHandle): PulsarRuntime {
  return h.runtime as unknown as PulsarRuntime
}

function auth(h: MwDriverHandle) {
  const r = rt(h)
  return { bearerToken: r.token, insecureTls: h.config.tlsRejectUnauthorized === false, timeoutMs: 20000 }
}

function adminUrl(h: MwDriverHandle, path: string): string {
  return `${rt(h).base}/admin/v2/${path.replace(/^\//, '')}`
}

async function checkHealth(base: string, config: MwConnectionConfig, token?: string, signal?: AbortSignal) {
  const result = await mwHttp(`${base}/admin/v2/brokers/health`, { bearerToken: token, insecureTls: config.tlsRejectUnauthorized === false, timeoutMs: 8000, signal })
  if (result.status < 200 || result.status >= 300) throw new Error(`Broker 健康检查失败（HTTP ${result.status}）`)
}

function topicRest(name: string): string {
  const match = name.match(/^(persistent|non-persistent):\/\/([^/]+)\/([^/]+)\/(.+)$/)
  if (!match) throw new Error('Pulsar Topic 必须包含 tenant、namespace 和名称')
  return match.slice(1).map(encodeURIComponent).join('/')
}

async function openSocket(h: MwDriverHandle, role: 'producer' | 'reader', topic: string, query: Record<string, string>, signal: AbortSignal, onMessage?: (socket: WebSocket, data: WebSocket.RawData) => void) {
  const runtime = rt(h)
  signal.throwIfAborted()
  const WS = await wsModule.get()
  signal.throwIfAborted()
  const params = new URLSearchParams(query)
  const socket = new WS(`${runtime.base.replace(/^http/, 'ws')}/ws/v2/${role}/${topicRest(topic)}?${params}`, {
    headers: runtime.token ? { authorization: `Bearer ${runtime.token}` } : {},
    rejectUnauthorized: h.config.tlsRejectUnauthorized !== false,
    maxPayload: 2 * 1024 * 1024,
    handshakeTimeout: 8000
  })
  runtime.sockets.add(socket)
  const abort = () => { void closeSocket(socket) }
  signal.addEventListener('abort', abort, { once: true })
  socket.on('error', () => {})
  if (onMessage) socket.on('message', data => onMessage(socket, data))
  socket.once('close', () => { runtime.sockets.delete(socket); signal.removeEventListener('abort', abort) })
  try {
    await new Promise<void>((resolve, reject) => {
      const open = () => { cleanup(); resolve() }
      const error = (cause: Error) => { cleanup(); reject(cause) }
      const close = () => error(new Error('Pulsar WebSocket 已关闭'))
      const cleanup = () => { socket.off('open', open); socket.off('error', error); socket.off('close', close) }
      socket.once('open', open); socket.once('error', error); socket.once('close', close)
    })
    signal.throwIfAborted()
    return socket
  } catch (error) { await closeSocket(socket); throw error }
}

function readFrame(socket: WebSocket, data: WebSocket.RawData, topic: string): MwMessage | null {
  try {
    const parsed = JSON.parse(data.toString())
    if (typeof parsed?.messageId !== 'string' || typeof parsed.payload !== 'string') return null
    socket.send(JSON.stringify({ messageId: parsed.messageId }))
    const time = typeof parsed.publishTime === 'string' ? Date.parse(parsed.publishTime) : Number(parsed.publishTime)
    return toMwMessage(topic, Buffer.from(parsed.payload, 'base64').toString('utf8'), parsed.properties, parsed.messageId, Number.isFinite(time) ? time : undefined)
  } catch { return null }
}

/** 完整 topic URI：裸名补 public/default 前缀 */
function fullTopic(h: MwDriverHandle, name: string): string {
  if (/^(persistent|non-persistent):\/\//.test(name)) return name
  const raw = rt(h).tenantPrefix
  const prefix = raw && raw.includes('/') ? raw : 'public/default'
  return `persistent://${prefix}/${name}`
}

function shortTopic(name: string): string {
  const match = name.match(/^(persistent|non-persistent):\/\/[^/]+\/[^/]+\/(.+)$/)
  return match ? match[2] : name
}

interface PulsarTopicStats {
  subscriptions?: Record<string, unknown>
  backlogSize?: number
  msgInCounter?: number
  msgOutCounter?: number
  msgRateIn?: number
  msgRateOut?: number
}

function toMwMessage(topic: string, payload: string, properties?: Record<string, string>, messageId?: string, publishTime?: number): MwMessage {
  return {
    messageId,
    topic: shortTopic(topic),
    timestamp: publishTime ?? Date.now(),
    payload,
    payloadType: payload.trim().startsWith('{') || payload.trim().startsWith('[') ? 'json' : 'text',
    properties,
    payloadBytes: Buffer.byteLength(payload),
    extras: { fullTopic: topic, mode: 'ws' }
  }
}

export const pulsarDriver: MwDriver = {
  ...descriptor,

  async test(config, password) {
    const started = Date.now()
    try {
      const base = (config.serviceUrl ?? '').replace(/\/$/, '')
      if (!/^https?:\/\//.test(base)) throw new Error('服务地址必须以 http(s):// 开头')
      await checkHealth(base, config, password)
      return { ok: true, message: 'Broker 健康', latencyMs: Date.now() - started }
    } catch (error) {
      return { ok: false, message: `Pulsar 连接失败：${(error as Error).message}`, latencyMs: Date.now() - started }
    }
  },

  async open(config, password, ctx) {
    ctx.signal.throwIfAborted()
    const base = (config.serviceUrl ?? '').replace(/\/$/, '')
    if (!/^https?:\/\//.test(base)) throw new Error('服务地址必须以 http(s):// 开头')
    await checkHealth(base, config, password, ctx.signal)
    ctx.signal.throwIfAborted()
    const tenant = 'tenant' in config ? config.tenant : config.options?.tenant
    const runtime: PulsarRuntime = { base, token: password, tenantPrefix: String(tenant ?? ''), signal: ctx.signal, sockets: new Set() }
    return {
      kind: 'pulsar', raw: null, config, readOnly: false, password,
      capabilities: { ...descriptor.capabilities }, messageQueryModes: [],
      runtime: runtime as unknown as Record<string, unknown>
    }
  },

  async close(h) {
    const r = rt(h)
    h.closed = true
    await Promise.all([...r.sockets].map(closeSocket))
  },

  async overview(h) {
    const prefix = rt(h).tenantPrefix || 'public/default'
    const namespace = prefix.split('/').map(encodeURIComponent).join('/')
    const options = { ...auth(h), timeoutMs: 8000, signal: rt(h).signal }
    const [version, brokers, tenants, namespaces, topics] = await Promise.allSettled([
      mwHttpJson<Record<string, unknown>>(adminUrl(h, 'brokers/internal-configuration'), options),
      mwHttpJson<Array<Record<string, string>>>(adminUrl(h, 'brokers'), options),
      mwHttpJson<string[]>(adminUrl(h, 'tenants'), options),
      mwHttpJson<string[]>(adminUrl(h, 'namespaces/' + encodeURIComponent(prefix.split('/')[0])), options),
      mwHttpJson<string[]>(adminUrl(h, `persistent/${namespace}`), options)
    ])
    if (brokers.status === 'rejected' && topics.status === 'rejected' && tenants.status === 'rejected') throw topics.reason
    const nodes = brokers.status === 'fulfilled' ? brokers.value : []
    const config = version.status === 'fulfilled' ? version.value : {}
    // 与主题列表使用同一命名空间，统计真实持久化主题数量。避免轮询全部租户下的分区接口。
    const metrics: MwOverview['metrics'] = { version: String(config.version ?? '—') }
    if (brokers.status === 'fulfilled') metrics.brokers = nodes.length
    if (tenants.status === 'fulfilled') metrics.tenants = tenants.value.length
    if (namespaces.status === 'fulfilled') metrics.namespaces = namespaces.value.length
    if (topics.status === 'fulfilled') {
      metrics.topics = topics.value.length
      const sampled = topics.value.slice().sort().slice(0, 3)
      const results = await Promise.allSettled(sampled.map(name =>
        mwHttpJson<PulsarTopicStats>(adminUrl(h, topicRest(fullTopic(h, name)) + '/stats'), options)))
      const rows = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
      // 只在本轮范围完整时汇总，分母与主题数同源。积压按订阅分别计数。
      if (rows.length && rows.length === sampled.length) {
        metrics.sampledTopics = rows.length
        if (rows.every(row => row.msgRateIn != null)) metrics.publishRate = rows.reduce((sum, row) => sum + Number(row.msgRateIn), 0)
        if (rows.every(row => row.msgRateOut != null)) metrics.deliverRate = rows.reduce((sum, row) => sum + Number(row.msgRateOut), 0)
        if (rows.every(row => row.subscriptions)) {
          const subscriptions = rows.flatMap(row => Object.values(row.subscriptions || {})) as Array<{ msgBacklog?: number }>
          metrics.subscriptions = subscriptions.length
          if (subscriptions.every(row => row.msgBacklog != null)) metrics.backlog = subscriptions.reduce((sum, row) => sum + Number(row.msgBacklog), 0)
        }
      }
    }
    return {
      kind: 'pulsar',
      clusterName: String(config.zookeeperServers ?? '').slice(0, 40) || undefined,
      brokers: nodes.map(b => ({ id: String(b.brokerId ?? ''), host: String(b.brokerUrl ?? b.serviceUrl ?? ''), roles: 'broker', alive: true })),
      metrics,
      notes: [`命名空间数按当前租户统计，主题数为 ${prefix} 内的持久化主题，消息速率和积压最多采样 3 个主题`]
    } as MwOverview
  },

  async topicsList(h, input) {
    const prefix = rt(h).tenantPrefix || 'public/default'
    const namespace = prefix.split('/').map(encodeURIComponent).join('/')
    const list = await mwHttpJson<string[]>(adminUrl(h, `persistent/${namespace}`), auth(h))
    const out: MwTopic[] = []
    for (const topic of (list ?? []).slice(0, 200)) {
      const full = fullTopic(h, topic)
      if (input.search && !full.toLowerCase().includes(input.search.toLowerCase())) continue
      const [meta, stats] = await Promise.all([
        mwHttpJson<{ partitions?: number }>(`${adminUrl(h, topicRest(full))}/partitions`, auth(h)).catch(() => ({}) as { partitions?: number }),
        mwHttpJson<PulsarTopicStats>(`${adminUrl(h, topicRest(full))}/stats`, { ...auth(h), timeoutMs: 8000 }).catch(() => ({}) as PulsarTopicStats)
      ])
      const partitioned = meta?.partitions !== undefined
      let lag = 0
      for (const sub of Object.values(stats?.subscriptions ?? {})) lag += Number((sub as Record<string, unknown>)?.msgBacklog ?? 0)
      out.push({
        name: shortTopic(full),
        entity: 'topic',
        partitions: partitioned ? Number(meta.partitions) : 1,
        type: partitioned ? 'partitioned' : 'normal',
        messageCount: Number(stats?.msgInCounter ?? 0),
        consumerCount: Object.keys(stats?.subscriptions ?? {}).length,
        lag,
        extras: { fullTopic: full, subscriptions: Object.keys(stats?.subscriptions ?? {}).length, backlogBytes: Number(stats?.backlogSize ?? 0) }
      })
    }
    return out.sort((a, b) => a.name.localeCompare(b.name))
  },

  async topicDescribe(h, topic) {
    const full = fullTopic(h, topic)
    const [meta, stats] = await Promise.all([
      mwHttpJson<Record<string, unknown>>(`${adminUrl(h, topicRest(full))}/stats`, auth(h)).catch(() => ({}) as Record<string, unknown>),
      mwHttpJson<{ partitions?: number }>(`${adminUrl(h, topicRest(full))}/partitions`, auth(h)).catch(() => ({}) as { partitions?: number })
    ])
    const configs: Record<string, string> = {}
    if (meta.partitions !== undefined || (stats as Record<string, unknown>).partitions) {
      void stats
    }
    return {
      partitions: [{ count: Number((stats as Record<string, unknown>).partitions ?? meta.partitions ?? 1) }],
      configs
    }
  },

  async topicCreate(h, input: MwTopicCreateInput) {
    const full = fullTopic(h, input.name)
    if (input.partitions && input.partitions > 1) {
      await mwHttp(`${adminUrl(h, `${topicRest(full)}/partitions`)}`, { method: 'PUT', ...auth(h), body: JSON.stringify(Number(input.partitions)) })
    } else {
      await mwHttp(`${adminUrl(h, topicRest(full))}`, { method: 'PUT', ...auth(h) })
    }
  },

  async topicUpdate() {
    throw new Error('Pulsar topic 更新经 policies 接口逐项设置，暂不支持表单编辑')
  },

  async topicDelete(h, name) {
    const full = fullTopic(h, name)
    const partitioned = await mwHttpJson<{ partitions?: number }>(`${adminUrl(h, topicRest(full))}/partitions`, { ...auth(h), timeoutMs: 8000 }).then(() => true).catch(() => false)
    if (partitioned) await mwHttp(`${adminUrl(h, `${topicRest(full)}/partitions`)}`, { method: 'DELETE', ...auth(h), body: JSON.stringify(true) })
    else await mwHttp(`${adminUrl(h, topicRest(full))}`, { method: 'DELETE', ...auth(h), body: JSON.stringify(true) })
  },

  async topicPurge(h, name) {
    const full = fullTopic(h, name)
    await mwHttp(`${adminUrl(h, `${topicRest(full)}/all-cursors/reset`)}`, { method: 'POST', ...auth(h) })
  },

  async partitionsGrow(h, input) {
    const full = fullTopic(h, input.topic)
    await mwHttp(`${adminUrl(h, `${topicRest(full)}/partitions`)}`, { method: 'POST', ...auth(h), body: JSON.stringify(Number(input.count)) })
  },

  exchangesList: async () => unsupported('交换机管理'),
  exchangeCreate: async () => unsupported('交换机管理'),
  exchangeDelete: async () => unsupported('交换机管理'),
  bindingsList: async () => unsupported('绑定管理'),
  bindingCreate: async () => unsupported('绑定管理'),
  bindingDelete: async () => unsupported('绑定管理'),

  async groupsList(h, input) {
    // Pulsar 订阅依附于 topic：扫描 topics 的 subscriptions
    const topics = await this.topicsList(h, {})
    const out: MwConsumerGroup[] = []
    for (const topic of topics.slice(0, 100)) {
      const full = String(topic.extras?.fullTopic ?? fullTopic(h, topic.name))
      const stats = await mwHttpJson<PulsarTopicStats>(`${adminUrl(h, topicRest(full))}/stats`, { ...auth(h), timeoutMs: 8000 }).catch(() => ({}) as PulsarTopicStats)
      for (const [name, sub] of Object.entries(stats?.subscriptions ?? {})) {
        if (input.search && !name.toLowerCase().includes(input.search.toLowerCase())) continue
        const detail = sub as Record<string, unknown>
        out.push({
          groupId: name,
          state: String(detail['type'] ?? 'Exclusive'),
          members: Number(detail['consumers'] ?? detail['consumersAfterRedeliver'] ?? 0) || 0,
          totalLag: Number(detail['msgBacklog'] ?? 0),
          topics: [topic.name],
          extras: { topic: topic.name, fullTopic: full, activeConsumer: String(detail['activeConsumer'] ?? '') }
        })
      }
    }
    return out
  },

  async groupDescribe(h, groupId) {
    const subs = await this.groupsList(h, {})
    const mine = subs.filter(s => s.groupId === groupId)
    if (!mine.length) throw new Error(`订阅不存在：${groupId}`)
    const first = mine[0]
    const detail: MwConsumerGroupDetail = {
      groupId,
      state: first.state,
      members: mine.map(s => ({ clientId: String(s.extras?.activeConsumer || s.groupId), topics: [String(s.extras?.topic ?? '')] })),
      offsets: mine.map(s => ({
        topic: String(s.extras?.topic ?? ''),
        currentOffset: 'n/a',
        logEndOffset: 'n/a',
        lag: Number(s.totalLag ?? 0)
      }))
    }
    return detail
  },

  async groupResetOffsets(h, input) {
    const full = fullTopic(h, input.topic)
    const to = input.to === 'earliest' ? 'earliest' : input.to === 'latest' ? 'latest' : input.to === 'timestamp' ? `timestamp:${Number(input.timestamp ?? Date.now())}` : undefined
    if (!to) throw new Error('Pulsar 支持 earliest/latest/timestamp 重置（resetCursor）')
    await mwHttp(`${adminUrl(h, `subscription/${topicRest(full)}/${encodeURIComponent(input.groupId)}/resetcursor/${to}`)}`, { method: 'POST', ...auth(h) })
  },

  async clientsList(h) {
    // Pulsar REST 无运行时连接列表：以 broker 清单代偿
    const brokers = await mwHttpJson<Array<Record<string, string>>>(adminUrl(h, 'brokers'), auth(h)).catch(() => [] as Array<Record<string, string>>)
    return (brokers ?? []).map(b => ({
      clientId: String(b['brokerId'] ?? b['brokerUrl'] ?? ''),
      host: String(b['brokerUrl'] ?? ''),
      extras: { version: String(b['version'] ?? '') }
    }))
  },

  clientKick: async () => unsupported('断开连接'),

  async messagesQuery(h, input: MwMessageQueryInput) {
    const full = fullTopic(h, input.topic)
    const count = Math.max(1, Math.min(Number(input.max) || 10, 50))
    const messages: MwMessage[] = []
    let collecting = true
    let onLimit: (() => void) | undefined
    const socket = await openSocket(h, 'reader', full, { messageId: input.from === 'latest' ? 'latest' : 'earliest', receiverQueueSize: String(count) }, rt(h).signal, (reader, data) => {
      if (!collecting || messages.length >= count || rt(h).signal.aborted) return
      const message = readFrame(reader, data, full)
      if (message) messages.push(message)
      if (messages.length >= count) onLimit?.()
    })
    try {
      if (messages.length < count && socket.readyState === socket.OPEN) {
        await new Promise<void>((resolve, reject) => {
          const done = () => { cleanup(); resolve() }
          const failed = (error: Error) => { cleanup(); reject(error) }
          const timer = setTimeout(done, 8000)
          const cleanup = () => { clearTimeout(timer); onLimit = undefined; socket.off('error', failed); socket.off('close', done) }
          onLimit = done
          socket.once('error', failed); socket.once('close', done)
        })
      }
      return messages
    } finally { collecting = false; await closeSocket(socket) }
  },

  async messageGet(h, input) {
    if (!input.messageId) throw new Error('Pulsar 定位消息需 messageId（peek 头部）')
    const rows = await this.messagesQuery(h, { topic: input.topic, from: 'earliest', max: 50 })
    return rows.find(m => m.messageId === input.messageId) ?? null
  },

  async messageSend(h, input: MwMessageSendInput) {
    const topic = input.partition === undefined ? input.topic : `${input.topic}-partition-${input.partition}`
    const socket = await openSocket(h, 'producer', fullTopic(h, topic), {}, rt(h).signal)
    const request = {
      payload: Buffer.from(input.payload, input.payloadEncoding === 'base64' ? 'base64' : 'utf8').toString('base64'),
      properties: input.headers ?? {},
      ...(input.key ? { key: input.key } : {})
    }
    try { return await new Promise<{ ok: boolean; detail?: string }>((resolve, reject) => {
      const failed = (error: Error) => { cleanup(); reject(error) }
      const closed = () => failed(new Error('Pulsar producer 已关闭'))
      const timer = setTimeout(() => failed(new Error('Pulsar 发送超时（10s）')), 10000)
      const onMessage = (data: WebSocket.RawData) => {
        try {
          const parsed = JSON.parse(data.toString()) as { result?: string; errorMsg?: string; errorCode?: number; messageId?: string }
          if (parsed.result === 'ok') {
            cleanup()
            resolve({ ok: true, detail: parsed.messageId ? `messageId ${String(parsed.messageId).slice(0, 24)}` : undefined })
          } else failed(new Error(`Pulsar 发送失败：${parsed.errorMsg ?? parsed.errorCode ?? '未知'}`))
        } catch { failed(new Error('Pulsar producer 返回无效响应')) }
      }
      const cleanup = () => { clearTimeout(timer); socket.off('error', failed); socket.off('close', closed); socket.off('message', onMessage) }
      socket.once('message', onMessage)
      socket.once('error', failed); socket.once('close', closed)
      socket.send(JSON.stringify(request), error => { if (error) failed(error) })
    }) } finally { await closeSocket(socket) }
  },

  async messageResend(h, input) {
    return this.messageSend(h, {
      topic: input.targetTopic ?? input.message.topic,
      payload: input.message.payload,
      key: input.message.key,
      headers: input.message.properties ?? input.message.headers
    })
  },

  async configsDescribe(h, input) {
    const full = fullTopic(h, input.topic)
    const policies = await mwHttpJson<Record<string, unknown>>(`${adminUrl(h, topicRest(full))}/policies`, auth(h)).catch(() => ({}) as Record<string, unknown>)
    return Object.entries(policies).map(([name, value]) => ({ name, value: JSON.stringify(value) }))
  },

  async configsAlter() {
    throw new Error('Pulsar policies 更新为结构化 JSON，暂不支持表单编辑')
  },

  traceMessage: async (): Promise<MwTrace> => unsupported('消息轨迹'),
  retainedList: async () => unsupported('retained 管理'),
  retainedDelete: async () => unsupported('retained 管理'),
  queueTemplate: async () => unsupported('死信/延迟模板'),

  async tailStart(h, input, sink) {
    const full = fullTopic(h, input.topic)
    const signal = AbortSignal.any([rt(h).signal, input.signal])
    const socket = await openSocket(h, 'reader', full, { messageId: 'latest', receiverQueueSize: '100' }, signal, (reader, data) => {
      if (signal.aborted) return
      const message = readFrame(reader, data, full)
      if (!message || input.filter && !message.payload.includes(input.filter) && !message.topic.includes(input.filter)) return
      sink(message)
    })
    return {
      stop: () => closeSocket(socket)
    }
  }
}

function closeSocket(socket: WebSocket): Promise<void> {
  if (socket.readyState === socket.CLOSED) return Promise.resolve()
  return new Promise(resolve => {
    const timer = setTimeout(() => socket.terminate(), 2000)
    socket.once('close', () => { clearTimeout(timer); resolve() })
    if (socket.readyState === socket.CONNECTING) socket.terminate()
    else if (socket.readyState === socket.OPEN) socket.close()
  })
}

export default pulsarDriver
