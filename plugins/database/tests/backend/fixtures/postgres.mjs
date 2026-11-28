import assert from 'node:assert/strict'
import { loopback } from './loopback.mjs'

const i16 = value => { const bytes = Buffer.alloc(2); bytes.writeInt16BE(value); return bytes }
const i32 = value => { const bytes = Buffer.alloc(4); bytes.writeInt32BE(value); return bytes }
const string = value => Buffer.from(`${value}\0`)
const packet = (type, ...parts) => Buffer.concat([Buffer.from(type), i32(4 + parts.reduce((size, part) => size + part.length, 0)), ...parts])
const description = name => packet('T', i16(1), string(name), i32(0), i16(0), i32(23), i16(4), i32(-1), i16(0))
const row = value => packet('D', i16(1), i32(Buffer.byteLength(value)), Buffer.from(value))
const ready = packet('Z', Buffer.from('I'))

export async function createPostgresFixture() {
  const startup = new WeakSet(), sql = new WeakMap()
  let rejectLogin = false
  const config = { username: 'fixture', database: 'fixture' }
  const fixture = await loopback((socket, data) => {
    if (!startup.has(socket)) {
      if (data.length < 4 || data.length < data.readInt32BE()) return 0
      assert.equal(data.readInt32BE(4), 196608)
      startup.add(socket)
      if (rejectLogin) {
        rejectLogin = false
        socket.end(packet('E', string('SFATAL'), string('C28P01'), string('Mfixture login rejected'), Buffer.from([0])))
        return data.readInt32BE()
      }
      socket.write(Buffer.concat([packet('R', i32(0)), packet('S', string('server_version'), string('16.0')), packet('K', i32(123), i32(456)), ready]))
      return data.readInt32BE()
    }
    if (data.length < 5 || data.length < data.readInt32BE(1) + 1) return 0
    const size = data.readInt32BE(1) + 1, body = data.subarray(5, size), command = String.fromCharCode(data[0])
    switch (command) {
      case 'Q':
        assert.equal(body.toString(), 'SELECT pg_backend_pid() AS pid\0')
        socket.write(Buffer.concat([description('pid'), row('123'), packet('C', string('SELECT 1')), ready])); break
      case 'P':
        sql.set(socket, body.toString('utf8', body.indexOf(0) + 1, body.indexOf(0, body.indexOf(0) + 1)))
        socket.write(packet('1')); break
      case 'B': socket.write(packet('2')); break
      case 'D': socket.write(description('answer')); break
      case 'E':
        assert.equal(sql.get(socket), 'SELECT 42 AS answer')
        socket.write(Buffer.concat([row('42'), packet('C', string('SELECT 1'))])); break
      case 'C': socket.write(packet('3')); break
      case 'S': socket.write(ready); break
      case 'H': break
      case 'X': socket.end(); break
      default: throw new Error(`Unsupported PostgreSQL frontend message ${command}`)
    }
    return size
  })
  return { ...fixture, config, rejectNextLogin() { rejectLogin = true } }
}
