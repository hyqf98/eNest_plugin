/** 首页仅保留数值和时间，不保存服务端返回的语句、客户端地址或完整状态报文。 */
import { DbHost } from '@db/api.js'
import { serializeMetadata } from '@db/databaseObjectDetails.js'
import { state } from '@db/store.js'
import { rt } from '@db/runtime.js'
import { completionScopeFor } from '@db/services/context.js'
import { reconcileFailedExecution } from '@db/services/results.js'

export const sampleInterval = 5000
export const detailInterval = 30000
const sampleLimit = 60
const detailKinds = { mysql: 'locks', postgres: 'locks', redis: 'queries', tdengine: 'queries' }

// MongoDB 的扩展 JSON 把大整数包在带类型的对象里，其他驱动可能直接返回数字字符串。
function metric(raw) {
  const value = raw?.$numberLong ?? raw?.$numberInt ?? raw?.$numberDouble ?? raw
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : null
}

function sum(values) {
  const numbers = values.map(metric)
  return numbers.length && numbers.every(Number.isFinite) ? numbers.reduce((a, b) => a + b, 0) : null
}

export function percent(part, whole) {
  return Number.isFinite(part) && whole > 0 && part <= whole ? part / whole * 100 : null
}

function mysql(rows) {
  const data = Object.fromEntries(rows.map(([key, value]) => [String(key).toLowerCase(), metric(value)]))
  const miss = percent(data.innodb_buffer_pool_reads, data.innodb_buffer_pool_read_requests)
  return {
    connections: data.threads_connected, active: data.threads_running,
    counter: data.questions, received: data.bytes_received, sent: data.bytes_sent,
    memory: data.innodb_buffer_pool_bytes_data, hit: miss == null ? null : 100 - miss,
    uptime: data.uptime, slow: data.slow_queries
  }
}

function postgres(rows, columns, truncated) {
  // pg_stat_database 每库一行。旧后端缺少截断标记时，达到驱动上限就保守地留空。
  if (truncated ?? rows.length >= 500) return { rowLimit: rows.length }
  const column = name => {
    const index = columns.findIndex(c => c.name === name)
    return sum(rows.map(row => row[index]))
  }
  const hits = column('blks_hit'), reads = column('blks_read')
  return {
    connections: column('numbackends'), counter: sum([column('xact_commit'), column('xact_rollback')]),
    hit: percent(hits, sum([hits, reads])), deadlocks: column('deadlocks'),
    returned: column('tup_returned'), fetched: column('tup_fetched')
  }
}

function redis(rows) {
  const data = Object.fromEntries(String(rows[0]?.[0] || '').split(/\r?\n/).filter(line => line.includes(':')).map(line => line.split(':', 2)))
  return {
    connections: metric(data.connected_clients), blocked: metric(data.blocked_clients), value: metric(data.instantaneous_ops_per_sec),
    received: metric(data.total_net_input_bytes), sent: metric(data.total_net_output_bytes),
    memory: metric(data.used_memory), hit: percent(metric(data.keyspace_hits), sum([data.keyspace_hits, data.keyspace_misses])),
    uptime: metric(data.uptime_in_seconds), version: data.redis_version
  }
}

function mongodb(rows) {
  const data = rows[0]?.[0] || {}
  const memory = metric(data.mem?.resident)
  return {
    connections: metric(data.connections?.current), active: metric(data.connections?.active),
    counter: sum(Object.values(data.opcounters || {})), received: metric(data.network?.bytesIn), sent: metric(data.network?.bytesOut),
    memory: memory == null ? null : memory * 1024 ** 2, uptime: metric(data.uptime), version: data.version
  }
}

function sqlite(rows, columns) {
  const field = name => metric(rows[0]?.[columns.findIndex(c => c.name === name)])
  const bytes = field('database_bytes')
  return { value: bytes == null ? null : bytes / 1024 ** 2, pages: field('page_count'), free: field('freelist_count'), pageSize: field('page_size') }
}

