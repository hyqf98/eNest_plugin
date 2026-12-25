/**
 * 临时验收脚手架，用完删除。
 *
 * 给 __mw-ai.html 用的假宿主：在浏览器直接打开中间件插件时顶替 eNest 壳注入的 window.enest。
 * 只做验证脚手架，不改产品代码；正式宿主的字段形状以 docs/site/plugin/api-types.md 为准。
 *
 * 提供什么：
 *   - storage / storage.session / vault：内存实现
 *   - backend.call：按 method 返回假数据。`workbench` 走 mwWorkbench()；`extensions.*` 返回空结果
 *   - net.fetch / net.onChunk：假的 OpenAI 兼容流式接口（见 fakeLlm()）
 *   - ui / theme / clipboard / notify / 生命周期 on*：空实现
 *
 * 事后断言用的全局量：
 *   - window.__mwAiCalls   写操作（建/删/发/重置/踢）的调用记录 [{ action, input, at }]
 *   - window.__mwAiLog     全部 backend.call 的调用记录 [{ method, args, at }]
 *   - window.__mwAiNet     全部 net.fetch 的调用记录 [{ url, method, body, at }]
 *   - window.__mwAiStorage 直接读写内存 KV（Map）
 *   - window.__mwAiEmit(event, data) 手动往 backend.event 总线发一条事件（比如 mw.data）
 */
