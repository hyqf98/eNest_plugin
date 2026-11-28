import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const origin = 'http://127.0.0.1/market-fixture'

test('market keeps unrelated local actions available and reconciles late remote replies', async ({ page }) => {
  test.setTimeout(15000)
  const { outputFiles } = await build({
    absWorkingDir: root, bundle: true, write: false, format: 'esm', platform: 'browser', target: 'chrome120',
    outdir: 'market-fixture', entryNames: 'fixture', external: ['monaco-editor/*'], define: { 'process.env.NODE_ENV': '"production"' },
    stdin: { resolveDir: root, loader: 'js', contents: `
      import { openDriverMarket, openDriverSettings } from './packages/workbench-market/market.jsx';
      const official = 'fixture/drivers';
      const mysql = { id: 'mysql', name: 'MySQL', source: 'local', version: '1.0.0', trusted: true, enabled: true };
      const redis = { id: 'redis', name: 'Redis', source: official, version: '1.0.0', trusted: true, enabled: true };
      const postgres = { id: 'postgres', name: 'PostgreSQL', source: 'local', version: '1.0.0', trusted: true, enabled: true };
      const upgrade = { ...redis, version: '1.1.0' };
      const state = { installed: [mysql, redis], catalog: [upgrade], sources: [{ id: official, official: true }], errors: [] };
      const snapshot = () => structuredClone(state);
      const calls = [];
      const fixture = window.marketFixture = { calls, picks: 0, settings: 0 };
      window.enest = { localFiles: { pick: async () => {
        fixture.picks++;
        return [{ id: 'postgres-zip', name: 'postgres.zip' }];
      } } };
      async function call(method, [input]) {
        calls.push(method);
        if (method === 'extensions.state' || method === 'extensions.refresh') return snapshot();
        if (method === 'extensions.install') {
          const lateSnapshot = { ...snapshot(), installed: [mysql, upgrade] };
          await new Promise(resolve => { fixture.finishInstall = resolve; });
          state.installed = state.installed.map(driver => driver.id === upgrade.id ? upgrade : driver);
          return lateSnapshot;
        }
        if (method === 'extensions.importLocal' && input.handleId === 'postgres-zip') {
          state.installed.push(postgres);
          return snapshot();
        }
        if (method === 'extensions.addSource') {
          await new Promise((resolve, reject) => { fixture.failSource = () => reject(new Error('远端目录不可用')); });
        }
        if (method === 'extensions.disable' && input.id === postgres.id) {
          state.installed = state.installed.map(driver => driver.id === postgres.id ? { ...driver, enabled: false } : driver);
          return snapshot();
        }
        throw new Error('Unexpected fixture method: ' + method);
      }
      openDriverMarket({ target: 'database', call, hasSettings: id => id === mysql.id || id === redis.id, onSettings: id => {
        if (id !== mysql.id) throw new Error('An operation on Redis is already in progress');
        fixture.settings++;
        return openDriverSettings({ title: 'MySQL 设置', fields: [], onSave: async () => {} });
      } });
    ` }
  })
  await page.route(`${origin}/**`, async route => {
    const file = new URL(route.request().url()).pathname.split('/').at(-1)
    if (file === 'index.html') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><link rel="stylesheet" href="./fixture.css"><script type="module" src="./fixture.js"></script>' })
    const output = outputFiles.find(item => item.path.endsWith(`/${file}`))
    if (!output) return route.fulfill({ status: 404 })
    return route.fulfill({ contentType: file.endsWith('.css') ? 'text/css' : 'application/javascript', body: output.text })
  })
  await page.goto(`${origin}/index.html`)

  const market = page.getByRole('dialog', { name: '驱动市场' })
  const exactButton = (scope, name) => scope.getByRole('button', { name, exact: true })
  const row = name => market.getByRole('listitem').filter({ hasText: name })
  const install = exactButton(row('Redis'), '安装此版本')
  await expect(install).toBeEnabled()
  await install.evaluate(button => { button.click(); button.click() })
  await expect(market.getByRole('status')).toContainText('1 项在线操作')
  await expect(install).toBeDisabled()
  await expect.poll(() => page.evaluate(() => window.marketFixture.calls.filter(method => method === 'extensions.install').length)).toBe(1)

  await market.getByText('已安装 (2)', { exact: true }).click()
  await expect(exactButton(row('Redis'), '设置')).toBeDisabled()
  await expect(exactButton(row('Redis'), '停用')).toBeDisabled()
  await exactButton(row('MySQL'), '设置').click()
  const settings = page.getByRole('dialog', { name: 'MySQL 设置' })
  await expect(settings).toBeVisible()
  await exactButton(settings, '取消').click()
  await exactButton(market, '导入 ZIP').evaluate(button => { button.click(); button.click() })
  await expect(row('PostgreSQL')).toBeVisible()
  await expect(market.getByRole('status')).toContainText('本地包已导入')
  expect(await page.evaluate(() => [window.marketFixture.picks, window.marketFixture.settings])).toEqual([1, 1])

  await page.evaluate(() => window.marketFixture.finishInstall())
  await expect(row('Redis')).toContainText('1.1.0')
  await expect(row('PostgreSQL')).toBeVisible()
  await expect(exactButton(row('Redis'), '停用')).toBeEnabled()

  await market.getByText('来源', { exact: true }).click()
  await market.getByPlaceholder('owner/repository').fill('other/drivers')
  await exactButton(market, '添加来源').click()
  await expect(exactButton(market, '添加来源')).toBeDisabled()
  await market.getByText('已安装 (3)', { exact: true }).click()
  await exactButton(row('PostgreSQL'), '停用').click()
  await expect(row('PostgreSQL')).toContainText('已停用')
  await page.evaluate(() => window.marketFixture.failSource())
  await expect(market.getByRole('status')).toContainText('远端目录不可用')
  await expect(row('PostgreSQL')).toContainText('已停用')
})
