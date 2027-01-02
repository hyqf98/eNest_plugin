import { useEffect, useMemo, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { call, loadSearchHistory, saveSearchTerm, removeSearchTerm, clearSearchHistory } from '../js/api.js'
import { notifyError } from '../js/notify.js'
import { BookGrid, Loading, TaskProgress, RefreshButton, FavToggle, CoverImage } from './widgets.jsx'

/** 浏览模式由左侧目录切换，书源与分类合并为一份目录。 */
export function BrowsePage({ sources, latest, mode, onOpenSources, onOpenBook, searching, onSearching, searchBox }) {
  const [filter, setFilter] = useState(null)
  const [reload, setReload] = useState(0)
  const [loading, setLoading] = useState(true)

  if (!sources.filter(s => s.enabled).length) {
    return (
      <div className="pk-empty-state">
        <span className="nh-empty-glyph pk-empty-icon" aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('library') }} />
        <strong className="pk-empty-title">暂无启用的书源</strong>
        <p className="pk-empty-hint">启用书源后，即可浏览和搜索小说。</p>
        <button className="pk-btn pk-btn-primary" onClick={onOpenSources}>管理书源</button>
      </div>
    )
  }

  const explore = !searching && mode === 'browse'
  const refreshLabel = searching ? '刷新搜索结果' : explore && filter?.kind !== 'category' ? '刷新当前书架' : '刷新分类'
  return (
    <div className="nh-browse">
      <div className="nh-browse-tools">
        {searching ? (
          <button type="button" className="pk-btn pk-btn-ghost" onClick={() => onSearching(null)}>
            <span aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('back') }} />返回{mode === 'browse' ? '书架' : '分类'}
          </button>
        ) : explore ? <FilterBar active={filter} onFilter={setFilter} /> : <h2>分类</h2>}
        <RefreshButton label={refreshLabel} disabled={loading} onClick={() => setReload(value => value + 1)} />
        {searchBox}
      </div>
      {/* 只替换正在看的内容，保留书源、分类与搜索框中未提交的文本。 */}
      <div className="nh-browse-scroll" key={reload}>
        {latest && explore && !filter && (
          <button className="nh-latest" type="button" onClick={() => onOpenBook(latest)}>
            <span>最近阅读</span><strong>{latest.title}</strong>
            <span>{latest.lastChTitle || latest.author}</span>
          </button>
        )}
        {searching !== null ? (
          <SearchResults keyword={searching} onOpen={onOpenBook} onLoading={setLoading} />
        ) : explore ? (
          <ExplorePane filter={filter} onOpen={onOpenBook} onLoading={setLoading} />
        ) : (
          <RankingPane onOpen={onOpenBook} onLoading={setLoading} />
        )}
      </div>
    </div>
  )
}

