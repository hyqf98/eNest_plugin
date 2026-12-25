/** 补全按前缀、连续片段和按序字符排序。只保存文字位置，展示时逐段创建文本节点。 */
function match(text, query) {
  const lower = text.toLowerCase()
  const start = lower.indexOf(query)
  if (start >= 0) {
    const score = start === 0 ? 0 : 1 + start / lower.length
    return { score, positions: Array.from({ length: query.length }, (_, i) => i + start) }
  }
  const positions = []
  let cursor = 0
  for (let i = 0; i < query.length; i++) {
    const index = lower.indexOf(query[i], cursor)
    if (index < 0) return null
    positions.push(index)
    cursor = index + 1
  }
  return { score: 2 + (cursor - query.length) / lower.length, positions }
}

export function rankSuggestions(items, prefix) {
  const query = prefix.toLowerCase()
  if (!query) return items
  if (query.length > 512) return []
  const ranked = []
  for (const item of items) {
    const name = match(item.label, query)
    const description = item.detail ? match(item.detail, query) : null
    const trigger = item.trigger?.toLowerCase()
    const triggered = trigger && (query.startsWith(trigger) || trigger.startsWith(query))
    if (!name && !description && !triggered) continue
    const score = triggered ? 0 : Math.min(name?.score ?? Infinity, (description?.score ?? Infinity) + .5)
    ranked.push({ ...item, score, nameMatch: name?.positions, detailMatch: description?.positions })
  }
  return ranked.sort((a, b) => a.score - b.score)
}

export function highlightText(node, text, positions) {
  if (!positions?.length) { node.textContent = text; return }
  let start = 0
  for (let index = 0; index < positions.length; index++) {
    const left = positions[index]
    while (positions[index + 1] === positions[index] + 1) index++
    const right = positions[index] + 1
    const mark = document.createElement('mark')
    mark.textContent = text.slice(left, right)
    node.append(text.slice(start, left), mark)
    start = right
  }
  node.append(text.slice(start))
}