const readers = { mysql, postgres, sqlite, redis, mongodb, tdengine: rows => ({ value: rows.length }) }

function sampleState(result) {
  if (/busy|holds a transaction/i.test(result?.reason || '')) return 'busy'
  return result?.state || 'error'
}

function addPoint(record, result) {
  const previous = record.points.at(-1)
  const time = result?.sampledAt || Date.now()
  record.state = sampleState(result)
  const data = record.state === 'available' ? readers[record.driver](result.rows, result.columns, result.truncated) : {}
  const elapsed = time - previous?.time
  const gap = elapsed > sampleInterval * 2.5
  const restart = data.uptime != null && previous?.uptime != null && data.uptime < previous.uptime
  const rate = key => {
    const before = previous?.[key], now = data[key]
    if (!Number.isFinite(before) || !Number.isFinite(now) || now < before || gap || restart || !(elapsed > 0)) return null
    return (now - before) * 1000 / elapsed
  }
  if (gap || restart) record.points.push({ time: previous.time + elapsed / 2 })
  record.points.push({ ...data, time, value: data.value ?? rate('counter'), download: rate('received'), upload: rate('sent') })
  record.points = record.points.slice(-sampleLimit)
}

function updateDetail(record, result) {
  const rows = record.driver === 'redis' ? result.rows?.[0]?.[0] : result.rows
  const count = result.state === 'available' && Array.isArray(rows) ? rows.length : null
  record.detail = { state: sampleState(result), count, truncated: record.driver === 'postgres' ? result.truncated : undefined }
}

/** 只复用工作台已经持有的会话。不同控制台、重连、离开首页和后台挂起均令旧请求失效。 */
export function observation(connection, session) {
  const { generation, sessionKey } = completionScopeFor(session, connection)
  const scope = JSON.stringify([connection.id, session.id, generation])
  return { connection, session, sessionKey, generation, scope, driver: connection.driver, state: 'loading', points: [], sampled: 0, detailed: 0 }
}

function busy(session) {
  const query = state.runtime.activeQuery
  return session.transactionActive || query?.consoleId === session.id || query?.consoleIds?.includes(session.id)
}

export async function sample(record, current, publish) {
  const { connection, session, sessionKey, generation, driver } = record
  const valid = () => {
    const context = completionScopeFor(session, connection)
    return current() && context.connected && context.sessionKey === sessionKey && context.generation === generation && state.sessions.includes(session)
  }
  if (!Object.hasOwn(readers, driver)) { record.state = 'unsupported'; return }
  // 初次打开后会先预热对象目录。等它释放同一会话再取首个读数，避免空等一整个采样周期。
  const warming = rt.warmingCatalogs.get(sessionKey)
  if (warming) await warming
  if (!valid()) return
  await serializeMetadata(sessionKey, async () => {
    if (!valid()) return
    if (busy(session)) { addPoint(record, { state: 'busy' }); return }
    const kind = driver === 'tdengine' ? 'sessions' : 'resources'
    let result
    try {
      result = await DbHost.inspect({ sessionKey, kind })
    } catch (error) {
      if (!valid()) return
      if (/session not found|session.*closed/i.test(error.message || '')) {
        await reconcileFailedExecution({ connection, session, generation }, { sessionKey })
      }
      result = { state: 'error' }
    }
    if (!valid()) return
    addPoint(record, result)
    const detail = detailKinds[driver]
    if (!detail || record.state !== 'available' || busy(session) || Date.now() - record.detailed < detailInterval) return
    // 锁等待和慢日志可能较慢，先交付已拿到的吞吐与资源数据。
    publish()
    record.detailed = Date.now()
    try {
      const extra = await DbHost.inspect({ sessionKey, kind: detail })
      if (valid()) updateDetail(record, extra)
    } catch {
      if (valid()) record.detail = { state: 'error' }
    }
  })
}
