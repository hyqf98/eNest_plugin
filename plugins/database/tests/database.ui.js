import { test, expect } from '@playwright/test'

import { fixture, connect, openNavigation, navigate, openObject, runCommand, runQuery, setQuery } from './database-fixture.js'

test('tab action glyphs align and the welcome content stays centered when the sidebar collapses', async ({ page }) => {
  await page.setViewportSize({ width: 1157, height: 758 })
  await fixture(page, 'shell', { hasConnections: false })
  const welcome = page.locator('.wb-start')
  const toggle = page.locator('#side-toggle')
  await expect(welcome.getByRole('heading', { name: '暂无数据库连接' })).toBeVisible()
  for (const collapsed of [false, true]) {
    if (collapsed) await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', String(!collapsed))
    const offsets = await welcome.evaluate(section => {
      const center = element => {
        const { x, y, width, height } = element.getBoundingClientRect()
        return { x: x + width / 2, y: y + height / 2 }
      }
      const panel = center(section.closest('[role=tabpanel]'))
      return [Math.abs(center(section).y - panel.y), ...Array.from(section.children, child => Math.abs(center(child).x - panel.x))]
    })
    expect(Math.max(...offsets)).toBeLessThanOrEqual(1)
  }
  const glyphCenters = await page.locator('.mid-chrome > .btn.icon.ghost > svg').evaluateAll(icons => icons.map(icon => {
    const { x, y, width, height } = icon.getBBox()
    return new DOMPoint(x + width / 2, y + height / 2).matrixTransform(icon.getScreenCTM()).y
  }))
  expect(glyphCenters).toHaveLength(3)
  expect(Math.max(...glyphCenters) - Math.min(...glyphCenters)).toBeLessThanOrEqual(1)
})

for (const hasConnections of [false, true]) {
  test(`connection navigation stays passive with ${hasConnections ? 'saved connections' : 'no connections'}`, async ({ page }) => {
    await fixture(page, 'shell', { hasConnections })
    await openNavigation(page)
    const rail = page.getByRole('navigation', { name: '工作台工具' })
    const tree = page.getByRole('tree', { name: '数据库连接与对象' })
    const openDialogs = page.locator('dialog[open]')
    await expect(openDialogs).toHaveCount(0)

    await rail.getByRole('button', { name: '设置', exact: true }).click()
    await expect(page.getByRole('navigation', { name: '数据库设置目录' })).toBeVisible()
    await expect(tree).toBeHidden()
    await rail.getByRole('button', { name: '查询控制台', exact: true }).click()
    await expect(tree).toBeVisible()
    await expect(page.getByRole('navigation', { name: '数据库设置目录' })).toBeHidden()
    await expect(tree.getByRole('treeitem')).toHaveCount(hasConnections ? 2 : 0)
    if (hasConnections) {
      await expect(tree.getByText('订单库 · 开发', { exact: true })).toBeVisible()
      await expect(tree.getByText('时序分析', { exact: true })).toBeVisible()
    } else {
      await expect(tree.getByRole('status')).toHaveText('暂无连接')
    }
    await expect(openDialogs).toHaveCount(0)
    await expect(page.locator('#query-surface')).toBeHidden()
    expect(await page.evaluate(() => window.__calls.filter(([action]) => action === 'open'))).toEqual([])

    await page.locator('.nav-browser').getByRole('button', { name: '新建连接', exact: true }).click()
    await expect(page.getByRole('dialog', { name: '新建连接' })).toBeVisible()
    expect(await page.evaluate(() => window.__calls.filter(([action]) => action === 'open'))).toEqual([])
  })
}

