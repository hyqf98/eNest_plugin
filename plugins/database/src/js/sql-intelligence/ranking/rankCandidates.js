function matching(label, prefix) {
  if (!prefix) return { rank: 1, reason: '当前上下文' }
  const raw = String(label)
  const name = raw.toLowerCase()
  const start = name.indexOf(prefix)
  if (start >= 0) {
    const ranges = Array.from({ length: prefix.length }, (_, i) => start + i)
    if (name === prefix) return { rank: 6, reason: '名称完全匹配', ranges }
    if (start === 0) return { rank: 5, reason: '名称前缀匹配', ranges }
    return { rank: 3, reason: '名称包含匹配', ranges }
  }
  if (prefix.length < 2) return null
  // 两字母缩写只匹配词首，例如 oi → order_items 或 orderItems，避免任意两字母淹没列表。
  const initials = []
  let offset = 0
  for (let index = 0; index < name.length; index++) {
    if (name[index] !== prefix[offset]) continue
    if (index && !/[_.\s-]/.test(raw[index - 1]) && !(/[a-z0-9]/.test(raw[index - 1]) && /[A-Z]/.test(raw[index]))) continue
    initials.push(index)
    if (++offset === prefix.length) return { rank: 4, reason: '名称首字母匹配', ranges: initials }
  }
  if (prefix.length < 3) return null
  const ranges = []
  offset = 0
  for (const char of prefix) {
    const index = name.indexOf(char, offset)
    if (index < 0) return null
    ranges.push(index)
    offset = index + 1
  }
  return { rank: 2, reason: '名称缩写匹配', ranges }
}

export function rankCandidates(items, analysis, config, usage = {}) {
  const seen = new Set(), prefix = analysis.identifier.prefix.toLowerCase()
  const ranked = []
  for (const item of items) {
    if (seen.has(item.id)) continue
    const nameMatch = matching(item.label, prefix)
    const filters = Array.isArray(item.filterText) ? item.filterText : [item.filterText || item.label]
    let match = nameMatch
    for (const filter of filters) {
      if (match) break
      if (filter !== item.label) match = matching(filter, prefix)
    }
    if (!match && item.source !== 'projection' && !item.nonInsert) continue
    seen.add(item.id)
    const usageEntry = usage.entries?.[item.id] ?? usage[item.id] ?? 0
    const count = typeof usageEntry === 'number' ? usageEntry : usageEntry.count || 0
    const weight = config.ranking?.usageWeight === undefined ? 8 : Math.max(0, Number(config.ranking.usageWeight) || 0)
    const learned = config.behavior?.learnUsage === false ? 0 : Math.min(weight, Math.log2(1 + Math.max(0, count)))
    const pinned = config.ranking?.pinned?.includes(item.id) ? 10 : 0
    const semantic = item.semanticRank || 0
    const matchRank = match?.rank || 1
    const scoreBreakdown = { semantic, match: matchRank, nameMatch: !!nameMatch, pinned, learned }
    ranked.push({ ...item, scoreBreakdown, matchRanges: nameMatch?.ranges, matchReason: nameMatch ? nameMatch.reason : prefix ? '备注或别名匹配' : item.reason, _score: [Math.floor(semantic / 50), nameMatch ? matchRank + 2 : matchRank, semantic + learned + pinned] })
  }
  ranked.sort((a, b) => {
    for (let index = 0; index < a._score.length; index++) if (a._score[index] !== b._score[index]) return b._score[index] - a._score[index]
    return a.label.localeCompare(b.label) || a.id.localeCompare(b.id)
  })
  return ranked.map(({ _score, ...item }, index) => ({ ...item, sortText: String(index).padStart(6, '0') }))
}
