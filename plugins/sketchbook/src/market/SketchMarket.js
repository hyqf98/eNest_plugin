/** 素描本的市场目录。书签、搜索及每个插件都持有独立节点，切页和刷新时保留焦点。 */
import { h, reconcileChildren, setAttribute, setProperty, setText } from '../../lib/dom.js'
import { ACTION_ICONS, icon } from '../../lib/icons.js'
import { createSketchPaper, doodle, tape } from '../../lib/sketchPrimitives.js'
import { avatar, CATEGORY_ICONS, createAvatar, formatBytes } from './catalogMedia.js'
import { createMarketDetail } from './MarketDetail.js'

const mac = /Mac/.test(navigator.platform)

/** 搜索建议只执行宿主发回的句柄；目录文本筛选保留在本页，输入期间不重建输入框。 */
function createSearch(controller, signal) {
  let composing = false
  let selected = -1
  let entries = []
  let previousResults
  const searchInput = h('input', {
    type: 'search', autocomplete: 'off', placeholder: '搜索插件、功能或指令', 'aria-label': '搜索插件',
    role: 'combobox', 'aria-autocomplete': 'list', 'aria-controls': 'sk-quick-results', 'aria-expanded': 'false',
  })
  const searchClear = h('button', { type: 'button', class: 'sk-search-clear', 'aria-label': '清除搜索', hidden: true }, icon('close', 14))
  const searchHint = h('kbd', null, `${mac ? '⌘' : 'Ctrl+'}F`)
  const filesButton = h('button', { type: 'button', class: 'sk-search-files', hidden: true, title: `单独检索本地文件 (${mac ? '⌘⇧F' : 'Ctrl+Shift+F'})`, 'aria-label': '打开本地文件检索', 'aria-keyshortcuts': `${mac ? 'Meta' : 'Control'}+Shift+F`, onClick: event => { if (event.isTrusted) void controller.openFileSearch() } }, icon('folder', 15), '文件')
  const searchResults = h('div', { id: 'sk-quick-results', class: 'sk-results', role: 'listbox', 'aria-label': '搜索结果', hidden: true })
  const searchWrap = h('div', { class: 'sk-search' }, icon('search', 20), searchInput, searchClear, searchHint, filesButton, searchResults)

  function select(index) {
    const rows = searchResults.children
    if (rows[selected]) rows[selected].setAttribute('aria-selected', 'false')
    selected = index
    const row = rows[selected]
    setAttribute(searchInput, 'aria-activedescendant', row?.id)
    if (row) {
      row.setAttribute('aria-selected', 'true')
      row.scrollIntoView({ block: 'nearest' })
    }
  }
  function showResults(show) {
    const open = show && Boolean(entries.length)
    searchResults.hidden = !open
    setAttribute(searchInput, 'aria-expanded', open)
    if (!open) select(-1)
  }
  searchWrap.addEventListener('focusout', event => {
    if (!searchWrap.contains(event.relatedTarget)) showResults(false)
  })
  searchInput.addEventListener('focus', () => showResults(true))
  searchInput.addEventListener('input', event => controller.setQuery(searchInput.value, { composing: composing || event.isComposing }))
  searchInput.addEventListener('compositionstart', () => {
    composing = true
    controller.setQuery(searchInput.value, { composing: true })
  })
  searchInput.addEventListener('compositionend', () => {
    composing = false
    controller.setQuery(searchInput.value)
  })
  searchInput.addEventListener('keydown', event => {
    if (composing || event.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      controller.setQuery('')
      return
    }
    if (!entries.length) return
    if (event.key === 'Enter') {
      const target = entries[selected] ?? entries.find(item => !item.disabled)
      if (!target || target.disabled) return
      event.preventDefault()
      void controller.activateSearchHandle(target.handle)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      showResults(true)
      const direction = event.key === 'ArrowDown' ? 1 : -1
      let candidate = selected
      if (candidate < 0 && direction === -1) candidate = 0
      for (let i = 0; i < entries.length; i++) {
        candidate = (candidate + direction + entries.length) % entries.length
        if (!entries[candidate].disabled) { select(candidate); break }
      }
    }
  })
  searchClear.addEventListener('click', () => { controller.setQuery(''); searchInput.focus({ preventScroll: true }) })
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.shiftKey || event.altKey || !(event.metaKey || event.ctrlKey)) return
    if (event.key.toLowerCase() !== 'f' || searchWrap.closest('[inert]')) return
    event.preventDefault()
    searchInput.focus()
    searchInput.select()
  }, { signal })

  function updateLaunch(state) {
    // 同一个插件可以有多条命令。优先命中实际执行的那一行。
    const targets = new Map()
    for (const entry of entries) {
      const id = entry.pluginId
      if (entry.kind !== 'plugin' || entry.disabled || !state.launching.has(id)) continue
      if (!targets.has(id) || state.launching.get(id)?.handle === entry.handle) targets.set(id, entry.handle)
    }
    entries.forEach((entry, index) => {
      const row = searchResults.children[index]
      const launching = targets.get(entry.pluginId) === entry.handle
      row.firstElementChild.classList.toggle('enest-launching', launching)
      setAttribute(row, 'aria-busy', launching)
    })
  }

  function update(state) {
    filesButton.hidden = state.config?.fileSearchEnabled !== true
    if (!composing && searchInput.value !== state.query) searchInput.value = state.query
    searchClear.hidden = !state.query
    searchHint.hidden = Boolean(state.query)
    if (previousResults === state.quickResults) return updateLaunch(state)
    previousResults = state.quickResults
    entries = state.quickResults?.items ?? []
    select(-1)
    searchResults.replaceChildren(...entries.map((entry, index) => {
      const row = h('button', { type: 'button', class: 'sk-result', role: 'option', id: 'sk-search-' + index,
        tabIndex: -1, 'aria-selected': 'false', disabled: entry.disabled },
      entry.kind === 'action'
        ? h('span', { class: 'sk-avatar', 'aria-hidden': 'true' }, icon(ACTION_ICONS[entry.action] || 'spark', 20))
        : avatar({ ...entry, name: entry.title, category: entry.tags?.[0] }),
      h('span', null, h('strong', null, entry.title), entry.subtitle ? h('small', null, entry.subtitle) : null))
      row.addEventListener('mousedown', event => event.preventDefault())
      row.addEventListener('click', () => void controller.activateSearchHandle(entry.handle))
      return row
    }))
    updateLaunch(state)
    showResults(document.activeElement === searchInput)
  }
  return { node: searchWrap, update }
}

