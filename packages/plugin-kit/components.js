/**
 * components.js — 通用表格、工作台、徽章、快捷输入与命令面板工厂，各实例保持自己的交互状态。
 */
// —— 组件工厂（波 0 增量；纯主题 token 渲染，返回 { el, update?, destroy? }）——
const el = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}
/** 数据表格：列头排序 / 等宽右对齐数字列 / 行 hover。columns: { key, label, num?, sortable?, width? } */
export function dataTable(options) {
  const columns = options.columns || []
  const sortState = { key: options.sortBy || null, dir: options.sortDir || 'asc' }
  let currentRows = options.rows || []
  const root = el('div', 'pk-table-wrap')
  const table = el('table', 'pk-table')
  const thead = el('thead'), headRow = el('tr')
  const headCells = new Map()
  const renderHead = () => {
    headRow.replaceChildren()
    headCells.clear()
    for (const col of columns) {
      const th = el('th', (col.num ? 'pk-num ' : '') + (col.sortable ? 'pk-sortable' : ''), col.label)
      if (col.width) th.style.width = col.width
      if (col.sortable) {
        th.setAttribute('role', 'columnheader')
        th.addEventListener('click', () => {
          if (sortState.key === col.key) sortState.dir = sortState.dir === 'asc' ? 'desc' : 'asc'
          else { sortState.key = col.key; sortState.dir = col.num ? 'desc' : 'asc' }
          update(currentRows, true)
        })
      }
      headCells.set(col.key, th)
      headRow.append(th)
    }
    for (const [key, th] of headCells) {
      const active = sortState.key === key
      th.classList.toggle('pk-sorted-asc', active && sortState.dir === 'asc')
      th.classList.toggle('pk-sorted-desc', active && sortState.dir === 'desc')
    }
  }
  thead.append(headRow)
  const tbody = el('tbody')
  table.append(thead, tbody)
  root.append(table)
  const renderRows = rows => {
    tbody.replaceChildren()
    for (const row of rows) {
      const tr = el('tr')
      tr.addEventListener('click', () => options.onRowClick?.(row))
      if (options.onRowContextMenu) tr.addEventListener('contextmenu', event => { event.preventDefault(); options.onRowContextMenu(event, row) })
      for (const col of columns) {
        const value = col.render ? col.render(row) : row[col.key]
        const td = el('td', col.num ? 'pk-num pk-mono' : '', value == null ? '' : String(value))
        tr.append(td)
      }
      tbody.append(tr)
    }
  }
  const applySort = rows => {
    const col = columns.find(c => c.key === sortState.key)
    if (!col) return rows
    const dir = sortState.dir === 'desc' ? -1 : 1
    return [...rows].sort((a, b) => {
      const av = a[col.key], bv = b[col.key]
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir
      return String(av ?? '').localeCompare(String(bv ?? ''), undefined, { numeric: true }) * dir
    })
  }
  const update = (rows, keepSort) => {
    currentRows = rows
    if (!keepSort && !sortState.key) { sortState.key = options.sortBy || null }
    renderHead()
    renderRows(applySort(rows))
    root.classList.toggle('pk-empty', !rows.length)
    options.onRowsRendered?.()
  }
  update(options.rows || [])
  return { el: root, update, sortBy: () => ({ ...sortState }) }
}

/** hex dump：偏移 + 16 字节 hex + ASCII 三列（等宽）。bytes: Uint8Array */
export function hexDump(bytes, options = {}) {
  const root = el('pre', 'pk-hexdump')
  root.setAttribute('aria-readonly', 'true')
  const perLine = options.perLine || 16
  const lines = []
  for (let offset = 0; offset < bytes.length; offset += perLine) {
    const slice = bytes.subarray(offset, Math.min(offset + perLine, bytes.length))
    const hex = [...slice].map(b => b.toString(16).padStart(2, '0')).join(' ')
    const ascii = [...slice].map(b => (b >= 32 && b < 127) ? String.fromCharCode(b) : '.').join('')
    lines.push(offset.toString(16).padStart(8, '0') + '  ' + hex.padEnd(perLine * 3 - 1, ' ') + '  |' + ascii + '|')
  }
  if (!lines.length) root.className = 'pk-empty-state is-compact'
  root.textContent = lines.join('\n') || '暂无数据'
  return { el: root }
}

