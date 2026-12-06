import assert from 'node:assert/strict'
import { before, test } from 'node:test'

// surfaces.js 在模块求值时读取 window.enest；沿用 region-capture 的做法，导入前临时注入桥对象。
let toDesktopBounds
before(async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { enest: {} } })
  try { ({ toDesktopBounds } = await import('../src/lib/surfaces.js')) }
  finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else delete globalThis.window
  }
})

const display = (scaleFactor, bounds) => ({ id: 7, scaleFactor, bounds, workArea: bounds })

test('device pixels map back onto the display they were selected on', () => {
  const primary = display(1, { x: 0, y: 0, width: 1920, height: 1080 })
  assert.deepEqual(toDesktopBounds({ x: 100, y: 200, width: 300, height: 50 }, primary), { x: 100, y: 200, width: 300, height: 50 })
})

test('a scaled display places the pin at the same physical spot as the selection', () => {
  // 125%：屏内 500×250 设备像素是 400×200 DIP。
  const laptop = display(1.25, { x: 0, y: 0, width: 1536, height: 864 })
  assert.deepEqual(toDesktopBounds({ x: 500, y: 250, width: 500, height: 250 }, laptop), { x: 400, y: 200, width: 400, height: 200 })
  // 150%：选区不落在整数 DIP 上时保留小数，由宿主取整，不在这里丢精度。
  const hidpi = display(1.5, { x: 0, y: 0, width: 1280, height: 720 })
  assert.deepEqual(toDesktopBounds({ x: 301, y: 3, width: 603, height: 9 }, hidpi), { x: 200.66666666666666, y: 2, width: 402, height: 6 })
})

test('a secondary display with a negative origin offsets the pin into that display', () => {
  const left = display(2, { x: -2560, y: -1440, width: 2560, height: 1440 })
  assert.deepEqual(toDesktopBounds({ x: 200, y: 400, width: 800, height: 600 }, left), { x: -2460, y: -1240, width: 400, height: 300 })
})

test('a missing display or scale falls back to an unscaled primary origin', () => {
  assert.deepEqual(toDesktopBounds({ x: 10, y: 20, width: 30, height: 40 }, undefined), { x: 10, y: 20, width: 30, height: 40 })
  assert.deepEqual(toDesktopBounds({ x: 10, y: 20, width: 30, height: 40 }, { id: 1 }), { x: 10, y: 20, width: 30, height: 40 })
})
