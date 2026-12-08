/**
 * 思维导图 · palette 的纯逻辑与组件验证
 * 运行：node --test tests/palette.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { parseHex, parseColor, toHex, rgbToOklch, oklchToRgb, deriveBranchColors, mixRgb, contrastRatio, relativeLuminance, inkOn } from '../src/js/palette.mjs'


test('parseHex：3 位与 6 位、带不带 #', () => {
  assert.deepEqual(parseHex('#bd542b'), { r: 189, g: 84, b: 43 })
  assert.deepEqual(parseHex('bd542b'), { r: 189, g: 84, b: 43 })
  assert.deepEqual(parseHex('#fff'), { r: 255, g: 255, b: 255 })
  assert.equal(parseHex('#ff'), null)
  assert.equal(parseHex('zzzzzz'), null)
  assert.equal(parseHex(null), null)
})

test('parseColor：rgb() / rgba() / hsl()', () => {
  assert.deepEqual(parseColor('rgb(189, 84, 43)'), { r: 189, g: 84, b: 43 })
  assert.deepEqual(parseColor('rgba(1, 2, 3, 0.5)'), { r: 1, g: 2, b: 3 })
  assert.deepEqual(parseColor('rgb(1 2 3)'), { r: 1, g: 2, b: 3 })
  assert.ok(parseColor('hsl(30, 63%, 45%)'))
  assert.equal(parseColor('not a color'), null)
  assert.equal(parseColor(''), null)
})

test('toHex 补零并钳制越界', () => {
  assert.equal(toHex({ r: 0, g: 0, b: 0 }), '#000000')
  assert.equal(toHex({ r: 255.4, g: 300, b: -5 }), '#ffff00', '越界值钳制到 0–255')
  assert.equal(toHex({ r: 189, g: 84, b: 43 }), '#bd542b')
})

test('sRGB ↔ OKLCH 往返误差极小（公式正确性）', () => {
  let worst = 0
  for (let i = 0; i < 400; i += 1) {
    const rgb = { r: (i * 97) % 256, g: (i * 57 + 40) % 256, b: (i * 31 + 90) % 256 }
    const back = oklchToRgb(rgbToOklch(rgb))
    worst = Math.max(worst, Math.abs(back.r - rgb.r), Math.abs(back.g - rgb.g), Math.abs(back.b - rgb.b))
  }
  // 阈值取 0.001 个色阶：公开系数只有 10 位小数，往返到这个精度是正常浮点特性；
  // 系数抄错的话误差会大到 0.01 个色阶以上，这条断言照样能抓到。
  assert.ok(worst < 1e-3, `往返最大误差 ${worst}`)
})

test('OKLCH 已知值：纯白、纯黑、纯红', () => {
  assert.ok(Math.abs(rgbToOklch({ r: 255, g: 255, b: 255 }).L - 1) < 1e-6)
  assert.ok(Math.abs(rgbToOklch({ r: 255, g: 255, b: 255 }).C) < 1e-6)
  const red = rgbToOklch({ r: 255, g: 0, b: 0 })
  assert.ok(Math.abs(red.L - 0.6279554) < 1e-4 && Math.abs(red.H - 29.2339) < 1e-2, JSON.stringify(red))
})

test('分支色：八个互不相同、输出是合法 #hex', () => {
  for (const dark of [false, true]) {
    const colors = deriveBranchColors('#bd542b', { dark })
    assert.equal(colors.length, 8)
    assert.equal(new Set(colors).size, 8, `深色=${dark} 时分支色应互不相同`)
    for (const c of colors) assert.match(c, /^#[0-9a-f]{6}$/)
  }
})

test('分支色：明度被拉平（这是用 OKLCH 的目的）', () => {
  for (const dark of [false, true]) {
    const colors = deriveBranchColors('#bd542b', { dark }).map(parseHex)
    const L = colors.map(rgbToOklch).map(x => x.L)
    const spread = Math.max(...L) - Math.min(...L)
    assert.ok(spread < 0.03, `深色=${dark} 时明度极差 ${spread.toFixed(4)} 应 < 0.03`)
    const mean = L.reduce((a, b) => a + b) / L.length
    assert.ok(Math.abs(mean - (dark ? 0.72 : 0.52)) < 0.02, `平均明度 ${mean.toFixed(3)} 应接近目标`)
  }
})

test('分支色：相邻色相隔得开、不挤在一起', () => {
  for (const dark of [false, true]) {
    const hues = deriveBranchColors('#bd542b', { dark }).map(parseHex).map(rgbToOklch).map(x => x.H).sort((a, b) => a - b)
    let minGap = 360
    for (let i = 0; i < hues.length; i += 1) {
      const next = i + 1 < hues.length ? hues[i + 1] : hues[0] + 360
      minGap = Math.min(minGap, next - hues[i])
    }
    assert.ok(minGap >= 20, `深色=${dark} 时最小色相间隔 ${minGap.toFixed(1)}° 应 ≥ 20°`)
  }
})

test('分支色在各自背景上对比度可读', () => {
  const bgs = { light: parseHex('#f6f6f4'), dark: parseHex('#17191b') }
  for (const [mode, bg] of Object.entries(bgs)) {
    const colors = deriveBranchColors('#bd542b', { dark: mode === 'dark' }).map(parseHex)
    for (const c of colors) {
      const ratio = contrastRatio(c, bg)
      assert.ok(ratio >= 3, `${mode} 模式下 ${toHex(c)} 对背景对比度 ${ratio.toFixed(2)} 应 ≥ 3`)
    }
  }
})

test('强调色解析不了时回落到默认色，不产生 NaN', () => {
  const fallback = deriveBranchColors('garbage', { dark: false })
  const expected = deriveBranchColors('#bd542b', { dark: false })
  assert.deepEqual(fallback, expected)
  const darkFallback = deriveBranchColors(undefined, { dark: true })
  for (const c of darkFallback) assert.match(c, /^#[0-9a-f]{6}$/)
})

test('不同的强调色派生出不同的分支色（确实跟随主题）', () => {
  const copper = deriveBranchColors('#bd542b', { dark: false })
  const blue = deriveBranchColors('#2563eb', { dark: false })
  const teal = deriveBranchColors('#0d9488', { dark: false })
  assert.notDeepEqual(copper, blue)
  assert.notDeepEqual(copper, teal)
  // 第 0 个分支的色相应接近强调色本身
  const near = (accent, list) => {
    const a = rgbToOklch(parseHex(accent)).H, b = rgbToOklch(parseHex(list[0])).H
    return Math.min(Math.abs(a - b), 360 - Math.abs(a - b))
  }
  assert.ok(near('#bd542b', copper) < 1, '第 0 个分支色相应等于强调色色相')
})

test('极端强调色（纯白、纯黑）也能派生，不崩溃', () => {
  for (const accent of ['#ffffff', '#000000', '#808080']) {
    for (const dark of [false, true]) {
      for (const c of deriveBranchColors(accent, { dark })) assert.match(c, /^#[0-9a-f]{6}$/)
    }
  }
})

test('mixRgb 与 contrastRatio', () => {
  assert.deepEqual(mixRgb({ r: 0, g: 0, b: 0 }, { r: 100, g: 100, b: 100 }, 0.25), { r: 25, g: 25, b: 25 })
  assert.deepEqual(mixRgb({ r: 0, g: 0, b: 0 }, { r: 100, g: 0, b: 0 }, 5), { r: 100, g: 0, b: 0 }, 't 越界时钳制')
  const white = { r: 255, g: 255, b: 255 }, black = { r: 0, g: 0, b: 0 }
  assert.ok(Math.abs(contrastRatio(white, black) - 21) < 0.01)
  assert.ok(Math.abs(relativeLuminance(white) - 1) < 1e-9)
  assert.ok(Math.abs(relativeLuminance(black)) < 1e-9)
})

test('inkOn：浅底给深字、深底给浅字', () => {
  const onWhite = inkOn({ r: 255, g: 255, b: 255 })
  assert.ok(relativeLuminance(onWhite) < 0.2, `白底上的字应是深色，实际亮度 ${relativeLuminance(onWhite).toFixed(3)}`)
  const onBlack = inkOn({ r: 20, g: 20, b: 20 })
  assert.ok(relativeLuminance(onBlack) > 0.8, `黑底上的字应是浅色，实际亮度 ${relativeLuminance(onBlack).toFixed(3)}`)
})

test('inkOn：任意灰阶背景上的对比度都够读（验证注释里的 4.61）', () => {
  // 扫一遍灰阶，找出「所选墨色对背景」的最差对比度。
  let worst = Infinity, worstAt = 0
  for (let v = 0; v <= 255; v += 1) {
    const bg = { r: v, g: v, b: v }
    const ratio = contrastRatio(inkOn(bg), bg)
    if (ratio < worst) { worst = ratio; worstAt = v }
  }
  console.log(`    最差对比度 ${worst.toFixed(2)}:1（背景灰阶 ${worstAt}）`)
  assert.ok(worst >= 4.5, `最差对比度 ${worst.toFixed(2)} 应 ≥ 4.5`)
})