/* ---------------- 顶行搜索框（历史 + 聚合建议 + 模糊匹配下拉） ---------------- */
export function SearchBox({ keyword, onSearching, inputRef }) {
  const [value, setValue] = useState(keyword ?? '')
  useEffect(() => { setValue(keyword ?? '') }, [keyword])
  const [history, setHistory] = useState([])
  const [online, setOnline] = useState([])   // 在线建议（书名，聚合全部源）
  const [onlineLoading, setOnlineLoading] = useState(false)
  const [onlineFailed, setOnlineFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const [activeIdx, setActiveIdx] = useState(-1)
  const boxRef = useRef(null)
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

  // 仅接收当前输入对应的书源建议，关闭或改词时注销上次查询的事件监听。
  useEffect(() => {
    const q = value.trim()
    const enabled = open && !composing && !!q
    setOnline([])
    setOnlineFailed(false)
    setOnlineLoading(enabled)
    setActiveIdx(-1)
    if (!enabled) return

    const enest = window.enest || window.zapi
    let cancelled = false
    let streamId = ''
    let total = 0
    let settled = 0
    let errors = 0
    const titles = new Set()
    const onEvent = ({ event, data }) => {
      if (cancelled || event !== 'search.aggregate' || data?.streamId !== streamId) return
      if (!data.finished) {
        settled++
        if (data.error) errors++
        for (const book of data.books ?? []) {
          if (titles.size >= 6) break
          titles.add(book.title)
        }
        if (settled < total) return
      }
      enest.off('backend.event', onEvent)
      setOnline([...titles])
      setOnlineFailed(errors === total)
      setOnlineLoading(false)
    }
    const timer = setTimeout(async () => {
      try {
        const started = await call('search.aggregate', [q, 1], { timeoutMs: 25_000 })
        if (cancelled) return
        streamId = started?.streamId
        total = started?.total ?? 0
        if (!streamId || !total) {
          setOnlineLoading(false)
          return
        }
        enest.on('backend.event', onEvent)
      } catch {
        if (cancelled) return
        setOnlineLoading(false)
        setOnlineFailed(true)
      }
    }, 400)
    return () => {
      cancelled = true
      clearTimeout(timer)
      enest?.off?.('backend.event', onEvent)
    }
  }, [value, composing, open])

  // 两段建议：历史记录（本地匹配）与最佳匹配（聚合搜索）
  const histSuggestions = useMemo(() => {
    const q = value.trim().toLowerCase()
    return q
      ? history.filter(h => h.toLowerCase().includes(q) || fuzzyMatch(h.toLowerCase(), q)).slice(0, 4)
      : history.slice(0, 6)
  }, [value, history])
  const onlineSuggestions = useMemo(() => {
    return online.filter(t => !histSuggestions.some(h => h === t)).slice(0, 6)
  }, [online, histSuggestions])
  const showEmpty = !composing && !onlineLoading && !onlineSuggestions.length && !histSuggestions.length && !!value.trim()
  const hasAny = histSuggestions.length > 0 || onlineSuggestions.length > 0 || onlineLoading || showEmpty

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
    if (e.key === 'Escape' && open) { e.preventDefault(); setOpen(false); return }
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
    <div className="nh-searchbox" ref={boxRef}>
      <span className="nh-searchbox-icon" aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('search') }} />
      <input
        ref={inputRef}
        type="search"
        placeholder="搜书名或作者…"
        value={value}
        aria-label="搜索小说"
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
        <button type="button" className="nh-searchbox-clear" aria-label="清空" onClick={() => { setValue(''); onSearching(null); inputRef.current?.focus() }}
          dangerouslySetInnerHTML={{ __html: pkIcon('close') }} />
      )}
      {open && hasAny && (
        <div className="nh-searchbox-drop" role="listbox">
          {histSuggestions.length > 0 && (
            <>
              <div className="nh-searchbox-drop-head">
                <span className="pk-muted">历史记录</span>
                {history.length > 0 && (
                  <button type="button" className="pk-iconbtn pk-iconbtn--sm" aria-label="清空搜索历史" title="清空搜索历史"
                    onClick={() => { void clearSearchHistory().then(() => setHistory([])) }}
                    dangerouslySetInnerHTML={{ __html: pkIcon('trash') }} />
                )}
              </div>
              {histSuggestions.map((h, i) => (
                <div
                  key={h}
                  className={`nh-searchbox-item${activeIdx === i ? ' is-active' : ''}`}
                  role="option"
                  aria-selected={activeIdx === i}
                  onMouseEnter={() => setActiveIdx(i)}
                  onClick={() => submit(h)}
                >
                  <span className="nh-searchbox-item-text">
                    <span className="nh-searchbox-item-icon" aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('clock') }} />
                    {h}
                  </span>
                  <button
                    type="button"
                    className="nh-searchbox-item-del"
                    aria-label={`删除 ${h}`}
                    onClick={e => { e.stopPropagation(); void removeSearchTerm(h).then(() => void loadSearchHistory().then(setHistory).catch(() => {})) }}
                    dangerouslySetInnerHTML={{ __html: pkIcon('close') }} />
                </div>
              ))}
            </>
          )}
          {(onlineLoading || onlineSuggestions.length > 0) && (
            <>
              <div className="nh-searchbox-drop-head">
                <span className="pk-muted">最佳匹配</span>
              </div>
              {onlineLoading && <Loading compact label="正在获取搜索建议…" />}
              {onlineSuggestions.map((t, i) => (
                <div
                  key={t}
                  className={`nh-searchbox-item${activeIdx === histSuggestions.length + i ? ' is-active' : ''}`}
                  role="option"
                  aria-selected={activeIdx === histSuggestions.length + i}
                  onMouseEnter={() => setActiveIdx(histSuggestions.length + i)}
                  onClick={() => submit(t)}
                >
                  <span className="nh-searchbox-item-text">
                    <span className="nh-searchbox-item-icon" aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('search') }} />
                    {t}
                  </span>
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

/* ---------------- 搜索结果（聚合：并行查所有源，流式逐源显示） ---------------- */
function SearchResults({ keyword, onOpen, onLoading }) {
  const [groups, setGroups] = useState([])   // [{sourceKey, sourceName, books, error}]
  const [progress, setProgress] = useState({ done: 0, total: 0, active: true })
  const streamRef = useRef('')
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
        { sourceKey: data.sourceKey, sourceName: data.sourceName, books: data.books ?? [], error: data.error },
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

  const withResults = groups.filter(g => g.books.length > 0)
  const failed = groups.filter(g => g.error)
  const totalBooks = withResults.reduce((s, g) => s + g.books.length, 0)
  const idle = !progress.active
  const searchFailed = progress.failed || (failed.length > 0 && failed.length === groups.length)
  const empty = idle && totalBooks === 0

  const progressLabel = progress.total ? `正在搜索 ${progress.done}/${progress.total} 个书源…` : '正在搜索…'
  const searchProgress = progress.active && (progress.total > 0 ? (
    <div className="nh-task-progress">
      <TaskProgress done={progress.done} total={progress.total} label="书源搜索进度" />
      {progressLabel}
    </div>
  ) : <Loading compact={withResults.length > 0} label={progressLabel} />)
  if (progress.active && !withResults.length) return searchProgress

  return (
    <div className={empty ? 'nh-empty-results' : undefined}>
      {searchProgress}
      {withResults.map(g => (
        <section className="nh-part" key={g.sourceKey}>
          <h3 className="nh-part-title">
            {g.sourceName}
            <span className="pk-muted nh-timeline-count">{g.books.length}</span>
          </h3>
          <BookGrid books={g.books} onOpen={onOpen} />
        </section>
      ))}
      {empty && <div className="pk-empty-state">
        <strong className="pk-empty-title">{searchFailed ? '搜索失败' : '暂无搜索结果'}</strong>
        <p className="pk-empty-hint">{searchFailed ? '请检查数据源后重试。' : `没有找到「${keyword}」相关小说，可以换个关键词试试。`}</p>
      </div>}
      {idle && failed.length > 0 && (
        <div className="nh-agg-failed pk-muted">
          {failed.map(f => `${f.sourceName}：${pluginErrorMessage(f.error, '该书源暂时不可用，请切换来源。')}`).join(' · ')}
        </div>
      )}
    </div>
  )
}

/** 同一来源的推荐及分类集中在一组。选择来源本身时只展示该来源的推荐。 */
function FilterBar({ active, onFilter }) {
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
    const name = group.sourceName
    const entries = [
      { kind: 'source', label: name },
      ...(group.categories ?? []).map(category => ({ kind: 'category', value: category.param, label: category.label })),
    ]
    return {
      key: group.sourceKey,
      name,
      entries: entries.map((entry, index) => ({ ...entry, key: group.sourceKey, name, id: group.sourceKey + ':' + index })),
    }
  })
  return (
    <div className="nh-filter-picker">
      <select value={active?.id ?? ''} aria-label="选择书源或分类" onChange={event => {
        const next = options.flatMap(group => group.entries).find(entry => entry.id === event.target.value)
        onFilter(next ?? null)
      }}>
        <option value="">全部书源</option>
        {options.map(group => (
          <optgroup key={group.key} label={group.name}>
            {group.entries.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
          </optgroup>
        ))}
      </select>
    </div>
  )
}

/* ---------------- 发现（聚合所有源 + 筛选栏） ---------------- */
function ExplorePane({ onOpen, filter, onLoading }) {
  const source = filter?.kind === 'source' ? filter.key : ''
  const showHome = !filter || !!source
  const [agg, setAgg] = useState({ loading: true, items: [] })
  const [filtered, setFiltered] = useState({ loading: false, books: [], label: '' })
  const loading = showHome ? agg.loading : filtered.loading
  useEffect(() => onLoading(loading), [loading, onLoading])

  useEffect(() => {
    // 分类刷新只请求当前分类。切回推荐时复用已加载的书架。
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
    if (!filter || source) { setFiltered({ loading: false, books: [], label: '' }); return }
    let alive = true
    setFiltered({ loading: true, books: [], label: filter.label })
    call('filters.load', [filter.key, filter.kind, filter.value, 1], { timeoutMs: 120_000 }).then(
      r => { if (alive) setFiltered({ loading: false, books: r?.books ?? [], label: filter.label }) },
      e => { if (alive) { notifyError(e); setFiltered({ loading: false, books: [], label: filter.label }) } }
    )
    return () => { alive = false }
  }, [filter, source])

  if (filter && !source) {
    if (filtered.loading) return <Loading label="正在加载分类内容…" />
    return (
      <div className={filtered.books.length ? undefined : 'nh-empty-results'}>
        <section className="nh-part">
          <h3 className="nh-part-title">{filter.name} · {filtered.label}<span className="pk-muted nh-timeline-count">{filtered.books.length}</span></h3>
          <BookGrid books={filtered.books} onOpen={onOpen} empty="该分类没有内容" />
        </section>
      </div>
    )
  }

  if (agg.loading) return <Loading label="正在加载推荐内容…" />
  const shown = agg.items.filter(x => x.sections?.length && (!source || x.sourceKey === source))
  if (!shown.length) return <div className="pk-empty-state">
    <strong className="pk-empty-title">暂无推荐内容</strong>
    <p className="pk-empty-hint">请检查书源是否可访问。</p>
  </div>
  return (
    <div>
      <div className="nh-parts">
      {shown.map(item => (
        <div key={item.sourceKey}>
          {item.sections.map((sec, si) => (
            <section className="nh-part nh-hot" key={`${item.sourceKey}-${si}`}>
              <h3 className="nh-part-title">
                {sec.title}
                <span className="pk-muted nh-timeline-count">{item.sourceName}</span>
              </h3>
              <div className="nh-grid nh-grid-hot">
                {sec.books.slice(0, 12).map(b => (
                  <div className="nh-card-wrap nh-card-hot" key={`${b.sourceKey}:${b.id}`}>
                    <button className="nh-card" onClick={() => onOpen(b)} title={b.title}>
                      <div className="nh-card-cover"><CoverImage book={b} /></div>
                      <div className="nh-card-info">
                        <div className="nh-card-title">{b.title}</div>
                        {b.author && <span className="nh-book-author">{b.author}</span>}
                        {typeof b.description === 'string' && b.description && <p>{b.description}</p>}
                        {b.lastChapter && <small>{b.lastChapter}</small>}
                      </div>
                    </button>
                    <FavToggle book={b} size="sm" />
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      ))}
      </div>
    </div>
  )
}

/* ---------------- 分类（聚合所有源） ---------------- */
function RankingPane({ onOpen, onLoading }) {
  const [agg, setAgg] = useState({ loading: true, items: [] })
  useEffect(() => onLoading(agg.loading), [agg.loading, onLoading])
  useEffect(() => {
    let alive = true
    setAgg({ loading: true, items: [] })
    call('explore.aggregate', [1], { timeoutMs: 180_000 }).then(
      items => { if (alive) setAgg({ loading: false, items: items ?? [] }) },
      e => { if (alive) { notifyError(e); setAgg({ loading: false, items: [] }) } }
    )
    return () => { alive = false }
  }, [])
  if (agg.loading) return <Loading label="正在加载分类内容…" />
  const shown = agg.items.filter(x => x.books?.length)
  if (!shown.length) return <div className="pk-empty-state"><span>暂无分类内容</span></div>
  return (
    <div className="nh-parts">
      {shown.map(item => (
        <section className="nh-part" key={item.sourceKey}>
          <h3 className="nh-part-title">
            {item.sourceName}
            <span className="pk-muted nh-timeline-count">{item.option || ''} · {item.books.length}</span>
          </h3>
          <BookGrid books={item.books} onOpen={onOpen} />
        </section>
      ))}
    </div>
  )
}
