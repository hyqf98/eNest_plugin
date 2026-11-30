/** 共享组件与格式化工具（全部页面通用；只依赖 DOM 与 @workbench，不直接碰 enest） */
import { escapeHtml, createDialog } from '@enest/plugin-kit/workbench'

export { escapeHtml }

/** Adapt the installed kit's {dialog, body, close} shape once for local form callers. */
function middlewareDialog(options) {
  const dialog = createDialog(options)
  const footer = el('footer', { class: 'mw-dialog-footer' }, el('div', { class: 'mw-dialog-actions' }))
  dialog.dialog.append(footer)
  return { ...dialog, root: dialog.dialog, footer }
}

/* —— 格式化 —— */
export const fmt = {
  num(value) {
    const n = Number(value)
    if (!Number.isFinite(n)) return '—'
    return n.toLocaleString('zh-CN')
  },
  compact(value) {
    const n = Number(value)
    if (!Number.isFinite(n)) return '—'
    if (Math.abs(n) >= 1e8) return (n / 1e8).toFixed(1) + ' 亿'
    if (Math.abs(n) >= 1e4) return (n / 1e4).toFixed(1) + 'w'
    return n.toLocaleString('zh-CN')
  },
  bytes(value) {
    const n = Number(value)
    if (!Number.isFinite(n) || n < 0) return '—'
    if (n < 1024) return n + ' B'
    const units = ['KB', 'MB', 'GB', 'TB']
    let v = n / 1024, i = 0
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
    return v.toFixed(v >= 100 ? 0 : 1) + ' ' + units[i]
  },
  ms(value) {
    const n = Number(value)
    if (!Number.isFinite(n)) return '—'
    if (n < 1000) return Math.round(n) + 'ms'
    return (n / 1000).toFixed(1) + 's'
  },
  datetime(ts) {
    if (!ts || !Number.isFinite(Number(ts))) return '—'
    const d = new Date(Number(ts))
    const p = (x) => String(x).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
  },
  datetimeMs(ts) {
    if (!ts || !Number.isFinite(Number(ts))) return '—'
    const d = new Date(Number(ts))
    const p = (x) => String(x).padStart(2, '0')
    return `${fmt.datetime(ts)}.${String(d.getMilliseconds()).padStart(3, '0')}`
  }
}

/* —— 类型识别 ——（label/color/dot 统一走 kinds.js 注册表镜像） */
export const ENV_LABEL = { prod: 'prod', staging: 'stg', test: 'test', dev: 'dev' }
export function envChip(env) { return env ? `<span class="chip env-${escapeHtml(env)}">${escapeHtml(ENV_LABEL[env] ?? env)}</span>` : '' }

/* —— 能力门禁：caps[key] = { state, reason } —— */
export function gate(caps, key) {
  const cap = caps?.[key]
  if (!cap || cap.state === 'available') return { enabled: true }
  return { enabled: false, reason: cap.reason || '当前中间件/实例不支持此能力' }
}
export function capTitle(caps, key, fallback) {
  const g = gate(caps, key)
  return g.enabled ? (fallback ?? '') : g.reason
}

/* —— DOM 助手 —— */
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v
    else if (k === 'html') node.innerHTML = v
    else if (k === 'text') node.textContent = v
    else if (k === 'dataset') Object.assign(node.dataset, v)
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v)
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : String(v))
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined || child === false) continue
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child)
  }
  return node
}

let fieldSequence = 0
export function fieldRow(label, control) {
  const id = control.id || `mw-form-field-${++fieldSequence}`
  control.id = id
  const labelable = control.matches('button, input, select, textarea')
  const caption = labelable ? el('label', { for: id }, label) : el('span', { id: `${id}-label`, class: 'form-label' }, label)
  if (!labelable) {
    control.setAttribute('role', 'group')
    control.setAttribute('aria-labelledby', caption.id)
  }
  return el('div', { class: 'form-row' }, [caption, control])
}

export function helpDisclosure(label, content) {
  return el('details', { class: 'mw-disclosure' }, [el('summary', {}, label), el('div', { class: 'mw-disclosure-body' }, content)])
}