/** 主推荐是一幅旅行手账插页，另外两张沿用相同的详情和打开动作。 */
function createCard(controller, item, featured) {
  const portrait = createAvatar(item)
  const title = h('button', { type: 'button', class: 'sk-card-name',
    dataset: { focusKey: (featured ? 'feature:' : 'detail:') + item.pluginId } })
  const category = h('small', { class: 'sk-card-meta' })
  const description = h('p', { class: 'sk-card-description' })
  const status = h('span', { class: 'sk-card-status' })
  const primary = h('button', { type: 'button', class: 'sk-btn', dataset: { focusKey: (featured ? 'feature-open:' : 'primary:') + item.pluginId } })
  const cue = h('span', { class: 'sk-card-cue', 'aria-hidden': 'true' }, '详情', icon('arrowRight', 16))
  const heading = h('div', { class: 'sk-card-head' }, portrait.node, h('div', null, h('h3', null, title), category))
  const actions = h('div', { class: 'sk-card-foot' }, status, primary, cue)
  const node = h('article', { class: featured ? 'sk-feature' : 'sk-card', dataset: { entryPlugin: item.pluginId } },
    featured && tape({ tilt: -5, left: 75, width: 68 }), heading, description, actions)
  const events = new AbortController()
  let current = item
  const showDetail = () => controller.navigate({ page: 'detail', pluginId: current.pluginId })
  title.addEventListener('click', showDetail, { signal: events.signal })
  primary.addEventListener('click', () => {
    if (current.installed && current.enabled !== false) void controller.openPlugin(current.pluginId, featured)
    else void showDetail()
  }, { signal: events.signal })

  function update(next, index, state, hasFeatured = false) {
    current = next
    const lead = featured && index === 0
    const disabled = next.installed && next.enabled === false
    const update = next.installed && next.latestVersion && next.latestVersion !== next.version
    const summary = disabled ? '已停用' : update ? '可更新' : next.installed ? '已安装' : formatBytes(next.packageSize)
    const action = disabled ? '管理' : next.installed ? '打开' : '查看详情'
    const pending = state.busy.has(next.pluginId)
    const launching = Boolean(next.installed) && !disabled && !pending && state.launching.has(next.pluginId)
    // 同一插件同时出现在精选和分类时，只在触发的那张卡片画环。
    const useFeatured = (featured || hasFeatured) && state.launching.get(next.pluginId)?.featured !== false
    portrait.node.classList.toggle('enest-launching', launching && featured === useFeatured)
    node.classList.toggle('is-lead', lead)
    node.classList.toggle('is-index', featured && !lead)
    setAttribute(node, 'aria-busy', pending || launching)
    portrait.update(next)
    setText(title, next.name)
    setAttribute(title, 'title', next.name)
    setAttribute(title, 'aria-label', '查看 ' + next.name + ' 详情')
    setText(category, [featured ? next.category : next.author, next.version && 'v' + next.version].filter(Boolean).join(' · '))
    setText(description, next.description || (next.tags ?? []).join(' · '))
    status.classList.toggle('pk-loading-state', pending)
    status.classList.toggle('is-compact', pending)
    setText(status, pending ? '处理中…' : launching ? '启动中…' : summary)
    setAttribute(status, 'data-kind', pending || launching ? 'busy' : disabled ? 'off' : update ? 'update' : next.installed ? 'installed' : 'size')
    setProperty(primary, 'disabled', pending || launching)
    setProperty(primary, 'hidden', !next.installed && !lead)
    primary.classList.toggle('sk-btn--primary', lead)
    setText(primary, action)
    setAttribute(primary, 'aria-label', action + ' ' + next.name)
    setProperty(cue, 'hidden', lead ? !next.installed : Boolean(next.installed))
  }
  return { node, update, dispose() { events.abort(); portrait.dispose(); node.remove() } }
}

