import { useCallback, useEffect, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { call, loadProgress, saveHistoryEntry, isFavorited, toggleFavorite } from '../js/api.js'
import { notifyError } from '../js/notify.js'
import { ChapterList, CoverImage, ErrorBox, Loading, TaskProgress, RefreshButton } from './widgets.jsx'

/** 详情页：封面 + 简介 + 章节 + 缓存整本 */
export function DetailPage({ sourceKey, bookId, title: hintTitle, onBack, onRead }) {
  const [info, setInfo] = useState(null)
  const [descOpen, setDescOpen] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [chapters, setChapters] = useState([])
  const [tocLoading, setTocLoading] = useState(false)
  const [tocError, setTocError] = useState('')
  const [reading, setReading] = useState(null)
  const readingCh = reading?.chId ?? ''
  const [cacheState, setCacheState] = useState({ cachedChapters: [], busy: false, progress: null })
  const [faved, setFaved] = useState(false)
  const detailRequest = useRef(0)

  useEffect(() => {
    void isFavorited(sourceKey, bookId).then(setFaved).catch(() => {})
  }, [sourceKey, bookId])

  const toggleFav = async () => {
    if (!info) return
    const next = await toggleFavorite({
      sourceKey, bookId,
      title: info.title,
      cover: info.cover,
      author: info.author,
    }).catch(() => null)
    if (next !== null) setFaved(next)
  }

  const reloadInfo = useCallback(async () => {
    const request = ++detailRequest.current
    setLoading(true); setError(''); setInfo(null); setDescOpen(false)
    setChapters([])
    setTocError('')
    try {
      const [details, progress] = await Promise.all([call('book.info', [sourceKey, bookId]), loadProgress()])
      if (request !== detailRequest.current) return
      setReading(progress[`${sourceKey}::${bookId}`])
      setInfo(details)
      setLoading(false)
      if (details?.title) void saveHistoryEntry({ sourceKey, bookId, title: details.title, author: details.author, cover: details.cover }).catch(() => {})
    } catch (e) {
      if (request !== detailRequest.current) return
      notifyError(e)
      setError('详情加载失败')
      setLoading(false)
    }
  }, [sourceKey, bookId])

  useEffect(() => {
    let alive = true
    void reloadInfo()
    call('cache.status', [sourceKey, bookId]).then(
      s => { if (alive) setCacheState(prev => ({ ...prev, cachedChapters: s?.chapters ?? [] })) },
      () => { /* ignore */ }
    )
    return () => { alive = false; detailRequest.current++ }
  }, [sourceKey, bookId, reloadInfo, hintTitle])

  // 目录加载（详情就绪后）
  const loadToc = useCallback(async () => {
    if (!info?.tocUrl && !bookId) return
    const request = detailRequest.current
    setTocLoading(true); setTocError('')
    try {
      const r = await call('book.toc', [sourceKey, bookId, info?.tocUrl ?? bookId])
      if (request !== detailRequest.current) return
      setChapters(r.chapters)
      setTocLoading(false)
    } catch (e) {
      if (request !== detailRequest.current) return
      notifyError(e)
      setTocError('目录加载失败')
      setTocLoading(false)
    }
  }, [sourceKey, bookId, info?.tocUrl])

  useEffect(() => {
    if (info) void loadToc()
  }, [info, loadToc])

  // 缓存进度事件（cache.book / cache.chapter 推送）
  useEffect(() => {
    const enest = window.enest || window.zapi
    const onEvent = ({ event, data }) => {
      if (event !== 'cache.progress') return
      if (data?.sourceKey !== sourceKey || data?.bookId !== bookId) return
      setCacheState(prev => ({ ...prev, busy: data.phase !== 'done', progress: data }))
      if (data.phase === 'done') {
        void call('cache.status', [sourceKey, bookId]).then(
          s => setCacheState(prev => ({ ...prev, cachedChapters: s?.chapters ?? [], busy: false })),
          () => {}
        )
      }
    }
    enest?.on?.('backend.event', onEvent)
    return () => enest?.off?.('backend.event', onEvent)
  }, [sourceKey, bookId])

  const read = (chId, chTitle, resumeOffset = 0) => {
    if (!info) return
    onRead(chId, chTitle, { ...info, chapters, resumeOffset })
  }

  const cacheBook = async () => {
    setCacheState(prev => ({ ...prev, busy: true, progress: { phase: 'start' } }))
    try {
      await call('cache.book', [sourceKey, bookId, info?.title, info?.author, info?.cover, info?.tocUrl ?? bookId], { timeoutMs: 3_600_000 })
    } catch (e) {
      setCacheState(prev => ({ ...prev, busy: false, progress: null }))
      notifyError(e)
    }
  }

  const progressText = cacheState.progress
    ? cacheState.progress.phase === 'done'
      ? `已缓存 ${cacheState.progress.doneChapters}/${cacheState.progress.totalChapters} 章`
      : cacheState.progress.phase === 'chapter'
        ? `缓存中 ${cacheState.progress.doneChapters}/${cacheState.progress.totalChapters} 章${cacheState.progress.failedChapters ? `（${cacheState.progress.failedChapters} 失败）` : ''}`
        : '准备缓存…'
    : ''

  return (
    <div className="nh-detail">
      <div className="nh-detail-bar">
        <button className="pk-iconbtn pk-iconbtn--sm" onClick={onBack} aria-label="返回" title="返回"
          dangerouslySetInnerHTML={{ __html: pkIcon('back') }} />
        <span className="nh-detail-title">{info?.title || hintTitle || ''}</span>
        <RefreshButton label="刷新详情和目录" disabled={loading || tocLoading || cacheState.busy} onClick={reloadInfo} />
      </div>
      {loading && <Loading label="正在加载详情…" />}
      {error && <ErrorBox message={error} onRetry={() => void reloadInfo()} />}
      {!loading && !error && info && (
        <div className="nh-detail-body">
          <div className="nh-detail-hero">
            <div className="nh-detail-cover">
              <CoverImage book={{ sourceKey, bookId, cover: info.cover, title: info.title || hintTitle }} />
            </div>
            <div className="nh-detail-meta">
              <h2>{info.title}</h2>
              {info.author && <p className="pk-muted">{info.author}</p>}
              {info.kind && <p className="pk-muted">{info.kind}</p>}
              {info.lastChapter && <p className="pk-muted">最新：{info.lastChapter}</p>}
              {info.intro && (
                <p className={`nh-detail-desc${descOpen ? ' is-open' : ''}`}>{info.intro}</p>
              )}
              {info.intro && info.intro.length > 80 && (
                <button className="nh-desc-toggle" onClick={() => setDescOpen(v => !v)}>
                  {descOpen ? '收起' : '展开全部'}
                </button>
              )}
              <div className="nh-detail-actions">
                <button
                  className={`pk-btn pk-btn-sm ${faved ? 'nh-fav-on' : ''}`}
                  onClick={() => void toggleFav()}
                  title={faved ? '取消收藏' : '收藏到「我的」'}
                >
                  <span className={faved ? 'nh-btn-glyph is-on' : 'nh-btn-glyph'} aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('star') }} />
                  {faved ? '已收藏' : '收藏'}
                </button>
                {chapters.length > 0 && (
                  <button className="pk-btn pk-btn-sm" onClick={() => read(readingCh || chapters[0].id, (chapters.find(c => c.id === readingCh) ?? chapters[0]).title, reading?.offset)}>
                    {readingCh ? '继续阅读' : '开始阅读'}
                  </button>
                )}
                <button className="pk-btn pk-btn-sm" disabled={cacheState.busy || !chapters.length} onClick={() => void cacheBook()}>
                  {cacheState.busy ? '缓存中…' : cacheState.cachedChapters.length ? `补缓存（已 ${cacheState.cachedChapters.length} 章）` : '缓存整本'}
                </button>
                {cacheState.cachedChapters.length > 0 && !cacheState.busy && (
                  <button
                    className="pk-iconbtn pk-iconbtn--sm"
                    data-tone="danger"
                    aria-label="删除缓存"
                    title="删除缓存"
                    onClick={() => void call('cache.remove', [sourceKey, bookId]).then(() => setCacheState(prev => ({ ...prev, cachedChapters: [] }))).catch(notifyError)}
                    dangerouslySetInnerHTML={{ __html: pkIcon('trash') }}
                  />
                )}
              </div>
              {cacheState.busy && (
                <TaskProgress label="整本缓存进度"
                  done={(cacheState.progress.doneChapters || 0) + (cacheState.progress.failedChapters || 0)}
                  total={cacheState.progress.totalChapters} />
              )}
              {progressText && <p className="pk-muted nh-cache-progress">{progressText}</p>}
            </div>
          </div>
          {tocLoading && <Loading compact label="正在加载目录…" />}
          {tocError && <ErrorBox message={tocError} onRetry={() => void loadToc()} />}
          {!tocLoading && !tocError && (
            chapters.length > 0
              ? (
                <ChapterList
                  chapters={chapters}
                  onRead={(id, title) => void read(id, title)}
                  readingCh={readingCh}
                  cachedChapters={cacheState.cachedChapters}
                />
              )
              : <div className="pk-empty-state is-compact"><span>该书没有章节信息</span></div>
          )}
        </div>
      )}
    </div>
  )
}
