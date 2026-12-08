/**
 * freemind.mjs —— FreeMind .mm 格式的导入与导出（纯函数）
 * .mm 是思维导图软件之间通用的交换格式：<map> 里嵌套 <node>，文字在 TEXT 属性，
 * 折叠是 FOLDED="true"，备注在子元素 <richbody> 的一段 HTML 里。
 * 解析用这里自写的一个只读标签、属性与内部内容的小读取器，不依赖 DOMParser：
 * 页面和测试跑同一份代码。导入的文件是外部输入，只提取文字，不解析 DTD、
 * 不展开外部实体、不求值任何内容。
 */

import { normalizeTree, genId } from './model.mjs'

/* ---------- XML 转义 ---------- */

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

export function escapeXml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

/** 只解码 XML 预定义的五种实体与数字字符引用；未知实体原样保留，不去查 DTD。 */
export function unescapeXml(text) {
  return String(text ?? '').replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body) => {
    if (body[0] !== '#') return Object.hasOwn(NAMED, body) ? NAMED[body] : whole
    const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
    // 控制字符、代理区与非字符一律不还原，避免造出非法字符串。
    if (!Number.isFinite(code) || code < 0x20 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return whole
    return String.fromCodePoint(code)
  })
}

/* ---------- 最小 XML 读取器 ----------
   只认开始标签、结束标签、自闭合。注释、处理指令、CDATA、DOCTYPE 先整体剥掉，
   免得其中的尖括号干扰标签配对。每个元素保留「自己内部的内容」raw，
   richbody 的 HTML 就从这里读，不需要事后回挂。 */

const STRIP_RE = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<!DOCTYPE[^>]*>/g
const TAG_RE = /<\/([\w.:-]+)\s*>|<([\w.:-]+)((?:"[^"]*"|'[^']*'|[^'">])*?)(\/?)>/g

function parseAttrs(source) {
  const attrs = {}
  const re = /([\w.:-]+)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s">]+)))?/g
  let m
  while ((m = re.exec(source))) attrs[m[1]] = unescapeXml(m[3] ?? m[4] ?? m[5] ?? '')
  return attrs
}

/** 读成 { name, attrs, raw, children } 的元素树；一个元素都没有时返回 null。 */
export function readXml(text) {
  const source = String(text ?? '').replace(STRIP_RE, '')
  const synthetic = { name: '', attrs: {}, raw: '', children: [] }
  // spans 记录每个元素的起止位置，用于取出它的 raw 内容。
  const spans = []
  const stack = [{ element: synthetic, start: source.length }]
  const re = new RegExp(TAG_RE.source, 'g')
  let match
  while ((match = re.exec(source))) {
    const top = stack[stack.length - 1]
    if (match[1]) {
      // 结束标签：栈顶同名才弹出；对不上的标签忽略，不让栈错位。
      if (stack.length > 1 && top.element.name === match[1]) {
        stack.pop()
        spans.push({ element: top.element, start: top.start, end: match.index })
      }
      continue
    }
    const element = { name: match[2], attrs: parseAttrs(match[3]), raw: '', children: [] }
    top.element.children.push(element)
    if (match[4]) spans.push({ element, start: 0, end: 0 })
    else stack.push({ element, start: re.lastIndex })
  }
  for (const span of spans) {
    // 未闭合的元素（start 为 0 且不是自闭合）没有内容可取。
    span.element.raw = span.end > span.start ? source.slice(span.start, span.end) : ''
  }
  return synthetic.children.length ? synthetic : null
}

/* ---------- .mm 导入 ---------- */

/** richbody 是一段 HTML，取出正文并按 <p> 与 <br> 断行。 */
export function richBodyToText(html) {
  return String(html ?? '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/p\s*>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map(line => unescapeXml(line).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

const cleanLink = value => (/^https?:\/\//i.test(String(value || '').trim()) ? String(value).trim() : '')

/** <node> 元素 → 导图节点（未归一化）。 */
function toMindNode(element) {
  const children = []
  let note = ''
  for (const child of element.children) {
    if (/^node$/i.test(child.name)) children.push(toMindNode(child))
    else if (!note && /^richbody$/i.test(child.name)) note = richBodyToText(child.raw)
  }
  return {
    text: String(element.attrs.TEXT ?? '').trim() || '新建主题',
    link: cleanLink(element.attrs.LINK),
    note,
    collapsed: String(element.attrs.FOLDED).trim().toLowerCase() === 'true',
    children,
  }
}

/** 解析 .mm 文本，返回归一化后的根节点；没有 map/node 时返回 null。 */
export function parseFreeMind(text) {
  const tree = readXml(text)
  if (!tree) return null
  const map = tree.children.find(child => /^map$/i.test(child.name)) || tree
  const first = map.children.find(child => /^node$/i.test(child.name))
  if (!first) return null
  return normalizeTree(toMindNode(first), { keepId: false })
}

/* ---------- .mm 导出 ---------- */

function nodeAttributes(node) {
  const attrs = [`ID="${escapeXml(node.id)}"`, `TEXT="${escapeXml(node.text)}"`]
  if (node.collapsed) attrs.push('FOLDED="true"')
  if (node.link) attrs.push(`LINK="${escapeXml(node.link)}"`)
  return attrs.join(' ')
}

/** 备注每行一个 <p>；pad 是该行统一的缩进。 */
function richBody(note, pad) {
  const inner = note.split('\n').map(line => `${pad}      <p>${escapeXml(line)}</p>`).join('\n')
  return [
    `${pad}<richbody TYPE="NOTE">`,
    `${pad}  <html>`,
    `${pad}    <head></head>`,
    `${pad}    <body>`,
    inner,
    `${pad}    </body>`,
    `${pad}  </html>`,
    `${pad}</richbody>`,
  ].join('\n')
}

const walkLines = (node, depth, out) => {
  const pad = '    '.repeat(depth)
  const open = `${pad}<node ${nodeAttributes(node)}>`
  if (!node.children.length && !node.note) {
    out.push(`${open.slice(0, -1)}/>`)
    return
  }
  out.push(open)
  if (node.note) out.push(richBody(node.note, pad))
  for (const child of node.children) walkLines(child, depth + 1, out)
  out.push(`${pad}</node>`)
}

/** 导出为 .mm 文本。节点 ID 用现有的，缺了就现生成，保证文件内唯一。 */
export function toFreeMind(root) {
  const ensureIds = node => {
    const copy = { ...node, id: typeof node.id === 'string' && node.id ? node.id : genId('fm'), children: node.children.map(ensureIds) }
    return copy
  }
  const out = ['<map version="freeplane 1.11.0">']
  walkLines(ensureIds(root), 1, out)
  out.push('</map>')
  return out.join('\n') + '\n'
}
