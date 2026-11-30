import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createRedisFixture } from './backend/fixtures/redis.mjs'

const pluginRoot = fileURLToPath(new URL('../../../', import.meta.url))
const id = 'com.github.eNest.database'
const versions = async driver => JSON.parse(await readFile(join(pluginRoot, 'extensions/database', driver, 'extension.json'), 'utf8')).version

async function until(label, read, accept = Boolean, timeout = 15000) {
  let result, error
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try { result = await read(); if (accept(result)) return result; error = undefined } catch (reason) { error = reason }
    await delay(80)
  }
  throw Error(`${label}: ${error?.message || JSON.stringify(result)}`)
}

test('packaged database: native file handles, driver management, settings frames and SQLite workflow', { skip: process.env.ENEST_DB_NATIVE !== '1', timeout: 180000 }, async context => {
  const host = resolve(process.env.ENEST_HOST_ROOT || join(pluginRoot, '..')), requireHost = createRequire(join(host, 'package.json'))
  const root = await mkdtemp(join(tmpdir(), 'enest-db-native-')), data = join(root, 'data')
  const version = JSON.parse(await readFile(new URL('../plugin.json', import.meta.url), 'utf8')).version
  const shellArchive = process.env.ENEST_DB_PACKAGE || join(pluginRoot, 'dist/workbenches', `database@${version}.enestplugin`)
  const destination = join(data, 'plugins', id, version)
  const profiles = { ENEST_TEST_USER_DATA: join(root, 'profile'), ENEST_TEST_DATA_ROOT: data }
  const { _electron } = requireHost('playwright-core')
  const proxy = createServer(socket => socket.destroy())
  let app
  let previousFailure
  const phase = async (name, run) => {
    if (previousFailure) return context.test(name, { skip: `Prerequisite failed: ${previousFailure}` }, () => {})
    return context.test(name, async () => { try { await run() } catch (error) { previousFailure = name; throw error } })
  }
  context.after(async () => { try { await app?.close() } finally { proxy.close(); await rm(root, { recursive: true, force: true }) } })
  await mkdir(destination, { recursive: true })
  const Archive = requireHost('adm-zip')
  const distribution = new Archive(shellArchive)
  distribution.extractAllTo(destination)
  const editorAsset = distribution.getEntries().find(entry => /^assets\/app\/monaco-[\w-]+\.js$/.test(entry.entryName))?.entryName
  assert.ok(editorAsset, 'packaged Monaco entry is missing')
  await new Promise((ready, reject) => { proxy.once('error', reject); proxy.listen(0, '127.0.0.1', ready) })
  await writeFile(join(data, 'settings.json'), JSON.stringify({ general: { closeBehavior: 'quit', quickLauncher: { enabled: false }, proxy: { type: 'http', host: '127.0.0.1', port: proxy.address().port } } }))
  const env = { ...process.env, ...profiles }; for (const key of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_RENDERER_URL', 'ENEST_REMOTE_DEBUG']) delete env[key]
  const evaluate = (code, target = 'plugin') => app.evaluate(({ webContents }, { code, target, id }) => {
    const contents = webContents.getAllWebContents().find(item => target === 'shell' ? item.getURL().includes('/out/renderer/index.html') : item.getURL().startsWith(`enest://plugin/${id}/`))
    const frame = target === 'frame' ? contents?.mainFrame.frames.find(item => item.url.startsWith('http://127.0.0.1:')) : contents?.mainFrame
    return frame?.executeJavaScript(code, true)
  }, { code, target, id })
  const call = (method, ...args) => evaluate(`window.enest.backend.call(${JSON.stringify(method)},${JSON.stringify(args)})`)
  const sendKeys = (...events) => app.evaluate(({ webContents }, { id, events }) => {
    const plugin = webContents.getAllWebContents().find(view => view.getURL().startsWith(`enest://plugin/${id}/`))
    plugin.focus(); for (const event of events) plugin.sendInputEvent(event)
  }, { id, events })
  const workbench = (action, input = {}) => call('db.workbench', { action, input })
  const click = selector => until(selector, () => evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el||el.disabled||!el.getClientRects().length)return false;el.click();return true})()`))
  const button = (label, within = 'dialog[open]:last-of-type') => until(label, () => evaluate(`(()=>{const el=[...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find(el=>el.textContent.trim()===${JSON.stringify(label)}&&!el.disabled);if(!el)return false;el.click();return true})()`), Boolean, 35000)
  const pick = async path => app.evaluate((_electron, path) => { globalThis.driverTestPicker.push(path) }, path)
  const archive = async driver => join(pluginRoot, 'dist/extensions', `database-${driver}-${await versions(driver)}.zip`)
  const closeSheet = () => click('dialog[open]:last-of-type [data-dialog-close]')
  const marketplace = async () => { await click('[data-nav="settings"]'); await click('[data-driver-market]'); await until('market', () => evaluate('!!document.querySelector(".dm-panel")')) }
  async function newConnection() {
    await click('[data-nav-more]'); await click('.ctx-menu [data-k="new"]')
    await until('connection form', () => evaluate('!!document.querySelector("dialog[open] [data-k=driver]")'))
  }
  const selectDriver = driver => evaluate(`(()=>{const field=document.querySelector('dialog[open] [data-k=driver]');field.value=${JSON.stringify(driver)};field.dispatchEvent(new Event('change',{bubbles:true}));return field.value})()`)
  async function openConnections() {
    if (await evaluate('document.querySelector(".nav-browser").hidden')) await click('[data-nav="console"]')
    const collapsed = await evaluate(`document.querySelector('#app').dataset.navCollapsed === 'true'`)
    if (collapsed) await click('#side-toggle')
  }
  async function launch() {
    app = await _electron.launch({ executablePath: requireHost('electron'), args: [host], env, timeout: 25000 })
    await app.evaluate(({ dialog }) => {
      globalThis.driverTestPicker = []; globalThis.driverTestPrompts = []
      dialog.showOpenDialog = async () => { const selected = globalThis.driverTestPicker.shift(); return { canceled: !selected, filePaths: selected ? [selected] : [] } }
      dialog.showMessageBox = async (...args) => {
        const input = args.at(-1); globalThis.driverTestPrompts.push({ title: input.title, detail: input.detail })
        const button = input.title === 'eNest 插件授权' ? '本次运行允许' : input.detail?.startsWith('插件：com.github.eNest.database\n') ? '确认操作' : ''
        const response = input.buttons?.indexOf(button) ?? -1
        return { response: response >= 0 ? response : input.cancelId ?? 0, checkboxChecked: false }
      }
    })
    await until('shell ready', () => evaluate(`Boolean(window.enestShell?.openPlugin && document.querySelector('.app-boot.ready'))`, 'shell'))
    await evaluate(`window.enestShell.openPlugin(${JSON.stringify(id)}, {code:'main'})`, 'shell')
    await evaluate(`window.enestShell.activatePlugin(${JSON.stringify(id)})`, 'shell')
    await until('database navigation', () => evaluate(`document.querySelector('[data-nav="settings"]')?.getClientRects().length`))
  }
  await launch()
  await phase('fresh offline workbench offers only its read-only bundled MySQL', async () => {
    assert.deepEqual((await workbench('drivers.list')).map(driver => driver.id), ['mysql'])
    const initial = (await call('extensions.state')).installed
    assert.deepEqual(initial.map(({ id, builtin, source, enabled, trusted, installedBytes }) => ({ id, builtin, source, enabled, trusted, installedBytes })),
      [{ id: 'mysql', builtin: true, source: 'builtin', enabled: true, trusted: true, installedBytes: 0 }])
    await assert.rejects(call('extensions.uninstall', { id: 'mysql' }), /内置驱动只读/)
    await marketplace()
    await button('已安装 (1)')
    await until('bundled MySQL row', () => evaluate('document.querySelector(".dm-row")?.innerText'), text => /MySQL[\s\S]*内置/.test(text))
    await button('导入 ZIP'); assert.deepEqual((await call('extensions.state')).installed, initial)
  })
  await phase('MySQL verified sandbox page reads, validates and writes settings without a connection', async () => {
    await button('设置'); await until('settings frame', () => evaluate('document.querySelector("#pool-size:not(:disabled)")?.value', 'frame'), value => value === '5')
    assert.deepEqual(await evaluate(`(() => { const style = getComputedStyle(document.querySelector('fieldset')); return [style.display, style.borderTopStyle] })()`, 'frame'), ['grid', 'none'])
    assert.equal(await evaluate('typeof window.enest', 'frame'), 'undefined')
    assert.equal(await evaluate('document.querySelector("iframe.dm-settings-view").sandbox.value'), 'allow-scripts')
    const paper = await evaluate('document.documentElement.dataset.paper')
    for (const [surface, scheme] of [['dark', 'dark'], ['paper', 'light']]) {
      await evaluate(`document.documentElement.dataset.paper=${JSON.stringify(surface)}`)
      const color = await evaluate(`getComputedStyle(document.body).getPropertyValue('--surface').trim()`)
      await until(`frame theme: ${scheme}`, () => evaluate(`getComputedStyle(document.documentElement).colorScheme + ':' + getComputedStyle(document.documentElement).getPropertyValue('--surface').trim()`, 'frame'), value => value === `${scheme}:${color}`)
    }
    await evaluate(`document.documentElement.dataset.paper=${JSON.stringify(paper)};document.querySelector('dialog:has(.dm-settings-view)').style.inlineSize='320px'`)
    await until('320px settings layout', () => evaluate('({width:innerWidth, content:document.documentElement.scrollWidth})', 'frame'), size => size?.width <= 320 && size.content <= size.width, 2000)
    assert.equal(await evaluate('(()=>{const field=document.querySelector("#pool-size");field.value="21";document.querySelector("#save").click();return field.validity.rangeOverflow})()', 'frame'), true)
    await evaluate('(()=>{document.querySelector("#pool-size").value="7";document.querySelector("#save").click()})()', 'frame')
    await until('settings saved', () => evaluate('document.querySelector("#status")?.innerText', 'frame'), text => /已保存/.test(text))
    assert.equal((await evaluate(`enest.storage.get('db.driverPreferences.mysql')`)).poolSize, 7)
    const frameUrl = await evaluate('document.querySelector("iframe.dm-settings-view").src')
    await closeSheet(); await until('released settings frame', () => evaluate('!document.querySelector("iframe.dm-settings-view")'))
    await until('revoked private endpoint', async () => { try { await fetch(frameUrl, { signal: AbortSignal.timeout(1500) }); return false } catch { return true } })
    await pick(await archive('mysql')); await button('导入 ZIP')
    await until('installed MySQL overlay', async () => (await call('extensions.state')).installed.find(driver => driver.id === 'mysql'),
      item => item?.builtin === false && item.source === 'local' && item.trusted && Boolean(item.builtinVersion))
    const prompts = await app.evaluate(() => globalThis.driverTestPrompts)
    assert.ok(prompts.some(item => /SHA-256：\p{ASCII_Hex_Digit}{64}/u.test(item.detail) && item.detail.includes('mysql')))
    await until('installed MySQL footprint', () => evaluate('document.querySelector(".dm-row")?.innerText'), text => /占用 [\d.]+ (KiB|MiB)/.test(text))
    await button('停用'); await until('disabled driver', async () => !(await workbench('drivers.list')).length)
    await button('启用'); await until('enabled driver', async () => (await workbench('drivers.list')).some(driver => driver.id === 'mysql'))
    await closeSheet(); await click('[data-driver-settings="mysql"][data-driver-settings-view=""]')
    await until('declarative form', () => evaluate(`document.querySelector('.dm-settings input[type=number]')?.value`), value => value === '7')
    await button('取消')
  })
  await phase('SQLite file handle, real SQL, transactions, row edits, import, completion, compare and cancellation', async () => {
    await click('[data-driver-market]'); await pick(await archive('sqlite')); await button('导入 ZIP')
    await until('SQLite installed', async () => (await workbench('drivers.list')).some(driver => driver.id === 'sqlite')); await closeSheet()
    const file = join(root, 'workbench.sqlite'); await writeFile(file, ''); await pick(file)
    const selected = await call('db.pickSqliteFile', { readOnly: false }), config = { driver: 'sqlite', fileHandleId: selected.id }
    const connection = await call('db.test', config); assert.equal(connection.ok, true, connection.message)
    const { sessionKey } = await call('db.open', { config })
    const query = (sql, extra = {}) => call('db.execute', { sessionKey, sql, ...extra })
    await assert.rejects(call('extensions.uninstall', { id: 'sqlite' }), /使用中|占用|关闭|active|in use/i)
    await query('CREATE TABLE contact (id INTEGER PRIMARY KEY, name TEXT NOT NULL)'); await query('INSERT INTO contact VALUES (?, ?)', { params: [1, 'Ada'] })
    await workbench('transaction', { sessionKey, operation: 'begin' }); await query("UPDATE contact SET name = 'temporary'"); await workbench('transaction', { sessionKey, operation: 'rollback' })
    assert.equal((await query('SELECT name FROM contact')).rows[0][0], 'Ada')
    const table = { table: 'contact' }
    assert.equal((await call('db.applyChanges', { sessionKey, changes: [{ type: 'update', table, key: { id: 1 }, set: { name: 'Grace' } }] })).ok, true)
    const csv = { sessionKey, table, csvText: 'id,name\n2,Lin\n3,Jo', options: { hasHeader: true } }
    assert.equal((await call('db.importPreview', csv)).totalRowsEstimate, 2); assert.equal((await call('db.importRun', csv)).inserted, 2)
    const page = await workbench('table.page', { sessionKey, table, limit: 2 }); assert.equal(page.rowCount, 2); assert.equal(page.page.hasMore, true); assert.deepEqual(page.rowIdentity.keyColumns, ['id'])
    assert.deepEqual((await call('db.schema.describe', { sessionKey, ...table })).columns.map(column => column.name), ['id', 'name'])
    assert.match(await call('db.schema.ddl', { sessionKey, ...table }), /CREATE TABLE contact/i)
    assert.ok((await call('db.explain', { sessionKey, sql: 'SELECT name FROM contact WHERE id=1' })).rows.length)
    assert.ok((await call('db.completion.suggest', { sessionKey, sql: 'SELECT * FROM cont', cursor: 18 })).items.some(item => item.label === 'contact'))
    const side = { sessionKey, sql: 'SELECT id,name FROM contact' }
    assert.ok((await workbench('compare', { left: side, right: side, keyColumns: ['id'] })).rows.every(row => row.status === 'equal'))
    const readOnly = await call('db.open', { config: { ...config, readOnly: true } })
    await assert.rejects(call('db.execute', { sessionKey: readOnly.sessionKey, sql: 'DELETE FROM contact' }), /read.only/i)
    const executionId = 'native-cancel'
    const busy = query('WITH RECURSIVE numbers(value) AS (VALUES(1) UNION ALL SELECT value+1 FROM numbers WHERE value<100000000) SELECT sum(value) FROM numbers', { executionId }).then(() => '', error => String(error.message))
    await delay(100)
    const cancelAt = performance.now()
    await evaluate(`enest.backend.call('db.cancel',${JSON.stringify([{ sessionKey, executionId }])},{timeoutMs:250})`)
    assert.match(await busy, /cancel|closed|abort|取消/i)
    context.diagnostic(`SQLite cancellation acknowledged after ${Math.round(performance.now() - cancelAt)} ms; the renderer stop budget is 250 ms`)
    assert.equal((await call('db.execute', { sessionKey: readOnly.sessionKey, sql: 'SELECT name FROM contact WHERE id=1' })).rows[0][0], 'Grace')
    await call('db.close', readOnly.sessionKey)
    await call('db.close', sessionKey); assert.deepEqual(await call('db.listSessions'), [])
    await call('extensions.uninstall', { id: 'sqlite' }); assert.ok((await readFile(file)).byteLength > 0)
    await assert.rejects(call('db.open', { config }), /SQLite|sqlite/i)
  })
  await phase('application restart restores overlay trust and settings; uninstallation restores the bundled driver', async () => {
    await app.close(); app = undefined; await launch()
    const installed = (await call('extensions.state')).installed
    assert.deepEqual(installed.map(entry => entry.id), ['mysql']); assert.equal(installed[0].trusted, true); assert.equal(installed[0].builtin, false)
    await marketplace(); await button('已安装 (1)'); await button('设置')
    await until('persisted native form', () => evaluate('document.querySelector("#pool-size:not(:disabled)")?.value', 'frame'), value => value === '7')
    await closeSheet(); await button('恢复内置版'); await until('bundled MySQL restored', async () => (await call('extensions.state')).installed.find(entry => entry.id === 'mysql')?.builtin === true)
    assert.ok(await app.evaluate(() => globalThis.driverTestPrompts.some(item => item.title === '恢复内置版' && item.detail.includes('SHA-256：'))))
    assert.deepEqual((await workbench('drivers.list')).map(driver => driver.id), ['mysql'])
  })
  await phase('Redis connection form, sandboxed message browser and live listener against a loopback protocol fixture', async () => {
    const redis = await createRedisFixture()
    try {
      await pick(await archive('redis')); await button('导入 ZIP')
      await until('Redis installed', async () => (await workbench('drivers.list')).some(driver => driver.id === 'redis'))
      await closeSheet(); await newConnection()
      assert.equal(await selectDriver('redis'), 'redis')
      await evaluate(`for(const [key,value] of Object.entries(${JSON.stringify({ name: 'Redis protocol fixture', host: '127.0.0.1', port: redis.port, database: '0' })}))document.querySelector('dialog [data-k="'+key+'"]').value=value`)
      await click('dialog [data-act="test"]'); await until('Redis test connection', () => evaluate(`document.querySelector('[data-el="form-hint"]')?.textContent`), text => /连接成功/.test(text))
      await click('dialog [data-act="save"]'); await until('Redis form closed', () => evaluate('!document.querySelector(".wb-connection-dialog[open]")')); await openConnections(); await click('[data-connect]')
      await until('connected Redis console', () => evaluate(`document.querySelector('[data-action="connect"]')?.innerText`), text => text === '断开')
      await click('#top-more'); await click('[data-k="driver-view:messages"]')
      await until('Redis message channel', () => evaluate(`document.querySelector('#status')?.innerText`, 'frame'), text => /已连接/.test(text))
      await evaluate(`document.querySelector('#name').value=${JSON.stringify(redis.stream)};document.querySelector('[data-action="history"]').click()`, 'frame')
      await until('stream history', () => evaluate(`document.querySelector('#output')?.innerText`, 'frame'), text => text?.includes('initial'))
      await evaluate(`const mode=document.querySelector('#mode');mode.value='pubsub';mode.dispatchEvent(new Event('change'));document.querySelector('#name').value=${JSON.stringify(redis.channel)};document.querySelector('[data-action="listen.start"]').click()`, 'frame')
      await until('subscribed', () => evaluate(`document.querySelector('#status')?.innerText`, 'frame'), text => text?.includes('正在监听'))
      await evaluate(`document.querySelector('#payload').value='native frame message';document.querySelector('[data-action="publish"]').click()`, 'frame')
      await until('loopback publication delivered', () => evaluate(`document.querySelector('#output')?.innerText`, 'frame'), text => /native frame message/.test(text))
      const before = redis.sockets.size
      await closeSheet(); await until('closed view releases subscription socket', () => redis.sockets.size < before)
      await click('[data-action="connect"]'); await until('console disconnected', () => evaluate(`document.querySelector('[data-action="connect"]')?.innerText`), text => text === '连接')
      await marketplace(); await button('已安装 (2)'); await button('卸载')
      await until('Redis removed', async () => !(await call('extensions.state')).installed.some(driver => driver.id === 'redis'))
      assert.ok((await evaluate(`enest.storage.get('db.connections')`)).some(connection => connection.name === 'Redis protocol fixture'))
      assert.deepEqual(redis.errors, [])
    } finally { await redis.close() }
  })
  await phase('Monaco reads actual SQLite metadata and accepts a qualified completion before FROM', async () => {
    await pick(await archive('sqlite')); await button('导入 ZIP')
    await until('SQLite reinstalled', async () => (await workbench('drivers.list')).some(driver => driver.id === 'sqlite'))
    await closeSheet(); await newConnection()
    assert.equal(await selectDriver('sqlite'), 'sqlite')
    await evaluate(`document.querySelector('dialog [data-k="name"]').value='SQLite metadata fixture'`)
    await pick(join(root, 'workbench.sqlite')); await click('[data-act="pick-sqlite"]')
    await until('authorized file', () => evaluate(`document.querySelector('[data-k="fileLabel"]')?.value`), value => value?.endsWith('workbench.sqlite'))
    await click('dialog [data-act="save"]'); await until('SQLite form closed', () => evaluate('!document.querySelector(".wb-connection-dialog[open]")')); await openConnections()
    await until('saved SQLite connection', () => evaluate(`(()=>{const row=[...document.querySelectorAll('[data-connection-id]')].find(row=>row.textContent.includes('SQLite metadata fixture'));if(!row)return false;row.querySelector('[data-connect]').click();return true})()`))
    await until('connected SQL editor', () => evaluate(`document.querySelector('[data-action="connect"]')?.innerText`), text => text === '断开')
    await until('native Monaco mounted', () => evaluate(`({mounted:!!document.querySelector('.monaco-editor'), error:document.querySelector('#editor-host')?.dataset.editorError, page:document.querySelector('#app').dataset.page})`), value => value?.mounted)
    const editor = `async () => (await import(new URL(${JSON.stringify(editorAsset)},document.baseURI).href)).monaco.editor.getEditors()[0]`
    await until('native Monaco model', () => evaluate(`(${editor})().then(editor=>!!editor?.getModel())`))
    const source = 'SELECT c.na FROM contact AS c', expected = 'SELECT c.name FROM contact AS c'
    const suggestions = () => evaluate(`Array.from(document.querySelectorAll('.suggest-widget.visible .label-name'),item=>item.textContent)`)
    const started = performance.now()
    await evaluate(`(${editor})().then(editor=>{editor.setValue(${JSON.stringify(source)});editor.setPosition({lineNumber:1,column:12});editor.focus();editor.trigger('keyboard','editor.action.triggerSuggest',{})})`)
    await until('native alias.name suggestion', suggestions, names => names?.includes('name'))
    context.diagnostic(`First qualified SQLite column was visible after ${Math.round(performance.now() - started)} ms (includes metadata, render and polling)`)
    await sendKeys({ type: 'keyDown', keyCode: 'Tab' }, { type: 'keyUp', keyCode: 'Tab' })
    await until('accept column using Tab', () => evaluate(`(${editor})().then(editor=>editor.getValue())`), value => value === expected)
    await evaluate(`(${editor})().then(async editor=>{await editor.getModel().undo()})`)
    assert.equal(await evaluate(`(${editor})().then(editor=>editor.getValue())`), source)
    await evaluate(`(${editor})().then(editor=>{editor.trigger('keyboard','hideSuggestWidget',{});editor.setValue('SELECT c FROM contact AS c');editor.setPosition({lineNumber:1,column:9});editor.focus()})`)
    assert.deepEqual(await suggestions(), [])
    await sendKeys({ type: 'char', keyCode: '.' })
    await until('typing a dot automatically lists the real table columns', suggestions, names => names?.includes('id') && names.includes('name'))
    assert.equal(await evaluate(`(${editor})().then(editor=>editor.getValue())`), 'SELECT c. FROM contact AS c')
    await sendKeys({ type: 'keyDown', keyCode: 'Escape' }, { type: 'keyUp', keyCode: 'Escape' })
    await until('Escape dismisses the caret list without editing', () => evaluate(`!document.querySelector('.suggest-widget.visible')`))
    assert.equal(await evaluate(`(${editor})().then(editor=>editor.getValue())`), 'SELECT c. FROM contact AS c')
    const workers = await app.evaluate(async ({ webContents }, id) => {
      const plugin = webContents.getAllWebContents().find(view => view.getURL().startsWith(`enest://plugin/${id}/`))
      const connected = plugin.debugger.isAttached(); if (!connected) plugin.debugger.attach('1.3')
      try { return (await plugin.debugger.sendCommand('Target.getTargets')).targetInfos.filter(target => target.type === 'worker').map(target => target.url) }
      finally { if (!connected) plugin.debugger.detach() }
    }, id)
    assert.ok(workers.some(url => url.startsWith(`enest://plugin/${id}/`) && url.includes('engineWorker')), 'expected the packaged SQL analysis Worker, not the UI fallback')
    const sessions = await call('db.listSessions'); assert.ok(sessions.some(session => session.driver === 'sqlite' && session.readOnly && session.sessionKey.startsWith('db-nav:')))
  })
})
