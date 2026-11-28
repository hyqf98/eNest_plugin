import assert from 'node:assert/strict'
import { once } from 'node:events'
import mysql from 'mysql2'

export async function createMysqlFixture() {
  const server = mysql.createServer(), sockets = new Set(), errors = []
  const config = { username: 'fixture', database: 'fixture' }
  server.on('connection', connection => {
    const socket = connection.stream
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    connection.on('error', error => errors.push(error))
    const handlePacket = connection.handlePacket.bind(connection)
    connection.handlePacket = packet => {
      if (packet && connection.clientHelloReply) connection.sequenceId = 0
      return handlePacket(packet)
    }
    connection.on('quit', () => connection.end())
    connection.on('query', query => {
      try {
        assert.ok(['SELECT 1', 'SELECT 42 AS answer'].includes(query), query)
        const name = query === 'SELECT 1' ? '1' : 'answer'
        connection.writeColumns([{ catalog: 'def', schema: '', table: '', orgTable: '', name, orgName: '', columnType: mysql.Types.LONG, characterSet: 63, columnLength: 11, flags: 0, decimals: 0 }])
        connection.writeTextRow([query === 'SELECT 1' ? '1' : '42'])
        connection.writeEof()
      } catch (error) { errors.push(error); socket.destroy() }
    })
    connection.serverHandshake({ protocolVersion: 10, serverVersion: '8.0.37', connectionId: 1, statusFlags: 2, characterSet: 45, capabilityFlags: 0x0008820d })
  })
  server.listen(0, '127.0.0.1')
  await once(server._server, 'listening')
  return { port: server._server.address().port, config, sockets, errors, close: async () => {
    for (const socket of sockets) socket.destroy()
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  } }
}
