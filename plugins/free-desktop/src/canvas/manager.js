// 画布管理页：以卡片形式列出每块画布，卡片内按比例画出组件的实际布局。
// 新建画布不再让用户挑显示器：在所有屏幕上各开一层框选，用户在哪块屏拖出范围就建在哪块屏。
import { STORAGE_KEY, MAX_BOARDS, MAX_CARDS, BOARD_MIN, CARD_MIN, kinds, kindInfo, boardExtent, bounds, content, restore, newBoard, newCard } from './model.js'

const api = window.enest
const SELECT_ENTRY = 'assets/vendor/canvas/surface.html'
const PREFERENCES_KEY = 'canvas.preferences'
const MAX_AUX_WINDOWS = 8 // 宿主每插件的辅助窗口上限，见 api.md「每插件最多8个辅助窗口」
const boardWindows = new Map()   // windowId → { boardId, fallback, displayId, sampling }
const selectWindows = new Map()  // windowId → { display, area, done }
const pending = new Map()        // `${windowId}/${cardId}` → { windowId, boardId, data, timer }
const cardViews = new Map()
let store = null, displays = [], serial = Promise.resolve(), selecting = false
let preferences = { alwaysOnTop: false }
let root, grid, statusLine, renameDialog, preferencesDialog

const message = text => { if (statusLine) statusLine.textContent = text }
const report = error => message(error?.message || '操作未完成')
const perform = handle => { void Promise.resolve().then(handle).catch(report) }
const fits = (rect, min) => rect.width >= min.width && rect.height >= min.height
const safeRect = rect => rect && ['x', 'y', 'width', 'height'].every(key => Number.isFinite(rect[key])) && rect.width > 0 && rect.height > 0
const sameRect = (first, second) => ['x', 'y', 'width', 'height'].every(key => first[key] === second[key])
const boardOf = (state, id) => {
  const board = state.boards.find(item => item.id === id)
  if (!board) throw new Error('画布已移除')
  return board
}
const windowForBoard = id => [...boardWindows.entries()].find(([, item]) => item.boardId === id)?.[0]

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

// 卡片预览：把画布内的组件按比例缩到缩略区里，直接看出这块画布的样式。
function preview(board) {
  const extent = boardExtent(board)
  const thumb = element('div', 'board-thumb')
  thumb.style.aspectRatio = `${Math.min(2.8, Math.max(0.62, extent.width / extent.height))}`
  if (!board.cards.length) {
    const empty = element('span', 'board-thumb-empty pk-empty-state is-compact')
    empty.append(element('span', '', '空画布'))
    thumb.append(empty)
    return thumb
  }
  for (const card of board.cards) {
    const info = kindInfo[card.kind] || { tag: card.kind, tint: 'monitor' }
    const chip = element('span', `thumb-card tint-${info.tint}`, info.tag)
    Object.assign(chip.style, {
      left: `${100 * card.rect.x / extent.width}%`, top: `${100 * card.rect.y / extent.height}%`,
      width: `${100 * card.rect.width / extent.width}%`, height: `${100 * card.rect.height / extent.height}%`,
    })
    thumb.append(chip)
  }
  return thumb
}

function boardCard(board) {
  const card = element('article', 'board-card')
  const open = windowForBoard(board.id)
  const button = element('button', 'board-open')
  button.type = 'button'
  const title = element('strong', 'board-title', board.title || '未命名画布')
  const meta = element('small', 'board-meta', `${board.cards.length} 个组件 · ${board.rect.width} × ${board.rect.height}${open ? ' · 已打开' : ''}`)
  button.append(preview(board), title, meta)
  button.title = `${open ? '切换到画布' : '打开画布'}：${board.title || '未命名画布'}`
  button.onclick = () => perform(() => activateBoard(board.id))
  const more = element('button', 'board-more', '⋯')
  more.type = 'button'
  more.title = '更多画布操作'
  more.setAttribute('aria-label', `更多画布操作：${board.title || '未命名画布'}`)
  more.onclick = () => openCardMenu(more, board)
  card.append(button, more)
  return { card, button, title, meta, more }
}

