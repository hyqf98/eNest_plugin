/**
 * 思维导图 · measure 的纯逻辑与组件验证
 * 运行：node --test tests/measure.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { wrapText, measureNode, sizeOf, STYLE, resetFontCache, marksWidth } from '../src/js/measure.mjs'

// 假量宽：每个字符 10 宽，便于手算
const width10 = text => [...text].length * 10

/* ---------- 折行规则（假量宽，精确可控） ---------- */
test('短文字不折行', () => {
  assert.deepEqual(wrapText('短文字', 1000, width10), ['短文字'])
  assert.deepEqual(wrapText('hello world', 1000, width10), ['hello world'])
})

test('中文逐字断行，每行不超宽', () => {
  const lines = wrapText('一二三四五六七八九十', 50, width10)
  assert.deepEqual(lines, ['一二三四五', '六七八九十'])
  for (const line of lines) assert.ok(width10(line) <= 50)
})

test('英文按单词断行，宽度够时从不从单词中间切', () => {
  // 每字符 10 宽：maxWidth 100 放得下 10 个字符。
  assert.deepEqual(wrapText('alpha beta gamma', 100, width10), ['alpha beta', 'gamma'])
  assert.deepEqual(wrapText('one two three four', 80, width10), ['one two', 'three', 'four'])
  // 两个单词加空格 13 个字符放不进 100，但各自都放得下 → 各占一行，不被切开。
  assert.deepEqual(wrapText('abcdefghij klmnopqrst', 100, width10), ['abcdefghij', 'klmnopqrst'])
})

test('宽度连一个单词都放不下时只能硬切', () => {
  // maxWidth 30 只放得下 3 个字符，而 three 有 5 个。
  const lines = wrapText('one two three four', 30, width10)
  assert.deepEqual(lines, ['one', 'two', 'thr', 'ee', 'fou', 'r'])
  for (const line of lines) assert.ok(width10(line) <= 30)
})

test('单个单词超宽时硬切', () => {
  // maxWidth 35 放得下 3 个字符：10 个字符切成 3+3+3+1。
  const lines = wrapText('abcdefghij', 35, width10)
  assert.deepEqual(lines, ['abc', 'def', 'ghi', 'j'])
  for (const line of lines) assert.ok(width10(line) <= 35)
})

test('换行符强制断行', () => {
  assert.deepEqual(wrapText('第一行\n第二行', 1000, width10), ['第一行', '第二行'])
  assert.deepEqual(wrapText('a\n\nb', 1000, width10), ['a', '', 'b'])
})

test('中英混排', () => {
  const lines = wrapText('使用 React 与 Vue 两种框架', 90, width10)
  for (const line of lines) assert.ok(width10(line) <= 90, `「${line}」宽 ${width10(line)} 应 ≤ 90`)
  assert.equal(lines.join('').replace(/\s/g, ''), '使用React与Vue两种框架', '折行不应丢字')
})

test('行尾空格被去掉，不占下一行的宽度', () => {
  // maxWidth 20 放得下 2 个字符：aa 一行，空格放不下被丢，bb 另起一行。
  assert.deepEqual(wrapText('aa   bb', 20, width10), ['aa', 'bb'])
  // 宽度足够时，多个空格只留一个。
  assert.deepEqual(wrapText('aa   bb', 1000, width10), ['aa bb'])
})

test('连续空格合并成一个、不造出空行', () => {
  assert.deepEqual(wrapText('a    b', 1000, width10), ['a b'])
  assert.deepEqual(wrapText('  a  ', 1000, width10), ['a'], '行首行尾的空格被去掉')
})

test('空文字与空白', () => {
  assert.deepEqual(wrapText('', 100, width10), [''])
  assert.deepEqual(wrapText('   ', 100, width10), [''])
  assert.deepEqual(wrapText(null, 100, width10), [''])
})

test('单个字符就超宽时也不会死循环', () => {
  // maxWidth 5 连一个 10 宽的字符都放不下：只能一行一个，不丢字也不卡死。
  assert.deepEqual(wrapText('一二三', 5, width10), ['一', '二', '三'])
  assert.deepEqual(wrapText('abc', 5, width10), ['a', 'b', 'c'])
})

test('折行不丢字、不改顺序（随机压力）', () => {
  const alphabet = ['a', 'b', '中', '文', ' ', '，', 'X', '9']
  let seed = 7
  const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  for (let round = 0; round < 500; round += 1) {
    const text = Array.from({ length: 1 + Math.floor(rand() * 40) }, () => alphabet[Math.floor(rand() * alphabet.length)]).join('')
    const max = 10 + Math.floor(rand() * 8) * 10
    const lines = wrapText(text, max, width10)
    assert.equal(lines.join('').replace(/\s/g, ''), text.replace(/\s/g, ''), `原文「${text}」折行后丢字或乱序`)
    for (const line of lines) assert.ok(width10(line) <= max, `「${line}」宽 ${width10(line)} 超 ${max}`)
  }
})

