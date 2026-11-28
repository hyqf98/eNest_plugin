import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { startWireFixtures } from './backend/middleware-wire-fixture.mjs'

const pluginRoot = fileURLToPath(new URL('../../../', import.meta.url))
const id = 'com.github.eNest.middleware'

async function until(label, read, accept = Boolean, timeout = 15000) {
  let result, error
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try { result = await read(); if (accept(result)) return result; error = undefined } catch (reason) { error = reason }
    await delay(80)
  }
  throw new Error(`${label}: ${error?.message || JSON.stringify(result)}`)
}

test('packaged middleware: imported Kafka opens live Broker topology in a native sandboxed iframe', { skip: process.env.ENEST_MW_NATIVE !== '1', timeout: 90000 }, async context => {
  const fixture = await startWireFixtures(context)
  const host = resolve(process.env.ENEST_HOST_ROOT || join(pluginRoot, '..')), requireHost = createRequire(join(host, 'package.json'))
  const root = await mkdtemp(join(tmpdir(), 'enest-mw-native-')), data = join(root, 'data')
  const version = JSON.parse(await readFile(new URL('../plugin.json', import.meta.url), 'utf8')).version
  const kafkaVersion = JSON.parse(await readFile(join(pluginRoot, 'extensions/middleware/kafka/extension.json'), 'utf8')).version
  const shellArchive = process.env.ENEST_MW_PACKAGE || join(pluginRoot, 'dist/workbenches', `middleware@${version}.enestplugin`)
  const kafkaArchive = join(process.env.ENEST_MW_EXTENSION_ZIPS || join(pluginRoot, 'dist/extensions'), `middleware-kafka-${kafkaVersion}.zip`)
  const destination = join(data, 'plugins', id, version)
  const { _electron } = requireHost('playwright-core'), Archive = requireHost('adm-zip')
  let app
  context.after(async () => { try { await app?.close() } finally { await rm(root, { recursive: true, force: true }) } })
  await mkdir(destination, { recursive: true })
  new Archive(shellArchive).extractAllTo(destination)
  const proxy = new URL(fixture.httpUrl)
  await writeFile(join(data, 'settings.json'), JSON.stringify({ general: { closeBehavior: 'quit', quickLauncher: { enabled: false }, proxy: { type: 'http', host: proxy.hostname, port: Number(proxy.port) } } }))
  const env = { ...process.env, ENEST_TEST_USER_DATA: join(root, 'profile'), ENEST_TEST_DATA_ROOT: data }
  for (const key of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_RENDERER_URL', 'ENEST_REMOTE_DEBUG']) delete env[key]
  app = await _electron.launch({ executablePath: requireHost('electron'), args: [host], env, timeout: 25000 })
  await app.evaluate(({ dialog }, { id, kafkaArchive }) => {
    let picked = false
    globalThis.middlewareTestPrompts = []
    dialog.showOpenDialog = async () => {
      if (picked) return { canceled: true, filePaths: [] }
      picked = true
      return { canceled: false, filePaths: [kafkaArchive] }
    }
    dialog.showMessageBox = async (...args) => {
      const input = args.at(-1)
      globalThis.middlewareTestPrompts.push({ title: input.title, detail: input.detail })
      const button = input.title === 'eNest 插件授权' ? '本次运行允许' : input.detail?.startsWith(`插件：${id}\n`) ? '确认操作' : ''
      const response = input.buttons?.indexOf(button) ?? -1
      return { response: response >= 0 ? response : input.cancelId ?? 0, checkboxChecked: false }
    }
  }, { id, kafkaArchive: resolve(kafkaArchive) })
  const evaluate = (code, target = 'plugin') => app.evaluate(({ webContents }, { code, target, id }) => {
    const contents = webContents.getAllWebContents().find(item => target === 'shell' ? item.getURL().includes('/out/renderer/index.html') : item.getURL().startsWith(`enest://plugin/${id}/`))
    const frame = target === 'frame' ? contents?.mainFrame.frames.find(item => item.url.startsWith('http://127.0.0.1:')) : contents?.mainFrame
    return frame?.executeJavaScript(code, true)
  }, { code, target, id })
  const click = (selector, label = '') => until(label || selector, () => evaluate(`(()=>{const control=[...document.querySelectorAll(${JSON.stringify(selector)})].find(item=>item.getClientRects().length&&!item.disabled&&(!${JSON.stringify(label)}||item.textContent.trim()===${JSON.stringify(label)}));if(!control)return false;control.click();return true})()`))
  const call = (method, input) => evaluate(`enest.backend.call(${JSON.stringify(method)},[${JSON.stringify(input)}])`)
  await until('shell ready', () => evaluate(`Boolean(window.enestShell?.openPlugin && document.querySelector('.app-boot.ready'))`, 'shell'))
  await evaluate(`enestShell.openPlugin(${JSON.stringify(id)}, { code: 'main' })`, 'shell')
  await evaluate(`enestShell.activatePlugin(${JSON.stringify(id)})`, 'shell')
  await click('#workspace-empty button', '打开驱动市场')
  await click('dialog[open] button', '导入 ZIP')
  await until('installed Kafka', async () => (await call('extensions.state', {})).installed.some(extension => extension.id === 'kafka' && extension.trusted && extension.enabled))
  assert.ok((await app.evaluate(() => globalThis.middlewareTestPrompts)).some(item => /SHA-256：\p{ASCII_Hex_Digit}{64}/u.test(item.detail) && item.detail.includes('kafka')))
  await click('dialog[open] [data-dialog-close]')
  await click('#workspace-empty button', '新建连接')
  await until('Kafka fields', () => evaluate(`Boolean(document.querySelector('[data-fk="bootstrapServers"]'))`))
  await evaluate(`document.querySelector('[data-fk="name"]').value='Kafka wire fixture';document.querySelector('[data-fk="bootstrapServers"]').value=${JSON.stringify(fixture.kafkaAddress)}`)
  await click('[data-fk="tls"][aria-checked="true"]')
  await click('[data-fk="readOnly"][aria-checked="false"]')
  await click('[data-act="test"]')
  await until('Kafka test connection', () => evaluate(`document.querySelector('[data-el="testTip"]')?.innerText`), text => /连接成功/.test(text))
  await click('[data-act="save"]')
  await click('button', 'Broker 拓扑')
  await until('broker rows', () => evaluate('document.querySelector("tbody")?.innerText', 'frame'), text => text?.includes(fixture.kafkaAddress) && text.includes('Controller'))
  assert.equal(await evaluate('typeof window.enest', 'frame'), 'undefined')
  assert.equal(await evaluate('document.querySelector("iframe.dm-view").sandbox.value'), 'allow-scripts')
  assert.match(await evaluate('document.querySelector("#cluster").innerText', 'frame'), /fixture-kafka/)
  const count = () => fixture.counters.kafka.filter(entry => entry.id === 3).length
  const previous = count()
  assert.equal(await evaluate(`(()=>{const refresh=document.querySelector('#refresh');refresh.click();return refresh.disabled})()`, 'frame'), true)
  await until('broker refresh', async () => count() > previous && await evaluate(`!document.querySelector('#refresh')?.disabled`, 'frame'))
  const frameUrl = await evaluate('document.querySelector("iframe.dm-view").src')
  await click('dialog[open]:has(iframe.dm-view) [data-dialog-close]')
  await until('revoked asset endpoint', async () => { try { await fetch(frameUrl, { signal: AbortSignal.timeout(1000) }); return false } catch { return true } })
})