function openCardMenu(anchor, board) {
  closeMenus()
  const menu = element('div', 'board-menu')
  menu.setAttribute('role', 'group')
  menu.setAttribute('aria-label', `画布操作：${board.title || '未命名画布'}`)
  const opened = windowForBoard(board.id)
  const entries = [
    [opened ? '关闭窗口' : '打开画布', () => perform(() => opened ? api.auxiliary.close(opened) : openBoard(board.id))],
    ['重命名…', () => openRename(board)],
    ['移除画布…', () => perform(() => removeBoard(board))],
  ]
  for (const [label, run] of entries) {
    const item = element('button', label === '移除画布…' ? 'danger' : '', label)
    item.type = 'button'
    item.onclick = () => { closeMenus(); run() }
    menu.append(item)
  }
  showMenu(menu, anchor)
}

let menuEvents
function showMenu(menu, anchor) {
  root.append(menu)
  const rect = anchor.getBoundingClientRect(), host = root.getBoundingClientRect()
  menu.style.left = `${Math.max(4, Math.min(rect.left - host.left, host.width - menu.offsetWidth - 6))}px`
  menu.style.top = `${rect.bottom - host.top + 4}px`
  menu.querySelector('button')?.focus({ preventScroll: true })
  menuEvents = new AbortController()
  document.addEventListener('pointerdown', event => {
    if (!menu.contains(event.target)) closeMenus()
  }, { capture: true, signal: menuEvents.signal })
  menu.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    closeMenus()
    anchor.focus({ preventScroll: true })
  })
}
function closeMenus() {
  menuEvents?.abort()
  for (const menu of root.querySelectorAll('.board-menu')) menu.remove()
}

function render() {
  if (!store || !grid) return
  const ids = new Set(store.boards.map(board => board.id))
  for (const [id, view] of cardViews) if (!ids.has(id)) { view.card.remove(); cardViews.delete(id) }
  grid.replaceChildren()
  if (!store.boards.length) {
    const empty = element('div', 'pk-empty-state')
    empty.append(element('strong', 'pk-empty-title', '还没有画布'), element('span', 'pk-empty-hint', '点「新建画布」，在任意一块屏幕上拖出范围即可。'))
    grid.append(empty)
  }
  for (const board of store.boards) {
    let view = cardViews.get(board.id)
    if (!view) { view = boardCard(board); cardViews.set(board.id, view) }
    // 预览与元信息每次都重建，保证组件增删后卡片立刻反映
    view.button.replaceChildren(preview(board), view.title, view.meta)
    view.title.textContent = board.title || '未命名画布'
    const opened = Boolean(windowForBoard(board.id))
    view.meta.textContent = `${board.cards.length} 个组件 · ${board.rect.width} × ${board.rect.height}${opened ? ' · 已打开' : ''}`
    view.button.title = `${opened ? '切换到画布' : '打开画布'}：${board.title || '未命名画布'}`
    grid.append(view.card)
  }
  root.querySelector('#new').disabled = selecting || !displays.length || store.boards.length >= MAX_BOARDS
}

function change(mutate, boardId) {
  const operation = serial.then(async () => {
    if (!store) throw new Error('私有画布未成功读取，禁止覆盖。')
    const draft = { version: 1, boards: store.boards.map(board => board.id === boardId ? structuredClone(board) : board) }
    if (mutate(draft) === false) return
    restore(draft)
    const ids = draft.boards.map(board => board.id), previous = new Map(store.boards.map(board => [board.id, board]))
    const operations = draft.boards.filter(board => board !== previous.get(board.id)).map(board => ({ op: 'set', key: `${STORAGE_KEY}.${board.id}`, value: board }))
    for (const id of previous.keys()) if (!ids.includes(id)) operations.push({ op: 'remove', key: `${STORAGE_KEY}.${id}` })
    if (JSON.stringify(ids) !== JSON.stringify([...previous.keys()])) operations.push({ op: 'set', key: STORAGE_KEY, value: { version: 1, ids } })
    if (!operations.length) return
    await api.storage.commit(operations)
    store = draft; render()
  })
  serial = operation.catch(report)
  return operation
}

