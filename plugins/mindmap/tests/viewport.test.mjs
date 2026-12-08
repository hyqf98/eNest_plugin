/**
 * 思维导图 · viewport 的纯逻辑与组件验证
 * 运行：node --test tests/viewport.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { makeViewport, screenToWorld, worldToScreen, panBy, zoomAt, zoomTo, applyWheel, fitToBounds, centerOn, ZOOM_MIN, ZOOM_MAX } from '../src/js/viewport.mjs'

const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps

test('屏幕与世界坐标互逆', () => {
  const vp = { x: 137.5, y: -42.25, zoom: 1.75 }
  for (const [sx, sy] of [[0, 0], [100, 200], [-55.5, 999]]) {
    const w = screenToWorld(vp, sx, sy)
    const back = worldToScreen(vp, w.x, w.y)
    assert.ok(near(back.x, sx) && near(back.y, sy))
  }
})

test('以某点为锚缩放：该点下的世界坐标不动', () => {
  const vp = makeViewport(1200, 800)
  for (const factor of [1.1, 1 / 1.1, 2.5, 0.4]) {
    for (const [cx, cy] of [[600, 400], [120, 90], [1100, 760]]) {
      const before = screenToWorld(vp, cx, cy)
      const next = zoomAt(vp, cx, cy, factor)
      const after = screenToWorld(next, cx, cy)
      assert.ok(near(before.x, after.x) && near(before.y, after.y), `锚点 (${cx},${cy}) 缩放 ${factor} 后世界坐标应不变`)
    }
  }
})

test('缩放被限制在 0.2–4 之间', () => {
  const vp = { x: 0, y: 0, zoom: 1 }
  assert.equal(zoomAt(vp, 0, 0, 1000).zoom, ZOOM_MAX)
  assert.equal(zoomAt(vp, 0, 0, 0.0001).zoom, ZOOM_MIN)
  assert.equal(zoomAt({ ...vp, zoom: ZOOM_MAX }, 0, 0, 1.1).zoom, ZOOM_MAX, '到顶后不再放大')
})

test('zoomTo 以视口中心为锚', () => {
  const vp = makeViewport(1200, 800)
  const center = screenToWorld(vp, 600, 400)
  const next = zoomTo(vp, 2, 1200, 800)
  assert.equal(next.zoom, 2)
  const still = screenToWorld(next, 600, 400)
  assert.ok(near(center.x, still.x) && near(center.y, still.y))
  assert.equal(zoomTo(vp, 99, 1200, 800).zoom, ZOOM_MAX, '越界值被钳制')
})

test('⌘/Ctrl + 滚轮缩放；已到极限时返回 null', () => {
  const vp = makeViewport(1200, 800)
  const wheel = (over = {}) => ({ deltaX: 0, deltaY: -100, ctrlKey: false, metaKey: false, shiftKey: false, offsetX: 600, offsetY: 400, ...over })
  assert.ok(near(applyWheel(vp, wheel({ metaKey: true })).zoom, 1.1))
  assert.ok(near(applyWheel(vp, wheel({ ctrlKey: true })).zoom, 1.1))
  assert.ok(near(applyWheel(vp, wheel({ metaKey: true, deltaY: 100 })).zoom, 1 / 1.1))
  assert.equal(applyWheel({ ...vp, zoom: ZOOM_MAX }, wheel({ metaKey: true })), null, '放到最大后继续放大返回 null')
  assert.equal(applyWheel({ ...vp, zoom: ZOOM_MIN }, wheel({ metaKey: true, deltaY: 100 })), null, '缩到最小后继续缩小返回 null')
})

test('普通滚轮平移，不缩放', () => {
  const vp = makeViewport(1200, 800)
  const next = applyWheel(vp, { deltaX: 30, deltaY: -80, ctrlKey: false, metaKey: false, shiftKey: false, offsetX: 0, offsetY: 0 })
  assert.equal(next.zoom, 1)
  assert.ok(near(next.x, vp.x - 30) && near(next.y, vp.y + 80))
})

test('Shift + 滚轮把纵向滚动转成横向', () => {
  const vp = makeViewport(1200, 800)
  const next = applyWheel(vp, { deltaX: 0, deltaY: 120, ctrlKey: false, metaKey: false, shiftKey: true, offsetX: 0, offsetY: 0 })
  assert.equal(next.zoom, 1)
  assert.ok(near(next.x, vp.x - 120) && near(next.y, vp.y), '只横移、不纵移')
})

test('触控板横向滚动（deltaX）原样平移', () => {
  const vp = makeViewport(1200, 800)
  const next = applyWheel(vp, { deltaX: 50, deltaY: 0, ctrlKey: false, metaKey: false, shiftKey: false, offsetX: 0, offsetY: 0 })
  assert.ok(near(next.x, vp.x - 50) && near(next.y, vp.y))
})

test('fitToBounds：范围完整落进留边后的视口并居中', () => {
  const vp = makeViewport(1200, 800)
  const bounds = { x: -900, y: -300, w: 1800, h: 600 }
  const next = fitToBounds(vp, bounds, 1200, 800, { padding: 48 })
  const tl = worldToScreen(next, bounds.x, bounds.y)
  const br = worldToScreen(next, bounds.x + bounds.w, bounds.y + bounds.h)
  assert.ok(tl.x >= 48 - 1e-6 && tl.y >= 48 - 1e-6, `左上角 (${tl.x.toFixed(1)}, ${tl.y.toFixed(1)}) 应在留边之内`)
  assert.ok(br.x <= 1200 - 48 + 1e-6 && br.y <= 800 - 48 + 1e-6, `右下角 (${br.x.toFixed(1)}, ${br.y.toFixed(1)}) 应在留边之内`)
  assert.ok(near((tl.x + br.x) / 2, 600, 1e-6) && near((tl.y + br.y) / 2, 400, 1e-6), '范围应居中')
})

test('fitToBounds：小图不会放到超过 maxZoom', () => {
  const next = fitToBounds(makeViewport(1200, 800), { x: -50, y: -15, w: 100, h: 30 }, 1200, 800)
  assert.equal(next.zoom, 1.5)
})

test('fitToBounds：超大图缩到不低于 ZOOM_MIN', () => {
  const next = fitToBounds(makeViewport(1200, 800), { x: 0, y: 0, w: 1e7, h: 1e7 }, 1200, 800)
  assert.equal(next.zoom, ZOOM_MIN)
})

test('fitToBounds：无效范围或无效尺寸时原样返回', () => {
  const vp = makeViewport(1200, 800)
  assert.equal(fitToBounds(vp, null, 1200, 800), vp)
  assert.equal(fitToBounds(vp, { x: 0, y: 0, w: 0, h: 10 }, 1200, 800), vp)
  assert.equal(fitToBounds(vp, { x: 0, y: 0, w: 10, h: 10 }, 0, 0), vp)
})

test('centerOn：把一点移到视口正中，缩放不变', () => {
  const vp = { x: 100, y: 200, zoom: 1.3 }
  const next = centerOn(vp, { x: 40, y: -60 }, 1200, 800)
  assert.equal(next.zoom, 1.3)
  const onScreen = worldToScreen(next, 40, -60)
  assert.ok(near(onScreen.x, 600) && near(onScreen.y, 400))
})

test('panBy', () => {
  const vp = makeViewport(1200, 800)
  const next = panBy(vp, -25, 70)
  assert.ok(near(next.x, vp.x - 25) && near(next.y, vp.y + 70))
  assert.equal(vp.x, 600, '不改动原视口')
})

