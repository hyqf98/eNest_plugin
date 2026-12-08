/**
 * 思维导图 · freemind 的纯逻辑与组件验证
 * 运行：node --test tests/freemind.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { escapeXml, unescapeXml, readXml, richBodyToText, parseFreeMind, toFreeMind } from '../src/js/freemind.mjs'
import { normalizeTree, flattenTree } from '../src/js/model.mjs'

const path = node => { const o = []; const w = (v, d) => { o.push('  '.repeat(d) + v.text); v.children.forEach(c => w(c, d + 1)) }; w(node, 0); return o.join('\n') }
const T = (text, children = [], extra = {}) => ({ text, children, ...extra })

test('XML 转义往返', () => {
  const s = `A&B <C> "D" 'E'`
  assert.equal(unescapeXml(escapeXml(s)), s)
  assert.equal(escapeXml(`<a href="x">&'`), '&lt;a href=&quot;x&quot;&gt;&amp;&apos;')
})

test('数字字符引用还原，未知实体保留', () => {
  assert.equal(unescapeXml('&#20013;&#x6587;'), '中文')
  assert.equal(unescapeXml('&amp;&lt;&gt;&quot;&apos;'), '&<>"\'')
  assert.equal(unescapeXml('&nbsp; &unknown;'), '&nbsp; &unknown;', '非预定义实体原样保留')
})

test('控制字符与非法码点不还原', () => {
  assert.equal(unescapeXml('&#1;'), '&#1;')
  assert.equal(unescapeXml('&#xD800;'), '&#xD800;', '代理区不还原')
  assert.equal(unescapeXml('&#x110000;'), '&#x110000;', '超出范围不还原')
  assert.equal(unescapeXml('&#zz;'), '&#zz;')
})

test('readXml：嵌套、自闭合、属性三种引号', () => {
  const tree = readXml(`<a x="1" y='2' z=3><b/><c><d attr="&lt;"/></c>text</a>`)
  assert.equal(tree.children[0].name, 'a')
  assert.deepEqual(tree.children[0].attrs, { x: '1', y: '2', z: '3' })
  assert.deepEqual(tree.children[0].children.map(c => c.name), ['b', 'c'])
  assert.equal(tree.children[0].children[1].children[0].attrs.attr, '<')
})

test('readXml：注释、处理指令、DOCTYPE、CDATA 不干扰标签配对', () => {
  const xml = `<?xml version="1.0"?>\n<!DOCTYPE note SYSTEM "x.dtd">\n<!-- <fake/> -->\n<r><a><![CDATA[<not-a-tag/>]]></a></r>`
  const tree = readXml(xml)
  assert.equal(tree.children[0].name, 'r')
  assert.deepEqual(tree.children[0].children.map(c => c.name), ['a'])
})

test('readXml：未闭合与错配标签不崩溃', () => {
  const tree = readXml(`<r><a><b></c></r>`)
  assert.equal(tree.children[0].name, 'r')
  assert.equal(readXml('plain text, no tags'), null)
  assert.equal(readXml(''), null)
  assert.equal(readXml(null), null)
})

test('richBodyToText：按 p 与 br 断行、去标签、还原实体', () => {
  const html = '<html><body><p>第一行 &amp; 内容</p><p>第二行<br/>第三行</p><script>x()</script></body></html>'
  assert.equal(richBodyToText(html), '第一行 & 内容\n第二行\n第三行')
})

const REAL_MM = `<map version="freeplane 1.11.0">
<!-- To view this file, download free mind mapping software FreeMind -->
<node TEXT="项目规划" FOLDED="true" ID="id_1">
  <richbody TYPE="NOTE">
    <html>
      <head></head>
      <body>
        <p>这是根节点的备注，带 &lt;尖括号&gt; 与 &amp; 符号</p>
      </body>
    </html>
  </richbody>
  <node TEXT="市场 &amp; 竞品" ID="id_2" LINK="https://example.com/doc"/>
  <node TEXT="技术方案" ID="id_3">
    <node TEXT="选型" ID="id_4">
      <node TEXT="方案 A" ID="id_5"/>
      <node TEXT="方案 B" ID="id_6" FOLDED="true">
        <node TEXT="被折叠的子项" ID="id_7"/>
      </node>
    </node>
    <node TEXT="排期" ID="id_8"/>
  </node>
  <node TEXT="" ID="id_9"/>
</node>
</map>`

test('解析真实 .mm：结构、折叠、链接、备注', () => {
  const root = parseFreeMind(REAL_MM)
  assert.ok(root, '应解析出根节点')
  assert.equal(path(root), ['项目规划', '  市场 & 竞品', '  技术方案', '    选型', '      方案 A', '      方案 B', '        被折叠的子项', '    排期', '  新建主题'].join('\n'))
  assert.equal(root.collapsed, true, '根 FOLDED="true"')
  assert.equal(root.note, '这是根节点的备注，带 <尖括号> 与 & 符号')
  assert.equal(root.children[0].link, 'https://example.com/doc')
  assert.equal(root.children[0].note, '', '子节点不应拿到别人的备注')
  assert.equal(root.children[1].children[0].children[1].collapsed, true)
  assert.equal(root.children[2].text, '新建主题', '空 TEXT 补默认文字')
})

test('解析：没有 node 返回 null', () => {
  assert.equal(parseFreeMind('<map></map>'), null)
  assert.equal(parseFreeMind('<other/>'), null)
  assert.equal(parseFreeMind('not xml'), null)
})

test('往返：导出再导入结构一致', () => {
  const source = normalizeTree(T('根', [T('甲', [T('甲一', [], { note: '备注一\n第二行', link: 'https://a.b/c' }), T('甲二', [], { collapsed: true })]), T('乙')], { note: '根备注', collapsed: true }), { keepId: false })
  const mm = toFreeMind(source)
  const back = parseFreeMind(mm)
  assert.equal(path(back), path(source))
  assert.equal(back.note, '根备注')
  assert.equal(back.collapsed, true)
  assert.equal(back.children[0].children[0].note, '备注一\n第二行')
  assert.equal(back.children[0].children[0].link, 'https://a.b/c')
  assert.equal(back.children[0].children[1].collapsed, true)
})

test('往返：特殊字符在文字与备注里不失真', () => {
  const source = normalizeTree(T(`引号"与' & <标签>`, [], { note: '备注 <b>加粗</b> & 更多' }), { keepId: false })
  const back = parseFreeMind(toFreeMind(source))
  assert.equal(back.text, `引号"与' & <标签>`)
  assert.equal(back.note, '备注 <b>加粗</b> & 更多')
})

test('导出的节点 ID 唯一且存在', () => {
  const source = normalizeTree(T('根', [T('甲'), T('乙')]), { keepId: false })
  const ids = flattenTree(parseFreeMind(toFreeMind(source))).length
  assert.equal(ids, 3)
  const mm = toFreeMind(source)
  const declared = [...mm.matchAll(/ID="([^"]+)"/g)].map(m => m[1])
  assert.equal(declared.length, 3)
  assert.equal(new Set(declared).size, 3, 'ID 应唯一')
  assert.ok(mm.startsWith('<map version="freeplane 1.11.0">\n    <node '))
  assert.ok(mm.endsWith('</map>\n'))
})

test('导出：无子无备注的节点自闭合', () => {
  const mm = toFreeMind(normalizeTree(T('根', [T('叶子')]), { keepId: false }))
  assert.match(mm, /<node ID="[^"]+" TEXT="叶子"\/>/)
})