async function loadDisplays() {
  displays = await api.screen.displays()
  return displays.find(item => item.primary) || displays[0]
}

async function openBoard(id) {
  if (windowForBoard(id)) return
  const board = boardOf(store, id)
  await loadDisplays()
  const saved = displays.find(item => item.id === board.displayId), target = saved || displays.find(item => item.primary) || displays[0]
  if (!target) throw new Error('没有可用显示器')
  const rect = saved ? board.rect : { width: board.rect.width, height: board.rect.height }
  const { windowId } = await api.auxiliary.open({
    entry: SELECT_ENTRY, title: board.title,
    data: { mode: 'board', board, minRect: CARD_MIN, minWindow: BOARD_MIN },
    displayId: target.id, bounds: rect, alwaysOnTop: preferences.alwaysOnTop,
    transparent: true, resizable: true, movable: true,
  })
  if (!store.boards.some(item => item.id === id)) { await api.auxiliary.close(windowId); return }
  boardWindows.set(windowId, { boardId: id, fallback: !saved, displayId: target.id })
  render()
  return windowId
}

async function activateBoard(id) {
  const windowId = windowForBoard(id)
  if (windowId) await api.auxiliary.send(windowId, {}, { visible: true, focus: true })
  else await openBoard(id)
}

async function removeBoard(board) {
  if (!window.confirm(`移除「${board.title || '未命名画布'}」和其中的组件？`)) return
  const windowId = windowForBoard(board.id)
  if (windowId) await flushPending(windowId)
  await change(draft => { draft.boards = draft.boards.filter(item => item.id !== board.id) })
  if (windowId && windowForBoard(board.id) === windowId) await api.auxiliary.close(windowId)
}

function openRename(board) {
  const input = renameDialog.querySelector('input')
  input.value = board.title || ''
  renameDialog.querySelector('.rename-target').textContent = `为「${board.title || '未命名画布'}」改名`
  renameDialog.dataset.board = board.id
  renameDialog.showModal()
  input.focus(); input.select()
}

async function saveRename() {
  const id = renameDialog.dataset.board, value = renameDialog.querySelector('input').value.trim().slice(0, 100)
  renameDialog.close()
  if (!id || !value) return
  await change(draft => { boardOf(draft, id).title = value }, id)
  const windowId = windowForBoard(id)
  if (windowId) await api.auxiliary.send(windowId, {}, {}).catch(() => {})
}

// 在所有屏幕各开一层框选，哪块屏先拖出范围就用哪块屏。
// 宿主每插件最多 8 个辅助窗口，已打开的画布窗口也要算进去，所以先按剩余配额限制框选屏数。
async function startSelection() {
  if (selecting) return
  await loadDisplays()
  if (!displays.length) throw new Error('没有可用显示器')
  const room = MAX_AUX_WINDOWS - boardWindows.size
  if (room < 1) throw new Error('打开的窗口太多，先关闭一块画布再框选。')
  const targets = displays.filter(display => fits(display.workArea, BOARD_MIN)).slice(0, room)
  if (!targets.length) throw new Error('没有可框选的显示器区域')
  selecting = true; render()
  const opened = []
  try {
    for (const display of targets) {
      const { bounds: screen, workArea } = display
      const area = { ...workArea, x: workArea.x - screen.x, y: workArea.y - screen.y }
      const { windowId } = await api.auxiliary.open({
        entry: SELECT_ENTRY, title: '拖出画布范围 · Esc 取消',
        placement: 'display', displayId: display.id,
        data: { mode: 'select', area, screen, minRect: BOARD_MIN },
        transparent: true, alwaysOnTop: true, movable: false,
      })
      selectWindows.set(windowId, { display, area, done: false })
      opened.push(windowId)
    }
    if (!opened.length) throw new Error('没有可框选的显示器区域')
    message('在任意一块屏幕上拖出画布范围，Esc 取消。')
  } catch (error) {
    for (const windowId of opened) await api.auxiliary.close(windowId).catch(() => {})
    selectWindows.clear()
    selecting = false; render()
    throw error
  }
}

