import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocketServer } from 'ws'

const resultId = 17

function integerBlock(value) {
  const block = Buffer.alloc(42)
  block.writeInt32LE(1, 0)
  block.writeInt32LE(block.length, 4)
  block.writeInt32LE(1, 8)
  block.writeInt32LE(1, 12)
  block.writeUInt8(4, 28)
  block.writeInt32LE(4, 29)
  block.writeInt32LE(4, 33)
  block.writeInt32LE(value, 38)
  return block
}

function fetchReply(requestId, block) {
  const header = Buffer.alloc(block ? 55 : 51)
  header.writeBigUInt64LE(7n, 8)
  header.writeUInt16LE(1, 16)
  header.writeBigUInt64LE(requestId, 26)
  header.writeBigUInt64LE(BigInt(resultId), 42)
  if (!block) { header.writeUInt8(1, 50); return header }
  header.writeUInt32LE(block.length, 51)
  return Buffer.concat([header, block])
}

export async function createTdengineFixture() {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  const errors = [], events = []
  const config = { username: 'fixture', database: 'fixture' }
  server.on('connection', socket => {
    let fetched = false
    socket.on('error', error => errors.push(error))
    socket.on('message', (data, binary) => {
      const reply = (action, reqId, extra = {}) => socket.send(JSON.stringify({ action, req_id: reqId, code: 0, message: '', timing: 0, ...extra }))
      try {
        if (!binary) {
          const { action, args } = JSON.parse(data.toString())
          events.push(action)
          if (action === 'conn') { assert.equal(args.db, config.database); reply(action, args.req_id) }
          else if (action === 'version') reply(action, args.req_id, { version: '3.3.6.0' })
          else if (action === 'options_connection') reply(action, args.req_id)
          else if (action === 'free_result') assert.equal(args.id, resultId)
          else throw new Error(`Unsupported TDengine fixture message ${action}`)
          return
        }
        const requestId = data.readBigUInt64LE(0), opcode = data.readBigUInt64LE(16)
        if (opcode === 6n) {
          const sql = data.toString('utf8', 30)
          events.push(sql)
          if (sql === 'use fixture') reply('binary_query', Number(requestId), { is_update: true, affected_rows: 0 })
          else {
            assert.equal(sql, 'SELECT 42 AS answer')
            reply('binary_query', Number(requestId), { id: resultId, is_update: false, fields_count: 1, fields_names: ['answer'], fields_types: [4], fields_lengths: [4], precision: 0 })
          }
        } else if (opcode === 7n) {
          assert.equal(data.readBigUInt64LE(8), BigInt(resultId))
          events.push(fetched ? 'fetch.end' : 'fetch.row')
          socket.send(fetchReply(requestId, fetched ? undefined : integerBlock(42)))
          fetched = true
        } else throw new Error(`Unsupported TDengine fixture opcode ${opcode}`)
      } catch (error) { errors.push(error); socket.close() }
    })
  })
  await once(server, 'listening')
  return { port: server.address().port, config, sockets: server.clients, errors, events, close: async () => {
    for (const socket of server.clients) socket.terminate()
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  } }
}
