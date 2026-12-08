/**
 * 思维导图 · outline 的纯逻辑与组件验证
 * 运行：node --test tests/outline.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { parseOutline, outlineToTree, toMarkdownHeadings, toMarkdownList, toPlainText, toOutlineText, splitTags } from '../src/js/outline.mjs'
import { normalizeTree, flattenTree } from '../src/js/model.mjs'

const shape = node => flattenTree(node).map(x => x.text)
const path = node => {
  // 用「缩进路径」表示结构，便于比较
  const out = []
  const walk = (v, d) => { out.push('  '.repeat(d) + v.text); v.children.forEach(c => walk(c, d + 1)) }
  walk(node, 0)
  return out.join('\n')
}
const T = (text, children = []) => ({ text, children })

test('splitTags 提取标签并从正文移除', () => {
  assert.deepEqual(splitTags('项目计划 #重要 #Q1'), { text: '项目计划', tags: ['重要', 'Q1'] })
  assert.deepEqual(splitTags('C# 入门'), { text: 'C# 入门', tags: [] }, '紧跟字母的 # 不是标签')
  assert.deepEqual(splitTags('没有标签'), { text: '没有标签', tags: [] })
})

test('Markdown 标题 → 树', () => {
  const tree = outlineToTree('# 产品规划\n## 市场\n### 竞品\n### 定位\n## 技术')
  assert.equal(path(tree), ['产品规划', '  市场', '    竞品', '    定位', '  技术'].join('\n'))
})

test('标题层级跳跃（## 直接到 ####）挂到最近祖先', () => {
  const tree = outlineToTree('# 根\n## 二级\n#### 四级\n##### 五级\n# 另一个根呢')
  // 第二个一级标题与根同级：一张导图只有一个根，它作为根的子节点。
  assert.equal(path(tree), ['根', '  二级', '    四级', '      五级', '  另一个根呢'].join('\n'))
})

test('Markdown 列表 → 树', () => {
  const tree = outlineToTree('- 根\n  - 甲\n    - 甲一\n  - 乙\n- 丙')
  // 「- 丙」与根同级，按单根规则并入根的子节点。
  assert.equal(path(tree), ['根', '  甲', '    甲一', '  乙', '  丙'].join('\n'))
})

test('缩进跳跃的列表（2 → 6 空格）', () => {
  const tree = outlineToTree('- 根\n  - 甲\n      - 深层')
  assert.equal(path(tree), ['根', '  甲', '    深层'].join('\n'))
})

test('纯文本缩进 → 树', () => {
  const tree = outlineToTree('中心\n  分支一\n    子项\n  分支二')
  assert.equal(path(tree), ['中心', '  分支一', '    子项', '  分支二'].join('\n'))
})

test('列表符号混用（- * + 1.）', () => {
  const tree = outlineToTree('- 根\n  * 甲\n  + 乙\n  1. 丙')
  assert.deepEqual(shape(tree), ['根', '甲', '乙', '丙'])
})

test('标签在导入时落到 tags 字段', () => {
  const tree = outlineToTree('# 计划 #重要\n## 子项 #待办 #紧急')
  assert.deepEqual(tree.tags, ['重要'])
  assert.deepEqual(tree.children[0].tags, ['待办', '紧急'])
})

test('Markdown 行内标记被去掉', () => {
  const tree = outlineToTree('# **粗体** 和 *斜体*\n## `代码` 与 [链接文字](https://x.y)')
  assert.equal(tree.text, '粗体 和 斜体')
  assert.equal(tree.children[0].text, '代码 与 链接文字')
})

test('空输入返回 null', () => {
  assert.equal(outlineToTree(''), null)
  assert.equal(outlineToTree('   \n\n  '), null)
  assert.equal(outlineToTree(null), null)
})

test('三种格式往返一致', () => {
  const source = T('中心', [T('甲', [T('甲一'), T('甲二', [T('更深')])]), T('乙'), T('丙', [T('丙一')])])
  const tree = normalizeTree(source, { keepId: false })
  for (const format of ['headings', 'list', 'text']) {
    const text = toOutlineText(tree, format)
    const back = outlineToTree(text)
    assert.equal(path(back), path(tree), `${format} 往返后结构应一致`)
  }
})

test('导出格式正确', () => {
  const tree = normalizeTree(T('根', [T('甲', [T('甲一')]), T('乙')]), { keepId: false })
  assert.equal(toMarkdownHeadings(tree), '# 根\n## 甲\n### 甲一\n## 乙\n')
  assert.equal(toMarkdownList(tree), '根\n- 甲\n  - 甲一\n- 乙\n')
  assert.equal(toPlainText(tree), '根\n  甲\n    甲一\n  乙\n')
})

test('导出时标签带出去、withTags=false 不带', () => {
  const tree = normalizeTree({ text: '根', tags: ['重要'], children: [{ text: '甲' }] }, { keepId: false })
  assert.equal(toMarkdownHeadings(tree), '# 根 #重要\n## 甲\n')
  assert.equal(toMarkdownHeadings(tree, { withTags: false }), '# 根\n## 甲\n')
})

test('导入的节点全部是新 id', () => {
  const a = outlineToTree('# 根\n## 甲')
  const b = outlineToTree('# 根\n## 甲')
  const idsA = new Set(flattenTree(a).map(x => x.id))
  assert.equal(idsA.size, 2)
  assert.ok(flattenTree(b).every(x => !idsA.has(x.id)), '两次导入的 id 不应重复')
})

