import assert from 'node:assert/strict'
import test from 'node:test'
import { copyTarget } from '../../packages/native-surfaces/assets/pin-bar.js'

test('Ctrl+C copies selected text only while selecting and only when something is selected', () => {
  assert.equal(copyTarget(true, '订单号 2026'), 'text')
  assert.equal(copyTarget(true, ''), 'image')
  // 只选中空白不算选中文字，避免复制出一个看不见的空格而让用户以为复制失败。
  assert.equal(copyTarget(true, '   \n '), 'image')
  assert.equal(copyTarget(false, '拖动模式下残留的选区'), 'image')
  assert.equal(copyTarget(undefined, undefined), 'image')
})