test('Quick is keyboard navigable at 480×240 and defers Monaco until query', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 240 }); const external = []
  page.on('request', (request) => { if (!request.url().startsWith(`http://127.0.0.1:${process.env.DB_UI_PORT || 4178}`) && !request.url().startsWith('data:')) external.push(request.url()) })
  await fixture(page, 'quick')
  await openNavigation(page)
  await page.locator('.nav-search').fill('')
  expect(await page.evaluate(() => performance.getEntriesByType('resource').some((entry) => /\/assets\/app\/monaco-[^/]+\.js$/.test(entry.name)))).toBe(false)
  await page.screenshot({ path: 'test-results-db/database-quick-home.png' })
  const connections = page.locator('.nav-connections [role=treeitem]')
  await connections.first().focus(); await page.keyboard.press('ArrowDown'); await expect(connections.nth(1)).toBeFocused(); await page.keyboard.press('Enter')
  await expect(page.locator('.monaco-editor').first()).toBeVisible()
  await page.evaluate(async () => { const { monaco } = await import(performance.getEntriesByType('resource').find(entry => /\/assets\/app\/monaco-[^/]+\.js$/.test(entry.name)).name); const editor = monaco.editor.getEditors()[0]; editor.executeEdits('test', [{ range: editor.getModel().getFullModelRange(), text: 'SELECT id, name FROM customers;' }]); editor.focus() })
  await runQuery(page)
  await expect.poll(() => page.evaluate(() => window.__calls.find((call) => call[0] === 'execute')?.[1]?.maxRows)).toBe(200)
  await page.mouse.move(475, 235)
  await expect(page.locator('.wb-querybar .wb-session-note')).toHaveText('只读 · 最多 200 行'); await expect(page.locator('[data-action=run]')).toHaveCount(0)
  await expect(page.locator('.wb-quick-results-meta')).toContainText('4 ms')
  await page.screenshot({ path: 'test-results-db/database-quick-query.png' })
  await page.locator('[data-expand-results]').click(); await expect(page.locator('.grid-viewport')).toBeVisible(); await expect(page.locator('[data-expand-results]')).toHaveText('返回查询'); await page.screenshot({ path: 'test-results-db/database-quick-expanded.png' }); await page.locator('[data-export-results]').click(); await expect.poll(() => page.evaluate(() => window.__calls.find((call) => call[0] === 'saveTextFile')?.[1]?.content)).toContain('阿尔法')
  await page.locator('[data-expand-results]').click(); await page.setViewportSize({ width: 720, height: 420 }); await expect(page.locator('.wb-quick-results-meta')).toBeInViewport({ ratio: 1 }); await page.mouse.move(710, 10); await page.screenshot({ path: 'test-results-db/database-quick-query-720.png' })
  expect(external).toEqual([])
})

test('mode migration retains model, undo and selection; Quick uses separate session', async ({ page }) => {
  await fixture(page)
  await connect(page); await expect(page.locator('.monaco-editor').first()).toBeVisible()
  await page.evaluate(async () => { const { monaco } = await import(performance.getEntriesByType('resource').find(entry => /\/assets\/app\/monaco-[^/]+\.js$/.test(entry.name)).name); const editor = monaco.editor.getEditors()[0]; editor.executeEdits('test', [{ range: editor.getModel().getFullModelRange(), text: 'SELECT 1;' }]); editor.getModel().pushStackElement(); window.__desktopKey = window.__calls.find((call) => call[0] === 'open')[1].sessionKey; window.__mode('quick') })
  await connect(page)
  const keys = await page.evaluate(() => window.__calls.filter((call) => call[0] === 'open').map((call) => call[1].sessionKey))
  expect(new Set(keys.filter(key => !key.startsWith('db-nav:'))).size).toBe(2)
  const before = await page.evaluate(async () => { const { monaco } = await import(performance.getEntriesByType('resource').find(entry => /\/assets\/app\/monaco-[^/]+\.js$/.test(entry.name)).name); const editor = monaco.editor.getEditors()[0]; editor.executeEdits('test', [{ range: editor.getModel().getFullModelRange(), text: 'SELECT 2;' }]); editor.getModel().pushStackElement(); editor.executeEdits('test', [{ range: new monaco.Range(1, 8, 1, 9), text: '3' }]); editor.getModel().pushStackElement(); editor.setSelection(new monaco.Range(1, 1, 1, 7)); return { id: editor.getModel().id, selection: editor.getSelection() } })
  await page.locator('[data-wb=openShell]').click()
  const after = await page.evaluate(async () => { const { monaco } = await import(performance.getEntriesByType('resource').find(entry => /\/assets\/app\/monaco-[^/]+\.js$/.test(entry.name)).name); const editor = monaco.editor.getEditors()[0]; const result = { id: editor.getModel().id, selection: editor.getSelection() }; await editor.getModel().undo(); return { ...result, text: editor.getValue() } })
  expect(after.id).toBe(before.id); expect(after.selection).toEqual(before.selection); expect(after.text).toBe('SELECT 2;')
})