/** 双栏工作台骨架：侧栏 + 内容；容器查询在窄容器折叠侧栏（见 .pk-workbench CSS） */
export function workbench(options = {}) {
  const root = el('div', 'pk-workbench')
  const side = el('aside', 'pk-workbench-side')
  const main = el('section', 'pk-workbench-main')
  root.append(side, main)
  const nav = el('nav', 'pk-workbench-nav')
  side.append(nav)
  const buttons = new Map()
  let current = options.items?.[0]?.id ?? null
  const select = id => {
    current = id
    for (const [key, btn] of buttons) btn.classList.toggle('pk-active', key === id)
    options.onSelect?.(id, main)
  }
  for (const item of options.items || []) {
    const btn = el('button', 'pk-workbench-nav-item', item.label ?? item.id)
    btn.type = 'button'
    btn.addEventListener('click', () => select(item.id))
    buttons.set(item.id, btn)
    nav.append(btn)
  }
  select(current)
  return { el: root, side, main, select, current: () => current }
}

/** 状态徽章：ok / warn / danger / info（主题 token 上色） */
export function badge(status, text) {
  const node = el('span', 'pk-badge pk-badge-' + (status || 'info'), text ?? status ?? '')
  return node
}

/** 快捷输入条适配器：quick 模式桥接 enest.quickInput；shell 模式渲染本地输入框 */
export function quickBar(kit, options = {}) {
  const root = el('div', 'pk-quickbar')
  const input = el('input', 'pk-quickbar-input')
  input.type = 'search'
  input.placeholder = options.placeholder || ''
  input.setAttribute('data-input-context', 'editor')
  root.append(input)
  let last = ''
  const commit = value => { if (value !== last) { last = value; options.onQuery?.(value) } }
  input.addEventListener('input', () => commit(input.value))
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); options.onSubmit?.(input.value) }
    if (event.key === 'ArrowDown') { event.preventDefault(); options.onNext?.() }
    if (event.key === 'ArrowUp') { event.preventDefault(); options.onPrev?.() }
    if (event.key === 'Escape') { event.preventDefault(); options.onEscape?.() }
  })
  if (kit.mode === 'quick') {
    root.classList.add('pk-quickbar-native')
    input.addEventListener('focus', () => kit.safely?.(window.enest?.ui?.setInputContext?.('editor')))
  }
  return {
    el: root, input,
    setValue: value => { input.value = value ?? ''; commit(input.value) },
    focus: () => input.focus()
  }
}

/** 命令面板：⌘K 浮层。items: { id, label, hint?, run }；输入即过滤（label/hint） */
export function commandPalette(options = {}) {
  const overlay = el('div', 'pk-palette-overlay')
  overlay.hidden = true
  const panel = el('div', 'pk-palette')
  const input = el('input', 'pk-palette-input')
  input.type = 'search'
  input.placeholder = options.placeholder || '输入命令…'
  input.setAttribute('data-input-context', 'overlay')
  const list = el('ul', 'pk-palette-list')
  panel.append(input, list)
  overlay.append(panel)
  let items = options.items || []
  let filtered = items
  let active = 0
  const render = () => {
    list.replaceChildren()
    filtered.forEach((item, i) => {
      const li = el('li', 'pk-palette-item' + (i === active ? ' pk-active' : ''))
      li.append(el('span', 'pk-palette-label', item.label))
      if (item.hint) li.append(el('span', 'pk-palette-hint pk-mono', item.hint))
      li.addEventListener('click', () => { hide(); item.run?.() })
      list.append(li)
    })
    list.classList.toggle('pk-empty', !filtered.length)
  }
  const filter = () => {
    const q = input.value.trim().toLowerCase()
    filtered = !q ? items : items.filter(it => (it.label + ' ' + (it.hint ?? '')).toLowerCase().includes(q))
    active = 0
    render()
  }
  const show = () => { overlay.hidden = false; input.value = ''; filter(); input.focus() }
  const hide = () => { overlay.hidden = true }
  const toggle = () => (overlay.hidden ? show() : hide())
  input.addEventListener('input', filter)
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown') { event.preventDefault(); active = Math.min(active + 1, filtered.length - 1); render() }
    if (event.key === 'ArrowUp') { event.preventDefault(); active = Math.max(active - 1, 0); render() }
    if (event.key === 'Enter') { event.preventDefault(); const item = filtered[active]; if (item) { hide(); item.run?.() } }
  })
  overlay.addEventListener('mousedown', event => { if (event.target === overlay) hide() })
  const onKey = event => {
    if (event.isComposing || event.defaultPrevented) return
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && (options.hotkey !== false)) {
      event.preventDefault(); toggle()
    }
    if (event.key === 'Escape' && !overlay.hidden) { event.preventDefault(); hide() }
  }
  document.addEventListener('keydown', onKey)
  render()
  return {
    el: overlay, show, hide, toggle,
    setItems: next => { items = next || []; filter() },
    destroy: () => document.removeEventListener('keydown', onKey)
  }
}

