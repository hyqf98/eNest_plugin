/** 本地媒体管理。网格、胶片、地图和选片共享筛选顺序，批量选择与浏览焦点分开管理。 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { CaretLeft, CaretRight, FolderOpen, MagnifyingGlass, Play, X } from '@phosphor-icons/react'
import type { FolderNode, MediaItem, RootEntry } from './shared/contracts'
import { browser, getApi, onBackendExit, toast } from './js/api'
import { useBrowser } from './js/useBrowser'
import { useAnalysis, type AnalysisType } from './js/useAnalysis'
import { useMarks } from './js/useMarks'
import { MediaGrid, type GridActions } from './js/MediaGrid'
import { Viewer } from './js/Viewer'
import { Photo, imageUrlOf } from './js/Photo'
import { Inspector, MarkBar } from './js/Inspector'
import { FilterBar } from './js/FilterBar'
import { Sidebar, type Removal } from './js/Sidebar'
import { Editor } from './js/Editor'
import { PhotoMap } from './js/PhotoMap'
import { Duplicates } from './js/Duplicates'
import { AlbumDialog, AnalyzeDialog, Panel as DialogPanel, TrashDialog } from './js/LibraryDialogs'
import { clearFilters, filtered, groupMedia, members, shortcut, type Filters, type Album, type Mark } from './js/library'
import { Button, Input, MoreMenu, Select } from './ui/index'
import { MediaPreferencesDialog, useMediaPreferences } from './Preferences.jsx'

type View = 'film' | 'grid' | 'map' | 'duplicates' | 'similar'
type Panel = 'settings' | 'analyze' | 'album' | 'smart'

export function App() {
  const state = useBrowser()
  const { current, library, items: source, loading, scan, error, reportError, setError, gridSelected, setGridSelected } = state
  const preferences = useMediaPreferences()
  const { marks, change, albums, saveAlbums } = useMarks()
  const analysis = useAnalysis(state.setItems)
  const [foldersOpen, setFoldersOpen] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [filters, setFilters] = useState(clearFilters)
  const [view, setView] = useState<View>('film')
  const [browse, setBrowse] = useState<'timeline' | 'people'>()
  const [title, setTitle] = useState('全部媒体')
  const [focusId, setFocusId] = useState('')
  const [panel, setPanel] = useState<Panel>()
  const [viewer, setViewer] = useState<MediaItem[]>()
  const [editing, setEditing] = useState<MediaItem>()
  const [moving, setMoving] = useState<{ entries: Removal[]; groups: number; target: FolderNode; pairs: string[][] }>()
  const [removing, setRemoving] = useState<Removal[]>()
  const [busy, setBusy] = useState(false)
  const [location, setLocation] = useState<Set<string>>()
  const [original, setOriginal] = useState('')
  const active = useRef('')
  const actionsLocked = useRef(false)
  const grouped = useMemo(() => groupMedia(source, preferences.value.pairs !== false), [source, preferences.value.pairs])
  const items = useMemo(() => {
    let rows = filtered(grouped, marks, filters)
    if (location) rows = rows.filter(i => location.has(i.libraryId))
    if (analysis.results.length) {
      const order = new Map(analysis.results.map((id, index) => [id, index]))
      rows = rows.filter(i => order.has(i.libraryId)).sort((a, b) => order.get(a.libraryId)! - order.get(b.libraryId)!)
    }
    return rows
  }, [grouped, marks, filters, location, analysis.results])
  const selected = useMemo(() => new Set(gridSelected), [gridSelected])
  const selection = useMemo(() => items.filter(i => selected.has(i.entryId)), [items, selected])
  const index = Math.max(0, items.findIndex(i => i.entryId === focusId))
  const focused = items[index]
  const film = view === 'film'
  const duplicates = view === 'duplicates' || view === 'similar'
  const compare = selection.length >= 2 && selection.length <= 4 && selection.every(i => i.kind === 'image')
  const hasSource = !!current || library !== null
  const workspace = current?.entryId ?? 'library:' + library
  const owner = state.rootList.find(root => root.rootId === focused?.rootId)
  active.current = focused?.entryId ?? ''

  useEffect(() => onBackendExit(() => {
    setViewer(undefined)
    setRemoving(undefined)
    setMoving(undefined)
    setError('媒体服务已关闭，请刷新文件夹以重新连接。')
  }), [setError])
  useEffect(() => {
    setOriginal('')
    if (!film || !focused || focused.offline || focused.kind !== 'image' || !preferences.ready || !preferences.value.loadOriginal) return
    const timer = window.setTimeout(() => setOriginal(focused.entryId), 180)
    return () => window.clearTimeout(timer)
  }, [film, focused?.entryId, focused?.offline, focused?.kind, preferences.ready, preferences.value.loadOriginal])

  function resetSelection() {
    setGridSelected([])
    state.setGridAnchor(null)
    setFocusId('')
    setLocation(undefined)
    analysis.setResults([])
  }
  function navigate() {
    analysis.pause()
    resetSelection()
    setFilters(clearFilters)
    setBrowse(undefined)
    setFoldersOpen(false)
    setViewer(undefined)
    setFiltersOpen(false)
    if (duplicates || view === 'map') setView('grid')
  }
  function openFolder(node: FolderNode) { navigate(); void state.openFolder(node) }
  function openLibrary(next: Partial<Filters> = {}, name = '全部媒体', special?: 'timeline' | 'duplicates' | 'people', root = '') {
    navigate()
    setView(special === 'duplicates' ? 'duplicates' : 'grid')
    setFilters({ ...clearFilters, ...next })
    setFiltersOpen(special === 'timeline' || special === 'people')
    setBrowse(special === 'duplicates' ? undefined : special)
    setTitle(name)
    state.openLibrary(root, special === 'duplicates')
  }
  function add(remember = false, hint?: RootEntry) {
    navigate()
    void state.addRoot(remember, hint)
  }
  function updateFilters(value: Filters) { resetSelection(); setFilters(value) }
  function open(item: MediaItem) { setFocusId(item.entryId); setViewer([item]) }
  function startRemoval(targets: Removal[]) {
    if (targets.some(item => 'offline' in item && item.offline)) { void toast('请先重新关联离线文件夹', 'warn'); return }
    setViewer(undefined)
    setRemoving(targets)
  }
  function step(delta: number) {
    if (items.length) setFocusId(items[(index + delta + items.length) % items.length].entryId)
  }
  function update(item: MediaItem, patch: Partial<Mark>, advance?: () => void) {
    const before = active.current
    void change([item], patch).then(saved => { if (saved && active.current === before) advance?.() })
  }
  function refresh() {
    void state.initialize(view === 'duplicates')
  }
  async function mutate(work: () => Promise<string>) {
    if (actionsLocked.current) return
    actionsLocked.current = true
    setBusy(true)
    analysis.pause()
    try {
      const message = await work()
      if (!message) return
      setRemoving(undefined)
      setMoving(undefined)
      setGridSelected([])
      setFocusId('')
      void toast(message, 'info')
      await state.refreshTree()
      if (library === '') await state.runScan(view === 'duplicates')
      else await state.reloadCurrent()
    } catch (cause) { reportError(cause, '文件操作失败') }
    finally { setBusy(false); actionsLocked.current = false }
  }
  function remove(ids: string[], permanent: boolean) {
    void mutate(async () => {
      if (permanent) {
        const result = await browser.remove(ids)
        if (result.cancelled) return ''
        return '已永久删除 ' + result.deleted + ' 项' + (result.failed.length ? '，未完成 ' + result.failed.length + ' 项' : '')
      }
      const done = await browser.trash(ids)
      return '已移到废纸篓 ' + done.length + ' 项' + (done.length < ids.length ? '，其余文件已保留，请检查访问权限' : '')
    })
  }
  function move(ids: string[], target: FolderNode) {
    // 文件树和网格都可能发起拖动。只接受本视图能够列明的对象。
    const known = new Map<string, Removal>()
    for (const root of state.tree) {
      for (const folder of [...root.children, ...Array.from(root.expanded.values()).flat()]) known.set(folder.entryId, folder)
    }
    for (const group of state.treeFiles.values()) for (const item of group) known.set(item.entryId, item)
    for (const item of items) known.set(item.entryId, item)
    const entries = new Map<string, Removal>()
    const pairs: string[][] = []
    const groups = new Set(ids)
    for (const id of groups) {
      const item = known.get(id)
      if (!item || item.rootId !== target.rootId || ('offline' in item && item.offline)) {
        void toast('请在同一已关联目录中选择可用文件', 'warn')
        return
      }
      entries.set(id, item)
      if ('kind' in item && item.pair) {
        entries.set(item.pair.entryId, item.pair)
        pairs.push([id, item.pair.entryId])
      }
    }
    setMoving({ entries: [...entries.values()], target, groups: groups.size, pairs })
  }
  function confirmMove() {
    if (!moving) return
    void mutate(async () => {
      const result = await browser.move(moving.entries.map(item => item.entryId), moving.target.entryId, moving.pairs)
      return '已移动 ' + result.moved + ' 项' + (result.failed.length ? '，' + result.failed.length + ' 项失败。' + result.failed[0].reason : '')
    })
  }
  function addToAlbum(album: Album, targets: MediaItem[]) {
    if (!targets.length) return
    void change(targets, mark => ({ albums: [...new Set([...(mark.albums ?? []), album.id])] })).then(ok => {
      if (ok) void toast('已加入「' + album.name + '」', 'success')
    })
  }
  async function createAlbum(album: Album) {
    if (!await saveAlbums([...albums, album])) return
    if (!album.rules) addToAlbum(album, selection)
    setPanel(undefined)
  }
  const gridActions: GridActions = {
    clickGrid: (item, event) => { setFocusId(item.entryId); state.clickGrid(item, event, items) },
    open: item => { if (!film) open(item) },
    preview: open,
    contextMenu: (item, event) => {
      event.preventDefault()
      const targets = selected.has(item.entryId) ? selection : [item]
      const options: Parameters<NonNullable<typeof window.PluginKit>['openMenu']>[1] = [
        ['open', '预览'], ['favorite', '收藏'], ['pick', '标记保留'], ['reject', '标记排除'],
      ]
      if (compare && targets.length > 1) options.push(['compare', '并排对比'])
      if (item.kind === 'image' && !item.offline) options.push(['edit', '编辑副本'])
      for (const album of albums) if (!album.rules) options.push([album.id, '加入「' + album.name + '」'])
      options.push({ sep: true }, ['trash', '移到废纸篓…', { danger: true, disabled: !!item.offline }])
      window.PluginKit?.openMenu(event, options, key => {
        if (key === 'open') open(item)
        if (key === 'edit') setEditing(item)
        if (key === 'compare') setViewer(selection)
        if (key === 'trash') startRemoval(targets)
        if (key === 'favorite') void change(targets, { favorite: true })
        if (key === 'pick' || key === 'reject') void change(targets, { flag: key })
        const album = albums.find(a => a.id === key)
        if (album) addToAlbum(album, targets)
      })
    },
  }
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || viewer || panel || editing || removing || moving || busy) return
      if (event.key === 'Escape') { setFoldersOpen(false); setInfoOpen(false); return }
      if (foldersOpen || !focused || duplicates || view === 'map' || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable=true],[role=menu],[role=combobox],[role=listbox]:not(.mb-grid)')) return
      const value = shortcut(event, marks[focused.libraryId] ?? {})
      if (value) {
        const targets = selection.length > 1 && selected.has(focused.entryId) ? selection : [focused]
        const next = items[index + 1]
        void change(targets, value).then(saved => {
          if (saved && event.shiftKey && next && active.current === focused.entryId) setFocusId(next.entryId)
        })
      } else if (event.key === 'ArrowLeft') step(-1)
      else if (event.key === 'ArrowRight') step(1)
      else if (event.key === ' ' && !(event.target instanceof Element && event.target.closest('button'))) open(focused)
      else if (event.key === 'Delete' && !event.repeat) startRemoval(selection.length > 1 && selected.has(focused.entryId) ? selection : [focused])
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  })
  const closePanel = useCallback(() => setPanel(undefined), [])
  function startAnalysis(kind: AnalysisType, phrase = '') {
    closePanel()
    setFiltersOpen(true)
    if (kind === 'similar') setView('similar')
    if (kind === 'faces') setBrowse('people')
    void analysis.start(kind, items, phrase)
  }
  const offline = library && state.rootList.find(r => r.rootId === library && r.missing)
  const visibleTitle = offline ? offline.name + ' · 离线' : current?.name || (library !== null ? title : '')
  const progress = analysis.progress?.label || (scan?.running ? (scan.hashing ? '查找重复文件' : '更新索引') + ' · ' + scan.done : '')
  const waitingForMedia = !source.length && (loading || !!progress)
  const showInlineProgress = !error && (loading || !!progress) && !waitingForMedia && (focused || duplicates)
  const loadedPercent = loading && state.total > 0 ? Math.min(100, source.length / state.total * 100) : undefined
  const percent = progress ? analysis.progress?.percent : loadedPercent
  const stop = () => { if (analysis.progress) analysis.pause(); else void browser.cancel() }
  const menu = [
    { label: '新建相册', onSelect: () => setPanel('album') },
    ...albums.filter(a => !a.rules).map(album => ({ label: '加入「' + album.name + '」', onSelect: () => addToAlbum(album, selection.length ? selection : [focused]) })),
    { label: '编辑副本', disabled: focused?.kind !== 'image' || focused.offline, onSelect: () => setEditing(focused) },

    { label: '移动到废纸篓…', danger: true, disabled: busy || focused?.offline, onSelect: () => startRemoval(selection.length ? selection : [focused]) },
  ]
  const tools = [
    ...(hasSource ? [
      { label: view === 'map' ? '返回网格' : '在地图上查看', onSelect: () => setView(view === 'map' ? 'grid' : 'map') },
      { label: '本地智能整理', disabled: !!progress || loading || !items.length, onSelect: () => setPanel('analyze') },
      { label: infoOpen ? '收起详情' : '查看详情', disabled: !focused, onSelect: () => setInfoOpen(!infoOpen) },
    ] : []),
    { label: '设置', onSelect: () => setPanel('settings') },
    ...(focused ? menu : []),
  ].map((item, index) => ({ ...item, key: String(index) }))
  return <div className="mb-app" data-filmstrip={film && !!focused} data-tile-size={preferences.value.tileSize} data-fit={preferences.value.fit}>
    <Sidebar state={state} visible={foldersOpen} close={() => setFoldersOpen(false)} newAlbum={() => setPanel('album')}
      albums={albums} library={openLibrary} remove={startRemoval} move={move} preview={open} openFolder={openFolder}
      forget={id => { navigate(); void state.removeRoot(id) }} add={add} deleteAlbum={album => { void saveAlbums(albums.filter(a => a.id !== album.id)) }} />
    <main className="mb-main" aria-label={visibleTitle || '媒体浏览'}>
      <header className="mb-toolbar">
        <Button size="sm" variant="ghost" className="mb-folders-toggle" pressed={foldersOpen} aria-label="文件夹与媒体库" aria-expanded={foldersOpen}
          onDragEnter={() => setFoldersOpen(true)} onClick={() => setFoldersOpen(!foldersOpen)}>媒体库</Button>
        {visibleTitle && <strong className="mb-toolbar-title">{visibleTitle}</strong>}
        {hasSource && <span className="mb-toolbar-count">{items.length} 项{selection.length ? ' · 已选 ' + selection.length : ''}</span>}
        <span className="mb-toolbar-spacer" />
        {hasSource && <>
          <label className="mb-search"><MagnifyingGlass size={15} /><Input type="search" value={filters.query} maxLength={100} placeholder="搜索名称、标签或备注" onChange={e => updateFilters({ ...filters, query: e.target.value })} /></label>
          <Button variant="ghost" aria-label="筛选" title="筛选" pressed={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>筛选</Button>
          <Select ariaLabel="排序" value={filters.sort} options={[
            { value: 'name', label: '名称' }, { value: 'date', label: '拍摄时间' }, { value: 'added', label: '最近添加' },
            { value: 'rating', label: '星级' }, { value: 'size', label: '大小' },
          ]} onChange={sort => setFilters({ ...filters, sort })} />
          <Button className="mb-view-toggle" variant="ghost" title={film ? '网格' : '胶片'} aria-label={film ? '网格' : '胶片'} onClick={() => setView(film ? 'grid' : 'film')}>
            {film ? '网格' : '胶片'}
          </Button>
        </>}
        {(hasSource || error || state.rootList.length > 0) && <Button variant="ghost" title="刷新文件夹" aria-label="刷新文件夹" disabled={busy || loading || !!progress} onClick={() => void refresh()}>刷新</Button>}
        <MoreMenu label="更多" ariaLabel="更多操作" items={tools} />
      </header>
      {filtersOpen && <FilterBar browse={browse} analyze={() => setPanel('analyze')} items={grouped} filters={filters} marks={marks} set={updateFilters} save={() => setPanel('smart')} />}
      {(error || progress || (loading && !waitingForMedia) || location || analysis.results.length > 0) && <div role="status" className="mb-notice">
        {showInlineProgress && <div className="enest-progress" role="progressbar" aria-label={progress || '读取媒体'}
          data-indeterminate={percent == null} aria-valuenow={percent}
          style={percent == null ? undefined : { '--enest-progress': percent + '%' } as CSSProperties} />}
        {error || progress || (loading ? '读取中 · ' + source.length + ' / ' + state.total : location ? '在此处拍摄' : '按画面相关性排序')}
        {progress && <Button size="sm" variant="ghost" onClick={stop}>暂停</Button>}
        {(error || location || analysis.results.length > 0) && <Button aria-label="清除" size="sm" variant="ghost" onClick={() => { setError(''); resetSelection() }}><X /></Button>}
      </div>}
      {waitingForMedia ? <div className="pk-loading-state" role="status">{hasSource ? '正在读取媒体…' : '正在读取文件夹…'}</div>
        : !hasSource ? <div className="pk-empty-state">
        <div className="mb-empty-glyph pk-empty-icon"><FolderOpen size={32} /></div>
        <p className="pk-empty-title">关联一个文件夹开始浏览</p>
        <p className="pk-empty-hint">{typeof getApi().localFiles.directoryGrants === 'function' ? '本次关联在关闭插件后失效，长期关联会在重启后自动打开。' : '本次关联在关闭插件后失效。'}</p>
        <div className="mb-folder-actions">
          <Button variant="primary" onClick={() => add()}>本次关联</Button>
          {typeof getApi().localFiles.directoryGrants === 'function' && <Button variant="ghost" onClick={() => add(true)} title="重启后自动打开">长期关联</Button>}
        </div>
        {!!state.rootList.length && <Button variant="ghost" onClick={() => setFoldersOpen(true)}>查看上次关联的文件夹</Button>}
      </div> : duplicates ? <Duplicates items={view === 'similar' ? items : source} roots={state.rootList} visual={view === 'similar'} remove={startRemoval} compare={setViewer} close={() => setView('grid')} />
        : !focused ? <div className={progress || loading ? 'pk-loading-state' : 'pk-empty-state'} role="status">
          {progress || loading ? '正在读取媒体…' : <p className="pk-empty-title">{source.length ? '没有符合条件的媒体' : '这里还没有照片或视频'}</p>}
          {!!source.length && <Button onClick={() => updateFilters(clearFilters)}>清除筛选</Button>}</div>
        : view === 'map' ? <PhotoMap items={items} show={photos => { setLocation(new Set(photos.map(i => i.libraryId))); setView('grid') }} />
        : <div className="mb-stage">
          <div className="mb-browser" onPointerDown={() => setFoldersOpen(false)}>
            {film && <section className="mb-film" aria-label="胶片预览">
              <button type="button" className="mb-film-open" onClick={() => open(focused)} aria-label={'打开 ' + focused.name}>
                <Photo key={focused.entryId} src={original === focused.entryId ? imageUrlOf(focused) : focused.thumbUrl} fallback={focused.thumbUrl} alt={focused.name} />
                {focused.kind === 'video' && !focused.offline && <span className="mb-film-play"><Play weight="fill" /></span>}
              </button>
              {items.length > 1 && <>
                <Button className="mb-film-prev" aria-label="上一项" onClick={() => step(-1)}><CaretLeft /></Button>
                <Button className="mb-film-next" aria-label="下一项" onClick={() => step(1)}><CaretRight /></Button>
              </>}
              <div className="mb-film-caption"><strong>{focused.name}</strong><span>{index + 1} / {items.length}</span></div>
            </section>}
            {(film || !!selection.length) && <div className="mb-rate-row">
              <MarkBar mark={marks[focused.libraryId]} update={value => void change(selection.length > 1 && selected.has(focused.entryId) ? selection : [focused], value)} />
              {members(focused).length > 1 && members(focused).map(item => <Button size="sm" variant="ghost" key={item.entryId} onClick={() => open(item)}>{item.ext.toUpperCase()}</Button>)}
              {selection.length > 0 && <>
                <span>已选 {selection.length} 组，共 {selection.flatMap(members).length} 个文件</span>
                <Button size="sm" disabled={!compare} title="选择 2 至 4 张图片进行对比" onClick={() => setViewer(selection)}>对比</Button>
                <Button size="sm" onClick={() => setFoldersOpen(true)} title="在媒体库右键选择目标文件夹">移动到目录</Button>
              </>}
            </div>}
            <MediaGrid items={items} previewId={focused.entryId} selected={selected} actions={gridActions} marks={marks} filmstrip={film}
              tileSize={preferences.value.tileSize} resetKey={workspace + JSON.stringify(filters)} />
          </div>
          {infoOpen && <Inspector key={focused.entryId} item={focused} mark={marks[focused.libraryId]} albums={albums} rootName={owner?.name ?? ''}
            update={patch => update(focused, patch)} close={() => setInfoOpen(false)} preview={open} />}
        </div>}
    </main>
    {viewer && <Viewer items={duplicates ? source : items} initial={viewer} marks={marks} change={update} close={() => setViewer(undefined)} remove={item => startRemoval([item])} focus={item => setFocusId(item.entryId)} />}
    {editing && <Editor item={editing} close={() => setEditing(undefined)} />}
    {moving && <DialogPanel title="移动到目录" close={() => { if (!busy) setMoving(undefined) }}>
      <p>目标目录「{moving.target.name}」</p>
      <p>{moving.groups} 组，共 {moving.entries.length} {moving.entries.some(item => !('kind' in item)) ? '项（文件夹含全部子项）' : '个文件'}</p>
      <div className="mb-files-list">{moving.entries.map(item => (
        <p key={item.entryId}>{'folder' in item && item.folder ? item.folder + '/' : ''}{item.name}</p>
      ))}</div>
      {moving.entries.length > 500 && <p>一次最多移动 500 项，请减少选择。</p>}
      <div className="mb-footer">
        <Button disabled={busy} onClick={() => setMoving(undefined)}>取消</Button>
        <Button disabled={busy || moving.entries.length > 500} variant="primary" onClick={confirmMove}>确认移动</Button>
      </div>
    </DialogPanel>}
    {removing && <TrashDialog busy={busy} targets={removing} remove={remove} close={() => setRemoving(undefined)} />}
    {panel === 'analyze' && <AnalyzeDialog count={progress || loading ? 0 : items.filter(i => i.kind === 'image').length} slow={analysis.slow} setSlow={analysis.setSlow} start={startAnalysis} close={closePanel} />}
    {(panel === 'album' || panel === 'smart') && <AlbumDialog albums={albums} count={selection.length} rules={panel === 'smart' ? filters : undefined} save={album => void createAlbum(album)} close={closePanel} />}
    <MediaPreferencesDialog open={panel === 'settings'} onClose={closePanel} preferences={preferences} />
  </div>
}
