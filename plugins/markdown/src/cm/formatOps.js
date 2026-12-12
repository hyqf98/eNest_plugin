import { isolateHistory } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import { EditorSelection } from '@codemirror/state'

export const FENCE_TEXT = '```\n\n```'
export const TABLE_TEXT = '| 列1 | 列2 |\n| --- | --- |\n|  |  |'
export const LINK_TEXT = '[](url)'
export const IMAGE_TEXT = '![](url)'

export const formatGroups = [
  [
    { key: 'Mod-b', label: '加粗', run: view => wrapSelection(view, '**') },
    { key: 'Mod-i', label: '斜体', run: view => wrapSelection(view, '*') },
    { key: 'Mod-e', label: '行内代码', run: view => wrapSelection(view, '`') },
  ],
  ['一级', '二级', '三级', '四级', '五级', '六级'].map((name, index) => ({
    key: `Mod-${index + 1}`, label: `${name}标题`, shortcutOnly: index >= 3,
    run: view => toggleLinePrefix(view, '#'.repeat(index + 1) + ' '),
  })),
  [
    { key: 'Mod-Shift-8', label: '无序列表', run: view => toggleLinePrefix(view, '- ') },
    { key: 'Mod-Shift-9', label: '有序列表', run: view => toggleLinePrefix(view, '1. ') },
    { key: 'Mod-Shift-7', label: '任务清单', run: view => toggleLinePrefix(view, '- [ ] ') },
    { key: 'Mod-Shift-u', label: '引用', run: view => toggleLinePrefix(view, '> ') },
  ],
  [
    { key: 'Mod-Shift-l', label: '代码块', run: view => insertBlock(view, FENCE_TEXT, 4) },
    { key: 'Mod-Shift-g', label: '表格', run: view => insertBlock(view, TABLE_TEXT, 2) },
    { key: 'Mod-k', label: '链接', run: view => insertBlock(view, LINK_TEXT) },
    { key: 'Mod-Shift-k', label: '图片', run: view => insertBlock(view, IMAGE_TEXT) },
  ],
]

function dispatchFormat(view, spec) {
  view.dispatch(spec, { scrollIntoView: true, userEvent: 'input.format', annotations: isolateHistory.of('full') })
  view.focus()
  return true
}

function maintainDirection(range, first, last) {
  return range.head < range.anchor ? EditorSelection.range(last, first) : EditorSelection.range(first, last)
}

const inlineKinds = new Map([['**', 'StrongEmphasis'], ['*', 'Emphasis'], ['`', 'InlineCode']])

function toggleEmptyMarks(state, range, marker) {
  const { from } = range
  const tree = syntaxTree(state)
  const left = tree.resolveInner(from, -1)
  if (['EmphasisMark', 'CodeMark'].includes(left.name) && tree.resolveInner(from, 1).name === left.name) return { range }
  const surrounds = token => from >= token.length && state.sliceDoc(from - token.length, from + token.length) === token.repeat(2)
  const remove = surrounds(marker) && !(marker === '*' && surrounds('**') && !surrounds('***'))
  const width = marker.length
  return remove
    ? { changes: { from: from - width, to: from + width }, range: EditorSelection.cursor(from - width) }
    : { changes: { from, insert: marker.repeat(2) }, range: EditorSelection.cursor(from + width) }
}

function matchingFormat(tree, from, to, kind) {
  for (let node = tree.resolveInner(from, 1); node; node = node.parent) {
    if (!['Emphasis', 'StrongEmphasis', 'InlineCode'].includes(node.name)) continue
    const open = node.firstChild, close = node.lastChild
    if (!open || !close || open.to > close.from) continue
    if ((from !== node.from && from !== open.to) || (to !== node.to && to !== close.from)) continue
    if (node.name === kind) return node
    if (from === node.from && to === node.to) {
      const inner = open.nextSibling
      if (inner?.name === kind && inner.from === open.to && inner.to === close.from) return inner
    }
    from = node.from
    to = node.to
  }
}