/** 保留仍然存在的卡片和书签，切筛选时释放离开列表的监听。 */
function syncEntries(cache, parent, list, keyOf, create, update) {
  const wanted = new Set(list.map(keyOf))
  for (const [key, entry] of cache) {
    if (wanted.has(key)) continue
    entry.dispose?.()
    cache.delete(key)
  }
  reconcileChildren(parent, list.map((item, i) => {
    const key = keyOf(item)
    if (!cache.has(key)) cache.set(key, create(item))
    const entry = cache.get(key)
    update(entry, item, i)
    return entry.node
  }))
}

function categoryOf(item) { return item.category || '其它' }
function itemKey(item) { return item.pluginId }

function categoryList(items) {
  const names = new Set(items.map(categoryOf))
  const known = [...CATEGORY_ICONS.keys()].filter(name => names.delete(name))
  return [...known, ...names]
}

function createGroup(name) {
  const count = h('span', { class: 'sk-count' })
  const grid = h('div', { class: 'sk-grid' })
  const cards = new Map()
  const node = h('section', { class: 'sk-group', 'aria-label': name + '分类' },
    h('header', { class: 'sk-section-title' }, icon(CATEGORY_ICONS.get(name) || 'folder', 22),
      h('h2', null, name), count, h('i', { class: 'sk-rule', 'aria-hidden': 'true' })), grid)
  return { node, grid, cards, count, dispose() { for (const card of cards.values()) card.dispose() } }
}

