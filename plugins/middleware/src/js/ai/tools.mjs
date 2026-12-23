/**
 * ai/tools.mjs — 中间件 AI 助手的工具定义：把 workbench 后端的动作按「只读直接执行 / 写操作先确认」
 * 两类包给模型。每个工具对应一个 mw 动作，sessionKey 由本模块按当前连接补上，模型不需要也不允许填。
 * 哪些工具对当前连接可用，由驱动的 capabilities 描述符决定（Kafka 没有交换机，RabbitMQ 有）。
 */

/** 每个工具依赖的驱动能力键；缺这个能力或状态不是 available 时，工具不进模型可见列表 */
const CAPABILITY = {
  mw_overview: 'monitor',
  mw_topics_list: null,
  mw_topic_describe: null,
  mw_messages_query: 'messageQuery',
  mw_groups_list: 'consumerGroups',
  mw_group_describe: 'consumerGroups',
  mw_clients_list: 'clients',
  mw_exchanges_list: 'exchanges',
  mw_bindings_list: 'bindings',
  mw_config_describe: 'configMgmt',
  mw_trace_message: 'trace',
  mw_topic_create: 'topicCrud',
  mw_topic_delete: 'topicCrud',
  mw_topic_update: 'topicCrud',
  mw_topic_purge: 'topicCrud',
  mw_partitions_grow: 'partitions',
  mw_exchange_create: 'exchanges',
  mw_exchange_delete: 'exchanges',
  mw_binding_delete: 'bindings',
  mw_config_alter: 'configMgmt',
  mw_group_reset_offsets: 'offsetReset',
  mw_client_kick: 'clientKick',
  mw_messages_send: 'publish',
  mw_messages_resend: 'resend',
}

