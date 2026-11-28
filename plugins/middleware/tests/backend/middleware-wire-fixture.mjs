import { createServer as httpServer } from 'node:http'
import { createServer as tcpServer } from 'node:net'
import { createRequire } from 'node:module'

const root = new URL('../../../../extensions/middleware/', import.meta.url)
const requireMqtt = createRequire(createRequire(new URL('mqtt/package.json', root)).resolve('mqtt'))
const mqtt = requireMqtt('mqtt-packet')
const { WebSocketServer } = createRequire(new URL('pulsar/package.json', root))('ws')
const loopback = '127.0.0.1'
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

export async function waitFor(predicate) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return
    await delay(10)
  }
  throw new Error('Loopback protocol fixture did not observe the expected operation')
}

async function listen(servers, server, sockets) {
  servers.add(server)
  server.on('connection', socket => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); socket.on('error', () => {}) })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, loopback, resolve) })
  return server.address().port
}

const int16 = value => { const output = Buffer.alloc(2); output.writeInt16BE(value); return output }
const int32 = value => { const output = Buffer.alloc(4); output.writeInt32BE(value); return output }
const kafkaText = value => value === null ? int16(-1) : Buffer.concat([int16(Buffer.byteLength(value)), Buffer.from(value)])
const apiVersion = (id, highest) => Buffer.concat([int16(id), int16(0), int16(highest)])

export async function startWireFixtures(t) {
  const servers = new Set(), sockets = new Set(), counters = { kafka: [], mqtt: [], http: [], pulsar: [], acknowledgments: [] }
  t.after(async () => {
    for (const socket of sockets) socket.destroy()
    await Promise.all([...servers].map(server => new Promise(resolve => server.close(resolve))))
  })
  const kafkaPort = await listen(servers, tcpServer(socket => {
    let buffer = Buffer.alloc(0)
    socket.on('data', data => {
      buffer = Buffer.concat([buffer, data])
      while (buffer.length >= 4) {
        const size = buffer.readInt32BE(0)
        if (size < 8 || size > 1024 * 1024) { socket.destroy(); return }
        if (buffer.length < 4 + size) return
        const request = buffer.subarray(4, 4 + size), id = request.readInt16BE(0), version = request.readInt16BE(2)
        buffer = buffer.subarray(4 + size)
        counters.kafka.push({ id, version })
        const response = id === 18 ? [int16(0), int32(2), apiVersion(18, 2), apiVersion(3, 2), ...(version > 0 ? [int32(0)] : [])]
          : id === 3 && version === 2 ? [int32(1), int32(12), kafkaText(loopback), int32(kafkaPort), kafkaText(null), kafkaText('fixture-kafka'), int32(12), int32(0)] : null
        if (!response) { socket.destroy(); return }
        const payload = Buffer.concat([request.subarray(4, 8), ...response])
        socket.write(Buffer.concat([int32(payload.length), payload]))
      }
    })
  }), sockets)

  const clients = new Set()
  const mqttPort = await listen(servers, tcpServer(socket => {
    const parser = mqtt.parser(), topics = new Set()
    const send = packet => socket.write(mqtt.generate(packet))
    clients.add({ socket, topics, send })
    socket.once('close', () => { for (const client of clients) if (client.socket === socket) clients.delete(client) })
    parser.on('error', () => socket.destroy())
    parser.on('packet', packet => {
      counters.mqtt.push(packet.cmd)
      if (packet.cmd === 'connect') send({ cmd: 'connack', returnCode: 0, sessionPresent: false })
      else if (packet.cmd === 'subscribe') {
        for (const subscription of packet.subscriptions) topics.add(subscription.topic)
        send({ cmd: 'suback', messageId: packet.messageId, granted: packet.subscriptions.map(() => 0) })
      } else if (packet.cmd === 'unsubscribe') {
        for (const topic of packet.unsubscriptions) topics.delete(topic)
        send({ cmd: 'unsuback', messageId: packet.messageId })
      } else if (packet.cmd === 'pingreq') send({ cmd: 'pingresp' })
      else if (packet.cmd === 'disconnect') socket.end()
    })
    socket.on('data', data => parser.parse(data))
  }), sockets)

  const http = httpServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url, `http://${loopback}`).pathname)
    counters.http.push({ path, auth: request.headers.authorization })
    let value
    if (path === '/api/overview') value = { node: 'fixture-rabbitmq', rabbitmq_version: 'fixture-4' }
    else if (path.startsWith('/api/exchanges/')) value = [{ type: 'x-delayed-message' }]
    else if (path === '/api/nodes') value = [{ name: 'fixture-rabbitmq', running: true }]
    else if (path === '/login/check.query') value = { status: 0, data: { loginRequired: false } }
    else if (path === '/cluster/list.query') value = { status: 0, data: { clusterAddrTable: { 'fixture-rocketmq': ['loopback'] }, brokerAddrTable: { loopback: { cluster: 'fixture-rocketmq', brokerAddrs: { 0: `${loopback}:10911` } } } } }
    else if (path === '/topic/list.query') value = { status: 0, data: { topicList: [] } }
    else if (path.startsWith('/read/org.apache.activemq:')) value = { status: 200, value: /\/(?:BrokerId|BrokerName)$/.test(path) ? 'fixture-activemq' : path.endsWith('/Version') ? 'fixture-6' : 1 }
    else if (path === '/admin/v2/brokers/health') { response.writeHead(200, { 'content-type': 'text/plain' }).end('ok'); return }
    else if (path === '/admin/v2/brokers/internal-configuration') value = { version: 'fixture-4', zookeeperServers: 'fixture-pulsar' }
    else if (path === '/admin/v2/brokers') value = [{ brokerId: 'fixture-pulsar', brokerUrl: loopback }]
    else if (path === '/admin/v2/tenants') value = []
    else { response.writeHead(404).end(); return }
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value))
  })
  const webSockets = new WebSocketServer({ server: http, maxPayload: 65536 })
  webSockets.on('connection', (socket, request) => {
    counters.pulsar.push({ url: request.url, auth: request.headers.authorization })
    if (!request.url.startsWith('/ws/v2/reader/')) { socket.close(1008); return }
    socket.on('message', data => counters.acknowledgments.push(JSON.parse(data)))
    socket.send(JSON.stringify({ messageId: 'fixture-id', payload: Buffer.from('fixture-pulsar-message').toString('base64') }))
  })
  const httpPort = await listen(servers, http, sockets)
  return {
    kafkaAddress: `${loopback}:${kafkaPort}`, mqttUrl: `mqtt://${loopback}:${mqttPort}`, httpUrl: `http://${loopback}:${httpPort}`, counters,
    mqttClients: () => clients.size,
    pulsarClients: () => webSockets.clients.size,
    sendMqtt(topic, payload) {
      for (const client of clients) if (client.topics.has(topic)) client.send({ cmd: 'publish', topic, payload, qos: 0 })
    }
  }
}
