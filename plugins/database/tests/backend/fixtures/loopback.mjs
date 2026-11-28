import { createServer } from 'node:net'
import { once } from 'node:events'

export async function loopback(handle) {
  const sockets = new Set()
  const errors = []
  const server = createServer(socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    socket.on('error', error => { if (error.code !== 'ECONNRESET') errors.push(error) })
    let pending = Buffer.alloc(0)
    socket.on('data', bytes => {
      pending = Buffer.concat([pending, bytes])
      try {
        for (let consumed; pending.length && (consumed = handle(socket, pending));) pending = pending.subarray(consumed)
      } catch (error) {
        errors.push(error)
        socket.destroy()
      }
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { port: server.address().port, sockets, errors, close: async () => {
    for (const socket of sockets) socket.destroy()
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  } }
}