/* ---------- 真实字宽（@napi-rs/canvas，仓库已有） ---------- */
const { createCanvas } = await import('@napi-rs/canvas')
const real = createCanvas(8, 8).getContext('2d')
resetFontCache({ context: real, root: { getPropertyValue: () => '' } })
const node = (text, extra = {}) => ({ text, note: '', link: '', tags: [], priority: 'none', collapsed: false, children: [], ...extra })

test('真实字宽：节点宽度装得下最长的一行', () => {
  for (const depth of [0, 1, 2, 5]) {
    for (const text of ['中心主题', '一个相当长的一级分支名称，需要折行处理', 'Mixed 中英文 With English Words And More', '短']) {
      const box = measureNode(node(text), depth)
      real.font = `${[650, 600, 550, 450, 450, 450][Math.min(depth, 5)]} ${[1.5, 1.17, 1.08, 1, 1, 1][Math.min(depth, 5)] * 13}px sans-serif`
      const widest = Math.max(...box.lines.map(line => real.measureText(line).width))
      assert.ok(widest + box.padX * 2 <= box.w + 0.51, `深度 ${depth}「${text.slice(0, 12)}…」文字宽 ${widest.toFixed(1)} 加内边距超过节点宽 ${box.w}`)
    }
  }
})

test('真实字宽：折行后的每行都不超过最大文字宽度', () => {
  const text = '这是一段非常长的主题文字，用来验证折行之后每一行的宽度都不会超过设定的最大文字宽度，包括英文 words and phrases 混排的情况。'
  for (let depth = 0; depth < 6; depth += 1) {
    const box = measureNode(node(text), depth)
    assert.ok(box.lines.length > 1, '长文字应折成多行')
    real.font = `${[650, 600, 550, 450, 450, 450][depth]} ${[1.5, 1.17, 1.08, 1, 1, 1][depth] * 13}px sans-serif`
    const limit = STYLE.maxTextWidth[Math.min(depth, STYLE.maxTextWidth.length - 1)]
    for (const line of box.lines) assert.ok(real.measureText(line).width <= limit + 0.51, `深度 ${depth} 的「${line}」超宽`)
  }
})

test('高度随行数增长', () => {
  const one = measureNode(node('短'), 2)
  const many = measureNode(node('一二三四五六七八九十一二三四五六七八九十'), 2)
  assert.ok(many.h > one.h)
  assert.equal(one.lines.length, 1)
})

test('标记按实际个数占宽；折叠标记画在节点外侧，不占宽度', () => {
  // 没有标记时右侧留 STYLE.tail(4)；有标记时留标记区，不再另加余量。
  const plain = measureNode(node('标题'), 2)
  const one = measureNode(node('标题', { note: '备注' }), 2)
  const two = measureNode(node('标题', { note: '备注', link: 'https://a.b' }), 2)
  const four = measureNode(node('标题', { note: 'n', link: 'https://a.b', tags: ['x'], priority: 'high' }), 2)
  const textPart = plain.w - STYLE.tail
  assert.ok(one.w > plain.w, '有一个标记时比没有标记宽')
  assert.ok(two.w > one.w, '两个标记比一个宽')
  assert.ok(four.w > two.w, '四个标记比两个宽')
  assert.equal(one.w - textPart, marksWidth(['note']), '宽度 = 文字与内边距 + 一个标记区')
  assert.equal(four.w - textPart, marksWidth(['priority', 'tags', 'link', 'note']), '宽度 = 文字与内边距 + 四个标记区')
  assert.equal(one.markerWidth, marksWidth(['note']))
  assert.deepEqual(one.markList, ['note'])
  assert.deepEqual(four.markList, ['priority', 'tags', 'link', 'note'], '标记顺序固定')
  // 折叠的小圆点画在节点边缘外侧：折叠本身不让节点变宽。
  const collapsed = measureNode(node('标题', { collapsed: true }), 2)
  assert.equal(collapsed.w, plain.w, '折叠标记不占节点内部宽度')
})

test('sizeOf 返回布局要的 { w, h }', () => {
  const { w, h } = sizeOf(node('任意'), 1)
  assert.ok(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0)
})

test('字号跟随 --font-size-base', () => {
  resetFontCache({ context: real, root: { getPropertyValue: key => (key === '--font-size-base' ? '16px' : '') } })
  const big = measureNode(node('同样的文字'), 0)
  resetFontCache({ context: real, root: { getPropertyValue: key => (key === '--font-size-base' ? '13px' : '') } })
  const small = measureNode(node('同样的文字'), 0)
  assert.ok(big.h > small.h, `字号 16 时高 ${big.h} 应大于字号 13 时高 ${small.h}`)
  assert.ok(big.fontSize > small.fontSize)
})