export function searchField(input) {
  return el('div', { class: 'search' }, [
    el('span', { class: 'mw-search-icon', 'aria-hidden': 'true' }), input
  ])
}

export function overviewNotes(overview) {
  const notes = Array.isArray(overview?.notes) ? overview.notes.filter(Boolean).map(String) : []
  if (!notes.length) return null
  const isProbeError = note => note.startsWith('EMQX 探测失败：')
  const errors = notes.filter(isProbeError)
  const coverage = notes.filter(note => !isProbeError(note))
  return el('div', { class: 'mw-view-notes' }, [
    ...errors.map(note => el('p', { class: 'request-status', 'data-state': 'error', role: 'status' }, note)),
    coverage.length ? helpDisclosure('采集范围', el('ul', {}, coverage.map(note => el('li', {}, note)))) : null
  ])
}

export function dialogButtons(dlg, { submitLabel = '确定', onSubmit, danger = false }) {
  const cancel = el('button', { type: 'button', class: 'btn', onclick: dlg.close }, '取消')
  const submit = el('button', { type: 'button', class: `btn ${danger ? 'danger' : 'primary'}`, onclick: onSubmit }, submitLabel)
  dlg.footer.firstElementChild.append(cancel, submit)
  return { cancel, submit }
}

export function emptyState(title, { hint, action, ...attrs } = {}) {
  return el('div', { class: 'pk-empty-state', role: action ? undefined : 'status', ...attrs }, [
    el('p', { class: 'pk-empty-title' }, title),
    hint ? el('p', { class: 'pk-empty-hint' }, hint) : null,
    action
  ])
}

/* —— chip / 健康徽标 —— */
export function chip(text, cls = '', title = '') {
  return `<span class="chip ${cls}"${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(text)}</span>`
}
export function healthChip(lag) {
  const n = Number(lag)
  if (!Number.isFinite(n)) return chip('未知', '')
  if (n <= 100) return chip('正常', 'ok')
  if (n <= 5000) return chip('轻微堆积', 'warn')
  return chip('堆积告警', 'bad')
}
export function lagBar(lag) {
  const n = Number(lag)
  if (!Number.isFinite(n)) return '<span style="color:var(--text-3)">—</span>'
  const pct = Math.min(100, Math.max(3, (Math.log10(n + 1) / 6) * 100))
  const cls = n <= 100 ? '' : n <= 5000 ? 'warn' : 'bad'
  return `<span class="lag-bar" title="堆积 ${fmt.num(n)}"><span class="track"><span class="fill ${cls}" style="width:${pct.toFixed(0)}%"></span></span>${fmt.compact(n)}</span>`
}

/* —— 通用表格渲染 ——
 * columns: [{ key, title, num?, width?, render?(row) }]
 * 返回 { root, update(rows), setSelected(key) }
 */
