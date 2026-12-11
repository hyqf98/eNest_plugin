/**
 * Hosts 管理 · 右下角悬浮按钮做什么、显不显示
 * 运行：node --test tests/fab.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { fabAction, isLive } from '../src/js/fab.js'
import { COMMON_ID, SYSTEM_ID } from '../src/js/model.js'

const ENV = 'env-a'
const OTHER = 'env-b'

test('看一个没生效的环境、没有未保存内容：按钮是「切换」', () => {
  assert.deepEqual(fabAction({ selected: ENV, dirty: false, switchedTo: OTHER }), { action: 'switch', label: '切换到此环境' })
})

test('有未保存内容时，无论看的是什么环境，按钮都是「保存」', () => {
  assert.deepEqual(fabAction({ selected: ENV, dirty: true, switchedTo: OTHER }), { action: 'save', label: '保存' })
})

test('已生效的环境没有未保存内容时不显示按钮', () => {
  assert.equal(fabAction({ selected: ENV, dirty: false, switchedTo: ENV }), null)
})

test('已生效的环境有未保存内容时仍然可以保存', () => {
  assert.deepEqual(fabAction({ selected: ENV, dirty: true, switchedTo: ENV }), { action: 'save', label: '保存' })
})

test('公共内容不能单独切换；有未保存内容时可以保存', () => {
  assert.equal(fabAction({ selected: COMMON_ID, dirty: false, switchedTo: null }), null)
  assert.deepEqual(fabAction({ selected: COMMON_ID, dirty: true, switchedTo: null }), { action: 'save', label: '保存' })
})

test('系统当前没有未保存内容时不显示按钮；有改动时是「保存到系统」', () => {
  assert.equal(fabAction({ selected: SYSTEM_ID, dirty: false, switchedTo: null }), null)
  assert.deepEqual(fabAction({ selected: SYSTEM_ID, dirty: true, switchedTo: null }), { action: 'saveSystem', label: '保存到系统' })
})

test('从来没切换过时，任何环境都可以切换', () => {
  assert.equal(fabAction({ selected: ENV, dirty: false, switchedTo: null })?.action, 'switch')
})

test('保存到系统要密码，保存到插件不要：两者的动作名必须不同', () => {
  const save = fabAction({ selected: ENV, dirty: true, switchedTo: null })
  const saveSystem = fabAction({ selected: SYSTEM_ID, dirty: true, switchedTo: null })
  assert.notEqual(save.action, saveSystem.action)
})

test('生效标记只落在已写入系统的那个环境上', () => {
  assert.equal(isLive(ENV, ENV), true)
  assert.equal(isLive(OTHER, ENV), false)
  assert.equal(isLive(ENV, null), false)
  assert.equal(isLive(COMMON_ID, COMMON_ID), false, '公共不是环境，即使 id 相同也不显示生效标记')
})
