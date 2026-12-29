/** 只将已知计数、速率和时间写入历史。节点、队列、分区和组名只在当前会话展示。 */
export const HOUR = 3_600_000
export const SAMPLE = 5000
export const DETAIL = 30_000

export function number(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null
  const result = Number(value)
  return Number.isFinite(result) && result >= 0 ? result : null
}

// 错误原文可能含登录信息、网址或命令，卡片只展示归类后的原因。
export function failure(error) {
  const message = String(error?.message || '')
  if (/middleware connection limit reached/i.test(message)) return '已达 32 个连接上限，请关闭其他服务的最后一个工作标签后重试。'
  if (/group_authorization_failed|not authorized|authorization failed/i.test(message)) return '无读取权限'
  if (error?.code === 'PERM' || /403|denied|权限|forbidden/i.test(message)) return '无读取权限'
  if (/401|auth|认证|凭据|登录/i.test(message)) return '认证失败'
  if (/timeout|timed out|超时/i.test(message)) return '请求超时'
  if (/refused|拒绝连接/i.test(message)) return '服务拒绝连接'
  if (/notfound|unreachable|网络|解析/i.test(message)) return '服务地址不可达'
  return '请求失败'
}

// 计数器回绕、长时间缺测或换会话后，等有两个有效采样点再计算速率。
function rate(total, previous, elapsed) {
  if (total == null || previous == null || total < previous || elapsed < 1000 || elapsed > SAMPLE * 3) return null
  return (total - previous) * 1000 / elapsed
}

export function readOverview(live, overview, at) {
  const metrics = overview.metrics || {}
  const nodes = Array.isArray(overview.brokers) ? overview.brokers : []
  const received = number(metrics.messagesReceived ?? metrics['publish/messages/received'] ?? metrics['messages/received'])
  const sent = number(metrics.messagesSent ?? metrics['publish/messages/sent'] ?? metrics['messages/sent'])
  const elapsed = at - live.counters?.at
  const publish = number(metrics.publishRate) ?? rate(received, live.counters?.received, elapsed)
  const deliver = number(metrics.deliverRate) ?? rate(sent, live.counters?.sent, elapsed)
  live.counters = { at, received, sent }
  live.nodes = nodes.map(node => ({
    name: String(node.id || node.roles || '节点'), alive: node.alive,
    memory: number(node.extras?.memUsed), disk: number(node.extras?.diskFree), clients: number(node.extras?.connections)
  }))
  live.usage = { memory: number(metrics.memoryPercent), store: number(metrics.storePercent), temp: number(metrics.tempPercent) }
  return {
    at, publish, deliver, backlog: number(metrics.messagesReady ?? metrics.backlog),
    unacked: number(metrics.messagesUnacked), nodes: number(metrics.brokers) ?? (nodes.length || null),
    queues: number(metrics.queues), topics: number(metrics.topics), exchanges: number(metrics.exchanges),
    consumers: number(metrics.consumers), subscriptions: number(metrics.subscriptions ?? metrics['subscriptions/count']),
    clients: number(metrics.connections ?? metrics['clients/connected']), tenants: number(metrics.tenants),
    sampledTopics: number(metrics.sampledTopics)
  }
}

export function savePoint(history, live, point) {
  const id = live.connection.id
  const previous = live.points.at(-1)
  const interval = live.connection.kind === 'pulsar' ? DETAIL : SAMPLE
  if (previous && point.at - previous.at > interval * 3) live.points.push({ at: previous.at + interval })
  live.points.push(point)
  live.points = live.points.slice(-60)
  const old = history.get(id).snapshot
  if (point.at < old?.at) return
  history.update(id, {
    snapshot: { ...point, sourceAt: live.connection.updatedAt ?? null, connectedAt: old?.connectedAt ?? null },
    hour: last => {
      const hour = { ...last, count: (last?.count || 0) + 1 }
      for (const key of ['publish', 'deliver', 'backlog']) {
        if (point[key] == null) continue
        const count = (last?.[key + 'Count'] || 0) + 1
        hour[key + 'Count'] = count
        hour[key] = ((last?.[key] || 0) * (count - 1) + point[key]) / count
      }
      return hour
    }
  }, point.at)
}

function offsetsFor(group, offsets) {
  const covered = offsets.filter(offset => number(offset.currentOffset) != null && number(offset.logEndOffset) != null && number(offset.lag) != null)
  const committed = covered.reduce((sum, item) => sum + number(item.currentOffset), 0)
  const end = covered.reduce((sum, item) => sum + number(item.logEndOffset), 0)
  const lag = covered.length ? covered.reduce((sum, item) => sum + number(item.lag), 0) : null
  return {
    ...group, lag, progress: end > 0 ? Math.min(100, 100 * committed / end) : null,
    coverage: offsets.length ? `${covered.length}/${offsets.length} 分区` : '暂无分区位点',
    issue: covered.length === offsets.length ? '' : '部分位点未提交或无法读取'
  }
}

/** 组详情会继续查询分区位点。单轮按顺序采样至多三组，界面注明覆盖量。 */
export async function readDetails(live, request) {
  const kind = live.connection.kind
  if (kind === 'rabbitmq' || kind === 'activemq') {
    const topics = await request('topics.list')
    const rows = topics.filter(row => row.entity === 'queue').map(row => ({
      name: row.name, lag: number(kind === 'rabbitmq' ? row.lag : row.messageCount),
      members: number(row.consumerCount), unacked: number(row.extras?.unacked)
    }))
    const scope = kind === 'rabbitmq' ? '当前虚拟主机' : '可见队列'
    return { rows, scope, queue: true }
  }
  const groups = await request('groups.list')
  const rows = groups.map(group => ({
    name: group.groupId, state: group.state, members: number(group.members), lag: number(group.totalLag),
    consume: number(group.extras?.consumeTps)
  }))
  if (kind === 'kafka' && rows.length) {
    const offset = (live.cursor || 0) % rows.length
    const subset = rows.concat(rows).slice(offset, offset + Math.min(3, rows.length))
    for (let i = 0; i < subset.length; i++) {
      const row = subset[i]
      try {
        const detail = await request('group.describe', { groupId: row.name })
        subset[i] = offsetsFor(row, detail.offsets || [])
      } catch (error) {
        if (/mw session not found or closed|采样已过期/.test(error?.message)) throw error
        // 单组被拒绝时保留它的状态和原因，其他组及下一轮照常读取。
        subset[i] = { ...row, issue: '位点' + failure(error) }
      }
    }
    live.cursor = offset + subset.length
    return { rows: subset, scope: `本轮 ${subset.length} / ${rows.length} 组 · 最多列出 100 组` }
  }
  return { rows, scope: `可见 ${rows.length} 组` }
}

export function issues(live) {
  const list = []
  const offline = live.nodes?.filter(node => node.alive === false).length
  if (offline) list.push(`${offline} 个节点离线`)
  const idle = live.details?.rows.filter(row => row.lag > 0 && row.members === 0).length
  if (idle) list.push(`${idle} 个${live.details.queue ? '队列' : '消费组'}积压且无消费者`)
  const recent = live.points.slice(-3)
  if (recent.length === 3 && recent.every((point, index) => point.backlog != null && (!index || point.backlog > recent[index - 1].backlog))) list.push('连续 3 次采样积压上升')
  return list
}
