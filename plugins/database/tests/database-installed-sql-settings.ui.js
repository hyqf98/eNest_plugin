import { test, expect } from '@playwright/test'
import { connect, fixture, navigate, setQuery } from './database-fixture.js'
import { driverManifests } from './driver-manifests.fixture.mjs'

async function openCompletionSettings(page) {
  await navigate(page, 'settings')
  await page.locator('[data-settings-jump="settings-completion"]').click()
  const settings = page.locator('#settings-completion')
  await expect(settings.getByRole('heading', { name: 'SQL 补全', exact: true })).toBeInViewport()
  return settings
}

async function monacoQuery(page, suggest = false) {
  return page.evaluate(async suggest => {
    const entry = performance.getEntriesByType('resource').find(resource => /\/assets\/app\/monaco-[^/]+\.js$/.test(resource.name))
    const { monaco } = await import(entry.name)
    const editor = monaco.editor.getEditors()[0]
    if (suggest) {
      editor.setPosition(editor.getModel().getPositionAt(editor.getValue().length))
      editor.focus()
      editor.trigger('test', 'editor.action.triggerSuggest', {})
    }
    return editor.getValue()
  }, suggest)
}

test('installed SQL dialects scope saved completion settings in preview and Monaco', async ({ page }) => {
  const worker = page.waitForEvent('worker', { predicate: worker => /\/engineWorker-/.test(worker.url()) })
  const drivers = driverManifests.filter(driver => ['sqlite', 'mysql', 'redis'].includes(driver.id))
  await fixture(page, 'shell', { connectionDriver: 'sqlite', drivers })
  await connect(page)
  const settings = await openCompletionSettings(page)
  const delay = settings.getByLabel('提示延迟（毫秒）')
  const keywordCase = settings.getByRole('combobox', { name: '关键词大小写', exact: true })
  await delay.fill('120')
  await keywordCase.click()
  await settings.getByRole('option', { name: '小写', exact: true }).click()

  const functions = settings.locator('[data-custom-functions]')
  await expect(functions.getByRole('button', { name: '新建函数', exact: true })).toBeHidden()
  await settings.locator('summary').filter({ hasText: /^字段组、查询模板、函数、枚举与局部规则/ }).click()
  await functions.getByRole('button', { name: '新建函数', exact: true }).click()
  await functions.getByLabel('函数名称').fill('ENEST_DISPLAY_LABEL')
  await functions.getByLabel('函数签名').fill('ENEST_DISPLAY_LABEL(display_value)')
  await functions.locator('summary').filter({ hasText: /^适用方言/ }).click()
  const dialects = await functions.locator('[data-function-dialect]').evaluateAll(items => items.map(item => item.dataset.functionDialect).sort())
  expect(dialects).toEqual(['mysql', 'sqlite'])
  await functions.getByRole('checkbox', { name: 'sqlite', exact: true }).check()

  await settings.getByText('补全试验区', { exact: true }).click()
  const preview = settings.locator('[data-completion-playground]')
  const previewDialect = preview.getByRole('combobox', { name: '方言', exact: true })
  await previewDialect.click()
  expect((await preview.getByRole('option').allTextContents()).sort()).toEqual(['mysql', 'sqlite', '通用 SQL'])
  await preview.getByRole('option', { name: 'mysql', exact: true }).click()
  await expect(previewDialect).toHaveText('mysql')
  await previewDialect.click()
  await preview.getByRole('option', { name: 'sqlite', exact: true }).click()
  await expect(previewDialect).toHaveText('sqlite')
  await preview.getByLabel('SQL（用 | 指定光标位置）').fill('SELECT ENEST_DIS|')
  await preview.getByRole('button', { name: '刷新建议' }).click()
  await expect(preview.getByRole('button', { name: /^ENEST_DISPLAY_LABEL/ })).toBeVisible()

  await settings.getByRole('button', { name: '保存智能提示设置' }).click()
  await expect(settings.locator('[data-save-state]')).toContainText('已保存')
  await page.reload()
  await connect(page)
  await openCompletionSettings(page)
  await expect(delay).toHaveValue('120')
  await expect(keywordCase).toHaveText('小写')

  await page.getByRole('button', { name: '返回查询', exact: true }).click()
  await setQuery(page, 'SELECT ENEST_DIS')
  await monacoQuery(page, true)
  await expect(page.locator('.suggest-widget.visible .label-name').filter({ hasText: /^ENEST_DISPLAY_LABEL$/ })).toBeVisible()
  await page.keyboard.press('Tab')
  await expect.poll(() => monacoQuery(page)).toBe('SELECT ENEST_DISPLAY_LABEL(display_value)')
  expect((await worker).url()).toContain('/engineWorker-')
  expect(await page.evaluate(() => window.__calls.some(([method]) => method === 'execute'))).toBe(false)
})
