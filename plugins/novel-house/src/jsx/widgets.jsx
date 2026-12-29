import { useEffect, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { loadCover, isFavorited, toggleFavorite } from '../js/api.js'

/** 各页面独立刷新当前内容，按钮始终紧邻操作对象。 */
export function RefreshButton({ label, disabled, onClick }) {
  return <button type="button" className="pk-iconbtn nh-refresh" title={label} aria-label={label}
    disabled={disabled} onClick={onClick} dangerouslySetInnerHTML={{ __html: pkIcon('refresh') }} />
}

/** 同一书位切换书源、书目或封面地址时，丢弃前一张图的加载状态。 */
export function CoverImage({ book }) {
  const { sourceKey, cover = '', title } = book
  const bookId = book.bookId ?? book.id ?? ''
  return <BookCover key={JSON.stringify([sourceKey, bookId, cover])} sourceKey={sourceKey} bookId={bookId} cover={cover} title={title} />
}

/** 等图片真正解码成功才撤下文字封面。无图、取图失败和图片损坏均保留书名。 */
function BookCover({ sourceKey, bookId, cover, title }) {
  const [url, setUrl] = useState('')
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    if (!cover && !bookId) return
    if (/^(?:data:image\/|blob:)/i.test(cover)) {
      setUrl(cover)
      return
    }
    let alive = true
    loadCover(sourceKey, cover, bookId).then(image => {
      if (alive) setUrl(image)
    }).catch(() => { /* 书源未提供可用图片，继续显示文字封面。 */ })
    return () => { alive = false }
  }, [sourceKey, cover, bookId])
  return <>
    {!loaded && <span className="nh-card-fallback" aria-hidden="true"><span>{title || '未命名书籍'}</span></span>}
    {url && <img src={url} alt="" loading="lazy" draggable={false} data-loading={!loaded || undefined}
      onLoad={() => setLoaded(true)} onError={() => { setLoaded(false); setUrl('') }} />}
  </>
}

/** 卡片右下角爱心收藏角标（独立小按钮，不触发卡片打开） */
export function FavToggle({ book, size = 'md' }) {
  const [faved, setFaved] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    void isFavorited(book.sourceKey, book.bookId ?? book.id).then(v => { if (alive) setFaved(v) }).catch(() => {})
    return () => { alive = false }
  }, [book.sourceKey, book.bookId, book.id])
  const toggle = async (e) => {
    e.stopPropagation()
    if (busy) return
    setBusy(true)
    try {
      const next = await toggleFavorite({
        sourceKey: book.sourceKey,
        bookId: book.bookId ?? book.id,
        title: book.title,
        cover: book.cover || '',
        author: book.author || '',
      })
      setFaved(next)
    } catch { /* ignore */ }
    finally { setBusy(false) }
  }
  return (
    <button
      className={`nh-fav-toggle${faved ? ' is-on' : ''}${size === 'sm' ? ' nh-fav-sm' : ''}`}
      onClick={toggle}
      title={faved ? '取消收藏' : '收藏'}
      aria-label={faved ? `取消收藏 ${book.title}` : `收藏 ${book.title}`}
      aria-pressed={faved}
    >
      <span aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('star') }} />
    </button>
  )
}

/** 书籍卡片（封面 + 书名 + 作者） */
export function BookCard({ book, onOpen }) {
  return (
    <div className="nh-card-wrap">
      <button className="nh-card" onClick={() => onOpen(book)} title={book.title}>
        <div className="nh-card-cover">
          <CoverImage book={book} />
        </div>        <div className="nh-card-info">
          <div className="nh-card-title">{book.title}</div>
          {book.author ? <div className="nh-card-sub">{book.author}</div>
            : book.lastChapter ? <div className="nh-card-sub">{book.lastChapter}</div> : null}
        </div>
      </button>
      <FavToggle book={book} />
    </div>
  )
}

/** 响应式书籍卡片墙 */
export function BookGrid({ books, onOpen, empty }) {
  if (!books?.length) return <div className="pk-empty-state"><span>{empty ?? '暂无内容'}</span></div>
  return (
    <div className="nh-grid">
      {books.map(b => (
        <BookCard key={`${b.sourceKey}:${b.id}`} book={b} onOpen={onOpen} />
      ))}
    </div>
  )
}

/** 正文到达后，后续请求只占用一行。 */
export function Loading({ label, compact = false }) {
  return <div className={compact ? 'pk-loading-state is-compact' : 'pk-loading-state'} role="status">{label}</div>
}

/** 搜索和整本缓存使用服务端已处理项数。尚未收到总数时沿用等待动画。 */
export function TaskProgress({ done, total, label }) {
  const percent = total > 0 ? Math.min(100, Math.round(done / total * 100)) : undefined
  return (
    <div className="enest-progress" role="progressbar" aria-label={label}
      aria-valuenow={percent} data-indeterminate={percent === undefined}
      style={{ '--enest-progress': `${percent ?? 0}%` }} />
  )
}

/** 加载更多 */
export function LoadMore({ hasMore, loading, onLoad, hint }) {
  if (!hasMore) return null
  return (
    <div className="nh-loadmore">
      <button className="pk-btn pk-btn-sm" onClick={onLoad} disabled={loading}>
        {loading ? <><span className="enest-runner" aria-hidden="true" />加载中…</> : hint ?? '加载更多'}
      </button>
    </div>
  )
}

/** 错误面板（带重试） */
export function ErrorBox({ message, onRetry }) {
  return (
    <div className="nh-error pk-empty" role="alert">
      <span className="nh-error-text">{message}</span>
      {onRetry && <button className="pk-btn pk-btn-sm" onClick={onRetry}>重试</button>}
    </div>
  )
}

/** 章节列表（详情页用，倒序可切换；cachedChapters 标记离线章节） */
export function ChapterList({ chapters, onRead, readingCh, cachedChapters }) {
  const [desc, setDesc] = useState(true)
  const list = desc ? [...chapters].reverse() : chapters
  const cachedSet = new Set(cachedChapters ?? [])
  return (
    <div className="nh-chapters">
      <div className="nh-chapters-head">
        <span className="pk-muted">章节 · {chapters.length}{cachedSet.size ? `（${cachedSet.size} 章已缓存）` : ''}</span>
        <button className="pk-btn pk-btn-sm" onClick={() => setDesc(d => !d)}>
          {desc ? '倒序' : '正序'}
          <span className="nh-btn-glyph" aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon(desc ? 'chevronDown' : 'chevronUp') }} />
        </button>
      </div>
      <ol className="nh-chapter-list">
        {list.map(ch => (
          <li key={ch.id}>
            <button
              className={ch.id === readingCh ? 'nh-chapter pk-active' : 'nh-chapter'}
              onClick={() => onRead(ch.id, ch.title)}
            >
              {cachedSet.has(ch.id) && <span className="nh-cached-dot" title="已缓存" aria-label="已缓存"
                dangerouslySetInnerHTML={{ __html: pkIcon('download') }} />}
              {ch.title}
            </button>
          </li>
        ))}
      </ol>
    </div>
  )
}
