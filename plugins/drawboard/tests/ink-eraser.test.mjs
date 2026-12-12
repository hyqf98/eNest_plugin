import assert from 'node:assert/strict'
import test from 'node:test'
import { eraseInkSplit } from '../src/js/objects.mjs'

test('快速落笔的两点之间可局部擦除，断点保留压感', () => {
  const ink = { points: [{ x: 0, y: 10, p: 0 }, { x: 100, y: 10, p: 1 }] }
  const previous = structuredClone(ink)
  const { pieces } = eraseInkSplit(ink, 30, 10, 5)
  assert.deepEqual(pieces, [
    [ink.points[0], { x: 25, y: 10, p: 0.25 }],
    [{ x: 35, y: 10, p: 0.35 }, ink.points[1]],
  ])
  assert.deepEqual(ink, previous)
})

test('擦除跨越折点和重复采样点时保留两侧的连续笔迹', () => {
  const points = [-30, -20, -4, 0, 0, 2, 10, 40].map(value => ({ x: 0, y: value }))
  const { pieces } = eraseInkSplit({ points }, 0, 0, 10)
  assert.deepEqual(pieces.map(piece => piece.map(point => point.y)), [[-30, -20, -10], [10, 40]])
})

test('相切、落空和重复擦同一处不会产生额外笔迹', () => {
  const ink = { points: [{ x: 0, y: 0 }, { x: 80, y: 0 }] }
  assert.equal(eraseInkSplit(ink, 40, 8, 8), null)
  assert.equal(eraseInkSplit(ink, 100, 0, 8), null)
  const { pieces } = eraseInkSplit(ink, 60, 0, 8)
  for (const points of pieces) assert.equal(eraseInkSplit({ points }, 60, 0, 8), null)
})

test('可完整擦除点和短笔画', () => {
  for (const points of [[{ x: 0, y: 0 }], [{ x: -2, y: -2 }, { x: 2, y: 2 }]]) {
    assert.deepEqual(eraseInkSplit({ points }, 0, 0, 5), { removed: true, pieces: [] })
  }
})
