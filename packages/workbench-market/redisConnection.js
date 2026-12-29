import { readPickedFile } from '@enest/plugin-kit/file-inputs'

const format = 'enest.redis-connection.v1'
const allowed = new Set(['format', 'name', 'host', 'port', 'database', 'username', 'tls'])
function address(value) {
  if (typeof value !== 'string' || value.length > 253 || !/^(?:[a-z0-9._-]+|\[[a-f0-9:]+\])$/i.test(value)) throw new Error('Redis 地址无效，请重新输入。')
  return value
}
function integer(value, min, max) {
  const number = Number(value)
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(number) || number < min || number > max) throw new Error('Redis 端口或库编号无效。')
  return number
}
function cleanLabel(value, fallback = '') {
  return typeof value === 'string' && value.length <= 100 && !/[:@/\\?#\x00-\x1F\x7F]/.test(value) ? value.trim() || fallback : fallback
}
function publicMetadata(record) {
  const endpoint = String(record.redisUrl || record.host || '').trim()
  let url
  try { url = new URL(endpoint.includes('://') ? endpoint : `redis://${endpoint}`) } catch { throw new Error('旧 Redis 地址无效，请手工新建连接。') }
  if (!['redis:', 'rediss:'].includes(url.protocol)) throw new Error('该拓扑不能安全转换为单节点地址，请在数据库工作台手动新建连接。')
  let user = record.username || ''
  try { if (!user && url.username) user = decodeURIComponent(url.username) } catch { throw new Error('Redis 用户名编码无效。') }
  const host = address(url.hostname)
  return { format, name: cleanLabel(record.name, `Redis · ${host}`), host, port: integer(url.port || record.port || 6379, 1, 65535), database: integer(record.redisDb ?? (url.pathname.slice(1) || 0), 0, 2147483647), username: cleanLabel(user), tls: url.protocol === 'rediss:' || record.tls === true }
}

export async function exportLegacyRedisConnection(record) {
  if (!record || record.kind !== 'redis') throw new Error('只支持导出旧版 Redis 连接')
  const payload = publicMetadata(record)
  const api = window.enest, { streamId } = await api.files.stream.open({ extension: 'json' })
  let file
  try {
    await api.files.stream.write(streamId, 0, new TextEncoder().encode(JSON.stringify(payload, null, 2)).buffer)
    file = await api.files.stream.finish(streamId)
    return !!await api.storage.files.export(file.id, { defaultName: 'redis-connection.json' })
  } finally {
    if (file) await api.storage.files.remove(file.id)
    else await api.files.stream.abort(streamId)
  }
}

export async function importLegacyRedisConnection() {
  const files = window.enest.localFiles
  const [selected] = await files.pick({ kind: 'file', access: 'read' })
  if (!selected) return null
  const data = JSON.parse(await readPickedFile(files, selected, { maxBytes: 8192 }))
  if (data?.format !== format || Object.keys(data).some(key => !allowed.has(key)) || typeof data.tls !== 'boolean') throw new Error('请选择中间件导出的脱敏 Redis 连接文件。')
  return { name: cleanLabel(data.name, 'Redis'), driver: 'redis', host: address(data.host), port: integer(data.port, 1, 65535), database: String(integer(data.database, 0, 2147483647)), username: cleanLabel(data.username), readOnly: true, options: { ssl: data.tls } }
}
