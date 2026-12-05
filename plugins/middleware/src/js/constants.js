/**
 * constants.js — 跨页面共享的枚举与标签表（环境 / 定位方式 / 轨迹阶段与状态 / RabbitMQ 分段）
 * 只放展示用常量；持久化键（store.js KEYS）、快捷键表（commands.js COMMANDS）归属各自模块，不在此处。
 */

/** 连接环境；标签同时作为 envChip 的 class 后缀（env-prod / env-staging …），CSS 依赖此值 */
export const ENV_LABEL = { prod: 'prod', staging: 'stg', test: 'test', dev: 'dev' }

/** 新建/编辑连接抽屉的环境下拉项 */
export const ENV_OPTIONS = [
  { value: 'dev', label: '开发 dev' },
  { value: 'test', label: '测试 test' },
  { value: 'staging', label: '预发 staging' },
  { value: 'prod', label: '生产 prod' }
]

/** 消息页定位方式（queryModes 描述符值 → 中文） */
export const MODE_LABEL = { offset: '按 Offset', timestamp: '按时间', key: '按 Key', id: '按 MsgId' }

/** 轨迹页阶段 / 状态标签 */
export const PHASE_LABEL = { produced: '生产', stored: '存储', 'consume-attempt': '消费尝试' }
export const STATUS_LABEL = { ok: '成功', success: '成功', failed: '失败', error: '失败', retry: '重试中', timeout: '超时' }

/** Topic·队列页 RabbitMQ 三分段的标签、空态文案与计数单位（三处共用同一组键） */
export const RMQ_SEGMENT = ['queues', 'exchanges', 'bindings']
export const RMQ_SEGMENT_LABEL = { queues: '队列', exchanges: '交换机', bindings: '绑定' }
export const RMQ_SEGMENT_EMPTY = { queues: '暂无队列', exchanges: '暂无交换机', bindings: '暂无绑定' }
export const RMQ_SEGMENT_UNIT = { queues: '个队列', exchanges: '个交换机', bindings: '条绑定' }

/** pattern 预检（与后端驱动校验同一语义，前端提前拦） */
export const CONNECTION_PATTERNS = {
  'https-url': v => /^https?:\/\//.test(v) || '需以 http:// 或 https:// 开头',
  'mqtt-url': v => /^(mqtts?|wss?):\/\//.test(v) || '需以 mqtt:// mqtts:// ws:// wss:// 开头',
  'host-ports': v => /^[^,\s]+:\d+(,[^,\s]+:\d+)*$/.test(v.replace(/\s/g, '')) || '格式：host:port，多个用逗号分隔'
}

export const ROCKET_TOPIC_TYPES = ['normal', 'fifo', 'delay', 'transaction']
export const EXCHANGE_TYPES = ['direct', 'topic', 'fanout', 'headers']
export const DELAY_ROUTES = [
  { key: 'ttl', label: 'TTL + 死信' },
  { key: 'plugin', label: 'x-delayed-message 插件' }
]
