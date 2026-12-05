import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'

async function fixture() {
  const adapters = {
    mqtt: 'export default {};',
    amqplib: 'export async function connect(){throw new Error("network disabled in fixture")}',
    httpRequest: `export const calls=[]; export let answer={}; export const respond=value=>{answer=value}; export async function mwHttpJson(url,options){calls.push({url,options});return typeof answer==='function'?answer(url,options):answer};export const mwHttp=mwHttpJson;`
  }
  const result = await build({stdin:{resolveDir:fileURLToPath(new URL('../../../../', import.meta.url)),contents:"export {default as mqttDriver} from './extensions/middleware/mqtt/backend/index';export {default as rocketmqDriver} from './extensions/middleware/rocketmq/backend/index';export {default as rabbitmqDriver} from './extensions/middleware/rabbitmq/backend/index';export {default as activemqDriver} from './extensions/middleware/activemq/backend/index';export {calls,respond} from './packages/middleware-driver/httpRequest';"},tsconfig:fileURLToPath(new URL('../../backend/tsconfig.json', import.meta.url)),bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'offline-services',setup(b){b.onResolve({filter:/\/middleware-driver\/httpRequest$/},()=>({path:'httpRequest',namespace:'stub'}));b.onResolve({filter:/.*/},({path})=>path in adapters?{path,namespace:'stub'}:undefined);b.onLoad({filter:/.*/,namespace:'stub'},({path})=>({contents:adapters[path]}))}}]})
  return import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text + `\n// ${Math.random()}`).toString('base64'))
}

test('EMQX queries carry the detected management endpoint and credentials', async () => {
  const c=await fixture()
  const h={runtime:{mgmt:{version:'v5',base:'https://broker.test:18083',username:'test-key',password:'test-secret'}}}
  c.respond({data:[{topic:'events',clientid:'test'}]})
  const topics=await c.mqttDriver.topicsList(h,{})
  assert.equal(topics[0].name,'events')
  assert.equal(c.calls[0].url,'https://broker.test:18083/api/v5/subscriptions?limit=200')
  assert.equal(c.calls[0].options.basicAuth.username,'test-key')
  assert.equal(c.calls[0].options.basicAuth.password,'test-secret')
  h.runtime.mgmt.version='v4'
  c.respond({code:0,data:[]})
  await c.mqttDriver.clientsList(h,{})
  assert.equal(c.calls.at(-1).url,'https://broker.test:18083/api/v4/connections')
})

test('RocketMQ key and message-id query inputs match the plugin form contract', async () => {
  const c=await fixture(),h={config:{},runtime:{base:'https://dashboard.test'}}
  c.respond({status:0,data:{msgList:[{msgId:'one',topic:'events',body:'test'}]}})
  const keyed=await c.rocketmqDriver.messagesQuery(h,{topic:'events',from:'key',key:'order/1'})
  assert.equal(keyed[0].messageId,'one')
  assert.match(c.calls[0].url,/key=order%2F1$/)
  c.respond({status:0,data:{messageView:{msgId:'two',topic:'events',body:'message'}}})
  const byId=await c.rocketmqDriver.messagesQuery(h,{topic:'events',from:'id',messageId:'two'})
  assert.equal(byId[0].messageId,'two')
  const target = new URL(c.calls.at(-1).url)
  assert.equal(target.pathname, '/message/viewMessage.query')
  assert.deepEqual(Object.fromEntries(target.searchParams), { topic: 'events', msgId: 'two' })
  await assert.rejects(c.rocketmqDriver.messagesQuery(h,{topic:'events',from:'id'}),/messageId/)
})

