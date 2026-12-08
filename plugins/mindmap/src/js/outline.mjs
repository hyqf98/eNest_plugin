/**
 * outline.mjs —— 树与文本大纲的双向转换（纯函数）
 * 三种文本形态都从同一棵树导出、也都能导回一棵树：
 *   Markdown 标题   # 一级 / ## 二级 / ### 三级，按 # 的数量定层级
 *   Markdown 列表   用 - 缩进表示层级，层级不受标题最多六级的限制
 *   纯文本          每层缩进两个空格
 * 导入时三种都认：有 # 就按标题解析，有列表符号就按列表解析，否则按缩进。
 * 一张导图只有一个根：第一行成为根，后面与它同级的行都作为根的子节点。
 * 解析只产出 { text, note, tags } 这些文本里带得走的信息，id 一律重新生成。
 */

import { makeNode, normalizeTree } from './model.mjs'

const HEADING_RE = /^(#{1,32})\s+(.*)$/
const BULLET_RE = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/
/* 行内标签：#标签 或 #多个字#，只认中英文、数字与下划线，避免把井号链接当成标签 */
const TAG_RE = /(?:^|\s)#([\p{L}\p{N}_]{1,24})(?=\s|$)/gu

/** 把一行文字拆成「正文 + 标签」，标签从正文里移除。 */
export function splitTags(text) {
  const tags = []
  const body = String(text ?? '').replace(TAG_RE, (_, tag) => {
    tags.push(tag)
    return ' '
  }).replace(/\s+/g, ' ').trim()
  return { text: body, tags: [...new Set(tags)] }
}

const stripMarks = text => String(text ?? '')
  .replace(/(\*\*|__)(.*?)\1/g, '$2')   // 粗体
  .replace(/(\*|_)(.*?)\1/g, '$2')      // 斜体
  .replace(/`([^`]*)`/g, '$1')          // 行内代码
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // 链接，只留文字
  .replace(/<[^>]+>/g, '')              // 内联 HTML
  .trim()

const indentOf = line => {
  let i = 0
  while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i += line[i] === '\t' ? 4 : 1
  return i
}

/**
 * 解析一段大纲文本为节点（未归一化）。
 * 每行先归一成 { level, text }：标题行用 # 数量，列表行用缩进，普通行用缩进。
 * 然后用一个「每层最近的节点」栈把行挂到父节点上——层级跳跃（# 直接跳到 ####）
 * 也能正确挂到最近的祖先上。
 */
export function parseOutline(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  const rows = []
  for (const raw of lines) {
    if (!raw.trim()) continue
    const heading = HEADING_RE.exec(raw)
    if (heading) {
      const { text, tags } = splitTags(stripMarks(heading[2]))
      if (text) rows.push({ level: heading[1].length, text, tags, kind: 'heading' })
      continue
    }
    const bullet = BULLET_RE.exec(raw)
    const indent = indentOf(raw)
    if (bullet) {
      const { text, tags } = splitTags(stripMarks(bullet[1]))
      if (text) rows.push({ level: indent, text, tags, kind: 'list' })
    } else {
      const { text, tags } = splitTags(stripMarks(raw.trim()))
      if (text) rows.push({ level: indent, text, tags, kind: 'text' })
    }
  }
  if (!rows.length) return null

  // 标题与缩进混用时，缩进行跟随在它上面最近的标题之下。
  const toNode = row => ({ text: row.text, tags: row.tags, children: [] })
  const root = toNode(rows[0])
  // stack[i] 是「层级值 ≤ 第 i 项」的最近节点；栈里存 { level, node }。
  const stack = [{ level: rows[0].level, node: root }]
  let headingBase = null
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i]
    let level = row.level
    if (row.kind === 'heading') {
      headingBase = null
    } else if (headingBase !== null) {
      // 缩进行排在标题之下：折算成「比上一个标题深」
      level = headingBase + 1 + Math.floor(row.level / 2)
    }
    const node = toNode(row)
    while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop()
    stack[stack.length - 1].node.children.push(node)
    stack.push({ level, node })
    if (row.kind === 'heading') headingBase = level
  }
  return root
}

/** 解析并归一化；文本为空或没有可用行时返回 null。 */
export function outlineToTree(text) {
  const parsed = parseOutline(text)
  return parsed ? normalizeTree(parsed, { keepId: false }) : null
}

/* ---------- 导出 ---------- */

const collectTags = node => (node.tags.length ? ` ${node.tags.map(tag => `#${tag}`).join(' ')}` : '')

/**
 * Markdown 标题：根用 #，逐级往下 ##、###，层级编号与树的深度严格对应，
 * 导回时每行的 # 数量就是它的层级，往返不靠「挂到最近祖先」兜底。
 * 超过 32 级的不再加 #（HEADING_RE 最多也只认 32 个），更深的层级会并到第 32 级。
 */
export function toMarkdownHeadings(root, { withTags = true } = {}) {
  const out = []
  const walk = (node, depth) => {
    const level = Math.min(depth + 1, 32)
    out.push(`${'#'.repeat(level)} ${node.text}${withTags ? collectTags(node) : ''}`)
    for (const child of node.children) walk(child, depth + 1)
  }
  walk(root, 0)
  return out.join('\n') + '\n'
}

/**
 * Markdown 列表：根单独一行作为文档标题，其余按缩进的列表项。
 * 根是不带符号的普通行，导回时按缩进 0 解析，正好还是根。
 */
export function toMarkdownList(root, { withTags = true } = {}) {
  const out = [root.text + (withTags ? collectTags(root) : '')]
  const walk = (node, depth) => {
    for (const child of node.children) {
      out.push(`${'  '.repeat(depth)}- ${child.text}${withTags ? collectTags(child) : ''}`)
      walk(child, depth + 1)
    }
  }
  walk(root, 0)
  return out.join('\n') + '\n'
}

/** 纯文本缩进大纲，每层两个空格。 */
export function toPlainText(root) {
  const out = []
  const walk = (node, depth) => {
    out.push(`${'  '.repeat(depth)}${node.text}`)
    for (const child of node.children) walk(child, depth + 1)
  }
  walk(root, 0)
  return out.join('\n') + '\n'
}

export function toOutlineText(root, format) {
  if (format === 'list') return toMarkdownList(root)
  if (format === 'text') return toPlainText(root)
  return toMarkdownHeadings(root)
}

/** 供外部创建「带子树」的节点：文本字段归一化，全部换新 id。 */
export const buildTree = raw => normalizeTree(raw ?? { text: '' }, { keepId: false })

export { makeNode }
