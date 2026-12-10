#!/usr/bin/env node
/**
 * icon-audit.mjs — 扫出插件里所有文字按钮，按「该换图标 / 该保留文字」分类。
 *
 * 只做静态分析，不改任何文件。输出 Markdown 清单，供逐条勾选。
 * 判定规则见 docs/developer/ui-standard.md：能用一个 16px 图标说清的动作才换，
 * 主操作、表单控件、状态信息、同位置有歧义的一律保留文字。
 *
 * 已知边界：本脚本只扫小写 `<button>`。共享控件层的 `<Button>` 组件不扫——
 * 实测它的变体分布是 primary 99 / ghost 175 / danger 26，其中 primary 是主操作、
 * ghost 里 49 个是弹框「取消」、danger 多在确认对话框，全部落在「保留文字」一侧。
 * 需要时手工补查：`grep -rho '<Button[^>]*variant="ghost"[^>]*>[^<]*<' plugins/*\/src`。
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const SRC = /\.(jsx?|tsx?)$/

/** 这些词说明按钮是主操作或表单提交，图标表达不出「保存到哪里」「连接到谁」。 */
const KEEP_WORDS = [
  '添加', '新建', '创建', '保存', '确定', '确认', '取消', '提交', '连接', '断开',
  '导入', '导出', '开始', '结束', '上传', '下载', '安装', '卸载', '更新', '升级',
  '登录', '退出', '发送', '运行', '执行', '生成', '转换', '复制到', '移动到',
  '重命名', '清空全部', '重置', '恢复', '备份', '同步', '刷新全部'
]

/** 标准图标语义，出现这些词基本可以直接换。 */
const ICON_WORDS = new Map([
  ['刷新', 'refresh'], ['重新加载', 'refresh'],
  ['删除', 'trash'], ['移除', 'trash'], ['清空', 'trash'],
  ['复制', 'copy'], ['拷贝', 'copy'],
  ['置顶', 'pin'], ['取消置顶', 'pin'], ['收藏', 'star'],
  ['搜索', 'search'], ['查找', 'search'],
  ['关闭', 'close'], ['退出', 'close'],
  ['更多', 'more'], ['⋯', 'more'],
  ['上', 'chevronUp'], ['下', 'chevronDown'], ['左', 'chevronLeft'], ['右', 'chevronRight'],
  ['设置', 'settings'], ['齿轮', 'settings'],
  ['展开', 'expand'], ['收起', 'collapse'],
  ['编辑', 'edit'], ['修改', 'edit'],
  ['播放', 'play'], ['暂停', 'pause'], ['停止', 'stop'],
  ['撤销', 'undo'], ['重做', 'redo'],
  ['归档', 'archive'], ['返回', 'back'],
  ['筛选', 'filter'], ['排序', 'sort'],
  ['列表', 'list'], ['网格', 'grid']
])

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'public') continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* walk(path)
    else if (SRC.test(entry.name)) yield path
  }
}

/**
 * 从 <button ...> 到 </button> 扫一遍。开标签用「引号感知」的扫描而不是 `[^>]*`：
 * onClick={() => x > 0} 这类属性里本身带 `>`，用正则切标签会把表达式当成文本。
 */