export function simpleGrid({ columns, rowKey, onRowClick, onRowCtx, onRowDblClick, emptyText = '暂无数据' }) {
  const tbody = el('tbody')
  const widths = columns.map(column => Math.max(72, (String(column.width).endsWith('%') ? (column.mono ? 240 : 160) : parseInt(column.width, 10)) || (column.mono ? 240 : 150)))
  if (onRowCtx) widths.push(44)
  const table = el('table', { class: 'grid', style: `min-width:${widths.reduce((sum, width) => sum + width, 0)}px` }, [
    el('colgroup', {}, widths.map(width => el('col', { style: `width:${width}px` }))),
    el('thead', {}, [el('tr', {}, [
      ...columns.map(c => el('th', {
        class: c.num ? 'num' : '', ...(c.width ? { style: `width:${c.width}` } : {})
      }, c.title)),
      ...(onRowCtx ? [el('th', { class: 'grid-actions-heading', 'aria-label': '行操作' })] : []),
    ])]),
    tbody
  ])
  const scroll = el('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': '数据列表，可左右滚动' }, [table])
  const placeholder = emptyState(emptyText)
  const wrap = el('div', { class: 'mw-grid-region' }, [scroll, placeholder])
  let current = []
  let selectedKey = null
  function update(rows, message = emptyText) {
    current = rows
    tbody.innerHTML = ''
    wrap.classList.toggle('is-empty', !rows.length)
    placeholder.hidden = Boolean(rows.length)
    if (!rows.length) {
      if (placeholder.firstElementChild.textContent !== message) placeholder.firstElementChild.textContent = message
      return
    }
    for (const row of rows) {
      const key = String(rowKey(row))
      const tr = el('tr', {
        class: row.__dim ? 'dim' : '',
        onclick: () => { setSelected(key); onRowClick?.(row) },
        ondblclick: () => onRowDblClick?.(row),
        oncontextmenu: (e) => { if (onRowCtx) { e.preventDefault(); setSelected(key); onRowCtx(e, row) } }
      })
      tr.tabIndex = onRowClick || onRowDblClick || onRowCtx ? 0 : -1
      tr.addEventListener('keydown', event => {
        if (event.target !== tr || event.isComposing) return
        if (event.key === 'Enter') { event.preventDefault(); setSelected(key); (onRowDblClick || onRowClick)?.(row) }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); (event.key === 'ArrowDown' ? tr.nextElementSibling : tr.previousElementSibling)?.focus() }
      })
      if (key === selectedKey) tr.classList.add('sel')
      for (const c of columns) {
        const value = c.render ? c.render(row) : row[c.key]
        tr.appendChild(el('td', { class: `${c.num ? 'num' : ''} ${c.mono ? 'name' : ''}` }))
        // 直接 innerHTML 赋值（render 输出已 escapeHtml 或受控片段）
        const td = tr.lastChild
        td.innerHTML = value === undefined || value === null || value === '' ? '<span style="color:var(--text-3)">—</span>' : c.render ? String(value) : escapeHtml(String(value))
        td.title = String(c.tooltip?.(row) ?? (c.key && row[c.key] != null ? row[c.key] : td.textContent))
      }
      if (onRowCtx) {
        const more = el('button', { type: 'button', class: 'pk-btn pk-btn-ghost pk-btn-sm', 'aria-label': '此行更多操作', 'aria-haspopup': 'menu', onclick: event => {
          event.stopPropagation()
          setSelected(key)
          const rect = more.getBoundingClientRect()
          onRowCtx({ clientX: rect.right, clientY: rect.bottom }, row)
        } }, '⋯')
        more.addEventListener('dblclick', event => event.stopPropagation())
        tr.append(el('td', { class: 'grid-actions' }, [el('span', { class: 'pk-row-actions' }, [more])]))
      }
      tr.dataset.key = key
      tbody.appendChild(tr)
    }
  }
  function setSelected(key) {
    selectedKey = key
    for (const tr of tbody.children) tr.classList.toggle('sel', tr.dataset.key === key)
  }
  function getSelectedRow() { return current.find(r => String(rowKey(r)) === selectedKey) ?? null }
  update([])
  return { root: wrap, update, setSelected, getSelectedRow }
}

/* —— 两段式危险确认（输入名称 / 二次确认弹窗）——
 * 返回 true=用户确认执行。风格走 @workbench createDialog（按钮右对齐、间距统一）。
 */
export async function confirmDanger({ title, message, requireText, confirmLabel = '确认执行' }) {
  return new Promise(resolve => {
    let confirmed = false
    const dlg = middlewareDialog({
      title,
      className: 'mw-danger-dialog',
      onClose: () => resolve(confirmed)
    })
    if (message) dlg.body.append(el('p', { class: 'mw-confirm-msg' }, message))
    const input = requireText ? el('input', { type: 'text', 'data-confirm-input': '', autocomplete: 'off' }) : null
    if (input) dlg.body.append(fieldRow(`输入 ${requireText} 以确认`, input))
    const { cancel, submit } = dialogButtons(dlg, {
      submitLabel: confirmLabel, danger: true,
      onSubmit: () => {
        if (input && input.value.trim() !== requireText) return
        confirmed = true
        dlg.close()
      }
    })
    if (input) {
      submit.disabled = true
      input.addEventListener('input', () => { submit.disabled = input.value.trim() !== requireText })
    }
    const initialFocus = input || cancel
    initialFocus.focus()
  })
}

