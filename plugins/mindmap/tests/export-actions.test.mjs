/**
 * 思维导图 · export-actions 的纯逻辑与组件验证
 * 运行：node --test tests/export-actions.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createCanvas, Path2D } from '@napi-rs/canvas'
import { exportAs, formatLabel, EXPORT_THEMES } from '../src/js/exportActions.js'
import { buildScene } from '../src/js/scene.mjs'
import { makeMap } from '../src/js/model.mjs'
import { resetFontCache } from '../src/js/measure.mjs'
import { toMarkdownHeadings, toPlainText } from '../src/js/outline.mjs'
import { toFreeMind } from '../src/js/freemind.mjs'
resetFontCache({ context: createCanvas(8, 8).getContext('2d'), root: { getPropertyValue: () => '' } })

// 假 kit：记录每次保存调用，可配置返回值
function fakeKit({ textResult = { ok: true, path: '/tmp/x' }, fileResult = { ok: true, path: '/tmp/y' }, failWith = null } = {}) {
  const calls = []
  return {
    calls,
    async saveText(defaultName, content) { calls.push({ kind: 'text', defaultName, content }); if (failWith) throw failWith; return textResult },
    async saveFile(defaultName, dataUrl) { calls.push({ kind: 'file', defaultName, dataUrl }); if (failWith) throw failWith; return fileResult },
  }
}
const N = (text, children = []) => ({ text, children })
const doc = makeMap({ name: '我的/导图: 2026?', root: N('中心', [N('甲', [N('甲一')]), N('乙')]) })
const sceneFor = d => buildScene(d, { accent: '#bd542b' })
// Node 里没有页面的画布：显式指定用 @napi-rs/canvas
globalThis.Path2D = Path2D
const canvasFactory = (w, h) => createCanvas(w, h)
const stamp = (() => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}` })()


await test('Markdown：内容来自 toMarkdownHeadings，文件名安全、带日期', async () => {
  const kit = fakeKit()
  const r = await exportAs('markdown', doc, { kit, sceneFor })
  assert.deepEqual(r, { ok: true, format: 'markdown', path: '/tmp/x' })
  assert.equal(kit.calls.length, 1)
  assert.equal(kit.calls[0].defaultName, `我的_导图_ 2026_-${stamp}.md`, '文件名里的 / : ? 换成下划线')
  assert.equal(kit.calls[0].content, toMarkdownHeadings(doc.root))
})

await test('纯文本：缩进两个空格', async () => {
  const kit = fakeKit()
  await exportAs('text', doc, { kit, sceneFor })
  assert.equal(kit.calls[0].defaultName.endsWith('.txt'), true)
  assert.equal(kit.calls[0].content, toPlainText(doc.root))
})

await test('FreeMind：.mm 文件', async () => {
  const kit = fakeKit()
  await exportAs('freemind', doc, { kit, sceneFor })
  assert.equal(kit.calls[0].defaultName.endsWith('.mm'), true)
  assert.equal(kit.calls[0].content, toFreeMind(doc.root))
})

await test('SVG：自包含的 SVG 文本，背景跟随深浅色', async () => {
  const lightKit = fakeKit(), darkKit = fakeKit()
  await exportAs('svg', doc, { kit: lightKit, sceneFor, dark: false })
  await exportAs('svg', doc, { kit: darkKit, sceneFor, dark: true })
  assert.equal(lightKit.calls[0].defaultName.endsWith('.svg'), true)
  assert.match(lightKit.calls[0].content, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
  assert.ok(lightKit.calls[0].content.includes(EXPORT_THEMES.light.surface), '浅色背景')
  assert.ok(darkKit.calls[0].content.includes(EXPORT_THEMES.dark.surface), '深色背景')
  assert.ok(darkKit.calls[0].content.includes('中心'))
})

await test('PNG：走 saveFile，data URL 是 PNG', async () => {
  const kit = fakeKit()
  const r = await exportAs('png', doc, { kit, sceneFor, scale: 1, canvasFactory })
  assert.equal(r.ok, true)
  assert.ok(r.width > 0 && r.height > 0, '回传图片尺寸')
  assert.equal(kit.calls[0].kind, 'file')
  assert.equal(kit.calls[0].defaultName.endsWith('.png'), true)
  assert.match(kit.calls[0].dataUrl, /^data:image\/png;base64,/)
})

await test('用户在保存框取消：ok 为 false 且标记 canceled，不算错误', async () => {
  for (const kind of ['markdown', 'text', 'freemind', 'svg', 'png']) {
    const kit = fakeKit({ textResult: null, fileResult: null })
    const r = await exportAs(kind, doc, { kit, sceneFor, scale: 1, canvasFactory })
    assert.deepEqual(r, { ok: false, canceled: true, format: kind }, kind)
  }
})

await test('保存失败：异常向上抛，由界面提示', async () => {
  const kit = fakeKit({ failWith: new Error('disk full') })
  await assert.rejects(() => exportAs('markdown', doc, { kit, sceneFor }), /disk full/)
  await assert.rejects(() => exportAs('png', doc, { kit, sceneFor, scale: 1, canvasFactory }), /disk full/)
})

await test('没有可导出的场景时返回错误而不是崩溃', async () => {
  const kit = fakeKit()
  const r = await exportAs('png', doc, { kit, scene: null, sceneFor: null })
  assert.equal(r.ok, false)
  assert.match(r.error, /没有可导出的内容/)
  assert.equal(kit.calls.length, 0, '不应弹出保存框')
})

await test('导图名为空时文件名用「导图」', async () => {
  const kit = fakeKit()
  await exportAs('text', { ...doc, name: '' }, { kit, sceneFor })
  assert.ok(kit.calls[0].defaultName.startsWith('导图-'), kit.calls[0].defaultName)
})

await test('每种格式都有说明文字', () => {
  for (const kind of ['png', 'svg', 'markdown', 'freemind', 'text']) assert.ok(formatLabel[kind], `${kind} 缺少说明`)
})

