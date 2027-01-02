import { useEffect, useMemo, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { call, loadSearchHistory, saveSearchTerm, removeSearchTerm, clearSearchHistory } from '../js/api.js'
import { notifyError } from '../js/notify.js'
import { ComicGrid, ComicProgress, Loading, CoverImage, FavToggle, RefreshButton } from './widgets.jsx'

/** 浏览模式由左侧导航控制，来源筛选与搜索共用一行。 */
export function BrowsePage({ latest, sources, mode, onSourceChange, onOpenSources, onOpenComic, searching, onSearching, searchBox }) {
  const [filter, setFilter] = useState(null)
  const [reload, setReload] = useState(0)
  const [loading, setLoading] = useState(true)

  if (!sources.filter(s => s.enabled).length) {
    return (
      <div className="pk-empty-state">
        <strong className="pk-empty-title">暂无启用的漫画源</strong>
        <p className="pk-empty-hint">启用数据源后，即可浏览和搜索漫画。</p>
        <button className="pk-btn pk-btn-primary" onClick={onOpenSources}>管理数据源</button>
      </div>
    )
  }

  const explore = !searching && mode === 'browse'
  const refreshLabel = searching ? '刷新搜索结果' : explore ? '刷新当前书架' : '刷新排行'
  return (
    <div className="ch-browse">
      <div className="ch-browse-tools">
        {searching ? (
          <button type="button" className="pk-btn pk-btn-ghost" onClick={() => onSearching(null)}>
            <span aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('back') }} />返回漫画架
          </button>
        ) : explore ? (
          <FilterBar active={filter} onFilter={setFilter} onSourceChange={onSourceChange} />
        ) : <h2>排行</h2>}
        <RefreshButton label={refreshLabel} disabled={loading} onClick={() => setReload(value => value + 1)} />
        {searchBox}
      </div>
      {/* 仅重读当前内容。保留来源、分类和搜索输入，切换页面时由各面板撤销订阅。 */}
      <div className="ch-browse-scroll" key={reload}>
        {latest && explore && !filter && <button type="button" className="ch-latest" title={latest.title}
          onClick={() => onOpenComic({ sourceKey: latest.sourceKey, id: latest.comicId, title: latest.title })}>
          <span>最近浏览</span><strong>{latest.title}</strong>
          {latest.lastEpTitle && <small>{latest.lastEpTitle}</small>}
        </button>}
        {searching ? (
          <SearchResults keyword={searching} onOpen={onOpenComic} onLoading={setLoading} />
        ) : explore ? (
          <ExplorePane filter={filter} onOpen={onOpenComic} onLoading={setLoading} />
        ) : (
          <RankingPane onOpen={onOpenComic} onLoading={setLoading} />
        )}
      </div>
    </div>
  )
}

