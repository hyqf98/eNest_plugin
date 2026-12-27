/**
 * 浏览视图（游戏库）：工具行（搜索、分类、排序、数据源）+ 封面网格 + 分页。
 * 数据来自 library.list，条目与任务状态从 useApp() 读取；
 * 切换栏目会重新挂载视图，切换数据源或筛选时丢弃旧响应。
 */

import { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight, CheckCircle, Heart, Info, MagnifyingGlass, X,
} from '@phosphor-icons/react'
import * as api from '../../js/api'
import type { LibraryFacets, LibraryItem, Page, Section, SourceId } from '../../shared/contracts'
import { ACTIVE_STATES } from '../../shared/contracts'
import { useApp } from '../../js/state'
import { Cover, Empty, ErrorBar, SkeletonGrid, Spinner } from '../../components/base'
import { Pager } from '../../components/ext'
import { Glyph } from '../../components/Glyph'
import { Button, Select } from '../../ui'

interface ListState {
  loading: boolean
  error: string
  page: Page<LibraryItem>
}

const IDLE_PAGE: Page<LibraryItem> = { items: [], page: 1, totalPages: 1, total: 0 }

/** 该栏目是否允许选择数据源（pc/console/software 有 source* 设置） */
function sourceSettingKey(section: Section): 'sourcePc' | 'sourceConsole' | 'sourceSoftware' | null {
  if (section === 'pc') return 'sourcePc'
  if (section === 'console') return 'sourceConsole'
  if (section === 'software') return 'sourceSoftware'
  return null
}

export function LibraryView({ section, title }: { section: Section; title: string }) {
  const app = useApp()
  const settings = app.settings

  const [filters, setFilters] = useState<{ source: SourceId; options: LibraryFacets } | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const refresh = () => setRefreshKey(key => key + 1)
  const [keyword, setKeyword] = useState('')
  const [keywordDraft, setKeywordDraft] = useState('')
  const [category, setCategory] = useState('')
  const [sort, setSort] = useState('')
  const [page, setPage] = useState(1)
  const [state, setState] = useState<ListState>({ loading: true, error: '', page: IDLE_PAGE })
  const [favBusyId, setFavBusyId] = useState('')
  const [sourceBusy, setSourceBusy] = useState(false)
  const settingKey = sourceSettingKey(section)
  const source: SourceId = (settingKey && settings ? settings[settingKey] : 'ode') || 'ode'
  const facets = filters?.source === source ? filters.options : null
  const sources = filters?.options.sources ?? []
  const sorts = facets?.sorts ?? []

  // 分类来自所选数据源。加载失败可重试，列表失败时仍可切回其他来源。
  useEffect(() => {
    let stale = false
    setState(current => ({ loading: true, error: '', page: facets ? current.page : IDLE_PAGE }))
    async function load() {
      if (!facets) {
        const options = await api.library.facets(section, source)
        if (!Array.isArray(options?.categories)) throw new Error('分类加载失败，请重试')
        if (!stale) setFilters({ source, options })
        return
      }
      const result = await api.library.list({ section, source, page, keyword, category, sort })
      if (!Array.isArray(result?.items)) throw new Error('内容列表加载失败，请重试')
      if (!stale) setState({ loading: false, error: '', page: result })
    }
    void load().catch(error => {
      if (!stale) setState({ loading: false, error: errorMessage(error), page: IDLE_PAGE })
    })
    return () => { stale = true }
  }, [facets, section, source, page, keyword, category, sort, refreshKey])

  const hasActiveSource = sources.length > 1 && settingKey !== null
  // 数据源给了多个排序就显示下拉：修改器（综合/最新/最热/推荐）、MOD（默认/最新/最热）也有排序；
  // gamer520 不给排序，切到它时下拉自然消失
  const showSort = sorts.length > 1

  const taskByItem = useMemo(() => {
    const map = new Map<string, { percent: number }>()
    for (const task of app.taskList) {
      if (!ACTIVE_STATES.includes(task.state) || task.totalBytes <= 0) continue
      if (!map.has(task.itemId)) map.set(task.itemId, { percent: Math.min(100, (task.completedBytes / task.totalBytes) * 100) })
    }
    return map
  }, [app.taskList])

  const filtered = Boolean(keyword || category || sort)
  const resetFilters = () => {
    setKeyword('')
    setKeywordDraft('')
    setCategory('')
    setSort('')
    setPage(1)
  }

  const onSearchSubmit = () => {
    const next = keywordDraft.trim()
    if (next === keyword) return
    setKeyword(next)
    setPage(1)
  }

  const onFavorite = async (item: LibraryItem) => {
    if (favBusyId) return
    setFavBusyId(item.id)
    try {
      await api.library.favorite(item.id, !item.favorite)
      await app.refreshEntries()
      refresh()
    } catch (error) {
      void app.notify(errorMessage(error), 'error')
    } finally {
      setFavBusyId('')
    }
  }

  const sourceOptions = sources.map(item => ({ value: item.id, label: item.label }))
  const switchSource = async (value: string) => {
    if (!settingKey || !settings || sourceBusy || value === source) return
    setSourceBusy(true)
    try {
      await app.updateSettings({ [settingKey]: value as SourceId })
      setCategory('')
      setSort('')
      setPage(1)
    } catch (error) {
      void app.notify(errorMessage(error), 'error')
    } finally {
      setSourceBusy(false)
    }
  }

  // 当前数据源自己的现状说明（可空），非空时显示在工具行下方
  const sourceHint = sources.find(item => item.id === source)?.hint?.trim() ?? ''

  return (
    <div className="gh-lib">
      <div className="gh-toolbar">
        <h1 className="gh-heading">{title}</h1>
        <div className="gh-search">
          <i><Glyph icon={MagnifyingGlass} size={15} /></i>
          <input
            value={keywordDraft}
            placeholder={section === 'software' ? '搜索软件…' : '搜索游戏或资源…'}
            aria-label="搜索"
            onChange={event => setKeywordDraft(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) onSearchSubmit() }}
            onBlur={onSearchSubmit}
          />
          {keywordDraft ? (
            <button type="button" className="gh-search-clear" aria-label="清空搜索" onMouseDown={event => event.preventDefault()} onClick={() => { setKeywordDraft(''); if (keyword) { setKeyword(''); setPage(1) } }}>
              <Glyph icon={X} size={12} />
            </button>
          ) : null}
        </div>
        <div className="gh-filters">
          {facets && facets.categories.length > 1 && (
            <Select
              value={category}
              ariaLabel="分类"
              options={facets.categories.map(item => ({ value: item.id, label: item.label }))}
              onChange={value => { setCategory(value); setPage(1) }}
            />
          )}
          {showSort && (
            <Select
              value={sort}
              ariaLabel="排序"
              options={sorts.map(item => ({ value: item.id, label: item.label }))}
              onChange={value => { setSort(value); setPage(1) }}
            />
          )}
          {hasActiveSource && (
            <Select
              value={source}
              ariaLabel="数据源"
              disabled={sourceBusy}
              options={sourceOptions}
              onChange={value => void switchSource(value)}
            />
          )}
          {filtered && <Button className="gh-reset" onClick={resetFilters}>重置筛选</Button>}
        </div>
      </div>

      {sourceHint ? (
        <p className="gh-lib-source-hint" role="note">
          <Glyph icon={Info} size={13} />
          <span>{sourceHint}</span>
        </p>
      ) : null}

      {state.loading ? <Spinner label={section === 'trainer' ? '正在加载修改器列表…' : '正在加载分类内容…'} /> : null}

      {state.error ? (
        <ErrorBar message={state.error} onRetry={refresh} />
      ) : state.loading && !state.page.items.length ? (
        <SkeletonGrid count={12} />
      ) : !state.loading && !state.page.items.length ? (
        <Empty title={filtered ? '没有匹配的内容' : '暂无内容'} body={keyword ? `没有找到与「${keyword}」相关的内容，换个关键词试试` : '这个分类下暂时没有内容'} />
      ) : (
        <>
          <div className="gh-grid" data-showcase={!filtered && page === 1 && state.page.items.length >= 5 && Boolean(state.page.items[0].coverToken)}>
            {state.page.items.map(item => (
              <GameCardView
                key={item.id}
                item={item}
                progress={taskByItem.get(item.id)?.percent ?? 0}
                favoriteBusy={favBusyId === item.id}
                onOpen={() => app.openDetail(item.id)}
                onFavorite={() => void onFavorite(item)}
              />
            ))}
          </div>
          <Pager page={state.page.page} totalPages={state.page.totalPages} onChange={next => setPage(next)} />
        </>
      )}
    </div>
  )
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/* ---------------- 卡片 ---------------- */