async function closeSelection(except) {
  for (const [windowId, item] of selectWindows) {
    if (windowId === except) continue
    item.done = true
    await api.auxiliary.close(windowId).catch(() => {})
  }
}

async function createBoard(display, rect) {
  const board = newBoard(display.id, rect, '')
  await change(draft => {
    if (draft.boards.length >= MAX_BOARDS) throw new Error(`最多保存 ${MAX_BOARDS} 块画布`)
    let index = 1; while (draft.boards.some(item => item.title === `画布 ${index}`)) index++
    board.title = `画布 ${index}`; draft.boards.push(board)
  })
  await openBoard(board.id)
}

const post = (windowId, data) => api.auxiliary.send(windowId, data)

async function boardMessage(windowId, owner, data) {
  if (data?.type === 'window.close') { await api.auxiliary.close(windowId); return }
  if (data?.type === 'window.bounds' && safeRect(data.rect)) {
    const fallback = owner.fallback
    owner.fallback = false
    try { await api.auxiliary.send(windowId, {}, { bounds: bounds(data.rect, true) }) }
    catch (error) { owner.fallback = fallback; throw error }
    return
  }
  if (data?.type === 'sample') {
    const id = data.id
    if (!boardOf(store, owner.boardId).cards.some(item => item.id === id && item.kind === 'monitor') || owner.sampling) return
    owner.sampling = true
    try {
      const processes = await api.sys.processes()
      if (boardWindows.get(windowId) !== owner) return
      await post(windowId, { type: 'sample', id, count: processes.length, cpu: processes.reduce((sum, item) => sum + (Number(item.pcpu) || 0), 0), rss: processes.reduce((sum, item) => sum + (Number(item.rss) || 0), 0) })
    } finally { owner.sampling = false }
    return
  }
  if (!['card.add', 'card.move', 'card.data', 'card.remove'].includes(data?.type)) return
  await change(draft => {
    const board = boardOf(draft, owner.boardId)
    if (data.type === 'card.add') {
      if (!kinds.includes(data.kind) || !safeRect(data.rect)) throw new Error('无效的组件区域')
      if (!fits(data.rect, CARD_MIN)) throw new Error('内置组件至少需要 140 × 96，请重新框选')
      if (board.cards.length >= MAX_CARDS) throw new Error(`每块画布最多 ${MAX_CARDS} 个组件`)
      board.cards.push(newCard(data.kind, data.rect)); return
    }
    const card = board.cards.find(item => item.id === data.id)
    if (!card) return false
    if (data.type === 'card.move' && safeRect(data.rect)) card.rect = bounds(data.rect)
    else if (data.type === 'card.remove') board.cards = board.cards.filter(item => item !== card)
    else if (data.type === 'card.data' && data.value && typeof data.value === 'object') card.data = content(card.kind, data.value)
    else return false
  }, owner.boardId)
  if (boardWindows.get(windowId) === owner) await post(windowId, { type: 'board', board: boardOf(store, owner.boardId), sequence: data.sequence })
}

function dispatchBoard(windowId, owner, data) {
  void boardMessage(windowId, owner, data).catch(error => {
    report(error)
    if (boardWindows.get(windowId) === owner) void post(windowId, { type: 'error', message: error.message, board: store?.boards.find(item => item.id === owner.boardId), sequence: data?.sequence }).catch(report)
  })
}

function flushPending(windowId) {
  for (const [key, item] of pending) {
    if (windowId && item.windowId !== windowId) continue
    clearTimeout(item.timer); pending.delete(key); dispatchBoard(item.windowId, item.owner, item.data)
  }
  return serial
}

function queueBoard(windowId, owner, data) {
  if (data?.type !== 'card.data') { flushPending(windowId); dispatchBoard(windowId, owner, data); return }
  const card = boardOf(store, owner.boardId).cards.find(item => item.id === data.id)
  if (!card || !data.value || typeof data.value !== 'object') return
  const key = `${windowId}/${card.id}`, old = pending.get(key)
  if (old) clearTimeout(old.timer)
  const item = { windowId, owner, data: { type: 'card.data', id: card.id, sequence: data.sequence, value: content(card.kind, data.value) } }
  item.timer = setTimeout(() => { pending.delete(key); dispatchBoard(windowId, owner, item.data) }, 180)
  pending.set(key, item)
}