test('workbench themes switch, persist and drive Monaco under a light host', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message))
  await fixture(page)
  await expect(page.locator('#app')).toHaveAttribute('data-workbench-theme', 'graphite')
  await navigate(page, 'settings')
  await expect(page.getByRole('heading', { name: '界面主题' })).toBeVisible()
  await expect(page.locator('[data-theme-option=graphite]')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('[data-theme-option=paper]').click()
  await expect(page.locator('#app')).toHaveAttribute('data-workbench-theme', 'paper')
  await expect(page.locator('[data-theme-option=paper]')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#app')).toHaveCSS('background-color', 'rgb(247, 249, 250)')
  await page.waitForTimeout(400); await page.reload(); await expect(page.locator('.nav-connections')).toBeAttached()
  await navigate(page, 'settings')
  await expect(page.locator('#app')).toHaveAttribute('data-workbench-theme', 'paper')
  await expect(page.locator('[data-theme-option=paper]')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('[data-back]').click(); await connect(page); await expect(page.locator('.monaco-editor').first()).toBeVisible()
  await expect(page.locator('.monaco-editor')).toHaveCSS('background-color', 'rgb(237, 241, 244)')
  await page.locator('#workspace-tabs [role=tab]').first().click(); await navigate(page, 'settings')
  await page.locator('[data-theme-option=graphite]').click()
  await expect(page.locator('#app')).toHaveAttribute('data-workbench-theme', 'graphite')
  await page.locator('[data-back]').click()
  await expect(page.locator('.monaco-editor')).toHaveCSS('background-color', 'rgb(11, 17, 24)')
  await expect.poll(() => page.evaluate(() => window.__data['db.ui']?.workbenchTheme)).toBe('graphite')
  expect(errors).toEqual([])
})

test('query toolbar keeps state controls only and tabs align close actions', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message))
  await fixture(page); await connect(page); await expect(page.locator('.monaco-editor').first()).toBeVisible()
  await setQuery(page, 'SELECT id, name FROM customers;')
  for (const action of ['run', 'format', 'templates', 'expandColumns', 'explain', 'begin', 'commit', 'rollback', 'more']) {
    await expect(page.locator(`.wb-querybar [data-action=${action}]`)).toHaveCount(0)
  }
  await expect(page.locator('.wb-querybar [data-action=connect]')).toBeVisible()
  await expect(page.locator('.wb-querybar [data-object-transaction]')).toBeVisible()
  await expect(page.locator('.wb-querybar .wb-transaction-status')).toHaveText('自动提交')

  const alignment = await page.evaluate(() => {
    const tab = document.querySelector('.wb-tab')
    const label = tab.querySelector('[role=tab]').getBoundingClientRect()
    const close = tab.querySelector('.wb-tab-close').getBoundingClientRect()
    return { label: label.top + label.height / 2, close: close.top + close.height / 2, queryBar: document.querySelector('.wb-querybar').getBoundingClientRect().y }
  })
  expect(Math.abs(alignment.label - alignment.close)).toBeLessThanOrEqual(1)
  expect(alignment.queryBar).toBeGreaterThan(0)
  await page.screenshot({ path: 'test-results-db/database-toolbar.png' })

  await page.evaluate(() => { window.__deferExecution = true })
  await runQuery(page)
  await expect(page.locator('.wb-querybar [data-action=cancel]')).toBeVisible()
  await expect(page.locator('.wb-querybar [data-action=cancel]')).toContainText('取消查询')
  await page.locator('.wb-querybar [data-action=cancel]').click()
  await expect(page.locator('.wb-querybar [data-action=cancel]')).toHaveCount(0)
  await page.evaluate(() => { window.__deferExecution = false })
  await runQuery(page)
  await expect(page.locator('.grid-viewport')).toContainText('阿尔法')
  await runCommand(page, 'format')
  await expect(page.locator('.monaco-editor')).toContainText('SELECT')
  expect(errors).toEqual([])
})

