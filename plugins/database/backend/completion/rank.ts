/**
 * rank.ts — 补全候选排序：子序列模糊匹配与 sortText 排序键
 */
import type { CompletionItem } from '@backend/contracts/ssh-db'

// —— 模糊匹配（精确 > 前缀 > 子序列），返回高亮区间 ——

interface FuzzyRank {
  rank: number // 3=精确 2=前缀/包含 1=子序列
  ranges: number[]
}

export function fuzzyMatch(label: string, prefix: string): FuzzyRank | null {
  if (!prefix) return { rank: 2, ranges: [] }
  const l = label.toLowerCase()
  const p = prefix.toLowerCase()
  const idx = l.indexOf(p)
  if (idx >= 0) {
    const ranges: number[] = []
    for (let i = 0; i < p.length; i++) ranges.push(idx + i)
    return { rank: idx === 0 ? 3 : 2, ranges }
  }
  const ranges: number[] = []
  let li = 0
  for (let pi = 0; pi < p.length; pi++) {
    const ch = p[pi]!
    let found = -1
    while (li < l.length) {
      if (l[li] === ch) {
        found = li
        break
      }
      li++
    }
    if (found < 0) return null
    ranges.push(found)
    li = found + 1
  }
  return { rank: 1, ranges }
}

function sortKey(rank: number, boost: number, label: string): string {
  // rank 越大越靠前；同 rank 内 boost（含使用频次）优先；字典序兜底
  const pad = String(Math.max(0, 999 - boost)).padStart(3, '0')
  const rankChar = rank >= 3 ? '0' : rank === 2 ? '1' : '2'
  return `${rankChar}${pad}_${label.toLowerCase()}`
}

export type ItemPartial = Omit<CompletionItem, 'sortText'> & { boost?: number; usage?: Record<string, number> }

export function makeItem(rank: number, partial: ItemPartial): CompletionItem {
  const { boost, usage, ...rest } = partial
  const usageBoost = usage?.[rest.label] ?? usage?.[`${rest.owner}.${rest.label}`] ?? 0
  return {
    ...rest,
    sortText: sortKey(rank, (boost ?? 0) + usageBoost, rest.label)
  }
}
