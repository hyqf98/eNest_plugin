/**
 * Redis 结果的纯数据解析：从查询命令和返回值推断键、类型与字段列表。
 * 不访问 DOM，也不推断服务端未返回的 TTL 或键元数据。
 */
import { displayScalar, isRecord, parseLooseJson, valueType } from './shared.js'

function commandType(name, value) {
  if (name.startsWith('H')) return '哈希'
  if (name.startsWith('L')) return '列表'
  if (name.startsWith('S') && name !== 'STRLEN') return '集合'
  if (name.startsWith('Z')) return '有序集合'
  if (name.startsWith('X')) return '流'
  if (name === 'SCAN') return '键列表'
  if (name === 'INFO') return '服务器信息'
  if (name === 'TTL') return '到期时间（秒）'
  if (name === 'PTTL') return '到期时间（毫秒）'
  if (name === 'TYPE') return '对象类型'
  if (/^(GET|MGET|SET|STRLEN|INCR|DECR)/.test(name)) return '字符串'
  return valueType(value)
}

function commandKey(command) {
  if (!command) return ''
  if (['INFO', 'DBSIZE', 'TIME', 'PING', 'SCAN'].includes(command.name)) return ''
  return command.args[0] || ''
}

function parseInfo(raw) {
  if (typeof raw !== 'string') return []
  const entries = []
  let section = ''
  raw.split(/\r?\n/).forEach((line, index) => {
    const text = line.trim()
    if (!text) return
    if (text.startsWith('#')) {
      section = text.replace(/^#\s*/, '')
      return
    }
    const separator = text.indexOf(':')
    if (separator <= 0) return
    const field = text.slice(0, separator)
    entries.push({
      index,
      key: section ? `${section}.${field}` : field,
      value: text.slice(separator + 1).trim(),
      type: 'info',
      rowIndex: 0
    })
  })
  return entries
}

function pairEntries(pairs, name) {
  const entries = []
  for (let index = 0; index + 1 < pairs.length; index += 2) {
    entries.push({
      index: entries.length,
      key: String(pairs[index] ?? `[${index}]`),
      value: pairs[index + 1],
      type: name === 'ZRANGE' || name === 'ZSCAN' ? '成员' : '字段',
      rowIndex: 0
    })
  }
  return entries
}

export function parseRedisCommand(sql) {
  if (typeof sql !== 'string' || !sql.trim().startsWith('[')) return null
  try {
    const parts = JSON.parse(sql)
    if (!Array.isArray(parts) || !parts.length) return null
    return {
      name: String(parts[0]).toUpperCase(),
      args: parts.slice(1).map(String),
      raw: parts.map(String)
    }
  } catch {
    return null
  }
}

export function parseRedisResult(result, rows) {
  const command = parseRedisCommand(result?.sql)
  const name = command?.name || ''
  const raw = rows?.[0]?.[0]
  const value = parseLooseJson(raw)
  let entries = []
  let cursor = null
  let shape = 'scalar'

  if (name === 'INFO') {
    entries = parseInfo(typeof raw === 'string' ? raw : displayScalar(raw))
    shape = entries.length ? 'entries' : 'scalar'
  } else if (Array.isArray(value)) {
    const scanLike = /^(HSCAN|SSCAN|ZSCAN|SCAN)$/.test(name)
    if (scanLike && value.length === 2 && Array.isArray(value[1])) {
      cursor = String(value[0])
      const inner = value[1]
      entries = name === 'SCAN'
        ? inner.map((item, index) => ({ index, key: String(item), value: item, type: '键', rowIndex: 0 }))
        : name === 'SSCAN'
          ? inner.map((item, index) => ({ index, key: String(item), value: item, type: '成员', rowIndex: 0 }))
          : pairEntries(inner, name)
    } else if (name === 'HGETALL' && value.length % 2 === 0) {
      entries = pairEntries(value, name)
    } else if (name === 'ZRANGE' && command.args.some(arg => /^WITHSCORES$/i.test(arg)) && value.length % 2 === 0) {
      entries = pairEntries(value, name)
    } else if (name === 'XRANGE' || name === 'XREVRANGE') {
      entries = value.map((item, index) => {
        const id = Array.isArray(item) ? String(item[0] ?? index) : String(index)
        const fields = Array.isArray(item?.[1]) ? pairEntries(item[1], 'HGETALL').map(entry => [entry.key, entry.value]) : item
        return { index, key: id, value: fields, type: '条目', rowIndex: 0 }
      })
    } else {
      entries = value.map((item, index) => ({
        index,
        key: name === 'MGET' ? command.args[index] || `[${index}]` : `[${index}]`,
        value: item,
        type: name === 'MGET' ? '值' : '项',
        rowIndex: 0
      }))
    }
    shape = entries.length ? 'entries' : 'empty'
  } else if (isRecord(value)) {
    entries = Object.entries(value).map(([key, item], index) => ({
      index,
      key,
      value: item,
      type: '字段',
      rowIndex: 0
    }))
    shape = entries.length ? 'entries' : 'empty'
  } else if (value === null || value === undefined) {
    shape = rows?.[0]?.length ? 'scalar' : 'empty'
  }

  return {
    command,
    commandLabel: command?.raw.join(' ') || result?.sql || 'Redis',
    key: commandKey(command),
    type: commandType(name, value),
    raw,
    value,
    entries,
    cursor,
    shape
  }
}