function receive(event) {
  const { windowId, type, data, state } = event
  const selection = selectWindows.get(windowId)
  if (selection) { receiveSelection(windowId, selection, type, data, state); return }
  const owner = boardWindows.get(windowId)
  if (!owner) return
  if (type === 'auxiliary.closed') { flushPending(windowId); boardWindows.delete(windowId); render(); return }
  if (type === 'auxiliary.changed') {
    if (state.display.id !== owner.displayId) { owner.displayId = state.display.id; owner.fallback = true }
    if (!owner.fallback && safeRect(state.bounds)) perform(() => change(draft => {
      const board = boardOf(draft, owner.boardId)
      if (state.display.id !== owner.displayId || (board.displayId === state.display.id && sameRect(board.rect, state.bounds))) return false
      board.displayId = state.display.id
      board.rect = { ...state.bounds }
    }, owner.boardId))
    return
  }
  if (type === 'auxiliary.message' && store?.boards.some(board => board.id === owner.boardId)) queueBoard(windowId, owner, data)
}

function receiveSelection(windowId, selection, type, data, state) {
  if (type === 'auxiliary.closed') {
    selectWindows.delete(windowId)
    // 所有框选层都关掉了：要么用户逐屏按 Esc 取消（仍在框选中），要么刚提交完
    // （selecting 已提前置 false）。只有前者需要恢复按钮并提示「已取消」。
    if (!selectWindows.size && selecting) { selecting = false; render(); message('已取消框选。') }
    return
  }
  if (selection.done) return
  if (type !== 'auxiliary.message' || data?.type !== 'region' || !safeRect(data.rect)) return
  const { rect } = data, { area, display } = selection
  if (!fits(rect, BOARD_MIN) || rect.x < area.x || rect.y < area.y || rect.x + rect.width > area.x + area.width || rect.y + rect.height > area.y + area.height) {
    perform(() => post(windowId, { type: 'error', message: '请在屏幕可用范围内框选至少 240 × 160 的画布区域' }))
    return
  }
  selection.done = true
  // 提交后立刻退出框选状态，避免关掉其它屏幕框选层时被当成「用户取消」。
  selecting = false
  message('正在创建画布…')
  const runner = element('span', 'enest-runner')
  runner.setAttribute('aria-hidden', 'true')
  statusLine?.prepend(runner)
  perform(async () => {
    await closeSelection(windowId)
    await api.auxiliary.close(windowId)
    selectWindows.clear(); render()
    await createBoard(display, { ...rect, x: display.bounds.x + rect.x, y: display.bounds.y + rect.y })
    message('画布已创建，可在画布里拖出区域添加组件。')
  })
}

function bindShell() {
  root = element('section', 'canvas-manager')
  const head = element('header', 'canvas-head')
  const heading = element('small', 'canvas-heading', '在屏幕上框出范围，摆放时钟、便签、待办等组件。')
  const actions = element('div', 'canvas-actions')
  const create = element('button', 'primary', '新建画布')
  create.id = 'new'; create.type = 'button'; create.disabled = true
  create.onclick = () => perform(startSelection)
  const more = element('button', '', '⋯')
  more.type = 'button'; more.title = '更多画布操作'; more.setAttribute('aria-label', '更多画布操作')
  more.onclick = () => openMoreMenu(more)
  actions.append(create, more)
  head.append(heading, actions)
  grid = element('div', 'canvas-grid')
  const loading = element('div', 'pk-loading-state', '正在读取画布…')
  loading.setAttribute('role', 'status')
  grid.append(loading)
  statusLine = element('p', 'canvas-status')
  statusLine.setAttribute('role', 'status'); statusLine.setAttribute('aria-live', 'polite')
  root.append(head, grid, statusLine)
  return root
}

