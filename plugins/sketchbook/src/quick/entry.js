/** Quick V1 的隔离呈现页。仅用 enestQuick，不持有应用路径、普通插件桥或业务视图。 */
import { h, reconcileChildren, setAttribute, setProperty, setStyle, setText } from '../../lib/dom.js'
import { ACTION_ICONS, icon } from '../../lib/icons.js'
import { createSketchPaper } from '../../lib/sketchPrimitives.js'

const api = window.enestQuick
const container = document.getElementById('quick-root')
if (!container) throw new Error('#quick-root is missing')

const FILTERS = [[null, '全部'], ['app', '应用'], ['plugin', '插件'], ['action', '操作']]
const KIND_NAMES = { app: '应用', plugin: '插件', action: '操作' }
const GROUP_NAMES = { best: '最佳匹配', match: '内容匹配', recommendation: '用当前文本执行', provider: '插件内搜索结果', recent: '最近使用', apps: '应用', plugins: '插件', actions: '操作' }
const mac = /Mac/.test(navigator.platform)
const canSearchFiles = state => state?.fileSearchEnabled === true && !state.plugin && !state.input?.items.length
const root = document.documentElement
const cleanups = []
let snapshot = null
let disposed = false
let ready = false
let layoutFrame = 0
let composing = false
let pendingQuery = null
let focusRequest = null
let lastLayout = ''
let lastAppearance = ''
let lastItems = ''
let lastAttachments = ''
let lastLayoutInputs = ''
let actionError = ''
let cards = []
const itemViews = new Map()
const groupViews = new Map()
let currentItems = new Map()

const button = (label, glyph, onClick, className = 'skq-tool') => h('button', {
  type: 'button', class: className, title: label, 'aria-label': label, onClick,
}, glyph ? icon(glyph, 18) : null, h('span', { class: 'skq-button-label' }, label))

const input = h('input', {
  id: 'skq-query', class: 'skq-input', type: 'text', role: 'combobox',
  placeholder: '搜索应用、插件或操作', 'aria-label': '搜索应用、插件或操作',
  'aria-autocomplete': 'list', 'aria-controls': 'skq-results', 'aria-expanded': 'true',
  autocomplete: 'off', spellcheck: 'false', maxLength: 4096,
})
const attachments = h('div', { class: 'skq-attachments', role: 'group', 'aria-label': '粘贴内容', hidden: true })
const search = h('div', { class: 'skq-search', role: 'search' }, icon('search', 22), attachments, input)
const back = button('返回搜索', 'arrowLeft', () => { void act({ type: 'plugin-back' }) })
const pluginGrip = h('span', { class: 'skq-plugin-grip-slot', 'aria-hidden': 'true', hidden: true })
const pluginTitle = h('strong', { class: 'skq-plugin-title' })
const pluginStatus = h('span', { class: 'skq-plugin-status', role: 'status' })
const pluginFocus = h('button', {
  type: 'button', class: 'skq-plugin-focus', title: '聚焦插件内容', 'aria-label': '聚焦插件内容',
  onClick: () => { void act({ type: 'plugin-focus' }) },
}, pluginTitle, pluginStatus)
const pin = button('固定到主窗', 'pin', () => { void act({ type: 'plugin-pin' }) })
back.hidden = true
pin.hidden = true
const pluginBar = h('div', { class: 'skq-plugin-bar', hidden: true }, pluginGrip, pluginFocus)
const hide = button('收起 Quick', 'close', () => { void act({ type: 'hide' }) })
const files = button(`本地文件 · ${mac ? '⌘⇧F' : 'Ctrl+Shift+F'}`, 'folder', event => { if (event.isTrusted && canSearchFiles(snapshot)) void act({ type: 'open-files' }) })
files.hidden = true
files.setAttribute('aria-keyshortcuts', `${mac ? 'Meta' : 'Control'}+Shift+F`)
const update = button('查看 eNest 更新', 'upgrade', () => { void act({ type: 'open-update' }) }, 'skq-tool skq-update')
update.hidden = true
const bar = h('header', { class: 'skq-bar' }, back, pluginBar, search, pin, files, update, hide)
const filters = h('nav', { class: 'skq-filters', 'aria-label': '搜索类型' })
const filterButtons = FILTERS.map(([kind, label]) => {
  const control = h('button', {
    type: 'button', 'aria-pressed': String(kind === null),
    onClick: () => actFromList({ type: 'filter', kind }),
  }, label)
  filters.appendChild(control)
  return control
})
const status = h('span', { class: 'skq-status', role: 'status', 'aria-live': 'polite' })
const toolbar = h('div', { class: 'skq-toolbar' }, filters, status)
const error = h('p', { class: 'skq-error', role: 'alert', hidden: true })
const resultContent = h('div', { class: 'skq-result-content' })
const results = h('main', { id: 'skq-results', class: 'skq-results', role: 'listbox', 'aria-label': '启动项', 'aria-busy': 'true' }, resultContent)
const more = h('button', {
  type: 'button', class: 'skq-more', 'aria-controls': 'skq-results', hidden: true,
  onClick: () => { if (snapshot) actFromList({ type: 'expand', expanded: !snapshot.expanded }) },
})
const market = button('去插件市场', 'layers', () => { void act({ type: 'open-market' }) }, 'skq-market')
const keys = h('span', { class: 'skq-keys' },
  h('kbd', null, '↑'), h('kbd', null, '↓'), h('kbd', null, 'Tab'), '选择',
  h('kbd', null, 'Enter'), '打开')