test('RocketMQ Dashboard 2.0 uses nested cluster metadata, string topics and its published message format', async () => {
  const { rocketmqDriver, calls, respond } = await fixture()
  const handle = { config: {}, runtime: { base: 'https://dashboard.test' } }
  const clusterInfo = { clusterAddrTable: { orders: ['broker'] }, brokerAddrTable: { broker: { cluster: 'orders', brokerAddrs: { 0: 'broker:10911' } } } }
  respond(url => ({ status: 0, data: url.includes('/cluster/') ? { clusterInfo } : { topicList: ['%SYS%internal', 'payments'] } }))
  const overview = await rocketmqDriver.overview(handle)
  assert.equal(overview.brokers[0].host, 'broker:10911')
  assert.equal(overview.clusterName, 'orders')
  await rocketmqDriver.topicCreate(handle, { name: 'payments' })
  assert.deepEqual(JSON.parse(calls.at(-1).options.body).clusterNameList, ['orders'])
  assert.deepEqual((await rocketmqDriver.topicsList(handle, { search: 'pay' })).map(item => item.name), ['payments'])
  await rocketmqDriver.messageSend(handle, { topic: 'payments', payload: '已投递' })
  assert.equal(JSON.parse(calls.at(-1).options.body).messageBody, '已投递')
  const message = { msgId: 'one', topic: 'payments', messageBody: '已投递' }
  respond({ status: 0, data: { page: { content: [message] } } })
  assert.equal((await rocketmqDriver.messagesQuery(handle, { topic: 'payments', from: 'earliest' }))[0].payload, '已投递')
  assert.equal(JSON.parse(calls.at(-1).options.body).taskId, '')
  respond({ status: 0, data: [message] })
  assert.equal((await rocketmqDriver.messagesQuery(handle, { topic: 'payments', from: 'key', key: 'order' }))[0].messageId, 'one')
})

test('ActiveMQ rejects Jolokia errors inside HTTP 200 in both connection paths', async () => {
  const { activemqDriver, calls, respond } = await fixture()
  const config = { jolokiaUrl: 'https://broker.test/api/jolokia' }
  respond({ status: 200, body: JSON.stringify({ status: 403, error: 'Origin null is not allowed' }) })
  const probe = await activemqDriver.test(config)
  assert.equal(probe.ok, false)
  assert.match(probe.message, /403.*Origin null/)
  await assert.rejects(activemqDriver.open(config, undefined, { signal: new AbortController().signal }), /403.*Origin null/)
  assert.equal(calls.length, 2)
})

test('ActiveMQ probes an actual broker and discovers a non-default broker only after a miss', async () => {
  const { activemqDriver, calls, respond } = await fixture()
  const config = { jolokiaUrl: 'https://broker.test/api/jolokia' }
  const mbean = 'org.apache.activemq:type=Broker,brokerName=orders'
  respond(url => ({ status: 200, body: JSON.stringify(url.includes('/search/') ? { status: 200, value: [mbean] } : decodeURIComponent(url).includes('brokerName=orders/') ? { status: 200, value: 'orders' } : { status: 404, error: 'Instance not found' }) }))
  assert.equal((await activemqDriver.test({ ...config, brokerName: 'orders' })).ok, true)
  assert.equal(calls.length, 1)
  const session = await activemqDriver.open(config, undefined, { signal: new AbortController().signal })
  assert.equal(session.runtime.brokerMBean, mbean)
  assert.match(decodeURIComponent(calls[2].url), /\/search\/org.apache.activemq:type=Broker,brokerName=\*$/)
})

test('middleware HTTP drivers verify certificates unless a connection explicitly opts out', async () => {
  const c = await fixture()
  c.respond({ status: 200 })
  for (const [driver, endpoint] of [
    [c.rabbitmqDriver, { managementUrl: 'https://fixture.invalid' }],
    [c.rocketmqDriver, { dashboardUrl: 'https://fixture.invalid' }]
  ]) {
    for (const tlsRejectUnauthorized of [undefined, true, false]) {
      await driver.test({ ...endpoint, tlsRejectUnauthorized }, 'synthetic')
      assert.equal(c.calls.at(-1).options.insecureTls, tlsRejectUnauthorized === false)
    }
  }
  for (const insecureTls of [undefined, false, true]) {
    c.respond({ data: [] })
    await c.mqttDriver.clientsList({ runtime: { mgmt: { version: 'v5', base: 'https://fixture.invalid', username: 'fixture', password: 'synthetic', insecureTls } } }, {})
    assert.equal(c.calls.at(-1).options.insecureTls, insecureTls === true)
  }
})