function GameCardView({ item, progress, favoriteBusy, onOpen, onFavorite }: {
  item: LibraryItem
  progress: number
  favoriteBusy: boolean
  onOpen: () => void
  onFavorite: () => void
}) {
  const meta = [item.category, item.sizeText || item.subtitle].filter(Boolean).join(' · ')
  return (
    <article className="gh-card gh-lib-card">
      <div className="gh-lib-cover">
        <Cover token={item.coverToken} alt="" />
        {item.installed && (
          <span className="gh-lib-installed" title="已安装" aria-label="已安装"><Glyph icon={CheckCircle} size={16} /></span>
        )}
        {progress > 0 && (
          <div className="gh-lib-card-progress" aria-hidden="true"><i style={{ width: progress + '%' }} /></div>
        )}
      </div>
      <div className="gh-card-body">
        <h2 className="gh-card-title">
          <button type="button" className="gh-open" onClick={onOpen} title={item.title}>
            {item.title}
          </button>
        </h2>
        {meta && <div className="gh-card-meta"><span>{meta}</span></div>}
        <span className="gh-feature-action" aria-hidden="true">查看详情 <Glyph icon={ArrowRight} size={16} /></span>
      </div>
      <button
        type="button"
        className="gh-card-fav"
        aria-label={item.favorite ? '取消收藏' : '收藏'}
        aria-pressed={item.favorite}
        disabled={favoriteBusy}
        onClick={onFavorite}
      >
        <Heart size={16} weight={item.favorite ? 'fill' : 'regular'} />
      </button>
    </article>
  )
}
