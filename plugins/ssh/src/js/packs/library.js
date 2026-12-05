/**
 * packs/library.js — 命令包库：加载内置与用户包、 prime 目标、检索、变更通知；storage 缺省时退化为内存
 */
import { builtInPacks } from './builtins.js'
import { byteSize, emptyPack, matchesTarget, parsePack } from './format.js'

const catalogKey = 'ssh.command-packs.v1', prefix = `${catalogKey}.`, shardLimit = 360 * 1024
const keyFor = (id, index) => `${prefix}${id}.${index}`
function chunks(commands) {
  const result = []; let group = [], bytes = 2
  for (const command of commands) {
    const size = byteSize(command) + 1
    if (size > shardLimit) throw Error('单条命令超过存储上限')
    if (bytes + size > shardLimit) { result.push(group); group = []; bytes = 2 }
    group.push(command); bytes += size
  }
  if (group.length) result.push(group)
  return result
}
export function createLibrary({ storage, workerFactory = () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }), changed = () => {} }) {
  const builtins = new Map(builtInPacks().map(pack => [pack.id, pack])), packs = new Map(builtins), grammarCache = new Map()
  let catalog = { version: 1, migrated: false, entries: [] }, loaded = false, queue = Promise.resolve(), worker, sequence = 0, waiting, next, disposed = false
  const descriptor = id => catalog.entries.find(entry => entry.id === id)
  const enabled = id => descriptor(id)?.enabled !== false
  const active = () => [...packs.values()].filter(pack => enabled(pack.id))
  const dispatch = job => { waiting = job; worker.postMessage(job.message) }
  const stopWorker = error => { for (const job of [waiting,next]) if (job) { if (error) job.reject(error); else job.resolve([]) } next = waiting = null; worker?.terminate(); worker = null }
  function update(pack) {
    grammarCache.clear()
    if (worker) worker.postMessage(enabled(pack.id) ? { type: 'put', pack } : { type: 'remove', id: pack.id })
    changed()
  }
  async function apply(id, pack, enable, migrate = false) {
    if (!loaded || disposed || !storage?.commit) throw Error('插件命令库暂不可写')
    const prior = descriptor(id), entries = catalog.entries.filter(item => item.id !== id), operations = []
    let record = prior || { id, count: 0 }
    if (pack !== undefined) {
      const parts = chunks(pack?.commands || []), header = pack && { ...pack }; if (header) delete header.commands
      record = { id, count: parts.length, ...(header && {header}) }
      parts.forEach((value, index) => operations.push({ op: 'set', key: keyFor(id,index), value }))
      for (let index = parts.length; index < (prior?.count || 0); index++) operations.push({ op: 'remove', key: keyFor(id,index) })
    }
    if (record.header || enable === false) entries.push({ ...record, enabled: enable })
    const result = { version: 1, migrated: migrate || catalog.migrated, entries }
    if (entries.length > 128 || entries.reduce((sum, entry) => sum + entry.count, 0) > 256 || byteSize(result) > shardLimit) throw Error('命令库容量已满，请先导出并移除不用的命令包')
    operations.push({ op: 'set', key: catalogKey, value: result })
    if (operations.length > 100 || byteSize(operations) > 8 * 1024 * 1024) throw Error('命令包超过单次事务上限')
    await storage.commit(operations)
    catalog = result
    if (pack === null && !builtins.has(id)) { packs.delete(id); worker?.postMessage({ type:'remove', id }); grammarCache.clear(); changed() }
    else { if (pack !== undefined) packs.set(id, pack || builtins.get(id)); update(packs.get(id)) }
  }
  function serial(action) { const task = queue.then(action); queue = task.catch(() => {}); return task }
  return {
    async load(legacy) {
      const stored = await storage?.get(catalogKey)
      if (stored != null) {
        if (stored.version !== 1 || typeof stored.migrated !== 'boolean' || !Array.isArray(stored.entries) || stored.entries.length > 128) throw Error('命令库目录不可读；未覆盖原数据')
        const restored = new Map(); let count = 0
        for (const entry of stored.entries) {
          if (!entry || typeof entry.id !== 'string' || typeof entry.enabled !== 'boolean' || !/^[a-zA-Z0-9][\w.-]{0,79}$/.test(entry.id) || restored.has(entry.id) || !Number.isSafeInteger(entry.count) || entry.count < 0 || entry.count > 96 || (count += entry.count) > 256 || !entry.header && (!builtins.has(entry.id) || entry.count)) throw Error('命令包分片目录无效')
          if (entry.header) {
            const parts = await Promise.all(Array.from({length:entry.count}, (_, index) => storage.get(keyFor(entry.id,index))))
            if (entry.header.id !== entry.id || parts.some(part => !Array.isArray(part))) throw Error('命令包数据不完整；未覆盖原数据')
            restored.set(entry.id, parsePack({ ...entry.header, commands: parts.flat() }))
          } else restored.set(entry.id,builtins.get(entry.id))
        }
        for (const [id,pack] of restored) packs.set(id,pack)
        catalog = stored
      }
      loaded = true
      if (!catalog.migrated && legacy?.length) {
        const pack = emptyPack('user.migrated','原有自定义命令')
        pack.commands = legacy.map((item,index) => ({ id:`cmd-${index+1}`, name:item.command.trim().split(/\s/)[0], template:item.command.replace(/[{}]/g, char => char+char), description:{ zh:item.description || '自定义命令' } }))
        if (packs.has(pack.id)) throw Error('旧命令的迁移目标已存在；保留原始设置')
        await apply(pack.id,parsePack(pack),true,true)
      }
    },
    list: () => [...packs.values()], get: id => packs.get(id), enabled, builtin: id => builtins.has(id), modified: id => !!descriptor(id)?.header,
    save(value, expected) { return serial(async () => { const pack = parsePack(value); if (packs.get(pack.id) !== expected) throw Error('命令包已变化，请重新核对差异'); await apply(pack.id, pack, enabled(pack.id)) }) },
    toggle(id) { return serial(() => { if (!packs.has(id)) throw Error('命令包不存在'); return apply(id, undefined, !enabled(id)) }) },
    reset(id, expected) { return serial(() => { if (!expected || packs.get(id) !== expected) throw Error('命令包已变化'); return apply(id, null, true) }) },
    grammar(target, name, prefix = '') {
      const key = JSON.stringify(target)
      if (!grammarCache.has(key)) {
        const definitions = new Map()
        for (const pack of active()) if (matchesTarget(pack,target)) for (const item of pack.commands) if (item.grammar) definitions.set(item.name, { cmd:item.name, desc:item.description.zh || item.description.en, ...item.grammar })
        grammarCache.set(key, { definitions, names:[...definitions.keys()].sort() })
      }
      const { definitions, names } = grammarCache.get(key)
      if (name) return definitions.has(name) ? [definitions.get(name)] : []
      let low = 0, high = names.length
      while (low < high) { const middle = (low+high) >>> 1; if (names[middle] < prefix) low = middle+1; else high = middle }
      return names.slice(low,low+9).filter(key => key.startsWith(prefix)).map(key => definitions.get(key))
    },
    search(line, target, limit = 8) {
      if (!loaded || !target || disposed) return Promise.resolve([])
      if (!worker) {
        worker = workerFactory(); worker.onerror = () => stopWorker(Error('命令索引暂不可用，本次输入未执行'))
        worker.onmessage = ({data}) => {
          if (data.error && !data.request) { stopWorker(Error('命令索引创建失败，本次输入未执行')); return }
          if (data.request !== waiting?.message.request) return
          if (data.error) waiting.reject(Error(data.error)); else waiting.resolve(data.items || []); waiting = null
          if (next) { const job = next; next = null; dispatch(job) }
        }
        active().forEach(pack => worker.postMessage({ type:'put', pack }))
      }
      return new Promise((resolve,reject) => { const job = { resolve,reject, message:{ type:'query', request:++sequence, line, target, limit:Math.min(8,limit) } }; if (waiting) { next?.resolve([]); next = job } else dispatch(job) })
    },
    prime(target) { if (loaded && !worker) void this.search('',target).catch(() => {}) },
    dispose() { disposed = true; stopWorker() },
  }
}
