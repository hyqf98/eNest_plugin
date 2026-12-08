/**
 * 思维导图 · theme 的纯逻辑与组件验证
 * 运行：node --test tests/theme.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { setupDom } from './dom-env.mjs'
import { readTheme, exportTheme, sceneThemeKey } from '../src/js/theme.js'

const env = await setupDom()
const fakeRoot = vars => ({ getPropertyValue: name => vars[name] ?? '' })
const setMode = mode => { env.document.documentElement.dataset.theme = mode }

test('读到壳注入的令牌', () => {
  setMode('light')
  const theme = readTheme(fakeRoot({ '--accent': '#bd542b', '--surface': '#ffffff', '--text': '#292c2e', '--text-2': '#666c70', '--border': 'rgba(0,0,0,.1)', '--bg': '#f6f6f4', '--font': 'Inter' }))
  assert.deepEqual(theme, { dark: false, accent: '#bd542b', surface: '#ffffff', text: '#292c2e', text2: '#666c70', border: 'rgba(0,0,0,.1)', bg: '#f6f6f4', fontFamily: 'Inter' })
})

test('深色模式取自 html 的 data-theme', () => {
  setMode('dark')
  assert.equal(readTheme(fakeRoot({})).dark, true)
  assert.equal(readTheme(fakeRoot({})).accent, '#e98654', '深色兜底强调色')
  setMode('light')
  assert.equal(readTheme(fakeRoot({})).dark, false)
  setMode('')
  assert.equal(readTheme(fakeRoot({})).dark, false, '没有属性时按浅色')
})

test('变量缺失时用兜底值，不会出现空字符串', () => {
  for (const mode of ['light', 'dark']) {
    setMode(mode)
    const theme = readTheme(fakeRoot({}))
    for (const key of ['accent', 'surface', 'text', 'text2', 'border', 'bg']) assert.ok(theme[key], `${mode} 模式下 ${key} 应有值`)
  }
})

test('取值两端的空白被去掉', () => {
  setMode('light')
  assert.equal(readTheme(fakeRoot({ '--accent': '  #123456  ' })).accent, '#123456')
})

test('exportTheme 只保留导出要用的四个字段', () => {
  const theme = { dark: true, accent: '#e98654', surface: '#1e2126', text: '#eef0f3', text2: '#c3c8d0', border: 'x', bg: 'y', fontFamily: 'z' }
  assert.deepEqual(exportTheme(theme), { surface: '#1e2126', text: '#eef0f3', text2: '#c3c8d0', dark: true })
})

test('sceneThemeKey：换强调色或深浅要重算，只换字体不算', () => {
  const theme = { dark: true, accent: '#e98654', surface: '#1e2126', text: '#eef0f3', text2: '#c3c8d0', border: 'x', bg: 'y', fontFamily: 'z' }
  assert.equal(sceneThemeKey(theme), 'd:#e98654:#1e2126')
  assert.equal(sceneThemeKey({ ...theme, fontFamily: 'other' }), sceneThemeKey(theme), '字体变化由量宽缓存单独处理')
  assert.equal(sceneThemeKey({ ...theme, text: '#111' }), sceneThemeKey(theme), '只影响文字色、不影响分支色的变化不重算')
  assert.notEqual(sceneThemeKey({ ...theme, accent: '#000000' }), sceneThemeKey(theme), '换强调色要重算')
  assert.notEqual(sceneThemeKey({ ...theme, dark: false, surface: '#ffffff' }), sceneThemeKey(theme), '切深浅要重算')
})

await env.unmount()
