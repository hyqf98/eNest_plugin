import assert from 'node:assert/strict'
import { loopback } from './loopback.mjs'

const crlf = Buffer.from('\r\n')
const status = value => `+${value}\r\n`
const pack = value => {
  if (Array.isArray(value)) return `*${value.length}\r\n${value.map(pack).join('')}`
  if (typeof value === 'number') return `:${value}\r\n`
  if (value == null) return '_\r\n'
  if (typeof value === 'object') {
    const entries = Object.entries(value)
    return `%${entries.length}\r\n${entries.flat().map(pack).join('')}`
  }
  return `$${Buffer.byteLength(value)}\r\n${value}\r\n`
}

function parse(data) {
  const end = data.indexOf(crlf)
  if (end === -1) return null
  assert.equal(data[0], 42)
  const count = Number(data.toString('ascii', 1, end)), args = []
  let cursor = end + 2
  while (args.length < count) {
    const lengthEnd = data.indexOf(crlf, cursor)
    if (lengthEnd === -1) return null
    assert.equal(data[cursor], 36)
    const length = Number(data.toString('ascii', cursor + 1, lengthEnd)), start = lengthEnd + 2
    cursor = start + length + 2
    if (data.length < cursor) return null
    args.push(data.toString('utf8', start, cursor - 2))
  }
  return { args, cursor }
}

export async function createRedisFixture() {
  const stream = 'fixture:events', channel = 'fixture:news'
  const entries = [['1-0', ['data', 'initial']]], groups = new Map(), subscribers = new Map(), commands = []
  let nextId = 2
  const handle = (socket, data) => {
    const packet = parse(data)
    if (!packet) return 0
    const [name, ...args] = packet.args
    const command = name.toUpperCase(), [first, second, third, fourth] = args
    commands.push([command, ...args])
    switch (command) {
      case 'HELLO': assert.equal(first, '3'); socket.write(pack({ server: 'redis', version: '7.4.0', proto: 3, mode: 'standalone', role: 'master', modules: [] })); break
      case 'AUTH': case 'CLIENT': case 'SELECT': socket.write(status('OK')); break
      case 'PING': socket.write(status('PONG')); break
      case 'GET': socket.write(pack(first === 'fixture:value' ? 'enest' : null)); break
      case 'SCAN': socket.write(pack(['0', args.includes('TYPE') ? [stream] : [stream, 'fixture:value']])); break
      case 'XREVRANGE': socket.write(pack(first === stream ? entries.slice().reverse().slice(0, Number(args.at(-1))) : [])); break
      case 'XREAD': {
        const position = args.indexOf('STREAMS'), requested = args[position + 1], cursor = args[position + 2]
        const newer = requested === stream && cursor !== '$' ? entries.filter(([id]) => Number.parseInt(id) > Number.parseInt(cursor)) : []
        socket.write(pack(newer.length ? { [stream]: newer } : null)); break
      }
      case 'XADD': {
        assert.equal(first, stream); assert.equal(second, '*')
        const id = `${nextId++}-0`
        entries.push([id, args.slice(2)]); socket.write(pack(id)); break
      }
      case 'XGROUP': {
        assert.equal(second, stream)
        switch (first.toUpperCase()) {
          case 'CREATE': case 'SETID': groups.set(third, fourth); socket.write(status('OK')); break
          case 'DESTROY': socket.write(pack(Number(groups.delete(third)))); break
          default: throw new Error(`Unsupported fixture XGROUP ${first}`)
        }
        break
      }
      case 'XINFO': {
        assert.equal(second, stream)
        if (first.toUpperCase() === 'GROUPS') socket.write(pack([...groups].map(([group, cursor]) => ({ name: group, consumers: 0, pending: 0, 'last-delivered-id': cursor, 'entries-read': null, lag: 0 }))))
        else if (first.toUpperCase() === 'CONSUMERS') socket.write(pack([]))
        else throw new Error(`Unsupported fixture XINFO ${first}`)
        break
      }
      case 'PUBSUB': {
        assert.equal(first.toUpperCase(), 'CHANNELS')
        socket.write(pack([...new Set(subscribers.values())].filter(name => name.startsWith(second.slice(0, -1))))); break
      }
      case 'SUBSCRIBE': {
        subscribers.set(socket, first)
        socket.once('close', () => subscribers.delete(socket))
        socket.write('>' + pack(['subscribe', first, 1]).slice(1)); break
      }
      case 'PUBLISH': {
        const recipients = [...subscribers].filter(([, name]) => name === first)
        for (const [recipient] of recipients) recipient.write('>' + pack(['message', first, second]).slice(1))
        socket.write(pack(recipients.length)); break
      }
      default: throw new Error(`Unsupported fixture Redis command ${command}`)
    }
    return packet.cursor
  }
  return { ...await loopback(handle), stream, channel, commands }
}