function scanButtons(source) {
  const found = []
  let index = 0
  while ((index = source.indexOf('<button', index)) !== -1) {
    // 开标签：从 <button 走到配对的 >，跳过引号与花括号内的内容
    let cursor = index + '<button'.length
    let quote = ''
    let depth = 0
    while (cursor < source.length) {
      const char = source[cursor]
      if (quote) { if (char === quote) quote = '' }
      else if (char === '"' || char === "'" || char === '`') quote = char
      else if (char === '{') depth++
      else if (char === '}') depth--
      else if (char === '>' && depth === 0) break
      cursor++
    }
    const attrs = source.slice(index + '<button'.length, cursor)
    const close = source.indexOf('</button>', cursor)
    if (close === -1) { index = cursor; continue }
    const inner = source.slice(cursor + 1, close)
    index = close + '</button>'.length
    // 嵌套 button 不可能，但嵌套元素里可能有按钮：只取本层的直接文本
    const text = inner
      .replace(/<[^>]*>/g, ' ')
      .replace(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (!text) continue
    if (text.length > 40) continue
    found.push({ attrs: attrs.trim(), text, whole: source.slice(index - (close - cursor + 9), close + 9).slice(0, 160) })
  }
  return found
}

function classify(text) {
  if (KEEP_WORDS.some(word => text.includes(word))) return { verdict: 'keep', why: '主操作/表单语义' }
  // 纯符号按钮（▾ ▶ ✧ ▦ ⛶ M↓ 之类）本来就没有文字，换图标是同一件事，算已达标。
  if (/^[\s\u2190-\u21FF\u2300-\u27BF\u2B00-\u2BFF\u25A0-\u25FF\uFF01-\uFF5E\dA-Za-z+×÷=<>.-]{1,4}$/.test(text)
    && !/^[A-Za-z]{2,}$/.test(text)) return { verdict: 'symbol', why: '已是符号，无需改' }
  for (const [word, icon] of ICON_WORDS) if (text.includes(word)) return { verdict: 'icon', icon }
  if ([...text].length <= 2 && /^[×✕＋－+−⋯…·✓★☆⚑☰⌫←→↑↓]$/.test(text)) return { verdict: 'icon', icon: 'literal' }
  return { verdict: 'review', why: '词表未命中，需人工看' }
}

const plugins = (await readdir(join(root, 'plugins'), { withFileTypes: true }))
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)
  .sort()

const rows = []
let total = 0
for (const plugin of plugins) {
  const src = join(root, 'plugins', plugin, 'src')
  if (!(await stat(src).catch(() => null))?.isDirectory()) continue
  let count = 0
  for await (const file of walk(src)) {
    const source = await readFile(file, 'utf8')
    for (const button of scanButtons(source)) {
      const result = classify(button.text)
      rows.push({ plugin, file: file.slice(root.length), ...button, ...result })
      count++
    }
  }
  if (count) total += count
}

const icon = rows.filter(row => row.verdict === 'icon')
const keep = rows.filter(row => row.verdict === 'keep')
const review = rows.filter(row => row.verdict === 'review')
const symbol = rows.filter(row => row.verdict === 'symbol')

const lines = [
  '# 插件按钮图标化清单',
  '',
  `共扫描到 ${total} 个带文字的按钮：${icon.length} 个可换图标，${keep.length} 个保留文字，${review.length} 个需人工判断，${symbol.length} 个已是符号。`,
  '',
  '## 保留文字（不换）',
  '',
  '| 插件 | 文件 | 文字 |',
  '| --- | --- | --- |',
  ...keep.map(row => `| ${row.plugin} | ${row.file} | ${row.text.slice(0, 40)} |`),
  '',
  '## 需人工判断',
  '',
  '| 插件 | 文件 | 文字 | 原因 |',
  '| --- | --- | --- | --- |',
  ...review.map(row => `| ${row.plugin} | ${row.file} | ${row.text.slice(0, 40)} | ${row.why} |`),
  '',
  '## 可换图标（按插件汇总）',
  ''
]

const byPlugin = new Map()
for (const row of icon) {
  if (!byPlugin.has(row.plugin)) byPlugin.set(row.plugin, [])
  byPlugin.get(row.plugin).push(row)
}
for (const [plugin, items] of [...byPlugin.entries()].sort((a, b) => b[1].length - a[1].length)) {
  lines.push(`### ${plugin}（${items.length}）`, '', '| 文件 | 文字 | 建议图标 |', '| --- | --- | --- |')
  for (const row of items) lines.push(`| ${row.file} | ${row.text.slice(0, 40)} | ${row.icon} |`)
  lines.push('')
}

process.stdout.write(lines.join('\n'))
process.stderr.write(`\n扫描完成：${total} 个按钮，${plugins.length} 个插件\n`)