const footer = h('footer', { class: 'skq-footer' }, keys, more, market)
const panel = h('section', { class: 'skq-panel' }, toolbar, error, results, footer)
const surface = h('div', { class: 'sk-work sk-quick', 'data-mode': 'list' }, createSketchPaper(), bar, panel)
container.replaceChildren(surface)

/** Quick 只应用安全标量外观；V1 fonts 资源为空，不 fetch 媒体、manifest 或旧协议字体。 */
function applyQuickAppearance(appearance) {
  const signature = JSON.stringify(appearance)
  if (signature === lastAppearance) return
  lastAppearance = signature
  const { tokens, fonts, components, mode, animation } = appearance
  setAttribute(root, 'data-theme', mode)
  setAttribute(root, 'data-anim', animation)
  setStyle(root, 'color-scheme', mode)
  for (const key of ['--bg', '--surface', '--surface-2', '--surface-3', '--text', '--text-2', '--text-3', '--accent', '--ok', '--danger', '--border', '--border-strong', '--link']) {
    setStyle(root, key, tokens[key])
  }
  const handwriting = fonts.latin || fonts.cjk
  setStyle(root, '--font', handwriting ? null : fonts.body)
  setStyle(root, '--font-heading', handwriting ? fonts.body : fonts.heading || fonts.body)
  setStyle(root, '--font-mono', fonts.mono)
  setStyle(root, '--appearance-font-scale', fonts.scale)
  setStyle(root, '--font-size-base', `${14 * fonts.scale}px`)
  setStyle(root, 'font-size', `${14 * fonts.scale}px`)
  for (const [key, value] of Object.entries(components)) {
    const name = { controlRadius: 'control-radius', cardRadius: 'card-radius', panelRadius: 'panel-radius', borderWidth: 'border-width' }[key]
    if (name) setStyle(root, `--appearance-${name}`, `${value}px`)
  }
}

async function act(action) {
  if (disposed || !api) return false
  // 隐藏预热期间宿主可拒绝尺寸上报，下一次呼出会重新测量。
  const reportError = action.type !== 'layout'
  try {
    const result = await api.action(action)
    if (disposed) return false
    if (!result.ok && reportError) {
      actionError = result.error || '操作未完成，请重试。'
      showError()
    }
    return result.ok
  } catch {
    if (!disposed && reportError) { actionError = 'Quick 暂时无法响应，请重试。'; showError() }
    return false
  }
}

function setLoading(node, loading) {
  node.classList.toggle('pk-loading-state', Boolean(loading))
  node.classList.toggle('is-compact', Boolean(loading))
}

function showError() {
  const message = snapshot?.error || actionError
  const changed = error.textContent !== (message || '') || error.hidden !== !message
  setText(error, message)
  setProperty(error, 'hidden', !message)
  if (snapshot?.plugin) {
    const hint = message || (snapshot.plugin.loading ? '正在加载…' : '聚焦插件内容')
    setText(pluginStatus, hint)
    setLoading(pluginStatus, !message && snapshot.plugin.loading)
    setAttribute(pluginFocus, 'title', [snapshot.plugin.title, hint].join(' · '))
    setAttribute(pluginStatus, 'data-error', Boolean(message))
  } else if (snapshot) {
    const suggestMarket = snapshot.emptyMarket || (!snapshot.searching && !snapshot.items.length)
    setProperty(market, 'hidden', !suggestMarket || snapshot.loading || Boolean(message) || snapshot.items.some(item => item.action === 'open-market'))
    setProperty(footer, 'hidden', keys.hidden && more.hidden && market.hidden)
  }
  if (changed) queueLayout()
}

