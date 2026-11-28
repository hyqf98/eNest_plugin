import assert from 'node:assert/strict'
import { BSON } from 'mongodb'
import { loopback } from './loopback.mjs'

export async function createMongoFixture() {
  const config = { database: 'fixture' }
  let sequence = 1
  const fixture = await loopback((socket, data) => {
    if (data.length < 16 || data.length < data.readInt32LE()) return 0
    const size = data.readInt32LE(), requestId = data.readInt32LE(4), operation = data.readInt32LE(12)
    const legacy = operation === 2004
    assert.ok(legacy || operation === 2013)
    const start = legacy ? data.indexOf(0, 20) + 9 : 21
    const document = BSON.deserialize(data.subarray(start, start + data.readInt32LE(start)))
    const command = Object.keys(document)[0].toLowerCase()
    let reply
    if (command === 'ismaster' || command === 'hello') reply = { ok: 1, ismaster: true, isWritablePrimary: true, minWireVersion: 0, maxWireVersion: 17, helloOk: true, logicalSessionTimeoutMinutes: 30 }
    else if (command === 'ping' || command === 'endsessions') reply = { ok: 1 }
    else if (command === 'find') {
      assert.equal(document.find, 'contacts')
      assert.deepEqual(document.filter, { name: 'Ada' })
      reply = { ok: 1, cursor: { id: BSON.Long.ZERO, ns: 'fixture.contacts', firstBatch: [{ name: 'Ada', score: BSON.Long.fromString('9007199254740993') }] } }
    } else throw new Error(`Unsupported MongoDB fixture command ${command}`)
    const body = BSON.serialize(reply), header = Buffer.alloc(legacy ? 36 : 21)
    header.writeInt32LE(header.length + body.length); header.writeInt32LE(sequence++, 4); header.writeInt32LE(requestId, 8); header.writeInt32LE(legacy ? 1 : 2013, 12)
    if (legacy) header.writeInt32LE(1, 32)
    socket.write(Buffer.concat([header, body]))
    return size
  })
  return { ...fixture, config }
}
