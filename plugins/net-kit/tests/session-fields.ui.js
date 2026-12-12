import { expect, test } from '@playwright/test'
import { installPreviewFixture } from '../../../scripts/preview-fixture.mjs'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(installPreviewFixture, { pluginId: 'net-kit' })
  await page.goto('/plugins/net-kit/index.html')
  await page.evaluate(() => {
    window.enest.clipboard.writeText = async text => { window.copied = text }
  })
})

test('连续键入请求头后切换页签，表单和导出内容保持一致', async ({ page }) => {
  await page.setViewportSize({ width: 821, height: 510 })
  const address = page.getByLabel('请求 URL')
  await address.pressSequentially('example.invalid')
  await expect(address).toHaveValue('example.invalid')
  await page.locator('[data-t="headers"]').click()
  await page.locator('.nk-kv-add').click()
  const name = page.getByLabel('请求头名称 1')
  const value = page.getByLabel('请求头值 1')
  await name.pressSequentially('example')
  await value.pressSequentially('preview')
  await page.locator('[data-t="params"]').click()
  await page.locator('[data-t="headers"]').click()
  await expect(name).toHaveValue('example')
  await expect(value).toHaveValue('preview')
  expect((await name.boundingBox()).width).toBeGreaterThan(60)
  await page.getByRole('button', { name: '请求构建更多操作' }).click()
  await page.getByText('导出 curl', { exact: true }).click()
  expect(await page.evaluate(() => window.copied)).toContain('example: preview')
})

test('窄窗切换断言类型只显示对应字段，并保留已输入的值', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 240 })
  await page.locator('[data-t="asserts"]').click()
  await page.locator('.nk-asserts > button').click()
  const expected = page.getByLabel('期望值')
  await expected.clear()
  await expected.pressSequentially('201')
  const selector = page.locator('.nk-assert .pk-select-trigger')
  await selector.click()
  await page.getByRole('option', { name: 'JSONPath 存在', exact: true }).click()
  const path = page.getByLabel('JSONPath')
  await path.pressSequentially('$.data')
  await expect(path).toHaveValue('$.data')
  await expect(expected).toHaveCount(0)
  await selector.click()
  await page.getByRole('option', { name: '状态码等于', exact: true }).click()
  await expect(expected).toHaveValue('201')
  await expect(path).toHaveCount(0)
  await page.locator('.nk-assert .del').click()
  await expect(page.locator('.nk-assert')).toHaveCount(0)
})