/* —— 普通信息弹窗（详情/表单宿主）——
 * 返回 { close, body, footer }
 */
export function infoDialog({ title, width = 520 }) {
  const dlg = middlewareDialog({ title, className: 'mw-info-dialog' })
  if (width) dlg.root.style.maxWidth = `${width}px`
  return dlg
}

/* —— 右键菜单 ——
 * items: [{ label, icon?, danger?, disabled?, onClick }] 或 'hr'
 */
let closeCurrentMenu = null
export function closeContextMenu() { closeCurrentMenu?.() }
export function showContextMenu(x, y, items) {
  closeCurrentMenu?.()
  const previousFocus = document.activeElement
  const root = document.getElementById('ctx-root')
  root.innerHTML = ''
  const menu = el('div', { class: 'ctxmenu', role: 'menu', 'aria-label': '便捷操作' })
  for (const item of items) {
    if (item === 'hr') { menu.appendChild(el('hr')); continue }
    menu.appendChild(el('button', {
      class: `mi ${item.danger ? 'danger' : ''}`, role: 'menuitem',
      disabled: item.disabled ? '' : undefined,
      title: item.disabled ? item.reason ?? '不可用' : undefined,
      onclick: () => { hide(); if (!item.disabled) item.onClick?.() }
    }, `${item.icon ? item.icon + ' ' : ''}${item.label}`))
  }
  root.appendChild(menu)
  const rect = menu.getBoundingClientRect()
  menu.style.left = `${Math.min(x, window.innerWidth - rect.width - 8)}px`
  menu.style.top = `${Math.min(y, window.innerHeight - rect.height - 8)}px`
  const onKey = event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); hide(); return }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const buttons = [...menu.querySelectorAll('button:not(:disabled)')]
    let index = buttons.indexOf(document.activeElement)
    index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    event.preventDefault(); buttons[index]?.focus()
  }
  menu.addEventListener('keydown', onKey)
  function hide(e) {
    if (e && menu.contains(e.target)) return
    root.innerHTML = ''
    document.removeEventListener('mousedown', hide)
    window.removeEventListener('blur', hide)
    menu.removeEventListener('keydown', onKey)
    closeCurrentMenu = null
    if (!e && previousFocus?.isConnected) previousFocus.focus()
  }
  closeCurrentMenu = hide
  menu.querySelector('button:not(:disabled)')?.focus()
  setTimeout(() => { if (menu.isConnected) document.addEventListener('mousedown', hide) }, 0)
  window.addEventListener('blur', hide)
}

/* —— JSON 高亮（文本安全：先 escape 再着色）—— */
export function payloadHighlight(text) {
  const raw = String(text ?? '')
  const trimmed = raw.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const pretty = JSON.stringify(JSON.parse(trimmed), null, 2)
      return escapeHtml(pretty).replace(
        /("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
        m => {
          let cls = 'j-n'
          if (/^"/.test(m)) cls = /:$/.test(m) ? 'j-k' : 'j-s'
          else if (/true|false|null/.test(m)) cls = 'j-b'
          return `<span class="${cls}">${m}</span>`
        }
      )
    } catch { /* 非法 JSON 走纯文本 */ }
  }
  return escapeHtml(raw)
}

