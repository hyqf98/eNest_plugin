import type { RedisClientType } from '@redis/client'
import { adapterBase, tableResult } from '@backend/adapterUtils'
import { jsonCompletion } from '@backend/nativeLanguage'
import { wireValue } from '@backend/queryPolicy'
import { closeRedisMessageView, isRedisMessageViewWrite, redisMessageView, releaseRedisMessageScope } from './redisMessages'

const driver = adapterBase('redis', 'Redis', 'redis', 6379)
driver.isolatedReadOnly = true
const reads = new Set('GET MGET HGET HMGET HGETALL HSCAN HLEN SCAN SSCAN SCARD SMEMBERS SISMEMBER ZSCAN ZCARD ZRANGE ZSCORE LRANGE LLEN TYPE TTL PTTL EXISTS STRLEN PING INFO DBSIZE TIME XINFO XRANGE XREVRANGE XLEN'.split(' '))
driver.isStructuredRead = text => {
  const query = JSON.parse(text)
  if (!Array.isArray(query)) return false
  const name = String(query[0]).toUpperCase(), sub = String(query[1]).toUpperCase()
  return reads.has(name) || name === 'CLIENT' && sub === 'LIST' || name === 'SLOWLOG' && sub === 'GET'
}
driver.open = async (config, password) => {
  const { createClient } = await import('@redis/client')
  const client = createClient({ url: String(config.options?.uri || `${config.options?.ssl ? 'rediss' : 'redis'}://${config.host || '127.0.0.1'}:${config.port ?? 6379}/${Number(config.database) || 0}`), username: config.username, password,
    socket: { connectTimeout: 10000, reconnectStrategy: false } })
  client.on('error', () => undefined)
  try { await client.connect() } catch (error) { if (client.isOpen) client.destroy(); throw error }
  return { id: 'redis', raw: client, config, password, database: config.database || '0', readOnly: !!config.options?.readOnly }
}
driver.close = async handle => {
  await closeRedisMessageView(handle)
  const client = handle.raw as RedisClientType
  handle.closed = true
  if (client.isOpen) await client.close()
}
driver.cancel = async handle => {
  await closeRedisMessageView(handle)
  const client = handle.raw as RedisClientType
  handle.closed = true
  if (client.isOpen) client.destroy()
  return true
}
driver.execute = async (handle, text, opts) => {
  const started = Date.now(), command: unknown = JSON.parse(text)
  if (!Array.isArray(command) || !command.length || command.some(value => typeof value !== 'string')) throw new Error('Redis query must be a JSON array, e.g. ["SCAN", "0", "COUNT", "100"]')
  const name = command[0].toUpperCase()
  if (handle.readOnly && !driver.isStructuredRead!(text)) throw new Error('Read-only connection rejects Redis writes')
  if (['SUBSCRIBE', 'PSUBSCRIBE', 'SSUBSCRIBE', 'MONITOR', 'BLPOP', 'BRPOP', 'BZPOPMIN', 'BZPOPMAX', 'MULTI', 'EXEC', 'DISCARD', 'QUIT', 'SELECT', 'XREADGROUP'].includes(name) || name === 'XREAD' && command.some(part => part.toUpperCase() === 'BLOCK')) throw new Error('Streaming/blocking/session-changing commands are unavailable in the query console')
  if (name === 'KEYS') throw new Error('Use SCAN with COUNT instead of unbounded KEYS')
  const abort = () => { void driver.cancel!(handle).catch(() => undefined) }
  opts?.signal?.throwIfAborted(); opts?.signal?.addEventListener('abort', abort, { once: true })
  try {
    const { RESP_TYPES } = await import('@redis/client')
    const result = await (handle.raw as RedisClientType).sendCommand(command as string[], { abortSignal: opts?.signal, timeout: opts?.timeoutMs || 30000, typeMapping: { [RESP_TYPES.NUMBER]: String, [RESP_TYPES.BIG_NUMBER]: String, [RESP_TYPES.DOUBLE]: String } })
    return { ...tableResult(text, started, ['value'], [[wireValue(result)]], opts?.maxRows), format: 'key-value' }
  } finally { opts?.signal?.removeEventListener('abort', abort) }
}
driver.listTables = async handle => {
  const result = await (handle.raw as RedisClientType).scan('0', { COUNT: 200 })
  return result.keys.map(name => ({ name, type: 'key', database: handle.database }))
}
driver.describeTable = async (handle, _scope, key) => {
  const client = handle.raw as RedisClientType, type = await client.type(key), ttl = await client.ttl(key)
  return { table: key, columns: [{ name: 'value', dataType: type }], metadata: { type, ttlSeconds: ttl, ttlState: ttl === -1 ? 'persistent' : ttl === -2 ? 'expired' : 'countdown' } }
}
driver.scanKeys = async (handle, input, signal) => {
  const offset = input.cursor || '0'
  if (!/^\d{1,20}$/.test(offset)) throw new Error('Invalid Redis scan cursor')
  const command = ['SCAN', offset, 'COUNT', String(input.count)]
  if (input.match) command.push('MATCH', input.match)
  const [cursor, keys] = await (handle.raw as RedisClientType).sendCommand<[string, string[]]>(command, { abortSignal: signal, timeout: 5000 })
  return { cursor: String(cursor), keys, hasMore: String(cursor) !== '0' }
}
driver.browseQuery = async (handle, table, limit) => {
  const type = await (handle.raw as RedisClientType).type(table.table)
  const key = table.table, end = String(limit - 1)
  const commands: Record<string, string[]> = { hash: ['HGETALL', key], list: ['LRANGE', key, '0', end], set: ['SSCAN', key, '0', 'COUNT', String(limit)], zset: ['ZRANGE', key, '0', end, 'WITHSCORES'], stream: ['XRANGE', key, '-', '+', 'COUNT', String(limit)] }
  return JSON.stringify(commands[type] || ['GET', key])
}
const inspections: Partial<Record<string, string>> = { resources: '["INFO"]', queries: '["SLOWLOG","GET","100"]', sessions: '["CLIENT","LIST"]' }
driver.inspect = async (handle, kind, signal) => inspections[kind] ? driver.execute(handle, inspections[kind]!, { signal, maxRows: 200 }) : undefined
const completionCommands = 'GET SET MGET DEL EXISTS SCAN TYPE TTL PTTL EXPIRE HGET HGETALL HSET HSCAN LRANGE LPUSH RPUSH LLEN SSCAN SADD SCARD ZRANGE ZADD ZSCORE XADD XRANGE XLEN XINFO PUBLISH INFO DBSIZE PING'.split(' ')
driver.complete = jsonCompletion('Redis', [
  ['scan keys', '["SCAN","0","MATCH","*","COUNT","100"]'], ['get key', '["GET","key"]']
], ({ before }, catalog) => {
  if (before.trim() === '[') return completionCommands.map(label => ({ label }))
  if (/^\s*\[\s*"SCAN"/i.test(before) && before.endsWith(',')) return ['MATCH', 'COUNT', 'TYPE'].map(label => ({ label }))
  if (!before.endsWith(',')) return []
  return (catalog?.tables || []).map(table => ({ label: table.name, kind: 'column' }))
})
driver.invokeView = redisMessageView
driver.isViewWrite = (viewId, operation) => viewId === 'messages' ? isRedisMessageViewWrite(operation) : undefined
driver.releaseView = releaseRedisMessageScope
export default driver