// 图片与文件由宿主读取，主题只显示当前会话发来的缩略图，移除时交回对应句柄。
function renderAttachments(items) {
  const signature = JSON.stringify(items.map(item => item.id))
  if (lastAttachments === signature) return
  lastAttachments = signature
  attachments.hidden = !items.length
  attachments.replaceChildren(...items.map(({ id, name, kind, thumbnail }, index) => {
    const label = name || (kind === 'image' ? '图片' : kind === 'directory' ? '文件夹' : '文件') + (index + 1)
    const remove = () => actFromList({ type: 'input-clear', id })
    return h('button', {
      type: 'button', title: `移除 ${label}`, 'aria-label': `移除 ${label}`, onClick: remove,
    }, h('img', { src: thumbnail, alt: '', draggable: 'false' }), icon('close', 14))
  }))
}

function submitQuery() {
  if (disposed || composing || input.readOnly || input.value === pendingQuery || (pendingQuery === null && input.value === snapshot?.query)) return
  pendingQuery = input.value
  actionError = ''
  showError()
  // 从原生 input 直接提交；不重建 input，不改写光标、选区或输入法候选。
  void act({ type: 'query', query: pendingQuery })
}
input.addEventListener('compositionstart', () => {
  composing = true
  void act({ type: 'composition', active: true })
})
input.addEventListener('compositionend', () => {
  composing = false
  queueMicrotask(() => {
    submitQuery()
    void act({ type: 'composition', active: false })
    if (focusRequest) focusSearch(focusRequest)
  })
})
input.addEventListener('input', event => { if (!event.isComposing) submitQuery() })
input.addEventListener('paste', event => {
  if (!event.isTrusted || !snapshot || snapshot.plugin || composing) return
  // 只检测类型。文本粘贴交给浏览器，图片和文件需宿主复核本次真实手势。
  if (!event.clipboardData?.types.includes('Files')) return
  event.preventDefault()
  void act({ type: 'paste' })
})
input.addEventListener('keydown', event => {
  if (!snapshot || event.isComposing || composing || event.keyCode === 229) return
  // 左右/Home/End/选区仍由 input 原生处理。Esc、Cmd+K、Cmd+Enter 留给宿主 before-input。
  if (event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === 'Backspace' && !input.value && !snapshot.plugin && snapshot.input?.items.length) {
    event.preventDefault()
    void act({ type: 'input-clear', id: snapshot.input.items.at(-1).id })
    return
  }
  if (!['ArrowUp', 'ArrowDown', 'Tab', 'Enter'].includes(event.key)) return
  if (input.selectionStart !== input.selectionEnd || (event.shiftKey && event.key !== 'Tab')) return
  if (snapshot.plugin && event.key === 'Enter' && !snapshot.plugin.acceptsInput) return
  if (!snapshot.plugin && !snapshot.items.length) {
    if (event.key === 'Enter' && !event.repeat && !market.hidden && !market.disabled) {
      event.preventDefault()
      void act({ type: 'open-market' })
    }
    return
  }
  event.preventDefault()
  if (snapshot.busy || (event.key === 'Enter' && event.repeat)) return
  void act({ type: 'key', key: event.key, shift: event.shiftKey })
})