export function createMarketView(controller) {
  const events = new AbortController()
  const { signal } = events
  const root = h('div', { class: 'sk-market' })
  const page = h('div', { class: 'sk-journal', tabIndex: -1 })
  const content = h('main', { class: 'sk-scroll', id: 'sk-catalog', tabIndex: -1 })
  const heading = h('h1', { class: 'sk-underline' })
  const search = createSearch(controller, signal)
  const refreshIcon = icon('refresh', 19)
  const refreshRunner = h('span', { class: 'enest-runner', 'aria-hidden': 'true' })
  const refresh = h('button', { type: 'button', class: 'sk-round', 'aria-label': '刷新市场目录' }, refreshIcon)
  refresh.addEventListener('click', () => void controller.refreshCatalog(), { signal })
  const top = h('header', { class: 'sk-head' }, heading, search.node, refresh)
  const noticeText = h('span')
  const notice = h('div', { class: 'sk-notice', role: 'status', hidden: true }, noticeText,
    h('button', { type: 'button', 'aria-label': '关闭提示', onClick: () => controller.dismissNotice() }, icon('close', 16)))
  const tabs = h('div', { class: 'sk-sections', role: 'group', 'aria-label': '目录视图' })
  const tabButtons = new Map()
  for (const [key, name, glyph] of [['catalog', '全部插件', 'compass'], ['installed', '已安装', 'layers']]) {
    const count = h('span', { class: 'sk-nav-count' })
    const button = h('button', { type: 'button', 'aria-controls': 'sk-catalog' }, icon(glyph, 20), h('span', null, name), count)
    button.addEventListener('click', () => {
      controller.setBasePage(key)
      content.scrollTop = 0
    }, { signal })
    button.addEventListener('keydown', event => {
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const other = key === 'catalog' ? 'installed' : 'catalog'
      const next = event.key === 'Home' ? 'catalog' : event.key === 'End' ? 'installed' : other
      controller.setBasePage(next)
      tabButtons.get(next).button.focus()
    }, { signal })
    tabButtons.set(key, { button, count })
    tabs.append(button)
  }
  const chips = h('div', { class: 'sk-categories', role: 'group', 'aria-label': '分类筛选' })
  const settings = h('button', { class: 'sk-settings-link', type: 'button', title: '打开设置', 'aria-label': '设置',
    onClick: () => void controller.openSettings() }, icon('settings', 19), h('span', null, '设置'))
  const rail = h('nav', { class: 'sk-rail', 'aria-label': '插件导航' },
    tabs,
    h('div', { class: 'sk-category-label' }, '分类', h('i', { class: 'sk-rule', 'aria-hidden': 'true' })), chips,
    h('div', { class: 'sk-studio', 'aria-hidden': 'true' }), settings)
  const featuredGrid = h('div', { class: 'sk-featured-grid' })
  const featured = h('section', { class: 'sk-featured', 'aria-label': '精选推荐' },
    h('header', { class: 'sk-section-title' }, icon('star', 22), h('h2', null, '精选推荐'),
      h('i', { class: 'sk-rule', 'aria-hidden': 'true' })), featuredGrid)
  const groups = h('div', { class: 'sk-groups' })
  const emptyTitle = h('strong', { role: 'status' })
  const reset = h('button', { type: 'button', class: 'sk-btn', onClick: () => {
    controller.setCategory('全部')
    controller.setQuery('')
    controller.setBasePage('catalog')
  } }, '查看全部插件')
  const empty = h('div', { class: 'sk-empty' }, doodle('star', 26), emptyTitle, reset)
  const loading = h('div', { class: 'pk-loading-state', role: 'status' }, '正在加载插件…')
  content.append(notice, featured, groups, loading, empty)
  page.append(rail, top, content)
  root.append(createSketchPaper(), page)

  function restoreFocus(node, key) {
    const target = node?.isConnected ? node : key
      ? [...page.querySelectorAll('[data-focus-key]')].find(entry => entry.dataset.focusKey === key) : null
    ;(target ?? content).focus({ preventScroll: true })
  }
  const detail = createMarketDetail(controller, root, page, restoreFocus)
  const categoryChips = new Map()
  const categoryGroups = new Map()
  const featuredCards = new Map()
  let lastCatalogKey = ''
  let lastFilter = ''
  let disposed = false

  function categoryChip(name) {
    const count = h('span', { class: 'sk-nav-count' })
    const glyph = name === '全部' ? 'grid' : CATEGORY_ICONS.get(name) || 'folder'
    const node = h('button', { type: 'button', 'aria-controls': 'sk-catalog', onClick: () => {
      controller.setCategory(name)
      content.scrollTop = 0
    } }, icon(glyph, 18), h('span', null, name), count)
    return { node, count }
  }

  function updateCatalog(state) {
    const items = state.catalog?.items ?? []
    const installed = items.filter(item => item.installed)
    const scope = state.basePage === 'installed' ? installed : items
    const names = categoryList(scope)
    if (state.category !== '全部' && !names.includes(state.category)) {
      controller.setCategory('全部')
      return
    }
    const query = state.query.trim().toLocaleLowerCase()
    const matches = query ? scope.filter(item => [item.name, item.pluginId, item.description, item.category, item.author, ...(item.tags ?? [])]
      .some(value => value?.toLocaleLowerCase().includes(query))) : scope
    const catalog = state.basePage === 'catalog'
    setText(heading, catalog ? '插件市场' : '已安装')
    setText(noticeText, state.notice)
    notice.hidden = !state.notice
    for (const [key, tab] of tabButtons) {
      setText(tab.count, key === 'installed' ? installed.length : items.length)
      setAttribute(tab.button, 'aria-pressed', key === state.basePage)
    }
    syncEntries(categoryChips, chips, ['全部', ...names], name => name, categoryChip, (entry, name) => {
      setAttribute(entry.node, 'aria-pressed', name === state.category)
      setText(entry.count, name === '全部' ? matches.length : matches.filter(item => categoryOf(item) === name).length)
    })
    const picks = catalog && state.category === '全部' && !query ? items.filter(item => item.featured).slice(0, 3) : []
    featured.hidden = !picks.length
    syncEntries(featuredCards, featuredGrid, picks, itemKey, item => createCard(controller, item, true),
      (card, item, index) => card.update(item, index, state))
    const sections = (state.category === '全部' ? names : [state.category])
      .map(name => ({ name, items: matches.filter(item => categoryOf(item) === name) }))
      .filter(section => section.items.length)
    syncEntries(categoryGroups, groups, sections, section => section.name, section => createGroup(section.name), (group, section) => {
      setText(group.count, section.items.length)
      syncEntries(group.cards, group.grid, section.items, itemKey, item => createCard(controller, item, false),
        (card, item, index) => card.update(item, index, state, featuredCards.has(item.pluginId)))
    })
    loading.hidden = !state.loading || sections.length > 0
    empty.hidden = state.loading || sections.length > 0
    reset.hidden = catalog && !query && state.category === '全部'
    if (query || state.category !== '全部') setText(emptyTitle, '没有匹配的插件')
    else setText(emptyTitle, catalog ? '暂无插件' : '暂无已安装插件')
  }

  function update(state) {
    if (disposed) return
    setAttribute(root, 'data-route', state.route.page)
    setAttribute(root, 'data-visible', state.visible)
    search.update(state)
    const filter = JSON.stringify([state.basePage, state.category, state.query.trim()])
    const key = JSON.stringify([filter, state.loading, state.catalog?.revision, state.notice, [...state.busy].sort(), [...state.launching].sort()])
    if ((!detail.open || state.route.page !== 'detail') && key !== lastCatalogKey) {
      lastCatalogKey = key
      const top = lastFilter === filter ? content.scrollTop : 0
      lastFilter = filter
      const active = page.contains(document.activeElement) ? document.activeElement : null
      const focusKey = active?.dataset?.focusKey
      updateCatalog(state)
      if (content.scrollTop !== top) content.scrollTop = top
      if (active && document.activeElement !== active) restoreFocus(active, focusKey)
    }
    if (refresh.disabled !== state.refreshing) refresh.replaceChildren(state.refreshing ? refreshRunner : refreshIcon)
    setProperty(refresh, 'disabled', state.refreshing)
    setAttribute(refresh, 'aria-busy', state.refreshing)
    setAttribute(refresh, 'title', state.refreshing ? '正在刷新…' : '刷新市场目录')
    detail.update(state)
  }
  function dispose() {
    disposed = true
    events.abort()
    detail.dispose()
    for (const group of categoryGroups.values()) group.dispose()
    for (const card of featuredCards.values()) card.dispose()
    root.remove()
  }
  return { root, update, dispose }
}
