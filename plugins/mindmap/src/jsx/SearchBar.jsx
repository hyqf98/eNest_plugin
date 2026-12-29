/**
 * SearchBar —— 目录旁的搜索条：在当前导图里按文字、备注、标签找主题
 * 只负责输入与上下翻页的界面；匹配与定位在 App 里做（runSearch / stepSearch）。
 * 没有打开时不渲染。⌘F 打开，Esc 关闭。
 */
import { useEffect, useRef } from 'react'
import { SearchIcon, CloseIcon, ChevronUpIcon, ChevronDownIcon } from './icons.jsx'

/**
 * @param open      是否显示
 * @param query     当前关键词
 * @param total     命中总数
 * @param index     当前是第几个命中（从 0 开始）
 * @param onChange(query)
 * @param onClose()
 * @param onStep(delta)  上一个 / 下一个
 */
export function SearchBar({ open, query, total, index, onChange, onClose, onStep }) {
  const inputRef = useRef(null)
  // 打开时聚焦；关闭时清掉关键词由调用方负责。
  useEffect(() => { if (open) inputRef.current?.focus({ preventScroll: true }) }, [open])
  if (!open) return null

  return (
    <div className="mm-search" role="search" aria-label="搜索主题">
      <SearchIcon size={14} />
      <input
        ref={inputRef}
        className="pk-input"
        type="text"
        value={query}
        placeholder="搜索主题、备注或标签"
        spellCheck={false}
        aria-label="搜索主题"
        onChange={event => onChange(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') { event.preventDefault(); onStep?.(event.shiftKey ? -1 : 1) }
          else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose?.() }
        }}
      />
      {query && (
        <span className="mm-search-count" aria-live="polite">{total ? `${index + 1} / ${total}` : '无结果'}</span>
      )}
      <span className="mm-search-nav">
        <button type="button" className="pk-btn pk-btn-sm pk-btn-ghost" onClick={() => onStep?.(-1)} disabled={!total} aria-label="上一个" title="上一个（Shift+回车）"><ChevronUpIcon size={14} /></button>
        <button type="button" className="pk-btn pk-btn-sm pk-btn-ghost" onClick={() => onStep?.(1)} disabled={!total} aria-label="下一个" title="下一个（回车）"><ChevronDownIcon size={14} /></button>
      </span>
      <button type="button" className="pk-btn pk-btn-sm pk-btn-ghost" onClick={onClose} aria-label="关闭搜索" title="关闭搜索（Esc）"><CloseIcon size={14} /></button>
    </div>
  )
}