function createItemView(item) {
  const tile = h('span', { class: 'skq-glyph', 'aria-hidden': 'true' })
  const title = h('strong')
  const subtitle = h('span', { class: 'skq-subtitle' })
  const card = h('button', {
    type: 'button', class: 'skq-card', role: 'option', tabIndex: -1, 'aria-selected': 'false',
  }, tile, h('span', { class: 'skq-label' }, title, subtitle))
  const events = new AbortController()
  const view = { item, card, tile }
  const current = () => !disposed && !snapshot?.plugin && currentItems.get(view.item.id)
  card.addEventListener('pointermove', event => {
    if (!event.movementX && !event.movementY) return
    const entry = current()
    if (entry && !snapshot.busy && snapshot.selectedId !== entry.id) void act({ type: 'select', id: entry.id })
  }, { signal: events.signal })
  // 点击时从最新快照取启动句柄，旧卡片不能复用过期的启动目标。
  card.addEventListener('click', () => {
    const entry = current()
    if (entry && !snapshot.busy) void act({ type: 'open', id: entry.id })
  }, { signal: events.signal })
  view.updateIcon = next => {
    if (view.source === next.icon && view.glyph === (next.action || next.title)) return
    view.glyph = next.action || next.title
    view.source = next.icon
    const fallback = next.kind === 'action' ? icon(ACTION_ICONS[next.action] || 'spark', 20) : Array.from(next.title || '?')[0]
    // 隔离页只使用宿主发布的图标字节。包内协议地址在此表面不可访问。
    if (!next.icon?.startsWith('data:image/')) {
      tile.replaceChildren(fallback)
      return
    }
    const img = h('img', { alt: '', draggable: 'false' })
    img.onerror = () => { if (img.parentNode === tile) tile.replaceChildren(fallback) }
    tile.replaceChildren(img)
    img.src = next.icon
  }
  view.update = (next, index) => {
    view.item = next
    view.updateIcon(next)
    setAttribute(card, 'id', `skq-item-${index}`)
    setAttribute(card, 'title', [next.title, next.subtitle].filter(Boolean).join(' · '))
    setAttribute(card, 'data-kind', next.kind)
    setText(title, next.title)
    setText(subtitle, next.subtitle || KIND_NAMES[next.kind])
  }
  view.dispose = () => { events.abort(); card.remove() }
  return view
}

function emptyResults(state) {
  if (state.loading) return h('div', { class: 'pk-loading-state', role: 'status' }, '正在查找启动项…')
  const title = state.error ? '搜索暂时不可用' : state.searching ? '没有匹配的启动项' : '暂无启动项'
  const hint = state.error ? '请稍后重试搜索。' : state.emptyMarket ? '试试其他关键词，或去插件市场找工具。'
    : state.searching ? '试试其他关键词或搜索类型。' : '可以先去插件市场安装常用工具。'
  return h('div', { class: 'skq-empty', role: 'status' }, icon('search', 22), h('strong', null, title), h('span', null, hint))
}

function renderItems(state) {
  // 图标可晚于结果到达，单独换图，避免重复序列化图片或重排整个分组。
  const signature = JSON.stringify([state.searching, state.items.map(item => [item.id, item.group, item.kind, item.title, item.subtitle]),
    !state.items.length && [state.loading, state.emptyMarket, state.error]])
  if (signature === lastItems) {
    for (const view of cards) view.updateIcon(view.item)
    return
  }
  lastItems = signature
  const groups = []
  const occurrences = new Map()
  let group
  let previousGroup
  cards = state.items.map((item, index) => {
    // 同名组可分段出现，顺序和换行要与宿主方向键导航一致。
    if (!group || previousGroup !== item.group) {
      previousGroup = item.group
      const occurrence = occurrences.get(item.group) ?? 0
      occurrences.set(item.group, occurrence + 1)
      const key = JSON.stringify([item.group, occurrence])
      let view = groupViews.get(key)
      if (!view) {
        const heading = h('h2')
        const grid = h('div', { class: 'skq-grid' })
        view = { heading, grid, node: h('section', { class: 'skq-group', role: 'group' }, heading, grid) }
        groupViews.set(key, view)
      }
      const label = `skq-group-${index}`
      setAttribute(view.heading, 'id', label)
      setAttribute(view.node, 'aria-labelledby', label)
      const name = !state.searching && item.group === 'best' ? '常用' : GROUP_NAMES[item.group]
      setText(view.heading, name || item.group || '启动项')
      group = { key, view, nodes: [] }
      groups.push(group)
    }
    let view = itemViews.get(item.id)
    if (!view) { view = createItemView(item); itemViews.set(item.id, view) }
    view.update(item, index)
    group.nodes.push(view.card)
    return view
  })
  const wantedGroups = new Set(groups.map(entry => entry.key))
  for (const [key, view] of groupViews) if (!wantedGroups.has(key)) { view.node.remove(); groupViews.delete(key) }
  for (const entry of groups) {
    setStyle(entry.view.grid, '--skq-count', entry.nodes.length)
    reconcileChildren(entry.view.grid, entry.nodes)
  }
  reconcileChildren(resultContent, cards.length ? groups.map(entry => entry.view.node) : [emptyResults(state)])
}

function focusSearch(request) {
  if (!snapshot || composing) { focusRequest = request; return }
  focusRequest = null
  input.focus({ preventScroll: true })
  if (request.selectAll) input.select()
}

function actFromList(action) {
  void act(action)
  focusSearch({ selectAll: false })
}