test('workbench resources, settings, structure and comparison are usable', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message))
  await fixture(page); await connect(page); await expect(page.locator('.monaco-editor').first()).toBeVisible()
  await page.locator('[data-func=resources]').click(); await expect(page.getByText('本插件客户端', { exact: true })).toBeVisible()
  await page.locator('[data-kind=locks]').click(); await expect(page.getByText('权限不足', { exact: true })).toBeVisible()
  await navigate(page, 'settings'); await expect(page.getByRole('heading', { name: '数据库设置' })).toBeVisible()
  await openObject(page, 'structure'); await expect(page.getByRole('heading', { name: '关系图' })).toBeVisible()
  await page.locator('[data-func=compare]').click(); await expect(page.getByRole('heading', { name: '数据与结构比较' })).toBeVisible(); await page.locator('summary').filter({ hasText: '列映射与比较规则' }).click(); await page.locator('[data-add-mapping]').click(); await page.locator('[data-mapping][data-prop=left]').fill('name'); await page.locator('[data-mapping][data-prop=right]').fill('name'); await page.locator('[data-add-mapping]').click(); await page.locator('[data-mapping="1"][data-prop=left]').fill('id'); await page.locator('[data-mapping="1"][data-prop=right]').fill('id'); await page.locator('[data-mapping="1"][data-prop=rule]').selectOption('numeric'); await page.locator('[data-query=left]').fill('SELECT * FROM customers'); await page.locator('[data-query=right]').fill('SELECT * FROM customers'); await page.locator('[data-keys]').fill('id'); await page.locator('[data-compare]').click()
  await expect(page.locator('.wb-compare-summary')).toContainText('1 项差异'); await expect(page.locator('[data-pane=left] th').nth(1)).toHaveText('name'); await expect(page.locator('[data-pane=left] tbody tr').first().locator('td').nth(1)).toHaveText('阿尔法'); await expect(page.locator('[data-pane=left]')).toBeVisible(); await expect(page.locator('[data-pane=right]')).toBeVisible()
  await page.locator('[data-export]').click(); await expect.poll(() => page.evaluate(() => window.__calls.filter((call) => call[0] === 'saveTextFile').at(-1)?.[1]?.filename)).toMatch(/comparison\.json$/); await page.screenshot({ path: 'test-results-db/database-comparison.png' }); await page.keyboard.press('Escape')
  await page.locator('#workspace-tabs [role=tab]').first().click(); await page.screenshot({ path: 'test-results-db/database-workbench.png' }); expect(errors).toEqual([])
})


test('connection form adapts to drivers and never saves a secret when vault fails', async ({ page }) => {
  await fixture(page); await page.locator('.nav-heading [data-new]').click()
  await page.locator('[data-k=driver]').selectOption('duckdb'); await expect(page.locator('[data-k=fileLabel]')).toBeVisible(); await expect(page.locator('[data-k=host]')).toBeHidden()
  await page.locator('[data-k=driver]').selectOption('mongodb'); await page.locator('[data-k=name]').fill('文档库'); await page.locator('[data-k=uri]').fill('mongodb://localhost:27017'); await page.locator('[data-k=secret]').fill('do-not-persist')
  await page.evaluate(() => window.__vaultFail = true); await page.locator('[data-act=save]').click(); await expect(page.locator('[data-el=form-hint]')).toContainText('凭据库不可用'); expect(await page.evaluate(() => window.__data['db.connections'].length)).toBe(2)
  await page.evaluate(() => window.__vaultFail = false); await page.locator('[data-k=uri]').fill('mongodb://user:unsafe@localhost:27017'); await page.locator('[data-act=save]').click(); await expect(page.locator('[data-el=form-hint]')).toContainText('不能包含密码')
  await page.locator('[data-k=uri]').fill('mongodb://localhost:27017'); await page.locator('[data-act=save]').click(); await expect(page.locator('dialog')).toHaveCount(0)
  const saved = await page.evaluate(() => window.__data['db.connections'].find((connection) => connection.name === '文档库')); expect(saved.secretRef).toBe('secret:test'); expect(JSON.stringify(saved)).not.toContain('do-not-persist')
})

