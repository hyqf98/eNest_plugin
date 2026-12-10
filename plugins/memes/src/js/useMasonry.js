import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

/**
 * 表情包瀑布流：按「最短列优先」把卡片分进 N 列，翻页只往列尾追加。
 *
 * 为什么不用 CSS 多列（columns）：多列会把整块内容重新平衡到各列。追加一页后
 * 已有卡片会从左边挪到右边重新分配，用户看到的是「右侧两列突然刷新」，而不是
 * 底部继续长出新卡片。这里把列分配保存在 ref 里，数据是旧序列的前缀（翻页）
 * 时只往最短列末尾追加，已有卡片的位置不动；筛选、搜索、换源这种整体替换才重建。
 *
 * 高度预算：卡片由 aspect-ratio 撑高，所以不需要等图片解码量高度，
 * 按 width/height 直接估算 (列宽 / 比例 + 间距)，估算稳定也就不会二次抖动。
 */
export function useMasonry(items, { tileWidth = 168, gap = 12 } = {}) {
  const [container, setContainer] = useState(null)
  const [columnCount, setColumnCount] = useState(1)
  const stateRef = useRef({ cols: [], totals: [], ids: [] })

  // 列数跟着容器宽度算；容器宽变化（窗口缩放、缩略图档位切换）时重算。
  useLayoutEffect(() => {
    if (!container) return
    const measure = () => setColumnCount(Math.max(1, Math.floor((container.clientWidth + gap) / (tileWidth + gap))))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(container)
    return () => ro.disconnect()
  }, [container, tileWidth, gap])

  const columns = useMemo(() => {
    const prev = stateRef.current
    const ids = items.map(item => item.id)
    // 旧分配仍是新数据的前缀 = 只是翻页追加；否则整体重建。
    const canAppend = prev.cols.length === columnCount
      && ids.length >= prev.ids.length
      && prev.ids.every((id, index) => ids[index] === id)

    const cols = canAppend ? prev.cols.map(column => column.slice()) : Array.from({ length: columnCount }, () => [])
    const totals = canAppend ? prev.totals.slice() : new Array(columnCount).fill(0)
    const start = canAppend ? prev.ids.length : 0
    const colWidth = container ? (container.clientWidth - gap * (columnCount - 1)) / columnCount : tileWidth

    for (let index = start; index < items.length; index += 1) {
      const item = items[index]
      let best = 0
      for (let c = 1; c < columnCount; c += 1) if (totals[c] < totals[best]) best = c
      cols[best].push(item)
      const ratio = item.width > 0 && item.height > 0 ? item.width / item.height : 1
      totals[best] += colWidth / ratio + gap
    }

    stateRef.current = { cols, totals, ids }
    return cols
  }, [items, columnCount, gap, tileWidth, container])

  // 数据集整体变小后丢掉已不存在的 id，避免长会话里无限增长。
  useEffect(() => {
    if (!items.length) stateRef.current = { cols: [], totals: [], ids: [] }
  }, [items])

  return { containerRef: setContainer, columns, gap }
}