(() => {
  'use strict'

  const now = () => Date.now()
  const clone = (value) => {
    try { return structuredClone(value) } catch { return JSON.parse(JSON.stringify(value)) }
  }

  /* ───────────────────────── 断言用全局量 ───────────────────────── */
  const writeCalls = []
  const callLog = []
  const netLog = []
  window.__mwAiCalls = writeCalls
  window.__mwAiLog = callLog
  window.__mwAiNet = netLog

  /* ───────────────────────── 事件总线（backend.event） ───────────────────────── */
  const listeners = new Map()
  const on = (event, callback) => {
    if (typeof callback !== 'function') return () => {}
    if (!listeners.has(event)) listeners.set(event, new Set())
    listeners.get(event).add(callback)
    return () => listeners.get(event)?.delete(callback)
  }
  const off = (event, callback) => { listeners.get(event)?.delete(callback) }
  const emit = (event, data) => {
    // 宿主的 backend.event 载荷形状：{ event, data }；api/system.js 的 subscribe 按这个解包
    for (const callback of [...(listeners.get('backend.event') || [])]) {
      try { callback({ event, data: clone(data) }) } catch (error) { console.error('[__mw-ai-host] listener threw', error) }
    }
  }
  window.__mwAiEmit = emit

  /* ───────────────────────── 内存 KV ───────────────────────── */
  // 与 tests/middleware-fixture.js 同款连接 id，方便沿用已有断言习惯
  const kafkaConnection = {
    id: 'orders', kind: 'kafka', name: '生产集群 Kafka', env: 'prod',
    bootstrapServers: '10.2.1.11:9092,10.2.1.12:9092', saslMechanism: 'none', tls: true,
    readOnly: false, note: '假宿主预置', createdAt: 1760000000000, updatedAt: 1760000000000
  }
  const rabbitConnection = {
    id: 'rabbit', kind: 'rabbitmq', name: '订单中心 RabbitMQ', env: 'prod',
    managementUrl: 'http://10.2.1.21:15672', username: 'admin', vhost: '/', tlsRejectUnauthorized: false,
    readOnly: false, note: '假宿主预置', createdAt: 1760000000000, updatedAt: 1760000000000
  }

  const kv = new Map()
  const sessionKv = new Map()
  const vaultKv = new Map()

  /** AI 供应商配置：键名与形状照 packages/ai-assistant/src/models.mjs 的 PROVIDERS_KEY() / sanitize() */
  const providers = [{
    id: 'ai_fake_openai',
    name: '假 OpenAI 接口（验收用）',
    // normalizeBaseUrl() 会补成 .../__mw-ai-llm/v1；net.fetch 是页内假实现，不会真的发请求
    baseUrl: 'http://127.0.0.1:5191/__mw-ai-llm',
    model: 'fake-gpt-oss',
    secretRef: 'mw.ai.provider.ai_fake_openai',
    isDefault: true,
    reasoningEfforts: ['low', 'medium', 'high']
  }]

  kv.set('mw.connections', [kafkaConnection, rabbitConnection])
  kv.set('mw.ui', {
    treeWidth: 240,
    paper: 'glass',
    collapsedGroups: [],
    lastPage: {},
    // 面板打开就落在 Kafka 连接上（它是 store.connections 的第一个）
    openTabs: ['orders'],
    activeTab: 'orders',
    workspace: { version: 1, tabs: [{ connectionId: 'orders', pageId: 'topics' }], activeTask: 'orders:topics', connectionTask: 'orders:topics' }
  })
  kv.set('mw.ai.sessions.v1', [])
  kv.set('mw.ai.providers.v1', providers)
  vaultKv.set('mw.ai.provider.ai_fake_openai', 'fake-secret-not-used')
  window.__mwAiStorage = kv

  const storage = {
    async get(key, fallback = null) {
      // 与 api/sessions.js 一致：undefined / null 回落 fallback
      return kv.has(key) ? clone(kv.get(key)) : (fallback === undefined ? null : clone(fallback))
    },
    async set(key, value) { kv.set(key, clone(value)); return true },
    async remove(key) { kv.delete(key); return true },
    async flush() { return { commitId: `fake-${now()}`, committedAt: now(), committedKeys: 0 } },
    async commit(operations = []) {
      // PluginStorageOperation：{ type: 'set'|'remove', key, value? }
      for (const operation of operations) {
        if (operation?.type === 'set') kv.set(operation.key, clone(operation.value))
        else if (operation?.type === 'remove') kv.delete(operation.key)
      }
      return { commitId: `fake-${now()}`, committedAt: now(), committedKeys: operations.length }
    },
    session: {
      async get(key) { return sessionKv.has(key) ? clone(sessionKv.get(key)) : null },
      async set(key, value) { sessionKv.set(key, clone(value)); return true },
      async remove(key) { return sessionKv.delete(key) }
    }
  }

  const vault = {
    async set(key, secret) { vaultKv.set(key, String(secret ?? '')); return { secretRef: key } },
    async has(keyOrRef) { return vaultKv.has(keyOrRef) },
    async get(keyOrRef) { return vaultKv.get(keyOrRef) ?? null },
    async remove(keyOrRef) { return vaultKv.delete(keyOrRef) }
  }

  /* ───────────────────────── 驱动描述符（kinds.list 的返回） ───────────────────────── */
  // 照 extensions/middleware/kafka/extension.json 与 rabbitmq/extension.json 的 descriptor 抄过来。
  // AI 工具按 capabilities 过滤（src/js/ai/tools.mjs 的 CAPABILITY），这里必须和真驱动一致。
  const available = (reason) => reason ? { state: 'available', reason } : { state: 'available' }
  const unsupported = (reason) => ({ state: 'unsupported', reason })

  const kafka = {
    kind: 'kafka', label: 'Apache Kafka', transport: 'native', defaultPort: 9092,
    capabilities: {
      topicCrud: available(), partitions: available(),
      exchanges: unsupported('Kafka 无交换机概念'), bindings: unsupported('Kafka 无绑定概念'),
      consumerGroups: available(), offsetReset: available('重置要求组内没有存活消费者'),
      clients: unsupported('Kafka 无客户端管理面（走消费组）'), clientKick: unsupported('Kafka 无客户端管理面'),
      messageQuery: available(), tail: available(), publish: available(), resend: available(),
      trace: unsupported('Kafka 无消息轨迹（需业务埋点）'), retained: unsupported('Kafka 无 retained 消息'),
      configMgmt: available(), monitor: available(),
      dlqBrowse: available('Kafka 无原生 DLQ：浏览 __/%DLQ% 内部 topic 人工重放')
    },
    messageQueryModes: ['offset', 'time', 'key'],
    connectionFields: [
      { key: 'bootstrapServers', label: 'Bootstrap Servers', type: 'text', required: true, pattern: 'host-ports', placeholder: '10.2.1.11:9092,10.2.1.12:9092' },
      { key: 'saslMechanism', label: 'SASL 机制', type: 'select', default: 'none', options: [{ value: 'none', label: '无' }, { value: 'plain', label: 'PLAIN' }], half: true },
      { key: 'username', label: '用户名', type: 'text', half: true, visibleWhen: { field: 'saslMechanism', equals: 'none', not: true } },
      { key: 'secret', label: '密码', type: 'password', vaultSlot: 'primary', visibleWhen: { field: 'saslMechanism', equals: 'none', not: true } },
      { key: 'tls', label: 'TLS 加密', type: 'switch', default: true }
    ],
    pageColumns: [
      { page: 'topics', columns: [{ key: 'name', title: 'TOPIC', format: 'mono', width: '30%' }, { key: 'type', title: '类型', format: 'type' }, { key: 'partitions', title: '分区', format: 'num' }, { key: 'messageCount', title: '消息数', format: 'compact' }, { key: 'lag', title: '堆积', format: 'lag' }, { key: 'lag', title: '健康', format: 'health' }] },
      { page: 'groups', columns: [{ key: 'groupId', title: '消费组', format: 'mono', width: '28%' }, { key: 'state', title: '状态', format: 'chip' }, { key: 'members', title: '成员', format: 'num' }, { key: 'totalLag', title: '总堆积', format: 'lag' }, { key: 'topics', title: '订阅 Topic', format: 'num' }] }
    ],
    metricsSpec: [{ key: 'brokers', label: 'Broker', unit: 'count' }, { key: 'topics', label: 'Topic', unit: 'count' }],
    sendFields: [{ key: 'key', label: 'Key（可选）', type: 'text', half: true }, { key: 'partition', label: '分区（可选）', type: 'number', min: 0, half: true }],
    ui: { color: '#5676d8', topicLabel: 'Topic', topicsModel: 'topics', groupsModel: 'groups', topicForm: 'partitioned', authLabel: 'SASL' },
    completionRules: [{ id: 'kafka-trace-header', kind: 'header', label: 'Trace Context', value: 'traceparent' }],
    completionProvider: true,
    settings: [{ key: 'requestTimeoutMs', label: '请求超时（毫秒）', type: 'number', default: 20000, min: 1000, max: 60000, description: '应用于重新建立的 Kafka 会话。' }],
    views: [{ id: 'brokers', title: 'Broker 拓扑', type: 'view', actions: ['overview'] }]
  }

  const rabbitmq = {
    kind: 'rabbitmq', label: 'RabbitMQ', transport: 'http', defaultPort: 15672,
    capabilities: {
      topicCrud: available('对应队列的创建/编辑/删除'), partitions: unsupported('AMQP 无分区概念'),
      exchanges: available(), bindings: available(), consumerGroups: available('以队列维度展示消费者'),
      offsetReset: unsupported('AMQP 模型无消费位点'), clients: available('连接（connections）列表'),
      clientKick: available('强制断开连接'), messageQuery: available('仅队头 peek'),
      tail: available(), publish: available(), resend: available(),
      trace: unsupported('RabbitMQ 无消息轨迹'), retained: unsupported('AMQP 无 retained 概念'),
      configMgmt: available('队列 arguments/policy'), monitor: available(),
      dlqBrowse: available(), dlqTemplates: available('模板化死信/延迟队列一条龙')
    },
    messageQueryModes: [],
    connectionFields: [
      { key: 'managementUrl', label: '管理端点', type: 'text', required: true, pattern: 'https-url', placeholder: 'http://10.2.1.21:15672' },
      { key: 'username', label: '用户名', type: 'text', half: true },
      { key: 'secret', label: '密码', type: 'password', vaultSlot: 'primary', half: true },
      { key: 'vhost', label: 'vhost', type: 'text', placeholder: '/' }
    ],
    pageColumns: [
      { page: 'queues', columns: [{ key: 'name', title: '队列', format: 'mono', width: '26%' }, { key: 'type', title: '类型', format: 'chip' }, { key: 'messageCount', title: '消息数', format: 'compact' }, { key: 'consumerCount', title: '消费者', format: 'num' }, { key: 'durable', title: '持久化', format: 'bool' }] },
      { page: 'exchanges', columns: [{ key: 'name', title: '交换机', format: 'mono', width: '30%' }, { key: 'type', title: '类型', format: 'chip' }, { key: 'durable', title: '持久化', format: 'bool' }] },
      { page: 'bindings', columns: [{ key: 'source', title: 'Source → Destination', format: 'mono', width: '40%', route: true }, { key: 'routing_key', title: 'Routing Key', format: 'mono' }] },
      { page: 'groups', columns: [{ key: 'groupId', title: '队列（伪分组）', format: 'mono', width: '28%' }, { key: 'members', title: '消费者', format: 'num' }, { key: 'messageCount', title: '消息数', format: 'compact' }] },
      { page: 'clients', columns: [{ key: 'clientId', title: '连接（Client ID）', format: 'mono', width: '30%' }, { key: 'host', title: '来源地址', format: 'mono' }, { key: 'connectedAt', title: '连接时间', format: 'datetime' }] }
    ],
    metricsSpec: [
      { key: 'version', label: '版本', unit: 'text' }, { key: 'queues', label: '队列', unit: 'count' },
      { key: 'messages', label: '消息总数', unit: 'count' }, { key: 'consumers', label: '消费者', unit: 'count' },
      { key: 'connections', label: '连接数', unit: 'count' }, { key: 'publishRate', label: '发布速率', unit: 'rate' }
    ],
    sendFields: [{ key: 'routingKey', label: 'Routing Key（可选）', type: 'text', placeholder: '默认交换机按队列名路由' }],
    ui: { color: '#e17731', topicLabel: '队列', topicsModel: 'queues', groupsModel: 'connections', publishModel: 'queue-route', authLabel: 'Basic', messageHint: '读取队头消息，读取后重新入队' },
    completionRules: [{ id: 'rabbitmq-dead-letter', kind: 'topic', label: '死信队列', value: '${input}.dlq' }]
  }

  const descriptors = [kafka, rabbitmq]

  /* ───────────────────────── 假中间件数据 ───────────────────────── */
  // 每个连接一份可变数据，写操作直接改它，这样 AI 建完 Topic 再列就能看到，像真的
  const mk = (name, partitions, messageCount, extra = {}) => ({ name, entity: 'topic', partitions, replicas: 1, messageCount, type: 'normal', ...extra })
  const mq = (name, messages, consumers, extra = {}) => ({ name, entity: 'queue', messageCount: messages, consumerCount: consumers, durable: true, autoDelete: false, type: 'classic', lag: messages, extras: { ready: messages, unacked: 0, node: 'rabbit@node-1', ...extra } })

  const data = {
    kafka: {
      topics: [
        mk('orders', 6, 128400, { totalSizeBytes: 482_100_224 }),
        mk('payments', 3, 52110, { totalSizeBytes: 98_200_007 }),
        mk('users', 3, 9_305, { totalSizeBytes: 12_400_310 }),
        mk('__consumer_offsets', 50, 0, { internal: true, type: 'internal' })
      ],
      groups: [
        { groupId: 'order-worker', state: 'Stable', members: 4, totalLag: 12, topics: ['orders'], extras: { protocolType: 'consumer' } },
        { groupId: 'payment-settlement', state: 'Stable', members: 2, totalLag: 0, topics: ['payments'], extras: { protocolType: 'consumer' } },
        { groupId: 'user-profile-sync', state: 'Empty', members: 0, totalLag: 9305, topics: ['users'], extras: { protocolType: 'consumer' } }
      ],
      messages: {
        orders: [
          { topic: 'orders', partition: 0, offset: 21400, timestamp: 1760000000000, key: 'ord-23942', payload: '{"orderId":23942,"status":"created","amount":199.00}', payloadType: 'json', payloadEncoding: 'utf8', headers: { 'content-type': 'application/json' }, payloadBytes: 58 },
          { topic: 'orders', partition: 0, offset: 21401, timestamp: 1760000000120, key: 'ord-23943', payload: '{"orderId":23943,"status":"paid","amount":88.50}', payloadType: 'json', payloadEncoding: 'utf8', headers: { 'content-type': 'application/json' }, payloadBytes: 54 },
          { topic: 'orders', partition: 1, offset: 19810, timestamp: 1760000000300, key: 'ord-23944', payload: '{"orderId":23944,"status":"created","amount":1299.00}', payloadType: 'json', payloadEncoding: 'utf8', payloadBytes: 61 }
        ],
        payments: [
          { topic: 'payments', partition: 0, offset: 5209, timestamp: 1760000001000, key: 'pay-88213', payload: '{"paymentId":88213,"orderId":23942,"channel":"wechat"}', payloadType: 'json', payloadEncoding: 'utf8', payloadBytes: 60 }
        ],
        users: [
          { topic: 'users', partition: 0, offset: 112, timestamp: 1759999000000, key: 'usr-1001', payload: '{"userId":1001,"event":"login"}', payloadType: 'json', payloadEncoding: 'utf8', payloadBytes: 37 }
        ]
      },
      configs: { orders: [{ name: 'retention.ms', value: '604800000' }, { name: 'cleanup.policy', value: 'delete' }, { name: 'min.insync.replicas', value: '1' }], payments: [{ name: 'retention.ms', value: '259200000' }], users: [{ name: 'retention.ms', value: '-1' }, { name: 'cleanup.policy', value: 'compact' }] },
      brokers: [
        { id: '1', host: '10.2.1.11:9092', roles: 'controller', alive: true },
        { id: '2', host: '10.2.1.12:9092', roles: 'broker', alive: true },
        { id: '3', host: '10.2.1.13:9092', roles: 'broker', alive: false }
      ]
    },
    rabbitmq: {
      queues: [mq('order.created', 1204, 3), mq('order.paid', 87, 2), mq('notify.email', 0, 1), mq('order.created.dlq', 41, 0, { dlx: 'order.created.dlx', dlk: 'order.created' })],
      exchanges: [
        { name: '(amq.default)', entity: 'exchange', type: 'direct', durable: true, autoDelete: false, internal: false },
        { name: 'order.events', entity: 'exchange', type: 'topic', durable: true, autoDelete: false, internal: false },
        { name: 'order.created.dlx', entity: 'exchange', type: 'direct', durable: true, autoDelete: false, internal: false }
      ],
      bindings: [
        { source: 'order.events', destination: 'order.created', destination_type: 'queue', routing_key: 'order.created.#', properties_key: 'order.created.~' },
        { source: 'order.events', destination: 'order.paid', destination_type: 'queue', routing_key: 'order.paid.#', properties_key: 'order.paid.~' },
        { source: 'order.created.dlx', destination: 'order.created.dlq', destination_type: 'queue', routing_key: 'order.created', properties_key: 'order.created' }
      ],
      groups: [
        { groupId: 'order.created', state: 'running', members: 3, messageCount: 1204, extras: { ready: 1204, unacked: 2 } },
        { groupId: 'order.paid', state: 'running', members: 2, messageCount: 87, extras: { ready: 87, unacked: 0 } },
        { groupId: 'notify.email', state: 'idle', members: 1, messageCount: 0, extras: { ready: 0, unacked: 0 } }
      ],
      clients: [
        { clientId: '10.3.4.5:56721 → rabbit@node-1', host: '10.3.4.5', connectedAt: 1759990000000, subscriptionsCount: 4, extras: { user: 'admin', state: 'running', channels: 4 } },
        { clientId: '10.3.4.9:56722 → rabbit@node-1', host: '10.3.4.9', connectedAt: 1759995000000, subscriptionsCount: 1, extras: { user: 'admin', state: 'running', channels: 1 } }
      ],
      messages: {
        'order.created': [
          { topic: 'order.created', timestamp: 1760000000000, payload: '{"orderId":23942,"status":"created"}', payloadType: 'json', payloadEncoding: 'utf8', headers: { 'content-type': 'application/json' }, redelivered: false, payloadBytes: 42, extras: { routing_key: 'order.created', exchange: 'order.events', mode: 'peek-requeue', no_timestamp: true } }
        ]
      },
      brokers: [{ id: 'rabbit@node-1', host: 'rabbit@node-1', roles: 'disc', alive: true }]
    }
  }

  const kindOf = (sessionKey) => sessions.get(sessionKey)?.kind || null
  const assertSession = (input) => {
    const session = sessions.get(input?.sessionKey)
    if (!session) throw new Error(`mw session not found or closed: ${input?.sessionKey}; reconnect`)
    return session
  }

  /* ───────────────────────── 会话表 ───────────────────────── */
  const sessions = new Map()
  const tails = new Map()

  /** 驱动不支持的 action：照真驱动抛 unsupported()，这样「能力门禁」的验收路径也能走到 */
  const CAPABILITY_OF = {
    'exchanges.list': 'exchanges', 'exchange.create': 'exchanges', 'exchange.delete': 'exchanges',
    'bindings.list': 'bindings', 'binding.create': 'bindings', 'binding.delete': 'bindings',
    'clients.list': 'clients', 'client.kick': 'clientKick',
    'group.resetOffsets': 'offsetReset', 'trace.message': 'trace',
    'partitions.grow': 'partitions', 'queue.template': 'dlqTemplates'
  }

  function overviewOf(kind) {
    if (kind === 'kafka') {
      const visible = data.kafka.topics.filter((topic) => !topic.internal)
      return {
        kind: 'kafka', clusterName: 'fake-cluster-01',
        brokers: data.kafka.brokers,
        metrics: { brokers: data.kafka.brokers.filter((broker) => broker.alive).length, topics: visible.length },
        notes: ['深度指标（吞吐/请求延迟）需 JMX/Prometheus 导出器，此处仅集群拓扑', '【假宿主】这是验收用的固定数据']
      }
    }
    const total = data.rabbitmq.queues.reduce((sum, queue) => sum + (queue.messageCount || 0), 0)
    return {
      kind: 'rabbitmq', clusterName: 'rabbit@node-1', brokers: data.rabbitmq.brokers,
      metrics: { version: '3.13.2', exchanges: data.rabbitmq.exchanges.length, queues: data.rabbitmq.queues.length, connections: data.rabbitmq.clients.length, channels: 7, consumers: 6, messages: total, messagesReady: total, messagesUnacked: 2, publishRate: 42.5, deliverRate: 40.1 },
      notes: ['实时监听经 amqp 直连（同主机 5672/5671 端口）', '【假宿主】这是验收用的固定数据']
    }
  }

  function describeOf(kind, topic) {
    if (kind === 'kafka') {
      const row = data.kafka.topics.find((item) => item.name === topic)
      if (!row) throw new Error(`Topic 不存在：${topic}`)
      const partitions = Array.from({ length: row.partitions }, (_, partition) => ({ partition, latest: Math.floor((row.messageCount || 0) / row.partitions), earliest: 0 }))
      // 真驱动返回 { partitions: [...] }（数组）；messages/filters.js 用 Number(res?.partitions ?? ...) 取分区数
      return { partitions }
    }
    const queue = data.rabbitmq.queues.find((item) => item.name === topic)
    if (!queue) throw new Error(`队列不存在：${topic}`)
    return { configs: { durable: String(queue.durable), autoDelete: String(queue.autoDelete), type: queue.type }, extras: queue.extras }
  }

  function configsOf(kind, topic) {
    if (kind === 'kafka') {
      if (!data.kafka.topics.some((item) => item.name === topic)) throw new Error(`Topic 不存在：${topic}`)
      return data.kafka.configs[topic] || []
    }
    const detail = describeOf(kind, topic)
    return Object.entries(detail.configs).map(([name, value]) => ({ name, value: String(value) }))
  }

  /* ───────────────────────── mwWorkbench：workbench 方法的一个 action ───────────────────────── */
  // 返回形状照 packages/middleware-driver/mw-workbench.ts 的 MwWorkbenchRequest 与真驱动实现
  const WRITE_ACTIONS = /^(messages\.(send|resend)|topic\.(create|update|delete|purge)|exchange\.(create|delete)|binding\.(create|delete)|partitions\.grow|configs\.alter|group\.resetOffsets|client\.kick|retained\.delete|queue\.template)$/

  /** 真后端 backend/worker.ts 只校验 sessionKey / tailId / config.kind，其余字段缺失会以 undefined 透给驱动。
   * 假宿主在这里抛一句能看懂的话，并指出「页面路径送什么 / AI 工具送什么」，方便在验收页里直接定位。 */
  const requireField = (input, field, hint) => {
    const value = input?.[field]
    if (value === undefined || value === null || value === '') throw new Error(`【假宿主】后端要读 ${hint}`)
    return value
  }

  async function mwWorkbench({ action, input = {} }) {
    if (action === 'kinds.list') return clone(descriptors)
    if (action === 'test') {
      const config = input.config || {}
      if (!config.kind) throw new Error('config.kind required')
      return { ok: true, message: config.kind === 'kafka' ? '已连接' : '已连接管理面', latencyMs: 23 }
    }
    if (action === 'session.open') {
      if (!input.sessionKey) throw new Error('sessionKey required')
      if (!input.config?.kind) throw new Error('config.kind required')
      const driver = descriptors.find((item) => item.kind === input.config.kind)
      if (!driver) throw new Error('驱动未安装或未启用，请打开驱动市场')
      sessions.set(input.sessionKey, { kind: input.config.kind, name: input.config.name, readOnly: input.config.readOnly === true, connectedAt: now() })
      // MwSessionInfo
      return { sessionKey: input.sessionKey, kind: driver.kind, label: input.config.name || `${driver.kind}:${input.sessionKey}`, connectedAt: now(), readOnly: input.config.readOnly === true, capabilities: clone(driver.capabilities), messageQueryModes: clone(driver.messageQueryModes) }
    }
    if (action === 'session.close') { tails.delete(input.sessionKey); return sessions.delete(input.sessionKey) || true }
    if (action === 'session.list') {
      return [...sessions].map(([sessionKey, session]) => ({ sessionKey, kind: session.kind, label: session.name || session.kind, connectedAt: session.connectedAt, readOnly: session.readOnly }))
    }

    // —— 以下都要会话 ——
    if (typeof input.sessionKey !== 'string') throw new Error('sessionKey required')
    if (action === 'tail.stop') { tails.delete(input.sessionKey); return true }

    const session = assertSession(input)
    const kind = session.kind
    const d = data[kind]
    if (session.readOnly && WRITE_ACTIONS.test(action)) throw new Error('Read-only connections cannot mutate middleware state')
    // 需要特定能力的 action：该驱动声明了这个能力但不是 available 就拒绝（照真驱动 unsupported() 的时机）
    const capability = CAPABILITY_OF[action]
    if (capability) {
      const cap = descriptors.find((item) => item.kind === kind).capabilities[capability]
      if (cap && cap.state !== 'available') throw new Error(`${action} is not supported by this middleware kind: ${cap.reason || cap.state}`)
    }

    switch (action) {
      /* ── 只读 ── */
      case 'overview': return overviewOf(kind)
      case 'topics.list': {
        let rows = kind === 'kafka' ? d.topics : d.queues
        if (kind === 'kafka' && !input.includeInternal) rows = rows.filter((topic) => !topic.internal)
        if (input.search) rows = rows.filter((row) => row.name.toLowerCase().includes(String(input.search).toLowerCase()))
        return clone(rows)
      }
      case 'topic.describe': return describeOf(kind, String(requireField(input, 'topic', 'input.topic')))
      case 'exchanges.list': return clone(input.search ? d.exchanges.filter((item) => item.name.toLowerCase().includes(String(input.search).toLowerCase())) : d.exchanges)
      case 'bindings.list': {
        let rows = d.bindings
        if (input.source) rows = rows.filter((item) => item.source === input.source)
        if (input.destination) rows = rows.filter((item) => item.destination === input.destination)
        return clone(rows)
      }
      case 'groups.list': return clone(input.search ? d.groups.filter((item) => item.groupId.toLowerCase().includes(String(input.search).toLowerCase())) : d.groups)
      case 'group.describe': {
        const group = d.groups.find((item) => item.groupId === input.groupId)
        if (!group) throw new Error(kind === 'kafka' ? `消费组不存在：${input.groupId}` : `队列不存在：${input.groupId}`)
        if (kind === 'kafka') {
          const offsets = []
          for (const topic of group.topics || []) {
            const row = d.topics.find((item) => item.name === topic)
            for (let partition = 0; partition < (row?.partitions || 1); partition += 1) {
              const end = Math.floor((row?.messageCount || 0) / (row?.partitions || 1))
              const lag = Math.floor((group.totalLag || 0) / (row?.partitions || 1))
              offsets.push({ topic, partition, currentOffset: Math.max(0, end - lag), logEndOffset: end, lag })
            }
          }
          return { groupId: group.groupId, state: group.state, members: Array.from({ length: group.members || 0 }, (_, index) => ({ clientId: `order-worker-${index + 1}-a1b2c3`, host: '/10.3.4.5', topics: group.topics || [] })), offsets }
        }
        return { groupId: group.groupId, state: group.state, members: Array.from({ length: group.members || 0 }, (_, index) => ({ clientId: `ctag-order-${index + 1}.0`, host: '10.3.4.5' })), offsets: [{ topic: group.groupId, currentOffset: 'n/a', logEndOffset: group.messageCount || 0, lag: group.extras?.ready || 0 }] }
      }
      case 'clients.list': return clone(input.search ? d.clients.filter((item) => `${item.clientId} ${item.host}`.toLowerCase().includes(String(input.search).toLowerCase())) : d.clients)
      case 'messages.query': {
        if (!input.topic) throw new Error('topic required')
        let rows = (d.messages[input.topic] || []).map((message) => ({ ...message }))
        if (kind === 'kafka' && input.partition !== undefined) rows = rows.filter((message) => message.partition === Number(input.partition))
        if (input.key) rows = rows.filter((message) => message.key === input.key || String(message.key || '').includes(String(input.keyContains ?? input.key)))
        if (input.from === 'offset' && input.offset !== undefined && kind === 'kafka') rows = rows.filter((message) => message.offset >= Number(input.offset))
        const max = Math.max(1, Math.min(Number(input.max) || (kind === 'kafka' ? 50 : 10), kind === 'kafka' ? 500 : 200))
        // 真驱动返回数组；页面按 Array.isArray(res) ? res : res.messages 兜底，两种都兼容
        return clone(rows.slice(0, max))
      }
      case 'messages.get': {
        const rows = (d.messages[input.topic] || []).filter((message) => (input.partition === undefined || message.partition === input.partition) && (input.offset === undefined || message.offset === input.offset))
        return clone(rows[0] || null)
      }
      case 'configs.describe': return configsOf(kind, String(requireField(input, 'topic', 'input.topic（AI 工具 mw_config_describe 送的是 input.name，后端读不到）')))
      case 'trace.message': {
        // Kafka / RabbitMQ 两个驱动都没有消息轨迹，先于字段校验按能力拒绝
        throw new Error('trace.message is not supported by this middleware kind')
      }
      case 'retained.list': throw new Error('retained.list is not supported by this middleware kind')
      case 'tail.start': {
        if (!input.topic) throw new Error('topic required')
        if (!tails.has(input.sessionKey)) tails.set(input.sessionKey, new Set())
        tails.get(input.sessionKey).add(input.tailId)
        // 不主动推流。要测实时监听，手动调 window.__mwAiEmit('mw.data', { sessionKey, tailId, message })
        return undefined
      }

      /* ── 写操作：改假数据 + 记进 window.__mwAiCalls ──
       * 字段名照真后端 backend/mwService.ts 读：topic.delete 读 input.name，configs.alter 读 input.topic/configs，binding.delete 读 input.source/destination。
       * 不做 `input.name ?? input.topic.name` 这种宽容兜底——AI 工具（src/js/ai/tools.mjs 的 extra()）送出的字段名和后端不一致，
       * 真后端收到的是 undefined 并直接透给驱动。假宿主也照此抛错，验收页里才能看到真实表现，不会被假数据掩盖。 */
      case 'topic.create': {
        const topic = input.topic
        if (typeof topic !== 'object' || !topic?.name) throw new Error('Host contract requires input.topic.name')
        const name = String(topic.name)
        const exists = kind === 'kafka' ? d.topics : d.queues
        if (exists.some((item) => item.name === name)) throw new Error(`${kind === 'kafka' ? 'Topic' : '队列'} 已存在：${name}`)
        if (kind === 'kafka') d.topics.push(mk(name, topic.partitions ?? 3, 0, { totalSizeBytes: 0 }))
        else d.queues.unshift(mq(name, 0, 0, { type: String(topic.arguments?.['x-queue-type'] ?? 'classic') }))
        return undefined
      }
      case 'topic.update': {
        requireField(input, 'name', 'input.name（页面经 normalizeRequest 送 { name, attrs }）')
        const name = String(input.name)
        if (kind === 'kafka') {
          const attrs = input.attrs || {}
          if (attrs.partitions !== undefined) throw new Error('分区数不可缩减；扩容请使用「扩容分区」操作')
          const configs = attrs.configs && typeof attrs.configs === 'object' ? attrs.configs : attrs
          if (!Object.keys(configs).length) throw new Error('【假宿主】topic.update 没有可改的配置：后端只读 input.attrs（AI 工具送的是 input.config）')
          d.configs[name] = [...(d.configs[name] || []).filter((item) => !(item.name in configs)), ...Object.entries(configs).filter(([key]) => key !== 'partitions').map(([n, value]) => ({ name: n, value: String(value) }))]
        } else {
          const queue = d.queues.find((item) => item.name === name)
          if (!queue) throw new Error(`队列不存在：${name}`)
          if (input.attrs?.autoDelete !== undefined) queue.autoDelete = !!input.attrs.autoDelete
        }
        return undefined
      }
      case 'topic.delete': {
        requireField(input, 'name', 'input.name（AI 工具 mw_topic_delete 送的是 input.topic.name，后端读不到）')
        const name = String(input.name)
        const list = kind === 'kafka' ? d.topics : d.queues
        const index = list.findIndex((item) => item.name === name)
        if (index < 0) throw new Error(`${kind === 'kafka' ? 'Topic' : '队列'} 不存在：${name}`)
        list.splice(index, 1)
        return undefined
      }
      case 'topic.purge': {
        requireField(input, 'name', 'input.name（AI 工具 mw_topic_purge 送的是 input.topic.name，后端读不到）')
        const row = (kind === 'kafka' ? d.topics : d.queues).find((item) => item.name === String(input.name))
        if (!row) throw new Error(`${kind === 'kafka' ? 'Topic' : '队列'} 不存在：${input.name}`)
        row.messageCount = 0
        if (row.lag !== undefined) row.lag = 0
        return undefined
      }
      case 'partitions.grow': {
        requireField(input, 'topic', 'input.topic（字符串；AI 工具送的是 { topic: { name }, partitions }，后端读不到）')
        requireField(input, 'count', 'input.count（AI 工具送的是 input.partitions，后端读不到）')
        const row = d.topics.find((item) => item.name === String(input.topic))
        if (!row) throw new Error(`Topic 不存在：${input.topic}`)
        const count = Number(input.count)
        if (!(count > row.partitions)) throw new Error(`分区只能增加：当前 ${row.partitions}，目标 ${count}`)
        row.partitions = count
        return undefined
      }
      case 'exchange.create': {
        if (!input.exchange?.name) throw new Error('Host contract requires input.exchange.name')
        if (d.exchanges.some((item) => item.name === input.exchange.name)) throw new Error(`交换机已存在：${input.exchange.name}`)
        d.exchanges.push({ name: input.exchange.name, entity: 'exchange', type: input.exchange.type || 'direct', durable: input.exchange.durable ?? true, autoDelete: input.exchange.autoDelete ?? false, internal: false })
        return undefined
      }
      case 'exchange.delete': {
        requireField(input, 'name', 'input.name（AI 工具 mw_exchange_delete 送的是 input.exchange.name，后端读不到）')
        const name = String(input.name)
        const index = d.exchanges.findIndex((item) => item.name === name)
        if (index < 0) throw new Error(`交换机不存在：${name}`)
        d.exchanges.splice(index, 1)
        d.bindings = d.bindings.filter((item) => item.source !== name)
        return undefined
      }
      case 'binding.create': {
        const binding = input.binding
        if (!binding?.source || !binding?.destination) throw new Error('Host contract requires input.binding.source/destination')
        d.bindings.push({ source: binding.source, destination: binding.destination, destination_type: binding.destinationType === 'exchange' ? 'exchange' : 'queue', routing_key: binding.routingKey ?? '', properties_key: `${binding.routingKey ?? ''}~` })
        return undefined
      }
      case 'binding.delete': {
        requireField(input, 'source', 'input.source（AI 工具 mw_binding_delete 送的是 input.binding.{exchange,queue}，后端读不到）')
        requireField(input, 'destination', 'input.destination（AI 工具 mw_binding_delete 送的是 input.binding.{exchange,queue}，后端读不到）')
        const index = d.bindings.findIndex((item) => item.source === input.source && item.destination === input.destination && (input.propertiesKey === undefined || item.properties_key === input.propertiesKey))
        if (index < 0) throw new Error('绑定不存在')
        d.bindings.splice(index, 1)
        return undefined
      }
      case 'configs.alter': {
        requireField(input, 'topic', 'input.topic（AI 工具 mw_config_alter 送的是 input.name，后端读不到）')
        requireField(input, 'configs', 'input.configs（AI 工具 mw_config_alter 送的是 input.config，后端读不到）')
        const list = configsOf(kind, input.topic)
        for (const [name, value] of Object.entries(input.configs)) {
          const hit = list.find((item) => item.name === name)
          if (hit) hit.value = String(value)
          else list.push({ name, value: String(value) })
        }
        if (kind === 'kafka') d.configs[input.topic] = list
        return undefined
      }
      case 'group.resetOffsets': {
        // 后端把整个 input 交给驱动：Kafka 驱动按 input.topic 重置（timestamp/offset 路径必填）
        if (kind === 'kafka' && (input.to === 'timestamp' || input.to === 'offset')) requireField(input, 'topic', 'input.topic（AI 工具 mw_group_reset_offsets 没让模型填 topic）')
        const group = d.groups.find((item) => item.groupId === input.groupId)
        if (!group) throw new Error(`消费组不存在：${input.groupId}`)
        group.totalLag = input.to === 'latest' ? 0 : 1024
        return undefined
      }
      case 'client.kick': {
        const index = d.clients.findIndex((item) => item.clientId === input.clientId)
        if (index < 0) throw new Error(`客户端不存在：${input.clientId}`)
        d.clients.splice(index, 1)
        return undefined
      }
      case 'messages.send': {
        if (!input.topic) throw new Error('topic required')
        if (input.payload === undefined) throw new Error('payload required')
        const target = kind === 'rabbitmq' ? (input.routingKey || input.topic) : input.topic
        const row = (kind === 'kafka' ? d.topics : d.queues).find((item) => item.name === target)
        if (row) row.messageCount = (row.messageCount || 0) + 1
        return kind === 'kafka' ? { ok: true } : { ok: true, routed: !!row, detail: row ? '已路由到队列' : '未路由（无匹配绑定）' }
      }
      case 'messages.resend': {
        const message = input.message
        // 驱动 messageResend 读 message.payload / payloadEncoding / key / headers；AI 工具只送 { topic, offset }，没有消息体
        if (typeof message !== 'object' || !message?.payload) throw new Error('【假宿主】重发需要完整消息内容：后端读 input.message.payload（AI 工具 mw_messages_resend 只送 topic/offset，没有 payload）')
        const target = input.targetTopic || message.topic
        const row = (kind === 'kafka' ? d.topics : d.queues).find((item) => item.name === target)
        if (row) row.messageCount = (row.messageCount || 0) + 1
        return { ok: true, detail: `已重新投递到 ${target}` }
      }
      case 'queue.template': {
        if (!input.template || !input.queue) throw new Error('template / queue required')
        const exchange = input.exchange || (input.template === 'dlq' ? `${input.queue}.dlx` : 'delay.exchange')
        const dlq = input.dlq || `${input.queue}.dlq`
        const created = [`exchange:${exchange}`]
        if (!d.exchanges.some((item) => item.name === exchange)) d.exchanges.push({ name: exchange, entity: 'exchange', type: input.usePlugin ? 'x-delayed-message' : 'direct', durable: true, autoDelete: false, internal: false })
        if (input.template === 'dlq') {
          if (!d.queues.some((item) => item.name === dlq)) d.queues.unshift(mq(dlq, 0, 0))
          created.push(`queue:${dlq}`, `binding:${exchange}→${dlq}`, `queue-args:${input.queue}`)
        } else created.push(`queue:${input.queue}`, `queue:${input.queue}.delay(TTL=${input.ttlMs || 60000}ms)`, `binding:${exchange}→${input.queue}`)
        return { created }
      }
      default: throw new Error(`Unknown middleware workbench action: ${String(action)}`)
    }
  }

  /* ───────────────────────── backend.call ───────────────────────── */
  const backend = {
    async call(method, args = [], options) {
      callLog.push({ method, args: clone(args), at: now() })
      if (method === 'workbench') {
        const request = args[0]
        if (WRITE_ACTIONS.test(request?.action)) writeCalls.push({ action: request.action, input: clone(request.input || {}), at: now() })
        return mwWorkbench(request || {})
      }
      if (method === 'extensions.completion') {
        // 真后端只在会话存在且是 kafka 的 header 字段时给补全；这里照抄 kafka 驱动的 completion()
        const [{ id, sessionKey, field, value }] = args
        if (id !== 'kafka' || field !== 'header' || !sessions.has(sessionKey)) return []
        const prefix = String(value || '').slice(0, args[0].caret ?? value.length).trim().toLowerCase()
        const names = prefix.startsWith('ce')
          ? ['id', 'source', 'specversion', 'type', 'subject', 'time'].map((attribute) => `ce_${attribute}`)
          : ['traceparent', 'tracestate', 'baggage']
        return names.filter((name) => name !== value && name.startsWith(prefix)).map((name) => ({ label: name, text: name, from: 0, to: value.length }))
      }
      if (method === 'extensions.state' || method === 'extensions.refresh') {
        return { sources: [], catalog: [], errors: [], installed: descriptors.map((descriptor) => ({ id: descriptor.kind, name: descriptor.label, version: '0.0.2', source: 'local', enabled: true, trusted: true })) }
      }
      if (method === 'extensions.view.open') {
        // 扩展视图走宿主原生 WebContentsView，浏览器里开不了；抛错比假装成功更接近真实失败
        throw new Error('当前宿主不支持扩展视图（假宿主：浏览器验收页开不了驱动视图）')
      }
      if (method === 'extensions.view.close') return true
      throw new Error(`【假宿主】未实现的 backend 方法：${method}`)
    },
    async stop() { return true }
  }

  /* ───────────────────────── 假 OpenAI 兼容接口 ───────────────────────── */
  // models.mjs 的流式路径：先 net.onChunk 订阅，再 net.fetch({ stream: true })，
  // 分片按 base64 解码后拼成文本再按 SSE 解析。所以这里的 chunk 必须是 base64。
  const chunkListeners = new Set()
  let requestSeq = 0

  const sse = (payload) => `data: ${JSON.stringify(payload)}\n\n`
  const textDeltas = (content, size = 6) => {
    const parts = []
    for (let i = 0; i < content.length; i += size) parts.push(content.slice(i, i + size))
    return parts
  }
  const toBase64 = (text) => {
    const bytes = new TextEncoder().encode(text)
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary)
  }

  /** 取最后一条用户消息的文本（工具结果也是 role:'tool'，不算用户提问） */
  function lastUserText(body) {
    const messages = Array.isArray(body?.messages) ? body.messages : []
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index]?.role === 'user') return String(messages[index].content || '')
    }
    return ''
  }

  const hasTool = (body, name) => Array.isArray(body?.tools) && body.tools.some((tool) => tool?.function?.name === name)

  /** 决定这一轮回什么。第二轮（工具结果已回来）优先于关键词。 */
  function decide(body) {
    const text = lastUserText(body)
    const hasToolResult = Array.isArray(body?.messages) && body.messages.at(-1)?.role === 'tool'

    if (hasToolResult) {
      // 靠 tool_call_id 认出是哪次调用，不猜工具结果文本（真循环里 topic.delete 成功回给模型的只是「完成」）
      const callId = String(body.messages.at(-1)?.tool_call_id || '')
      const lastTool = body.messages.filter((message) => message.role === 'tool').at(-1)?.content || ''
      if (callId.startsWith('call_delete')) {
        const remaining = data.kafka.topics.filter((topic) => !topic.internal).map((topic) => topic.name)
        return { kind: 'text', content: `已删除 Topic「orders」及其全部消息。当前还剩 ${remaining.length} 个业务 Topic：${remaining.join('、')}` }
      }
      if (callId.startsWith('call_topics')) {
        // 这句是验收约定的固定文案。注意假数据是可变的：真删过 orders 之后这句话就和数据对不上了
        return { kind: 'text', content: '当前有 3 个 Topic：orders、payments、users' }
      }
      // 其他工具（概览/消费组/消息等）：把结构化结果原样总结一句
      return { kind: 'text', content: `工具返回：${lastTool.slice(0, 300)}` }
    }

    if (/删除|删掉|delete/i.test(text)) {
      return { kind: 'tool', id: 'call_delete_orders', name: 'mw_topic_delete', args: { name: 'orders' } }
    }
    if (/列出|有哪些|看一下|查看|list\b|topics?/i.test(text) && /topic|主题|队列|queue/i.test(text)) {
      return { kind: 'tool', id: 'call_topics_list', name: 'mw_topics_list', args: {} }
    }
    return { kind: 'text', content: '这是假接口的固定回复。想看工具调用，可以问「列出所有 Topic」；想看确认卡，可以问「删除 orders 这个 Topic」。' }
  }

  function toolCallChunks(id, name, args) {
    // OpenAI 流式 tool_calls 形状：index 累积，function.arguments 分片；models.mjs 的 assembleToolCalls 按 index 拼
    const first = { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: '' } }] }, finish_reason: null }] }
    const argText = JSON.stringify(args)
    return [sse(first), sse({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: argText } }] }, finish_reason: null }] }), sse({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }), 'data: [DONE]\n\n']
  }

  function textChunks(content) {
    const parts = textDeltas(content).map((part) => sse({ choices: [{ index: 0, delta: { content: part }, finish_reason: null }] }))
    parts.push(sse({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }), 'data: [DONE]\n\n')
    return parts
  }

  /** 流式推送：把 SSE 切成若干片，按 base64 经 onChunk 发给订阅方，最后一片 done:true */
  async function streamChunks(reqId, parts, delayMs = 40) {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    for (const part of parts) {
      for (const callback of [...chunkListeners]) {
        try { callback({ reqId, chunk: toBase64(part) }) } catch (error) { console.error('[__mw-ai-host] onChunk listener threw', error) }
      }
      await sleep(delayMs)
    }
    for (const callback of [...chunkListeners]) callback({ reqId, chunk: '', done: true })
  }

  const net = {
    async fetch(request) {
      const url = String(request?.url || '')
      const method = String(request?.method || 'GET').toUpperCase()
      let body = null
      try { body = request?.body ? JSON.parse(request.body) : null } catch { body = null }
      netLog.push({ url, method, body, stream: !!request?.stream, at: now() })

      const headers = { 'content-type': 'application/json' }
      if (/\/models$/.test(url)) {
        return { status: 200, headers, body: JSON.stringify({ object: 'list', data: [{ id: 'fake-gpt-oss', object: 'model' }, { id: 'fake-reasoner', object: 'model' }] }) }
      }
      if (!/\/chat\/completions/.test(url)) {
        return { status: 404, headers, body: JSON.stringify({ error: { message: `【假宿主】没有这个地址：${url}` } }) }
      }
      const decision = decide(body)
      if (!request?.stream) {
        // 非流式整包（网关忽略 stream 时的形状）
        const message = decision.kind === 'tool'
          ? { role: 'assistant', content: null, tool_calls: [{ id: decision.id, type: 'function', function: { name: decision.name, arguments: JSON.stringify(decision.args) } }] }
          : { role: 'assistant', content: decision.content }
        return { status: 200, headers, body: JSON.stringify({ id: `chatcmpl-fake-${++requestSeq}`, object: 'chat.completion', choices: [{ index: 0, message, finish_reason: decision.kind === 'tool' ? 'tool_calls' : 'stop' }] }) }
      }
      const reqId = `req_fake_${++requestSeq}`
      const parts = decision.kind === 'tool' ? toolCallChunks(decision.id, decision.name, decision.args) : textChunks(decision.content)
      // 流不能抢在 fetch 的 Promise 兑现之前开推：models.mjs 的 onChunk 回调按 `reqId === requestInfo?.reqId` 过滤，
      // requestInfo 是在 .then 里赋的，早到的分片会被直接丢掉（它注释里写的「早到分片暂存」实际没有实现）。
      // 所以这里先 yield 到微任务队列之后再起流，保证调用方的 .then 一定先跑；再用宏任务分片，模拟真实网络节奏。
      const result = { status: 200, headers: { ...headers, 'content-type': 'text/event-stream' }, body: '', streamed: true, reqId }
      Promise.resolve().then(() => { setTimeout(() => { void streamChunks(reqId, parts) }, 0) })
      return result
    },
    onChunk(callback) {
      if (typeof callback !== 'function') return () => {}
      chunkListeners.add(callback)
      return () => chunkListeners.delete(callback)
    }
  }

  /* ───────────────────────── UI / 主题 / 系统通道 ───────────────────────── */
  const toasts = []
  window.__mwAiToasts = toasts
  const ui = {
    async toast({ message, type } = {}) { toasts.push({ message: String(message ?? ''), type: type || 'info', at: now() }); return true },
    async setTitle(text) { document.title = String(text || ''); return true },
    async openInShell() { return true },
    openSettings() { return Promise.resolve(true) },
    focusSearch() { return Promise.resolve(true) },
    dismissQuick() { return Promise.resolve(true) },
    setHeight() { return Promise.resolve(true) },
    setInputContext() { return Promise.resolve(true) },
    onThemeChange(callback) { return on('theme.change', callback) }
  }

  // 中间件的 applyTheme() 读 theme.getTokens()；plugin-kit 的 useAppearanceLayout 读 theme.getAppearance() + onAppearanceChange()
  const tokens = {
    '--accent': '#455C9B', '--accent-contrast': '#ffffff', '--surface': '#ffffff', '--text': '#1d1d1f', '--text-2': '#515154', '--text-3': '#8e8e93',
    '--bg': '#eef4fb', '--border': 'rgba(29,29,31,0.12)'
  }
  const appearance = {
    version: 2, revision: 1,
    theme: { id: 'enest.builtin/default', name: '默认主题', version: 1, legacy: false },
    requestedMode: 'light', mode: 'light',
    tokens,
    fonts: { body: '', heading: '', mono: '', scale: 1 },
    components: { controlRadius: 8, cardRadius: 12, panelRadius: 10, borderWidth: 1 },
    background: { effect: 'none', texture: 'none' },
    layout: { variant: 'default', density: 1, gap: 12, sidebarWidth: 232, columns: 3 },
    animation: { requested: 'medium', effective: 'medium', continuous: false }
  }
  const theme = {
    async getTokens() { return { mode: 'light', tokens: { ...tokens } } },
    async getAppearance() { return clone(appearance) },
    onAppearanceChange(callback) { return on('theme.appearance', callback) }
  }

  const host = {
    storage,
    vault,
    backend,
    net,
    ui,
    theme,
    clipboard: { async writeText(text) { window.__mwAiClipboard = String(text ?? ''); return true } },
    notify: async () => true,
    log: { write: async () => true },
    // 插件适配层 await getLaunchMode()；plugin-kit 则同步读它的返回值。返回字符串两边都兼容。
    getLaunchMode: () => 'shell',
    // 回调签名：onModeChange(mode) / onEnter(event) / onBeforeClose(event) / onDestroy()
    onModeChange: (callback) => on('mode.change', callback),
    onEnter: (callback) => on('enter', callback),
    onBeforeClose: (callback) => on('beforeclose', callback),
    onBeforeSuspend: (callback) => on('beforesuspend', callback),
    onDestroy: (callback) => on('destroy', callback),
    on,
    off,
    getPluginId: () => 'com.github.eNest.middleware'
  }

  window.enest = host
  // plugin-kit 部分位置回退读 window.zapi，一起挂上
  window.zapi = host
  console.info('[__mw-ai-host] 假宿主已挂载：window.enest / window.zapi。断言用 window.__mwAiCalls（写操作）、__mwAiLog（全部调用）、__mwAiNet（模型请求）。')
})()