/* ---------------- 站内搜索框（历史 + 在线建议 + 模糊匹配下拉） ---------------- */
export function SearchBox({ keyword, sourceKey, onSearching }) {
  const [value, setValue] = useState(keyword ?? '')
  useEffect(() => { setValue(keyword ?? '') }, [keyword])
  const [history, setHistory] = useState([])
  const [online, setOnline] = useState([])   // 在线建议（标题）
  const [onlineLoading, setOnlineLoading] = useState(false)
  const [onlineFailed, setOnlineFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const [activeIdx, setActiveIdx] = useState(-1)
  const boxRef = useRef(null)
  const inputRef = useRef(null)
  const [composing, setComposing] = useState(false)

  useEffect(() => {
    void loadSearchHistory().then(setHistory).catch(() => {})
  }, [])

  // 点击外部关闭下拉
  useEffect(() => {
    const onDoc = (e) => { if (!boxRef.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [])

  // 建议只对应当前下拉框的关键词和来源。关闭、清空、切源时丢弃迟到的结果。
  useEffect(() => {
    const q = value.trim()
    const enabled = open && !composing && !!q
    setOnline([])
    setOnlineFailed(false)
    setOnlineLoading(enabled)
    setActiveIdx(-1)
    if (!enabled) return

    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const result = await call('search.load', [sourceKey, q, 1], { timeoutMs: 20_000 })
        if (cancelled) return
        const titles = (result?.comics ?? []).slice(0, 6).map(comic => comic.title)
        setOnline([...new Set(titles)])
      } catch {
        if (!cancelled) setOnlineFailed(true)
      } finally {
        if (!cancelled) setOnlineLoading(false)
      }
    }, 400)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [value, sourceKey, composing, open])

  // 两段建议：历史记录（本地匹配）与最佳匹配（在线搜索）
  const histSuggestions = useMemo(() => {
    const q = value.trim().toLowerCase()
    return q
      ? history.filter(h => h.toLowerCase().includes(q) || fuzzyMatch(h.toLowerCase(), q)).slice(0, 4)
      : history.slice(0, 6)
  }, [value, history])
  const onlineSuggestions = useMemo(() => {
    return online.filter(t => !histSuggestions.some(h => h === t)).slice(0, 6)
  }, [online, histSuggestions])
  const hasSuggestions = histSuggestions.length > 0 || onlineSuggestions.length > 0
  const showEmpty = !hasSuggestions && !onlineLoading && value.trim().length > 0 && !composing

  const submit = (term) => {
    const kw = (term ?? value).trim()
    if (!kw) return
    setValue(kw)
    setOpen(false)
    void saveSearchTerm(kw).then(() => void loadSearchHistory().then(setHistory).catch(() => {}))
    onSearching(kw)
  }

  const onKeyDown = (e) => {
    if (composing || e.nativeEvent.isComposing) return
    if (e.key === 'Escape' && open) {
      e.preventDefault()
      setOpen(false)
      return
    }
    const all = [...histSuggestions, ...onlineSuggestions]
    if (!open || !all.length) {
      if (e.key === 'Enter') submit()
      return
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIdx(i => Math.min(i + 1, all.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIdx(i => Math.max(i - 1, -1)) }
    else if (e.key === 'Enter') { e.preventDefault(); submit(activeIdx >= 0 ? all[activeIdx] : undefined) }
  }

  return (
    <div className="ch-searchbox" ref={boxRef}>
      <span className="ch-searchbox-icon" aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('search') }} />
      <input
        ref={inputRef}
        type="search"
        placeholder="搜索漫画…"
        value={value}
        aria-label="搜索漫画"
        onChange={e => {
          setValue(e.target.value)
          setOpen(true)
          setActiveIdx(-1)
        }}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {value && (
        <button type="button" className="ch-searchbox-clear" aria-label="清空" onClick={() => { setValue(''); onSearching(null); inputRef.current?.focus() }} dangerouslySetInnerHTML={{ __html: pkIcon('close') }} />
      )}
      {open && (hasSuggestions || onlineLoading || showEmpty) && (
        <div className="ch-searchbox-drop" role="listbox">
          {histSuggestions.length > 0 && (
            <>
              <div className="ch-searchbox-drop-head">
                <span className="pk-muted">历史记录</span>
                {history.length > 0 && (
                  <button type="button" className="pk-iconbtn pk-iconbtn--sm" title="清空搜索历史" aria-label="清空" onClick={() => { void clearSearchHistory().then(() => setHistory([])) }} dangerouslySetInnerHTML={{ __html: pkIcon('trash') }} />
                )}
              </div>
              {histSuggestions.map((h, i) => (
                <div
                  key={h}
                  className={`ch-searchbox-item${activeIdx === i ? ' is-active' : ''}`}
                  role="option"
                  aria-selected={activeIdx === i}
                  onMouseEnter={() => setActiveIdx(i)}
                  onClick={() => submit(h)}
                >
                  <span className="ch-searchbox-item-text"><span className="ch-hist-glyph" aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('clock') }} />{h}</span>
                  <span className="ch-searchbox-item-gap" aria-hidden />
                  <button
                    type="button"
                    className="ch-searchbox-item-del"
                    aria-label={`删除 ${h}`}
                    onClick={e => { e.stopPropagation(); void removeSearchTerm(h).then(() => void loadSearchHistory().then(setHistory).catch(() => {})) }}
                    dangerouslySetInnerHTML={{ __html: pkIcon('close') }}
                  />
                </div>
              ))}
            </>
          )}
          {(onlineLoading || onlineSuggestions.length > 0) && (
            <>
              <div className="ch-searchbox-drop-head">
                <span className="pk-muted">最佳匹配</span>
              </div>
              {onlineLoading && <Loading compact label="正在获取搜索建议…" />}
              {onlineSuggestions.map((t, i) => (
                <div
                  key={t}
                  className={`ch-searchbox-item${activeIdx === histSuggestions.length + i ? ' is-active' : ''}`}
                  role="option"
                  aria-selected={activeIdx === histSuggestions.length + i}
                  onMouseEnter={() => setActiveIdx(histSuggestions.length + i)}
                  onClick={() => submit(t)}
                >
                  <span className="ch-searchbox-item-text">{t}</span>
                </div>
              ))}
            </>
          )}
          {showEmpty && (
            <div className="pk-empty-state is-compact" role="status">
              <span>{onlineFailed ? '未能获取建议' : '暂无匹配建议'}，按回车搜索「{value.trim()}」</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
/** 字符序列模糊匹配（q 的字符按顺序出现在 target 中） */
function fuzzyMatch(target, q) {
  let i = 0
  for (const ch of target) { if (ch === q[i]) i++; if (i >= q.length) return true }
  return i >= q.length
}

/* ---------------- 搜索结果（内联内容区） ---------------- */
function SearchResults({ keyword, onOpen, onLoading }) {
  // 聚合搜索：并行查所有启用源，每源一完成就追加显示（搜一个出一个）
  const [groups, setGroups] = useState([])   // [{sourceKey, sourceName, comics, error}]
  const [progress, setProgress] = useState({ done: 0, total: 0, active: true })
  const streamRef = useRef('')   // 当前流 ID（先于事件到达的限制：started 事件带 streamId）
  const reqRef = useRef(0)
  useEffect(() => onLoading(progress.active), [onLoading, progress.active])

  useEffect(() => {
    const enest = window.enest || window.zapi
    const seq = ++reqRef.current
    streamRef.current = ''
    setGroups([]); setProgress({ done: 0, total: 0, active: true })

    const onEvent = ({ event, data }) => {
      if (event !== 'search.aggregate') return
      if (seq !== reqRef.current) return
      if (!streamRef.current || data?.streamId !== streamRef.current) return
      if (data.finished) { setProgress(p => ({ ...p, active: false })); return }
      setProgress(p => ({ done: data.done ?? p.done, total: data.total ?? p.total, active: true }))
      setGroups(prev => [
        ...prev.filter(g => g.sourceKey !== data.sourceKey),
        { sourceKey: data.sourceKey, sourceName: data.sourceName, comics: data.comics ?? [], error: data.error },
      ])
    }
    enest?.on?.('backend.event', onEvent)

    call('search.aggregate', [keyword, 1]).then(
      r => {
        if (seq !== reqRef.current) return
        streamRef.current = r?.streamId ?? ''
        // 没有可用来源时，完成事件可能在请求返回前到达。
        setProgress({ done: 0, total: r?.total ?? 0, active: Boolean(r?.total && r.streamId) })
      },
      e => {
        if (seq !== reqRef.current) return
        notifyError(e)
        setProgress({ done: 0, total: 0, active: false, failed: true })
      }
    )
    return () => { enest?.off?.('backend.event', onEvent); reqRef.current++ }
  }, [keyword])

  const withResults = groups.filter(g => g.comics.length > 0)
  const failed = groups.filter(g => g.error)
  const totalComics = withResults.reduce((s, g) => s + g.comics.length, 0)
  const idle = !progress.active
  const searchFailed = progress.failed || (failed.length > 0 && failed.length === groups.length)
  const empty = idle && totalComics === 0

  const progressLabel = progress.total ? `正在搜索 ${progress.done}/${progress.total} 个数据源…` : '正在搜索…'
  if (progress.active && !withResults.length) {
    const percent = progress.total > 0 ? progress.done / progress.total * 100 : undefined
    return <div className="pk-loading-state" role="status" data-determinate={percent != null}
      style={percent == null ? undefined : { '--enest-progress': percent + '%' }}>{progressLabel}</div>
  }

  return (
    <div className={empty ? 'ch-empty-results' : undefined}>
      {progress.active && <div className="ch-search-progress" role="status">
        <ComicProgress label="搜索数据源" done={progress.done} total={progress.total} />
        {progressLabel}
      </div>}
      {withResults.map(g => (
        <section className="ch-part" key={g.sourceKey}>
          <h3 className="ch-part-title">
            {g.sourceName}
            <span className="pk-muted ch-timeline-count">{g.comics.length}</span>
          </h3>
          <ComicGrid comics={g.comics} onOpen={onOpen} />
        </section>
      ))}
      {empty && <div className="pk-empty-state">
        <strong className="pk-empty-title">{searchFailed ? '搜索失败' : '暂无搜索结果'}</strong>
        <p className="pk-empty-hint">{searchFailed ? '请检查数据源后重试。' : `没有找到「${keyword}」相关漫画，可以换个关键词试试。`}</p>
      </div>}
      {idle && failed.length > 0 && (
        <div className="ch-agg-failed pk-muted">
          {failed.map(f => `${f.sourceName}：${pluginErrorMessage(f.error, '该漫画源暂时不可用，请切换来源。')}`).join(' · ')}
        </div>
      )}
    </div>
  )
}

/** 同一来源的推荐及分类集中在一组。选择来源本身时只展示该来源的推荐。 */
function FilterBar({ active, onFilter, onSourceChange }) {
  const [groups, setGroups] = useState([])
  useEffect(() => {
    let alive = true
    call('filters.aggregate', [], { timeoutMs: 60_000 }).then(
      list => { if (alive) setGroups(list ?? []) },
      error => { if (alive) notifyError(error) }
    )
    return () => { alive = false }
  }, [])

  const options = groups.map(group => {
    const name = group.sourceName + (group.adult ? ' · 成人' : '')
    const entries = [
      { kind: 'source', label: name },
      ...(group.rankings ?? []).map(value => ({ kind: 'ranking', value, label: '排行 · ' + value })),
      ...(group.categories ?? []).map(category => ({ kind: 'category', value: category.param, label: category.label })),
    ]
    return {
      key: group.sourceKey,
      name,
      entries: entries.map((entry, index) => ({ ...entry, key: group.sourceKey, name, id: group.sourceKey + ':' + index })),
    }
  })
  return (
    <div className="ch-filter-picker">
      <select value={active?.id ?? ''} aria-label="选择漫画源或分类" onChange={event => {
        const next = options.flatMap(group => group.entries).find(entry => entry.id === event.target.value)
        onFilter(next ?? null)
        onSourceChange(next?.key)
      }}>
        <option value="">全部漫画源</option>
        {options.map(group => (
          <optgroup key={group.key} label={group.name}>
            {group.entries.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
          </optgroup>
        ))}
      </select>
    </div>
  )
}

/* ---------------- 发现（聚合所有源） ---------------- */
function ExplorePane({ onOpen, filter, onLoading }) {
  const source = filter?.kind === 'source' ? filter.key : ''
  const showHome = !filter || !!source
  const [agg, setAgg] = useState({ loading: true, items: [] })
  const [filtered, setFiltered] = useState({ loading: false, comics: [], label: '' })
  const loading = showHome ? agg.loading : filtered.loading
  useEffect(() => onLoading(loading), [loading, onLoading])

  useEffect(() => {
    // 从分类返回时复用已加载的书架。分类内刷新不再同时请求所有推荐。
    if (!showHome || !agg.loading) return
    let alive = true
    call('home.aggregate', [], { timeoutMs: 180_000 }).then(
      items => { if (alive) setAgg({ loading: false, items: items ?? [] }) },
      e => { if (alive) { notifyError(e); setAgg({ loading: false, items: [] }) } }
    )
    return () => { alive = false }
  }, [showHome, agg.loading])

  // 筛选态：按选中维度加载单个源的内容
  useEffect(() => {
    if (!filter || source) { setFiltered({ loading: false, comics: [], label: '' }); return }
    let alive = true
    setFiltered({ loading: true, comics: [], label: filter.label })
    call('filters.load', [filter.key, filter.kind, filter.value, 1], { timeoutMs: 120_000 }).then(
      r => { if (alive) setFiltered({ loading: false, comics: r?.comics ?? [], label: filter.label }) },
      e => { if (alive) { notifyError(e); setFiltered({ loading: false, comics: [], label: filter.label }) } }
    )
    return () => { alive = false }
  }, [filter, source])

  if (filter && !source) {
    if (filtered.loading) return <Loading label="正在加载分类内容…" />
    return (
      <div className={filtered.comics.length ? undefined : 'ch-empty-results'}>
        <section className="ch-part">
          <h3 className="ch-part-title">{filter.name} · {filtered.label}<span className="pk-muted ch-timeline-count">{filtered.comics.length}</span></h3>
          <ComicGrid comics={filtered.comics} onOpen={onOpen} empty="该分类没有内容" />
        </section>
      </div>
    )
  }

  if (agg.loading) return <Loading label="正在加载推荐内容…" />
  const shown = agg.items.filter(x => x.sections?.length && (!source || x.sourceKey === source))
  if (!shown.length) return <div className="pk-empty-state">
    <strong className="pk-empty-title">暂无推荐内容</strong>
    <p className="pk-empty-hint">请检查数据源是否可访问。</p>
  </div>
  return (
    <div>
      <div className="ch-parts">
      {shown.map(item => (
        <div key={item.sourceKey}>
          {item.sections.map((sec, si) => (
            <ComicShelf key={item.sourceKey + ':' + si} section={sec} source={item} onOpen={onOpen} />
          ))}
        </div>
      ))}
      </div>
    </div>
  )
}

/** 书架按接口次序排版。每次翻过一组完整封面。 */
function ComicShelf({ section, source, onOpen }) {
  const track = useRef(null)
  const books = section.comics.slice(0, 12)
  const move = direction => {
    const row = track.current
    if (!row) return
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0
    row.scrollBy({ left: (row.clientWidth + gap) * direction })
  }
  if (!books.length) return null
  return (
    <section className="ch-part ch-hot">
      <div className="ch-shelf-heading">
        <h3 className="ch-part-title">{section.title}<span className="pk-muted ch-timeline-count">{source.sourceName}{source.adult ? ' · 成人' : ''}</span></h3>
        {books.length > 1 && <div className="ch-shelf-controls">
          <button type="button" onClick={() => move(-1)}>上一页</button>
          <button type="button" onClick={() => move(1)}>下一页</button>
        </div>}
      </div>
      <div ref={track} className="ch-grid ch-grid-hot" tabIndex={0} aria-label={section.title}>
        {books.map((comic, index) => (
          <div className="ch-card-wrap ch-card-hot" key={comic.sourceKey + ':' + comic.id}>
            <button type="button" className="ch-card" onClick={() => onOpen(comic)} title={comic.title}>
              <div className="ch-card-cover"><CoverImage comic={comic} /></div>
              <div className="ch-card-info">
                <div className="ch-card-title">{comic.title}</div>
                {comic.author && <span>{comic.author}</span>}
                {index === 0 && typeof comic.description === 'string' && <p>{comic.description}</p>}
              </div>
            </button>
            <FavToggle comic={comic} size="sm" />
          </div>
        ))}
      </div>
    </section>
  )
}

/* ---------------- 排行（聚合所有源） ---------------- */
function RankingPane({ onOpen, onLoading }) {
  const [agg, setAgg] = useState({ loading: true, items: [] })
  useEffect(() => onLoading(agg.loading), [onLoading, agg.loading])
  useEffect(() => {
    let alive = true
    setAgg({ loading: true, items: [] })
    call('ranking.aggregate', [1], { timeoutMs: 180_000 }).then(
      items => { if (alive) setAgg({ loading: false, items: items ?? [] }) },
      e => { if (alive) { notifyError(e); setAgg({ loading: false, items: [] }) } }
    )
    return () => { alive = false }
  }, [])
  if (agg.loading) return <Loading label="正在加载排行内容…" />
  const shown = agg.items.filter(x => x.comics?.length)
  if (!shown.length) return <div className="pk-empty-state"><span>暂无排行数据</span></div>
  return (
    <div className="ch-parts">
      {shown.map(item => (
        <section className="ch-part" key={item.sourceKey}>
          <h3 className="ch-part-title">
            {item.sourceName}
            <span className="pk-muted ch-timeline-count">{item.option || ''} · {item.comics.length}</span>
          </h3>
          <ComicGrid comics={item.comics} onOpen={onOpen} />
        </section>
      ))}
    </div>
  )
}