/* —— sparkline 迷你趋势 —— */
export function sparkline(values, { stroke = 'var(--accent)', width = 160, height = 28 } = {}) {
  const pts = (values ?? []).map(Number).filter(Number.isFinite)
  if (pts.length < 2) return ''
  const max = Math.max(...pts), min = Math.min(...pts)
  const span = max - min || 1
  const step = width / (pts.length - 1)
  const path = pts.map((v, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)},${(height - 3 - ((v - min) / span) * (height - 6)).toFixed(1)}`).join(' ')
  const last = pts[pts.length - 1]
  return `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none"><path d="${path}" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round"/><circle cx="${width - 1}" cy="${(height - 3 - ((last - min) / span) * (height - 6)).toFixed(1)}" r="2.2" fill="${stroke}"/></svg>`
}

/* —— 描述符列 → simpleGrid columns（schema 驱动页面的统一入口） ——
 * spec: MwListColumn[]（驱动 pageColumns 声明）；值先取 row 后取 row.extras。
 * 未知 format 按 text 处理，保证新 kind 无需前端改动即可出表。
 */
export function columnsFromSpec(spec) {
  return (spec ?? []).map(col => {
    const base = col.width ? { width: col.width } : {}
    switch (col.format) {
      case 'mono': return { key: col.key, title: col.title, mono: true, ...base, render: r => monoText(cellValue(r, col)) }
      case 'num': return { key: col.key, title: col.title, num: true, ...base, render: r => dash(r, fmt.num(cellValue(r, col))) }
      case 'compact': return { key: col.key, title: col.title, num: true, ...base, render: r => dash(r, fmt.compact(cellValue(r, col))) }
      case 'bytes': return { key: col.key, title: col.title, num: true, ...base, render: r => dash(r, fmt.bytes(cellValue(r, col))) }
      case 'ms': return { key: col.key, title: col.title, num: true, ...base, render: r => dash(r, fmt.ms(cellValue(r, col))) }
      case 'datetime': return { key: col.key, title: col.title, ...base, render: r => dash(r, fmt.datetime(cellValue(r, col))) }
      case 'chip': return { key: col.key, title: col.title, ...base, render: r => cellValue(r, col) == null || cellValue(r, col) === '' ? placeholder() : chip(String(cellValue(r, col)), col.chipClass ?? '') }
      case 'bool': return { key: col.key, title: col.title, ...base, render: r => booleanChip(cellValue(r, col)) }
      case 'lag': return { key: col.key, title: col.title, ...base, render: r => lagBar(cellValue(r, col)) }
      case 'health': return { key: col.key, title: col.title, ...base, render: r => healthChip(cellValue(r, col)) }
      case 'type': return { key: col.key, title: col.title, ...base, render: r => typeChipText(cellValue(r, col)) }
      default: return { key: col.key, title: col.title, ...base, render: r => col.route ? routeText(r, col) : dash(r, cellValue(r, col)) }
    }
  })
}

function cellValue(row, col) {
  const direct = col.from === 'extras' ? undefined : row[col.key]
  if (direct !== undefined && direct !== null && direct !== '') return direct
  return row.extras?.[col.key]
}

function placeholder() { return '<span style="color:var(--text-3)">—</span>' }
function dash(row, rendered) {
  const v = rendered === '—' || rendered == null ? '' : rendered
  return v === '' ? placeholder() : String(rendered)
}
function monoText(value) {
  if (value === undefined || value === null || value === '') return placeholder()
  return escapeHtml(String(value))
}
function booleanChip(v) {
  return v ? chip('是', 'ok') : chip('否', '')
}
function typeChipText(type) {
  if (!type) return placeholder()
  const t = String(type).toLowerCase()
  const cls = ['fifo', 'dlq'].includes(t) ? 'accent' : ['delay', 'retry'].includes(t) ? 'warn' : ['partitioned', 'stream', 'channel', 'x-delayed-message'].includes(t) ? 'accent' : ''
  return chip(String(type), cls)
}
function routeText(row, col) {
  const source = row.source ?? row.extras?.source ?? '—'
  const destination = row.destination ?? row.extras?.destination ?? '—'
  return `${escapeHtml(String(source))} <span style="color:var(--text-3)">→</span> ${escapeHtml(String(destination))}`
}

/* —— 描述符指标 → 卡片（overview/monitor 共用）——
 * spec 缺失时回落 LABELS+智能猜测（老路径），保证 EMQX $SYS 动态键仍可显示。
 */
export function fmtMetricValue(specEntry, value) {
  const unit = specEntry?.unit
  if (value === undefined || value === null || value === '') return placeholder()
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'string') return escapeHtml(value)
  const n = Number(value)
  if (!Number.isFinite(n)) return escapeHtml(String(value))
  if (unit === 'bytes') return fmt.bytes(n)
  if (unit === 'ms') return fmt.ms(n)
  if (unit === 'percent') return n < 0 ? placeholder() : `${Math.round(n)}%`
  if (unit === 'rate') return fmt.compact(n) + '/s'
  return fmt.compact(n)
}