test('table design previews structured operations; data paging, sort and filter run on server', async ({ page }) => {
  await fixture(page); await connect(page); await openObject(page, 'structure'); await page.locator('[data-create-table]').click()
  await page.locator('[data-table]').fill('example'); await page.locator('[data-prop=name]').fill('id'); await expect(page.locator('[data-apply]')).toBeDisabled(); await page.locator('[data-preview]').click(); await expect(page.getByRole('textbox', { name: 'DDL 预览' })).toContainText('CREATE TABLE'); expect(await page.evaluate(() => window.__calls.some((call) => call[0] === 'table.design.apply'))).toBe(false)
  await page.locator('[data-apply]').click(); await expect(page.locator('[data-status]')).toHaveText('表设计已应用'); const design = await page.evaluate(() => window.__calls.find((call) => call[0] === 'table.design.apply')[1]); expect(design.confirmed).toBe(true); expect(design.design.operation).toBe('create-table'); expect(design).not.toHaveProperty('sql'); await page.keyboard.press('Escape')
  await openObject(page, 'data'); await expect(page.locator('.wb-server-pager')).toContainText('服务器分页'); await page.locator('[data-server-next]').click(); await expect.poll(() => page.evaluate(() => window.__calls.filter((call) => call[0] === 'table.page').at(-1)[1].offset)).toBe(200)
  await page.locator('.grid-head .th[data-c="1"]').click(); await expect.poll(() => page.evaluate(() => window.__calls.filter((call) => call[0] === 'table.page').at(-1)[1].order)).toEqual([{ column: 'name', direction: 'asc' }])
  await page.locator('[data-server-filter]').click(); await page.locator('[data-add-filter]').click(); await page.locator('[data-prop=value]').fill('42'); await page.locator('[data-apply-filter]').click(); await expect.poll(() => page.evaluate(() => window.__calls.filter((call) => call[0] === 'table.page').at(-1)[1].filters)).toEqual([{ column: 'id', operator: 'eq', value: 42 }]); await page.screenshot({ path: 'test-results-db/database-server-page.png' })
})


test('document results open a typed, collapsible inspector and Escape restores the query surface', async ({ page }) => {
  await fixture(page); await connect(page); await expect(page.locator('.monaco-editor').first()).toBeVisible()
  await page.evaluate(async () => { window.__documentResult = true; const { monaco } = await import(performance.getEntriesByType('resource').find(entry => /\/assets\/app\/monaco-[^/]+\.js$/.test(entry.name)).name); monaco.editor.getEditors()[0].setValue('SELECT document FROM records;') })
  await runQuery(page); await page.locator('.grid-viewport [data-r="0"][data-c="0"]').dblclick(); await expect(page.locator('.wb-document-tree')).toContainText('object'); await page.locator('summary').filter({ hasText: 'user' }).click(); await expect(page.locator('.wb-document-tree')).toContainText('Ada'); await page.screenshot({ path: 'test-results-db/database-document-tree.png' }); await page.keyboard.press('Escape'); await expect(page.locator('dialog')).toHaveCount(0)
})

test('SQLite save is durable; storage errors retain input and never announce success', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message))
  await fixture(page); await page.locator('.nav-heading [data-new]').click()
  await page.locator('[data-k=driver]').selectOption('sqlite'); await page.locator('[data-k=name]').fill('本地回归库'); await page.locator('[data-act=pick-sqlite]').click(); await expect(page.locator('[data-k=fileLabel]')).toHaveAttribute('readonly', '')
  await page.evaluate(() => window.__storageFail = true); await page.locator('[data-act=save]').click()
  await expect(page.locator('[data-el=form-hint]')).toContainText('保存失败：存储空间不足'); await expect(page.locator('[data-k=fileLabel]')).toHaveValue('/tmp/enest-regression.sqlite')
  expect(await page.evaluate(() => window.__data['db.connections'].length)).toBe(2)
  expect(await page.evaluate(() => window.__toasts.some((item) => item.type === 'success' && item.message.includes('保存')))).toBe(false)
  await page.locator('[data-act=close]').click(); await expect(page.locator('[data-connect]')).toHaveCount(2)
  await page.locator('.nav-heading [data-new]').click(); await page.locator('[data-k=driver]').selectOption('sqlite'); await page.locator('[data-k=name]').fill('本地回归库'); await page.locator('[data-act=pick-sqlite]').click(); await expect(page.locator('[data-k=fileLabel]')).toHaveAttribute('readonly', '')
  await page.evaluate(() => { window.__storageFail = false; window.__storageReject = true }); await page.locator('[data-act=save]').click(); await expect(page.locator('[data-el=form-hint]')).toContainText('保存失败：宿主拒绝写入')
  await page.evaluate(() => window.__storageReject = false); await page.locator('[data-act=save]').click(); await expect(page.locator('dialog')).toHaveCount(0)
  const saved = await page.evaluate(() => window.__data['db.connections'].find((connection) => connection.name === '本地回归库'))
  expect(saved.driver).toBe('sqlite'); expect(saved.fileHandleId).toBe('sqlite-authorized'); expect(saved.fileLabel).toBe('/tmp/enest-regression.sqlite'); expect(saved).not.toHaveProperty('filePath'); expect(saved).not.toHaveProperty('sqlitePath'); expect(Object.hasOwn(saved, 'port')).toBe(false)
  expect(await page.evaluate(() => window.__toasts.filter((item) => item.type === 'success' && item.message === '连接已保存').length)).toBe(1)
  expect(errors).toEqual([])
})