function openMoreMenu(anchor) {
  closeMenus()
  const menu = element('div', 'board-menu')
  menu.setAttribute('role', 'group'); menu.setAttribute('aria-label', '画布工具')
  const entries = [['画布设置', () => openPreferences()]]
  for (const [label, run] of entries) {
    const item = element('button', '', label); item.type = 'button'
    item.onclick = () => { closeMenus(); run() }
    menu.append(item)
  }
  showMenu(menu, anchor)
}

function buildDialogs() {
  renameDialog = element('dialog', 'canvas-dialog')
  renameDialog.setAttribute('aria-labelledby', 'rename-title')
  const form = element('form')
  form.method = 'dialog'
  const title = element('h2', 'rename-target', '重命名画布'); title.id = 'rename-title'
  const input = element('input'); input.maxLength = 100; input.required = true; input.setAttribute('aria-label', '画布名称')
  const actions = element('div', 'canvas-dialog-actions')
  const cancel = element('button', '', '取消'); cancel.type = 'button'; cancel.onclick = () => renameDialog.close()
  const ok = element('button', 'primary', '保存'); ok.type = 'submit'
  actions.append(cancel, ok)
  form.append(title, input, actions)
  form.onsubmit = event => { event.preventDefault(); perform(saveRename) }
  renameDialog.append(form)

  preferencesDialog = element('dialog', 'canvas-dialog')
  preferencesDialog.setAttribute('aria-labelledby', 'canvas-prefs-title')
  const prefsHead = element('header', 'canvas-dialog-head')
  const prefsTitle = element('h2', '', '画布设置'); prefsTitle.id = 'canvas-prefs-title'
  const done = element('button', '', '完成'); done.type = 'button'; done.onclick = () => preferencesDialog.close()
  prefsHead.append(prefsTitle, done)
  const body = element('div', 'canvas-dialog-body')
  const row = element('label', 'canvas-pref-row')
  const text = element('div', 'canvas-pref-text')
  text.append(element('strong', '', '窗口置顶'), element('small', '', '打开画布时让窗口浮在其它程序之上。'))
  const top = element('input'); top.type = 'checkbox'; top.id = 'canvas-top'
  row.append(text, top)
  body.append(row)
  preferencesDialog.append(prefsHead, body)
  top.onchange = () => perform(async () => {
    const next = { ...preferences, alwaysOnTop: top.checked }
    await api.storage.commit([{ op: 'set', key: PREFERENCES_KEY, value: next }])
    preferences = next
    message(top.checked ? '之后打开的画布会置顶。' : '之后打开的画布不再置顶。')
  })

  return [renameDialog, preferencesDialog]
}

function openPreferences() {
  preferencesDialog.querySelector('#canvas-top').checked = preferences.alwaysOnTop
  preferencesDialog.showModal()
}

export async function mountCanvasManager(container) {
  const shell = bindShell()
  container.append(shell)
  const [rename, preferencesPane] = buildDialogs()
  shell.append(rename, preferencesPane)
  for (const type of ['auxiliary.closed', 'auxiliary.message', 'auxiliary.changed']) api.on(type, event => receive({ ...event, type }))
  api.onBeforeClose(() => flushPending())
  api.onBeforeSuspend(() => flushPending())
  try {
    const saved = await api.storage.get(PREFERENCES_KEY)
    preferences = { alwaysOnTop: saved?.alwaysOnTop === true }
  } catch { message('无法读取画布设置，当前使用默认值。') }
  const index = await api.storage.get(STORAGE_KEY)
  if (index != null && (index.version !== 1 || !Array.isArray(index.ids) || index.ids.length > MAX_BOARDS || !index.ids.every(id => typeof id === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(id)) || new Set(index.ids).size !== index.ids.length)) throw new Error('画布目录无法识别，已停止写入。')
  const boards = await Promise.all((index?.ids || []).map(async id => {
    const board = await api.storage.get(`${STORAGE_KEY}.${id}`)
    if (!board || board.id !== id) throw new Error('画布归属不符或数据缺失，已停止写入。')
    return board
  }))
  store = restore({ version: 1, boards })
  await loadDisplays()
  render()
  message('画布保存在本插件中，关闭窗口不会删除内容。')
}
