/**
 * 中栏：色卡网格。
 *
 * 三种卡片形态对应三种数据：多色组合（竖条）、渐变（整块渐变）、单色（整块纯色）。
 * 单击选中，双击或回车复制首色。方向键在网格里移动，空格收藏。
 * 卡片颜色全部来自数据，只有排版在这层负责；不使用模板字符串写样式表。
 */
import { memo, useEffect, useRef } from 'react'
import { readableTextColor } from '../js/color.js'
import { cardLabel, cardTitle } from '../js/title.js'

const COLUMN_CLASS_BY_KEY = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 0, ArrowUp: 0 }

/** 收藏钮的心形：空心与实心两种状态，24 视图框、1.7 描边。 */
const HEART_OUTLINE = '<path d="M12 20s-7-4.35-7-9.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 7 3.5C19 15.65 12 20 12 20Z"/>'
const HEART_FILLED = '<path fill="currentColor" d="M12 20s-7-4.35-7-9.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 7 3.5C19 15.65 12 20 12 20Z"/>'

/** 收藏钮与关闭钮共用一个 24 视图框的描边图标。 */
function Glyph({ path, size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: path }} />
  )
}

export function CardGrid({
  cards, activeId, favoriteIds, emptyFavorites, loading, error, onSelect, onCopy, copyResults, onToggleFavorite, columns, cardHeight, sentinelRef
}) {
  const gridRef = useRef(null)

  // 方向键在网格内移动焦点：列数由 CSS 自动排布，这里用实际被测出的列数换算上下移动。
  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const onKeyDown = (event) => {
      if (event.target.closest('button')) return
      const targetId = event.target.closest('[data-card-id]')?.dataset.cardId ?? activeId
      const index = cards.findIndex(card => card.id === targetId)
      if (index < 0) return
      if (event.key === 'Enter') {
        event.preventDefault()
        if (!event.repeat) void onCopy(cards[index])
        return
      }
      if (event.key === ' ') {
        event.preventDefault()
        onToggleFavorite(cards[index])
        return
      }
      if (!(event.key in COLUMN_CLASS_BY_KEY)) return
      const width = grid.querySelector('.cc-card')?.getBoundingClientRect().width ?? 0
      const gap = Number.parseFloat(getComputedStyle(grid).columnGap || '0') || 0
      const perRow = Math.max(1, Math.round((grid.clientWidth + gap) / (width + gap)))
      const step = event.key === 'ArrowUp' ? -perRow : event.key === 'ArrowDown' ? perRow : COLUMN_CLASS_BY_KEY[event.key]
      const next = cards[index + step]
      if (!next) return
      event.preventDefault()
      onSelect(next)
      grid.querySelector(`[data-card-id="${CSS.escape(next.id)}"]`)?.focus()
    }
    grid.addEventListener('keydown', onKeyDown)
    return () => grid.removeEventListener('keydown', onKeyDown)
  }, [cards, activeId, onSelect, onCopy, onToggleFavorite])

  if (error) {
    return (
      <div className="pk-empty-state" role="alert">
        <strong className="pk-empty-title">无法读取配色卡</strong>
        <p className="pk-empty-hint">{error}</p>
      </div>
    )
  }

  if (!cards.length) {
    if (loading) return <div className="pk-loading-state" role="status">正在读取色卡…</div>
    return (
      <div className="pk-empty-state">
        <strong className="pk-empty-title">{emptyFavorites ? '暂无收藏' : '没有匹配的配色卡'}</strong>
        <p className="pk-empty-hint">{emptyFavorites ? '点击色卡上的爱心即可收藏。' : '换个关键词或切换色系试试。'}</p>
      </div>
    )
  }

  return (
    <div
      className="cc-grid"
      ref={gridRef}
      role="list"
      aria-label="配色卡列表"
      style={{
        ...(columns ? { '--cc-columns': String(columns) } : {}),
        ...(cardHeight ? { '--cc-card-h': `${cardHeight}px` } : {})
      }}
    >
      {cards.map(card => (
        <Card
          key={card.id}
          card={card}
          active={card.id === activeId}
          favorite={favoriteIds.has(card.id)}
          onSelect={onSelect}
          onCopy={onCopy}
          copyResult={copyResults.get(card.id)}
          onToggleFavorite={onToggleFavorite}
        />
      ))}
      {loading && <div className="pk-loading-state is-compact" role="status">正在读取更多色卡…</div>}
      {sentinelRef && <div className="cc-sentinel" ref={sentinelRef} role="presentation" aria-hidden="true" />}
    </div>
  )
}

// 数千张色卡共用稳定回调，改变选区时只重绘当前与上一张卡片。
const Card = memo(function Card({ card, active, favorite, onSelect, onCopy, copyResult, onToggleFavorite }) {
  const copied = copyResult === 'copied'
  const single = card.kind === 'solid'
  const gradient = card.kind === 'gradient' && card.colors.length >= 2
  const textColor = single ? readableTextColor(card.colors[0]) : '#ffffff'
  const title = cardTitle(card)
  const label = cardLabel(card)
  return (
    <div
      className={`cc-card${active ? ' is-active' : ''}${single ? ' is-solid' : ''}${copied ? ' is-copied' : ''}`}
      data-card-id={card.id}
      role="listitem"
      aria-current={active ? 'true' : undefined}
      tabIndex={active ? 0 : -1}
      onClick={() => onSelect(card)}
      onDoubleClick={event => { if (!event.target.closest('button')) void onCopy(card) }}
      title={`${title}${single ? ` · ${card.colors[0].toUpperCase()}` : ''}`}
    >
      <div
        className={`cc-card-swatch${single ? ' is-solid' : ''}${gradient ? ' is-gradient' : ''}`}
        aria-hidden="true"
        {...(gradient
          ? { style: { backgroundImage: `linear-gradient(to right, ${card.colors.join(', ')})` } }
          : single
            ? { style: { background: card.colors[0], color: textColor } }
            : {})}
      >
        {gradient ? (
          <span className="cc-card-gradname">{card.name}</span>
        ) : single ? (
          <span className="cc-card-solidname">{card.name}<small className="cc-card-solidhex">{card.colors[0].toUpperCase()}</small></span>
        ) : (
          card.colors.map((color, index) => (
            <span key={`${color}-${index}`} className="cc-card-band" style={{ background: color }} />
          ))
        )}
      </div>
      <div className="cc-card-foot">
        <span className="cc-card-name">{copied ? '已复制' : label}</span>
        <button
          type="button"
          className={`cc-card-fav${favorite ? ' is-on' : ''}`}
          aria-label={favorite ? '取消收藏' : '加入收藏'}
          aria-pressed={favorite}
          title={favorite ? '取消收藏' : '加入收藏'}
          onClick={(event) => {
            event.stopPropagation()
            onToggleFavorite(card)
          }}
        ><Glyph path={favorite ? HEART_FILLED : HEART_OUTLINE} /></button>
      </div>
    </div>
  )
})