test('Quick expanded results page and filter migrated loaded data at 480×240', async ({ page }) => {
  await fixture(page); await connect(page); await expect(page.locator('.monaco-editor').first()).toBeVisible()
  await page.evaluate(async () => { window.__manyRows = 1000; const { monaco } = await import(performance.getEntriesByType('resource').find(entry => /\/assets\/app\/monaco-[^/]+\.js$/.test(entry.name)).name); monaco.editor.getEditors()[0].setValue('SELECT id, name FROM customers;') })
  await runQuery(page); await expect(page.locator('[data-loaded-range]')).toContainText('/ 1000 行')
  await page.locator('[data-pager-select=size]').evaluate((select) => { select.value = '50'; select.dispatchEvent(new Event('change', { bubbles: true })) })
  await page.evaluate(() => window.__mode('quick')); await page.setViewportSize({ width: 480, height: 240 }); await page.locator('#workspace-tabs [role=tab]').first().click()
  await expect(page.locator('.wb-session-note')).toContainText('桌面控制台，请在桌面执行')
  const priorCalls = await page.evaluate(() => window.__calls.filter((call) => ['open', 'execute'].includes(call[0])).length)
  await page.keyboard.press('Meta+Enter'); expect(await page.evaluate(() => window.__calls.filter((call) => ['open', 'execute'].includes(call[0])).length)).toBe(priorCalls)
  await page.screenshot({ path: 'test-results-db/database-quick-desktop-preview.png' }); await page.locator('[data-expand-results]').click()
  await expect(page.locator('[data-loaded-range]')).toContainText('1–50 / 1000 行 · 已加载分页'); await page.locator('[data-pager=next]').click(); await expect(page.locator('[data-loaded-range]')).toContainText('51–100 / 1000')
  await page.locator('[data-pager=prev]').click(); await expect(page.locator('[data-loaded-range]')).toContainText('1–50 / 1000')
  await page.locator('[data-quick-filter-column]').selectOption('name'); await page.locator('[data-quick-filter-text]').fill('item-999'); await expect(page.locator('[data-loaded-range]')).toContainText('1–1 / 1 行'); await expect(page.locator('.grid-viewport')).toContainText('item-999')
  await page.locator('[data-export-results]').click(); await expect.poll(() => page.evaluate(() => window.__calls.filter((call) => call[0] === 'saveTextFile').at(-1)?.[1]?.content)).toContain('item-999')
  await page.locator('[data-quick-filter-text]').fill('no-such-row'); await expect(page.locator('[data-loaded-range]')).toContainText('0–0 / 0 行'); await page.locator('[data-quick-filter-clear]').click(); await expect(page.locator('[data-loaded-range]')).toContainText('1–50 / 1000')
  await expect(page.locator('.wb-quick-results-meta')).toBeInViewport({ ratio: 1 }); await expect(page.locator('[data-pager=next]')).toBeInViewport({ ratio: 1 }); await expect(page.locator('[data-quick-filter-text]')).toBeInViewport({ ratio: 1 }); await page.mouse.move(470, 232); await page.screenshot({ path: 'test-results-db/database-quick-paging.png' })
  await page.locator('[data-expand-results]').click(); await page.locator('[data-action=newQuick]').click(); await expect(page.locator('.monaco-editor').first()).toBeVisible()
  const models = await page.evaluate(async () => { const { monaco } = await import(performance.getEntriesByType('resource').find(entry => /\/assets\/app\/monaco-[^/]+\.js$/.test(entry.name)).name); return { active: monaco.editor.getEditors()[0].getValue(), values: monaco.editor.getModels().map((model) => model.getValue()), calls: window.__calls.filter((call) => ['open', 'execute'].includes(call[0])).length } })
  expect(models.active).toBe(''); expect(models.values).toContain('SELECT id, name FROM customers;'); expect(models.calls).toBe(priorCalls)
})