/** 定义和后端动作的参数映射。`extra` 是除 sessionKey 外要带给后端的字段 */
export const TOOL_DEFS = [
  {
    name: 'mw_overview',
    description: '读取当前连接的中间件概览：集群 / 节点数量、Topic 数、消息速率、堆积量等核心指标。回答"现在集群怎么样"时先用这个。',
    parameters: { type: 'object', properties: {}, required: [] },
    action: 'overview', extra: () => ({}),
  },
  {
    name: 'mw_topics_list',
    description: '列出当前连接下所有 Topic / 队列的名称、分区数、副本数、消息数。',
    parameters: { type: 'object', properties: {}, required: [] },
    action: 'topics.list', extra: () => ({}),
  },
  {
    name: 'mw_topic_describe',
    description: '查看一个 Topic / 队列的详情：分区数、副本、保留时长、清理策略等配置。',
    parameters: { type: 'object', properties: { topic: { type: 'string', description: 'Topic 或队列名' } }, required: ['topic'] },
    action: 'topic.describe', extra: ({ topic }) => ({ topic }),
  },
  {
    name: 'mw_messages_query',
    description: '查询一个 Topic / 队列里的消息，可按时间范围、Key、分区过滤，返回 offset、时间、Key、头、内容。',
    parameters: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: 'Topic 或队列名' },
        limit: { type: 'integer', description: '最多返回条数，默认 20，上限 100' },
        offset: { type: 'integer', description: '起始 offset，省略则从最新往前' },
        key: { type: 'string', description: '只看这个消息 Key' },
        partition: { type: 'integer', description: '只看这个分区' },
      },
      required: ['topic'],
    },
    action: 'messages.query', extra: ({ topic, ...rest }) => ({ topic, ...rest }),
  },
  {
    name: 'mw_groups_list',
    description: '列出消费组 / 订阅：名称、状态、成员数、总堆积量。',
    parameters: { type: 'object', properties: {}, required: [] },
    action: 'groups.list', extra: () => ({}),
  },
  {
    name: 'mw_group_describe',
    description: '查看一个消费组的详情：每个分区 / 队列的位移和堆积。',
    parameters: { type: 'object', properties: { groupId: { type: 'string', description: '消费组名' } }, required: ['groupId'] },
    action: 'group.describe', extra: ({ groupId }) => ({ groupId }),
  },
  {
    name: 'mw_clients_list',
    description: '列出当前连到中间件的客户端连接。',
    parameters: { type: 'object', properties: {}, required: [] },
    action: 'clients.list', extra: () => ({}),
  },
  {
    name: 'mw_exchanges_list',
    description: '列出交换机（RabbitMQ 等有交换机概念的中间件）。',
    parameters: { type: 'object', properties: {}, required: [] },
    action: 'exchanges.list', extra: () => ({}),
  },
  {
    name: 'mw_bindings_list',
    description: '列出交换机与队列之间的绑定关系。',
    parameters: { type: 'object', properties: {}, required: [] },
    action: 'bindings.list', extra: () => ({}),
  },
  {
    name: 'mw_config_describe',
    description: '查看一个 Topic / 队列的完整配置项。',
    parameters: { type: 'object', properties: { name: { type: 'string', description: 'Topic 或队列名' } }, required: ['name'] },
    action: 'configs.describe', extra: ({ name }) => ({ name }),
  },
  {
    name: 'mw_trace_message',
    description: '追踪一条消息的流转轨迹（需要中间件支持消息轨迹）。按消息 Key 或 MsgId 查，二选一。',
    parameters: { type: 'object', properties: { key: { type: 'string', description: '消息 Key' }, messageId: { type: 'string', description: '消息 MsgId' } } },
    action: 'trace.message',
    extra: ({ key, messageId }) => ({ ...(key ? { key } : {}), ...(messageId ? { messageId } : {}) }),
  },

  /* ── 写操作：每一条都先给用户看、用户确认后才执行 ──
     extra() 产出的是「页面表单形状」，和页面里 api.mw(...) 传的参数一字不差；
     翻成后端契约（name → topic、config → attrs 这类）统一由 protocol.js 的 normalizeRequest 做，
     AI 这条路和页面走同一个翻译函数，不在这里另抄一份。 */
  {
    name: 'mw_messages_send',
    description: '往一个 Topic / 队列发一条消息。这是写操作，会先把内容给用户确认。',
    parameters: {
      type: 'object',
      properties: { topic: { type: 'string' }, payload: { type: 'string', description: '消息正文' }, headers: { type: 'object', description: '可选的消息头' }, key: { type: 'string', description: '可选的消息 Key' } },
      required: ['topic', 'payload'],
    },
    action: 'messages.send', needsConfirm: true, write: true,
    extra: ({ topic, ...rest }) => ({ topic, ...rest }),
  },
  {
    name: 'mw_topic_create',
    description: '创建一个 Topic / 队列。写操作，先确认。',
    parameters: { type: 'object', properties: { name: { type: 'string', description: '名称，只允许字母数字和 _ . -' }, partitions: { type: 'integer', description: '分区数，默认 1' } }, required: ['name'] },
    action: 'topic.create', needsConfirm: true, write: true,
    extra: ({ name, partitions }) => ({ name, ...(partitions != null ? { partitions } : {}) }),
  },
  {
    name: 'mw_topic_delete',
    description: '删除一个 Topic / 队列及其全部消息，不可恢复。写操作，先确认。',
    parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    action: 'topic.delete', needsConfirm: true, write: true,
    extra: ({ name }) => ({ name }),
  },
  {
    name: 'mw_topic_update',
    description: '修改一个 RabbitMQ 队列的参数（自动删除等）。写操作，先确认。',
    parameters: { type: 'object', properties: { name: { type: 'string' }, autoDelete: { type: 'boolean', description: '最后一个消费者断开后是否自动删除队列' }, arguments: { type: 'object', description: '可选，队列的其他参数' } }, required: ['name'] },
    action: 'topic.update', needsConfirm: true, write: true,
    extra: ({ name, autoDelete, arguments: args }) => ({ name, ...(autoDelete != null ? { autoDelete } : {}), ...(args ? { arguments: args } : {}) }),
  },
  {
    name: 'mw_topic_purge',
    description: '清空一个 Topic / 队列里的全部消息，保留 Topic 本身。写操作，先确认。',
    parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    action: 'topic.purge', needsConfirm: true, write: true,
    extra: ({ name }) => ({ name }),
  },
  {
    name: 'mw_partitions_grow',
    description: '给一个 Topic 扩分区（只能增加不能减少）。写操作，先确认。',
    parameters: { type: 'object', properties: { name: { type: 'string' }, partitions: { type: 'integer', description: '扩到多少个分区' } }, required: ['name', 'partitions'] },
    action: 'partitions.grow', needsConfirm: true, write: true,
    extra: ({ name, partitions }) => ({ name, partitions }),
  },
  {
    name: 'mw_exchange_create',
    description: '创建一个交换机。写操作，先确认。',
    parameters: { type: 'object', properties: { name: { type: 'string' }, type: { type: 'string', description: 'direct / fanout / topic / headers' } }, required: ['name', 'type'] },
    action: 'exchange.create', needsConfirm: true, write: true,
    extra: ({ name, type }) => ({ name, type }),
  },
  {
    name: 'mw_exchange_delete',
    description: '删除一个交换机。写操作，先确认。',
    parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    action: 'exchange.delete', needsConfirm: true, write: true,
    extra: ({ name }) => ({ name }),
  },
  {
    name: 'mw_binding_delete',
    description: '删除一条交换机到队列的绑定。写操作，先确认。',
    parameters: { type: 'object', properties: { exchange: { type: 'string' }, queue: { type: 'string' }, routingKey: { type: 'string' }, propertiesKey: { type: 'string' } }, required: ['exchange', 'queue'] },
    action: 'binding.delete', needsConfirm: true, write: true,
    extra: ({ exchange, queue, routingKey, propertiesKey }) => ({ source: exchange, destination: queue, ...(routingKey ? { routingKey } : {}), ...(propertiesKey ? { propertiesKey } : {}) }),
  },
  {
    name: 'mw_config_alter',
    description: '修改一个 Topic 的配置项（保留时长、清理策略等）。写操作，先确认。',
    parameters: { type: 'object', properties: { name: { type: 'string' }, configs: { type: 'object', description: '要改的配置项，键值对' } }, required: ['name', 'configs'] },
    action: 'configs.alter', needsConfirm: true, write: true,
    extra: ({ name, configs }) => ({ name, configs }),
  },
  {
    name: 'mw_group_reset_offsets',
    description: '重置一个消费组的消费位移（回到最早 / 最新 / 指定位置）。要求组内没有存活消费者。写操作，先确认。',
    parameters: { type: 'object', properties: { groupId: { type: 'string' }, topic: { type: 'string', description: '要重置的 Topic' }, to: { type: 'string', description: '重置到哪：earliest 最早 / latest 最新 / timestamp 指定时间', enum: ['earliest', 'latest', 'timestamp'] }, timestamp: { type: 'integer', description: 'to 为 timestamp 时的时间戳（毫秒）' } }, required: ['groupId', 'topic', 'to'] },
    action: 'group.resetOffsets', needsConfirm: true, write: true,
    extra: ({ groupId, topic, to, timestamp }) => ({ groupId, topic, strategy: to, ...(to === 'timestamp' && timestamp != null ? { timestamp } : {}) }),
  },
  {
    name: 'mw_client_kick',
    description: '断开一个客户端连接。写操作，先确认。',
    parameters: { type: 'object', properties: { clientId: { type: 'string' } }, required: ['clientId'] },
    action: 'client.kick', needsConfirm: true, write: true,
    extra: ({ clientId }) => ({ clientId }),
  },
  {
    name: 'mw_messages_resend',
    description: '把一条已有消息原样重新投递（页面里的「重发」）。写操作，先确认。',
    parameters: { type: 'object', properties: { message: { type: 'object', description: '要重投的完整消息对象，原样取自 mw_messages_query 的结果', additionalProperties: true }, targetTopic: { type: 'string', description: '可选，改投到这个 Topic' } }, required: ['message'] },
    action: 'messages.resend', needsConfirm: true, write: true,
    extra: ({ message, targetTopic }) => ({ message, ...(targetTopic ? { targetTopic } : {}) }),
  },
]

/** 当前连接下模型可见的工具：按驱动能力过滤，声明了能力键但状态不是 available 的不开放 */
export function visibleTools(descriptor) {
  const caps = descriptor?.capabilities || {}
  return TOOL_DEFS.filter(tool => {
    const key = CAPABILITY[tool.name]
    if (!key) return true
    const cap = caps[key]
    return !!cap && cap.state === 'available'
  })
}

/** 给对话循环的工具定义：扁平的 { name, description, parameters, needsConfirm }。
 *  循环按 name 找定义、按 needsConfirm 决定要不要先问用户；翻成 OpenAI 的 function 格式由共享包的
 *  toolsPayload 做，这里不要多包一层（包了循环就按 name 找不到，写操作的确认也会被跳过）。 */
export function toolsForModel(descriptor) {
  return visibleTools(descriptor).map(tool => ({ name: tool.name, description: tool.description, parameters: tool.parameters, needsConfirm: !!tool.needsConfirm }))
}

export function toolOf(name) {
  return TOOL_DEFS.find(tool => tool.name === name) || null
}