function acceptState(state) {
  if (disposed || !state || state.version !== 1 || (snapshot && state.revision < snapshot.revision)) return
  const wasPlugin = Boolean(snapshot?.plugin)
  const plugin = Boolean(state.plugin)
  const previousSelected = snapshot?.selectedId
  if (state.shown !== snapshot?.shown || plugin !== wasPlugin) {
    actionError = ''
    pendingQuery = null
    lastLayout = ''
    lastLayoutInputs = ''
  }
  snapshot = state
  currentItems = new Map(state.items.map(item => [item.id, item]))
  let removedItems = false
  for (const [id, view] of itemViews) {
    const item = currentItems.get(id)
    if (item) view.item = item
    else { view.dispose(); itemViews.delete(id); removedItems = true }
  }
  if (removedItems) {
    lastItems = ''
    cards = cards.filter(view => currentItems.has(view.item.id))
    // 插件态会跳过列表绘制，也要清理已消失的结果组。
    for (const [key, view] of groupViews) if (!view.grid.childElementCount) {
      view.node.remove()
      groupViews.delete(key)
    }
  }
  applyQuickAppearance(state.appearance)
  setAttribute(surface, 'data-mode', plugin ? 'plugin' : 'list')
  setProperty(back, 'hidden', !plugin)
  setProperty(pin, 'hidden', !plugin)
  renderAttachments(plugin ? [] : state.input?.items || [])
  setProperty(files, 'hidden', !canSearchFiles(state))
  setProperty(pluginBar, 'hidden', !plugin)
  const gripSize = plugin && state.bounds?.pluginGripSize
  setProperty(pluginGrip, 'hidden', !gripSize)
  if (gripSize) setStyle(pluginGrip, '--skq-grip-size', `${gripSize}px`)
  setProperty(update, 'hidden', !state.availableUpdateVersion)
  if (state.availableUpdateVersion) {
    const label = `查看 eNest ${state.availableUpdateVersion} 更新`
    setAttribute(update, 'title', label)
    setAttribute(update, 'aria-label', label)
  }
  setProperty(panel, 'hidden', plugin)
  const prompt = state.filter ? `搜索${KIND_NAMES[state.filter]}` : '搜索应用、插件或操作'
  setProperty(input, 'readOnly', plugin && !state.plugin.acceptsInput)
  setAttribute(input, 'placeholder', state.plugin?.placeholder || prompt)
  setAttribute(input, 'aria-label', plugin ? `搜索 ${state.plugin.title}` : prompt)
  setAttribute(input, 'aria-expanded', !plugin)
  if (plugin) setAttribute(input, 'aria-activedescendant', null)
  if (!composing && (pendingQuery === null || state.query === pendingQuery || plugin !== wasPlugin)) {
    pendingQuery = null
    // 相同内容绝不赋值，异步状态更新也不重置选区。
    if (input.value !== state.query) {
      const start = input.selectionStart, end = input.selectionEnd, direction = input.selectionDirection
      input.value = state.query
      if (document.activeElement === input && start !== null && end !== null) input.setSelectionRange(Math.min(start, input.value.length), Math.min(end, input.value.length), direction)
    }
  }
  if (plugin) {
    setText(pluginTitle, state.plugin.title)
    setAttribute(pluginFocus, 'aria-label', `聚焦 ${state.plugin.title} 的内容`)
    setProperty(pin, 'disabled', state.busy || state.plugin.loading)
  } else {
    filterButtons.forEach((control, index) => {
      setAttribute(control, 'aria-pressed', state.filter === FILTERS[index][0])
      setProperty(control, 'disabled', state.busy)
    })
    const count = state.items.length + (state.expanded ? 0 : state.hiddenCount)
    // 指针点击和键盘选中可能落在不同条目上。旧宿主只提供通用忙碌状态。
    const opening = state.busy ? currentItems.get(state.openingItemId) : undefined
    setLoading(status, !opening && (state.busy || (state.loading && state.items.length)))
    setText(status, state.busy ? '正在打开…' : state.loading && state.items.length ? '正在查找…' : count ? `共 ${count} 项` : '')
    setAttribute(results, 'aria-busy', state.loading || state.busy)
    renderItems(state)
    let active
    cards.forEach(({ item, card, tile }) => {
      const launching = item.id === opening?.id
      const selected = opening ? launching : item.id === state.selectedId
      tile.classList.toggle('enest-launching', launching)
      setAttribute(card, 'aria-busy', launching)
      setAttribute(card, 'aria-selected', selected)
      setProperty(card, 'disabled', state.busy)
      if (selected) active = card
    })
    if (active) {
      setAttribute(input, 'aria-activedescendant', active.id)
      if (previousSelected !== state.selectedId) queueLayout()
    } else setAttribute(input, 'aria-activedescendant', null)
    setProperty(more, 'hidden', !state.expanded && state.hiddenCount === 0)
    setProperty(more, 'disabled', state.busy)
    setAttribute(more, 'aria-expanded', state.expanded)
    setText(more, state.expanded ? '收起' : `更多 ${state.hiddenCount} 项`)
    setProperty(market, 'disabled', state.busy)
    setProperty(keys, 'hidden', !state.items.length)
  }
  showError()
  if (focusRequest) focusSearch(focusRequest)
  else if (wasPlugin !== plugin) focusSearch({ selectAll: false })
  if (!ready) {
    // 隐藏预热可能暂停 rAF：首份安全快照同步渲染完成即确认，由宿主负责显示与失败兜底。
    api.ready()
    ready = true
    focusSearch({ selectAll: false })
  }
  const layoutInputs = JSON.stringify([lastAppearance, lastItems, plugin, gripSize, state.plugin?.title, state.plugin?.loading,
    state.busy, state.loading, state.expanded, state.hiddenCount, state.emptyMarket, state.error, actionError])
  if (layoutInputs !== lastLayoutInputs) { lastLayoutInputs = layoutInputs; queueLayout() }
}