test('Quick expanded server results fetch pages and clear server filters', async ({ page }) => {
  await fixture(page, 'quick'); await page.evaluate(() => window.__serverRows = 1500); await openObject(page, 'data')
  const objectId = await page.locator('#workspace-tabs [role=tab][aria-selected=true]').getAttribute('data-workspace-tab')
  await page.locator('[data-wb=openShell]').click()
  await expect(page.locator('#workspace-tabs [role=tab][aria-selected=true]')).toHaveAttribute('data-workspace-tab', objectId)
  await page.getByRole('combobox', { name: '服务器每页行数' }).selectOption('200'); await expect(page.locator('.wb-server-pager')).toContainText('1–200 行')
  await page.evaluate(() => window.__mode('quick')); await page.setViewportSize({ width: 480, height: 240 }); await page.locator('[data-expand-results]').click(); await expect(page.locator('.wb-server-pager')).toBeInViewport({ ratio: 1 }); await page.locator('[data-server-next]').click()
  await expect(page.locator('.wb-server-pager')).toContainText('201–400 行'); const request = await page.evaluate(() => window.__calls.filter((call) => call[0] === 'table.page').at(-1)[1]); expect(request.offset).toBe(200); expect(request.limit).toBe(200); expect(request.surface).toBe('quick')
  await page.locator('[data-server-prev]').click(); await expect(page.locator('.wb-server-pager')).toContainText('1–200 行')
  await page.locator('[data-quick-filter-column]').selectOption('name'); await page.locator('[data-quick-filter-text]').fill('item-1499'); await page.locator('[data-quick-filter-apply]').click(); await expect(page.locator('.wb-server-pager')).toContainText('1–1 行 · 1 条件'); await expect(page.locator('.grid-viewport')).toContainText('item-1499'); await expect(page.locator('[data-server-next]')).toBeDisabled()
  await page.locator('[data-quick-filter-clear]').click(); await expect(page.locator('.wb-server-pager')).toContainText('1–200 行'); expect(await page.evaluate(() => window.__calls.filter((call) => call[0] === 'table.page').at(-1)[1].filters)).toEqual([])
  await expect(page.locator('.wb-quick-results-meta')).toBeInViewport({ ratio: 1 }); await expect(page.locator('[data-server-next]')).toBeInViewport({ ratio: 1 }); await page.mouse.move(470, 232); await page.screenshot({ path: 'test-results-db/database-quick-server-paging.png' })
})


test('local database picker cancellation does not invent authority; new file uses save picker', async ({ page }) => {
  await fixture(page); await page.locator('.nav-heading [data-new]').click()
  await page.locator('[data-k=driver]').selectOption('sqlite'); await page.locator('[data-k=name]').fill('新建文件')
  await page.evaluate(() => window.__cancelFile = true); await page.locator('[data-act=pick-sqlite]').click()
  await page.locator('[data-act=save]').click(); await expect(page.locator('[data-el=form-hint]')).toContainText('请选择并授权')
  expect(await page.evaluate(() => window.__data['db.connections'].length)).toBe(2)
  await page.evaluate(() => window.__cancelFile = false); await page.locator('[data-act=create-sqlite]').click()
  expect(await page.evaluate(() => window.__calls.at(-1))).toEqual(['pickSqliteFile', { createIfMissing: true }])
  await page.locator('[data-act=save]').click(); await expect(page.locator('dialog')).toHaveCount(0)
  const saved = await page.evaluate(() => window.__data['db.connections'].find(connection => connection.name === '新建文件'))
  expect(saved.fileHandleId).toBe('sqlite-authorized'); expect(saved.createIfMissing).toBe(true)
})