export function wrapSelection(view, marker) {
  const { state } = view
  const tree = syntaxTree(state), kind = inlineKinds.get(marker)
  return dispatchFormat(view, state.changeByRange(range => {
    if (range.empty) return toggleEmptyMarks(state, range, marker)
    const paragraphs = []
    let offset = range.from
    for (const part of state.sliceDoc(range.from, range.to).split(/(\n[ \t]*\n)/)) {
      const content = part.trim()
      if (content) {
        const from = offset + part.indexOf(content), to = from + content.length
        paragraphs.push({ from, to, node: matchingFormat(tree, from, to, kind) })
      }
      offset += part.length
    }
    const remove = paragraphs.every(part => part.node)
    const changes = state.changes(paragraphs.flatMap(({ from, to, node }) => {
      if (!node) return [{ from, insert: marker }, { from: to, insert: marker }]
      if (!remove) return []
      return [node.firstChild, node.lastChild].map(mark => ({ from: mark.from, to: mark.to }))
    }))
    return { changes, range: range.map(changes) }
  }))
}

export function toggleLinePrefix(view, prefix) {
  const { state } = view
  const rows = new Set()
  for (const range of state.selection.ranges) {
    const last = state.doc.lineAt(range.empty ? range.to : range.to - 1).number
    for (let number = state.doc.lineAt(range.from).number; number <= last; number++) rows.add(number)
  }
  const matcher = prefix.startsWith('#') ? /^#{1,6}[ \t]+/ : prefix === '> ' ? /^>[ \t]?/ : /^(?:[-+*]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/
  const lines = [...rows].sort((left, right) => left - right).map(number => {
    const line = state.doc.line(number)
    const indent = /^[ \t]*/.exec(line.text)[0].length
    return { number, indent, from: line.from + indent, existing: matcher.exec(line.text.slice(indent))?.[0] || '' }
  })
  const matches = marker => prefix === '- [ ] ' ? /^[-+*]\s+\[[ xX]\]\s+$/.test(marker) : prefix === '1. ' ? /^\d{1,9}[.)]\s+$/.test(marker) : marker === prefix
  const remove = lines.every(line => matches(line.existing))
  const counters = new Map()
  const changes = state.changes(lines.flatMap(({ number, indent, from, existing }, index) => {
    let insert = remove ? '' : prefix
    if (!remove && prefix === '1. ') {
      if (index && number !== lines[index - 1].number + 1) counters.clear()
      for (const level of counters.keys()) if (level > indent) counters.delete(level)
      const previous = counters.get(indent)
      const current = matches(existing) ? parseInt(existing, 10) : null
      const next = previous ? previous.value + 1 : current ?? 1
      const suffix = current === null ? previous?.suffix ?? '. ' : existing.replace(/^\d+/, '')
      counters.set(indent, { value: next, suffix })
      if (next === current) return []
      insert = `${next}${suffix}`
    } else if (!remove && matches(existing)) return []
    return [{ from, to: from + existing.length, insert }]
  }))
  return dispatchFormat(view, { changes, selection: state.selection.map(changes, 1) })
}

export function insertBlock(view, template, cursorOffset = 0) {
  const { state } = view
  return dispatchFormat(view, state.changeByRange(range => {
    const { from, to } = range
    const text = state.sliceDoc(from, to)
    if (template === LINK_TEXT || template === IMAGE_TEXT) {
      const label = text.replace(/[[\]\\]/g, '\\$&')
      const prefix = template === IMAGE_TEXT ? '![' : '['
      const insert = `${prefix}${label}](url)`
      const start = from + prefix.length + (text ? label.length + 2 : 0)
      return { changes: { from, to, insert }, range: EditorSelection.range(start, start + (text ? 3 : 0)) }
    }
    const before = from > state.doc.lineAt(from).from ? '\n' : ''
    const after = to < state.doc.lineAt(to).to ? '\n' : ''
    const block = template === FENCE_TEXT && text ? '```\n' + text + '\n```' : template
    const start = from + before.length + cursorOffset
    return { changes: { from, to, insert: before + block + after }, range: maintainDirection(range, start, start + (template === FENCE_TEXT ? text.length : 0)) }
  }))
}