function queueLayout() {
  if (disposed || !ready || layoutFrame) return
  layoutFrame = requestAnimationFrame(() => {
    layoutFrame = 0
    const width = surface.clientWidth
    if (!width || !snapshot) return
    // 默认 720 像素放四列，字体放大时为标题留足宽度。上报完整行列数供宿主导航。
    const minWidth = 54 + 104 * snapshot.appearance.fonts.scale
    const columns = Math.max(1, Math.min(8, Math.floor((width - 28 + 8) / (minWidth + 8))))
    setStyle(surface, '--skq-columns', columns)
    if (!snapshot.plugin) {
      const active = itemViews.get(snapshot.openingItemId) ?? itemViews.get(snapshot.selectedId)
      active?.card.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' })
    }
    // 测量内层自然高度，不能用已被宿主 clamp 的视口高度反推所需尺寸。
    const naturalHeight = snapshot.plugin ? 64 : [bar, toolbar, error, resultContent, footer]
      .reduce((total, node) => total + node.getBoundingClientRect().height, 0)
    const height = Math.max(64, Math.min(545, Math.ceil(naturalHeight)))
    const slot = !pluginGrip.hidden && pluginGrip.getBoundingClientRect()
    const position = slot && slot.width ? { x: Math.round(slot.left), y: Math.round(slot.top) } : undefined
    const key = `${columns}:${height}:${position?.x ?? ''}:${position?.y ?? ''}`
    if (key === lastLayout) return
    lastLayout = key
    void act({ type: 'layout', columns, height, ...(position ? { pluginGrip: position } : {}) })
  })
}

function syncVisibility() { setAttribute(root, 'data-sk-visible', !document.hidden) }
syncVisibility()
document.addEventListener('visibilitychange', syncVisibility)
cleanups.push(() => document.removeEventListener('visibilitychange', syncVisibility))
window.addEventListener('resize', queueLayout)
cleanups.push(() => window.removeEventListener('resize', queueLayout))
const observer = new ResizeObserver(queueLayout)
for (const node of [surface, toolbar, error, resultContent, footer]) observer.observe(node)
cleanups.push(() => observer.disconnect())
window.addEventListener('pagehide', () => {
  disposed = true
  cleanups.splice(0).forEach(cleanup => cleanup())
  cancelAnimationFrame(layoutFrame)
  for (const view of itemViews.values()) view.dispose()
  itemViews.clear()
  groupViews.clear()
  currentItems.clear()
  cards = []
  snapshot = null
}, { once: true })

if (!api) {
  status.textContent = '请从 eNest Quick 打开本页。'
  input.disabled = true
  filters.hidden = true
  footer.hidden = true
  // 不伪造数据或 ready；缺失桥接由宿主保留内置 Quick。
} else {
  cleanups.push(api.onState(acceptState))
  cleanups.push(api.onFocus(request => {
    if (disposed) return
    focusSearch(request)
    // 从原生文件检索返回时，视口高度可能已由另一页面更改。
    lastLayout = ''
    queueLayout()
  }))
  void api.getState().then(acceptState).catch(() => {
    if (!disposed && !snapshot) status.textContent = '无法读取 Quick 状态，等待宿主恢复。'
  })
}
