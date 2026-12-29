/** 首页在本插件的私有存储里共用按日分片的小时汇总。只接收调用方筛过的统计字段。 */
const HOUR = 3600000
const DAY = HOUR * 24
const DAYS = 30
const SNAPSHOTS = 'latest'
const PART_LIMIT = 4
const PART_BYTES = 384 * 1024
const bytes = new TextEncoder()
const dayOf = time => Math.floor(time / DAY)

// 最多 30 × 4 个日分片、4 个快照分片和 1 个索引。单片留足序列化余量。
function splitRows(rows) {
  const parts = []
  let part = [], size = 2
  for (const row of rows) {
    // 某些平台不提供核心数或磁盘挂载点。提交和计量使用同一份纯 JSON，去掉未提供的可选字段。
    const encoded = JSON.stringify(row)
    const length = bytes.encode(encoded).length + 1
    if (length + 2 > PART_BYTES) throw new Error('单条监控记录过大')
    if (size + length > PART_BYTES) {
      parts.push(part)
      part = []
      size = 2
    }
    part.push(JSON.parse(encoded))
    size += length
  }
  if (part.length) parts.push(part)
  if (parts.length > PART_LIMIT) throw new Error('监控汇总超过本地保存上限')
  return parts
}

export function createDashboardHistory({ storage, namespace, onError }) {
  const prefix = namespace + '.dashboard.'
  const indexKey = prefix + 'index'
  const records = new Map()
  const dirty = new Set()
  const pending = []
  let index = {}, loading, ready = false, timer, writing
  let lastWrite = 0
  let firstDay = dayOf(Date.now()) - DAYS + 1

  function record(id) {
    if (!records.has(id)) records.set(id, { hours: [], snapshot: null })
    return records.get(id)
  }

  function prune() {
    const cutoff = dayOf(Date.now()) - DAYS + 1
    if (firstDay === cutoff) return
    firstDay = cutoff
    for (const key of Object.keys(index)) if (Number(key) < cutoff) dirty.add(key)
    for (const item of records.values()) item.hours = item.hours.filter(hour => dayOf(hour.at) >= cutoff)
  }

  async function read() {
    if (!storage) throw new Error('本地监控存储不可用')
    const saved = await storage.get(indexKey)
    if (saved == null) return
    if (typeof saved !== 'object' || Array.isArray(saved)) throw new Error('监控记录索引不可用')
    for (const [day, count] of Object.entries(saved)) {
      if (day !== SNAPSHOTS && !/^[0-9]+$/.test(day)) continue
      if (!Number.isInteger(count) || count < 1 || count > PART_LIMIT) throw new Error('监控记录分片数量异常')
      index[day] = count
      if (Number(day) < firstDay) { dirty.add(day); continue }
      const parts = await Promise.all(Array.from({ length: count }, (_, n) => storage.get(prefix + day + '.' + n)))
      for (const rows of parts) {
        if (!Array.isArray(rows)) throw new Error('监控记录读取不完整')
        for (const [id, value] of rows) {
          if (typeof id !== 'string' || !value || typeof value !== 'object') continue
          if (day === SNAPSHOTS) record(id).snapshot = value
          else if (Number.isFinite(value.at) && dayOf(value.at) === Number(day)) record(id).hours.push(value)
        }
      }
    }
  }

  function load() {
    // 读取完成前可能收到已连接事件。按原顺序合入，避免启动时第一笔登录被旧数据覆盖。
    loading ??= read().catch(error => {
      // 读取不完整时允许本次会话在内存里运行，避免用残缺数据覆盖上次提交。
      storage = null
      onError?.(error)
    }).then(() => {
      // 分片可能按写入顺序排列。先恢复时间顺序，再合并加载期间收到的当前小时样本。
      for (const item of records.values()) item.hours.sort((a, b) => a.at - b.at)
      ready = true
      for (const apply of pending.splice(0)) apply()
      schedule()
    })
    return loading
  }

  function schedule() {
    // 首次记录及时提交，持续采样合并为每半分钟一次。离开时由插件显式刷新。
    if (storage && dirty.size && !timer) timer = setTimeout(flush, Math.max(1500, 30000 - (Date.now() - lastWrite)))
  }

  function update(id, { snapshot, hour }, time = Date.now()) {
    if (!id || !Number.isFinite(time)) return
    if (!ready) {
      pending.push(() => update(id, { snapshot, hour }, time))
      void load()
      return
    }
    prune()
    const item = record(id)
    if (snapshot !== undefined) {
      item.snapshot = snapshot
      dirty.add(SNAPSHOTS)
    }
    if (hour && dayOf(time) >= firstDay) {
      const at = Math.floor(time / HOUR) * HOUR
      const position = item.hours.findIndex(row => row.at >= at)
      const current = item.hours[position]?.at === at ? item.hours[position] : null
      const row = { ...hour(current), at }
      if (position < 0) item.hours.push(row)
      else item.hours.splice(position, current ? 1 : 0, row)
      dirty.add(String(dayOf(at)))
    }
    schedule()
  }

  function retain(ids) {
    const live = new Set(ids)
    if (!ready) { pending.push(() => retain(live)); void load(); return }
    prune()
    for (const [id, item] of records) {
      if (live.has(id)) continue
      if (item.snapshot) dirty.add(SNAPSHOTS)
      for (const row of item.hours) dirty.add(String(dayOf(row.at)))
      records.delete(id)
    }
    schedule()
  }

  function* rowsFor(day) {
    if (Number(day) < firstDay) return
    for (const [id, item] of records) {
      if (day === SNAPSHOTS) {
        if (item.snapshot) yield [id, item.snapshot]
      } else {
        for (const row of item.hours) if (dayOf(row.at) === Number(day)) yield [id, row]
      }
    }
  }

  async function commitDay(day) {
    const parts = splitRows(rowsFor(day))
    const next = { ...index }
    if (parts.length) next[day] = parts.length
    else delete next[day]
    const operations = [{ op: 'set', key: indexKey, value: next }]
    for (let n = 0; n < Math.max(index[day] || 0, parts.length); n++) {
      const key = prefix + day + '.' + n
      operations.push(parts[n] ? { op: 'set', key, value: parts[n] } : { op: 'remove', key })
    }
    // 原子提交当天的索引、数据及缩容删除。成功前不推进内存索引。
    const result = await storage.commit(operations)
    if (result === false) throw new Error('监控历史未保存')
    index = next
  }

  async function write() {
    if (dirty.size) lastWrite = Date.now()
    for (const day of [...dirty]) {
      dirty.delete(day)
      try { await commitDay(day) }
      catch (error) {
        dirty.add(day)
        onError?.(error)
      }
    }
  }

  async function flush() {
    if (!ready) await load()
    clearTimeout(timer)
    timer = null
    if (!storage) return
    if (writing) await writing
    writing ??= write().finally(() => { writing = null })
    await writing
  }

  function get(id) {
    prune()
    return records.get(id) || { snapshot: null, hours: [] }
  }

  return { load, update, get, retain, flush }
}
