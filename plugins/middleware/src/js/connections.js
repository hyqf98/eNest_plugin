/**
 * connections.js — 新建/编辑连接抽屉 + 连接首页（home-grid 卡片视图）
 * - 抽屉：类型宫格按 kinds 注册表渲染；字段组 = 驱动 connectionFields 声明（schema 驱动）
 * - 密码只进 vault：vaultSlot=primary → mw:{connId}；vaultSlot=emqx → mw:{connId}:emqx
 * - 测试连接：临时 config + ephemeralSecret → api.testConnection
 * - 编辑不回显密码（placeholder「留空保持不变」）
 * - renderHome：store.connections 卡片 + overview 健康懒加载 + ⊕ 卡片
 */
import { envChip, chip, escapeHtml, fmt, el, helpDisclosure } from './components.js'
import { createDialog } from '@enest/plugin-kit/workbench'
import { kindList, descriptorOf, connectionFieldsOf, pathValue, presentationOf, driverCatalogIssue } from './kinds.js'
import api from './api.js'
import store from './store.js'
import { openConnTab, forgetSessionCaps } from './tabs.js'

const ENV_OPTIONS = [
  { value: 'dev', label: '开发 dev' },
  { value: 'test', label: '测试 test' },
  { value: 'staging', label: '预发 staging' },
  { value: 'prod', label: '生产 prod' }
]

let drawerState = null

const esc = escapeHtml

/** pattern 预检（与后端驱动校验同一语义，前端提前拦） */
const PATTERNS = {
  'https-url': v => /^https?:\/\//.test(v) || '需以 http:// 或 https:// 开头',
  'mqtt-url': v => /^(mqtts?|wss?):\/\//.test(v) || '需以 mqtt:// mqtts:// ws:// wss:// 开头',
  'host-ports': v => /^[^,\s]+:\d+(,[^,\s]+:\d+)*$/.test(v.replace(/\s/g, '')) || '格式：host:port，多个用逗号分隔'
}

/** 连接对象里按 path 取值（path=a.b → conn.a.b；缺省平铺顶层） */
function getByPath(obj, field) {
  if (!field.path) return obj[field.key]
  let cur = obj
  for (const seg of field.path.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined
    cur = cur[seg]
  }
  return cur
}

/** 按 path 写值（组装嵌套对象） */
function setByPath(obj, field, value) {
  const segs = (field.path ?? field.key).split('.')
  if (segs.some(segment => !/^[a-zA-Z][\w-]{0,63}$/.test(segment) || ['constructor', 'prototype'].includes(segment))) return
  let cur = obj
  for (let i = 0; i < segs.length - 1; i++) {
    if (!cur[segs[i]] || typeof cur[segs[i]] !== 'object') cur[segs[i]] = {}
    cur = cur[segs[i]]
  }
  cur[segs[segs.length - 1]] = value
}

/** 表单字段可见性：visibleWhen { field, equals, not } */
function fieldVisible(root, field) {
  const cond = field.visibleWhen
  if (!cond) return true
  const control = root.querySelector(`[data-fk="${CSS.escape(cond.field)}"]`)
  if (!control) return false
  const actual = control.getAttribute('role') === 'switch' ? control.getAttribute('aria-checked') === 'true'
    : control.type === 'number' ? control.valueAsNumber : control.value
  const matches = cond.equals === undefined ? Boolean(actual) : actual === cond.equals
  return cond.not ? !matches : matches
}

/* ———————————————— 抽屉 ———————————————— */

export function openConnectionDrawer(existing = null) {
  if (drawerState?.open) return
  const kinds = kindList()
  if (!kinds.length || existing && !descriptorOf(existing.kind)) {
    void api.toast(driverCatalogIssue()?.title ?? '请先安装并启用所需驱动', 'warn')
    return
  }
  const editing = !!existing
  const c = existing
    ? structuredClone(existing)
    : { id: store.uid('mwc'), kind: kinds[0].kind, name: '', env: 'dev', readOnly: false, note: '' }

  const fields = connectionFieldsOf(c.kind)

  const title = editing ? '编辑连接' : '新建连接'
  const content = `
    <div class="form-row">
      <span class="form-label" id="mw-connection-driver">连接类型</span>
      <div class="type-seg" data-el="typeSeg" role="group" aria-labelledby="mw-connection-driver">
        ${kinds.map(driver => `<button type="button" data-kind="${esc(driver.kind)}" aria-pressed="${c.kind === driver.kind}" title="${esc(driver.label)}${driver.defaultPort ? ` · ${esc(driver.defaultPort)}` : ''}"><span>${esc(driver.label)}</span></button>`).join('')}
      </div>
    </div>
    <div class="form-cols connection-identity">
      <div class="form-row"><label for="mw-connection-name">连接名称 <span class="req" aria-hidden="true">*</span></label>
        <input type="text" id="mw-connection-name" data-fk="name" value="${esc(c.name)}" placeholder="如 生产消息集群" aria-required="true" autofocus />
      </div>
      <div class="form-row"><label for="mw-connection-env">环境</label>
        <select id="mw-connection-env" data-fk="env" aria-label="环境">${ENV_OPTIONS.map(option => `<option value="${option.value}" ${c.env === option.value ? 'selected' : ''}>${option.label}</option>`).join('')}</select>
      </div>
    </div>
    <div data-el="kindFields">${renderFieldsHtml(fields, c, editing)}</div>
    <div class="switch-row"><button type="button" class="switch ${c.readOnly ? 'on' : ''}" id="mw-connection-readonly" data-fk="readOnly" role="switch" aria-checked="${!!c.readOnly}"></button>
      <label class="sl" for="mw-connection-readonly">只读连接</label>
    </div>
    <details class="connection-optional"${c.note ? ' open' : ''}>
      <summary>备注（可选）</summary>
      <div class="form-row"><textarea id="mw-connection-note" data-fk="note" rows="2" aria-label="连接备注">${esc(c.note ?? '')}</textarea></div>
    </details>`
  const { dialog: root, close } = createDialog({ title, content, className: 'drawer', onClose: () => {
    if (drawerState === root) drawerState = null
  } })
  drawerState = root
  const helpList = el('ul')
  const fieldHelp = helpDisclosure('连接参数说明', helpList)
  const fieldHost = root.querySelector('[data-el=kindFields]')
  fieldHost.after(fieldHelp)
  const footer = document.createElement('footer')
  footer.className = 'mw-dialog-footer connection-actions'
  footer.innerHTML = `<div class="connection-status" role="status" data-el="testTip" hidden></div>
    <div class="mw-dialog-actions">
      <button type="button" class="btn" data-act="test">测试连接</button>
      <button type="button" class="btn" data-act="cancel">取消</button>
      <button type="button" class="btn primary" data-act="save">保存并连接</button>
    </div>`
  root.append(footer)
  let backdropPointer = false
  const onBackdrop = ({ target, clientX, clientY }) => {
    const { left, top, right, bottom } = root.getBoundingClientRect()
    return target === root && (clientX < left || clientX >= right || clientY < top || clientY >= bottom)
  }
  root.addEventListener('pointerdown', event => { backdropPointer = onBackdrop(event) })
  root.addEventListener('click', event => {
    if (backdropPointer && onBackdrop(event)) close()
    backdropPointer = false
  })

  const setTip = (text, type = '') => {
    const el = root.querySelector('[data-el=testTip]')
    el.textContent = text || ''
    el.dataset.state = type
    el.hidden = !text
  }

  root.querySelector('[data-act=cancel]').addEventListener('click', close)

  // 类型宫格：切换后整组重渲染（各类型已填值暂不跨类型保留，与旧版一致）
  root.querySelector('[data-el=typeSeg]').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-kind]')
    if (!btn || btn.dataset.kind === c.kind) return
    c.kind = btn.dataset.kind
    root.querySelectorAll('[data-el=typeSeg] button').forEach(button => button.setAttribute('aria-pressed', String(button === btn)))
    fieldHost.innerHTML = renderFieldsHtml(connectionFieldsOf(c.kind), c, editing)
    fieldHelp.open = false
    bindFieldEvents()
  })

  function bindFieldEvents() {
    // switch 通用切换 + 条件显隐联动
    root.querySelectorAll('[data-el=kindFields] .switch').forEach((sw) => {
      sw.addEventListener('click', () => {
        sw.classList.toggle('on')
        sw.setAttribute('aria-checked', sw.classList.contains('on'))
        applyVisibility()
      })
    })
    applyVisibility()
  }

  const updateDependentFields = event => {
    const key = event.target.dataset?.fk
    if (key && connectionFieldsOf(c.kind).some(field => field.visibleWhen?.field === key)) applyVisibility()
  }
  root.addEventListener('input', updateDependentFields)
  root.addEventListener('change', updateDependentFields)

  function applyVisibility() {
    const notes = []
    for (const field of connectionFieldsOf(c.kind)) {
      const el = root.querySelector(`[data-el=kindFields] [data-fk="${CSS.escape(field.key)}"]`)
      if (!el) continue
      const target = el.closest('.form-row, .switch-row') || el
      target.hidden = !fieldVisible(root, field)
      if (!target.hidden && field.tip) notes.push(`${field.label}：${field.tip}`)
    }
    fieldHelp.hidden = !notes.length
    helpList.replaceChildren(...notes.map(note => el('li', {}, note)))
  }

  bindFieldEvents()

  /** 从表单读取连接对象（不含明文密码；密码单独处理） */
  function readForm() {
    const kind = c.kind
    const val = (key) => (root.querySelector(`[data-fk="${CSS.escape(key)}"]`)?.value ?? '').trim()
    const conn = {
      id: c.id,
      kind,
      name: val('name'),
      env: root.querySelector('[data-fk=env]')?.value || 'dev',
      readOnly: root.querySelector('[data-fk=readOnly]')?.classList.contains('on') ?? false,
      note: val('note'),
      secretRef: c.secretRef
    }
    for (const field of connectionFieldsOf(kind)) {
      if (!fieldVisible(root, field)) continue
      if (field.type === 'password') continue // 凭据单独走 vault
      const el = root.querySelector(`[data-el=kindFields] [data-fk="${CSS.escape(field.key)}"]`)
      if (!el) continue
      if (field.type === 'switch') {
        setByPath(conn, field, el.classList.contains('on'))
      } else if (field.type === 'number') {
        const raw = el.value.trim()
        if (raw !== '') setByPath(conn, field, Number(raw))
      } else {
        const value = el.value.trim()
        if (value !== '') setByPath(conn, field, value)
      }
    }
    for (const field of connectionFieldsOf(kind)) {
      if (field.type === 'password' && field.secretRefPath) {
        const ref = pathValue(c, field.secretRefPath)
        if (typeof ref === 'string') setByPath(conn, { path: field.secretRefPath }, ref)
      }
    }
    return conn
  }

  function validate(conn) {
    if (!conn.name) throw new Error('请填写连接名称')
    for (const field of connectionFieldsOf(conn.kind)) {
      if (!fieldVisible(root, field) || field.type === 'password') continue
      const value = getByPath(conn, field)
      if (field.required && (value === undefined || value === null || value === '')) {
        throw new Error(`请填写${field.label}`)
      }
      if (value !== undefined && value !== '' && field.pattern) {
        const result = PATTERNS[field.pattern]?.(String(value)) ?? true
        if (result !== true) throw new Error(`${field.label}${result}`)
      }
    }
  }

  /** 密码 → vault；返回待保存的 conn（secretRef 已回填） */
  async function persistSecrets(conn) {
    for (const field of connectionFieldsOf(conn.kind)) {
      if (field.type !== 'password' || !fieldVisible(root, field)) continue
      const el = root.querySelector(`[data-el=kindFields] [data-fk="${CSS.escape(field.key)}"]`)
      const value = el?.value ?? ''
      if (!value) continue
      const slot = field.vaultSlot ?? 'primary'
      if (!/^[\w-]{1,64}$/.test(slot)) throw new Error('驱动凭据槽无效')
      const vaultKey = slot === 'primary' ? `mw:${conn.id}` : `mw:${conn.id}:${slot}`
      const ref = await api.vault.set(vaultKey, value)
      setByPath(conn, { path: field.secretRefPath ?? 'secretRef' }, ref)
    }
    return conn
  }

  /** 表单明文密码 → ephemeralSecret（仅测试连接用） */
  function applyTemporaryCredentials(config) {
    for (const field of connectionFieldsOf(c.kind)) {
      if (field.type !== 'password' || !fieldVisible(root, field)) continue
      const el = root.querySelector(`[data-el=kindFields] [data-fk="${CSS.escape(field.key)}"]`)
      const value = el?.value ?? ''
      if (value) setByPath(config, { path: field.ephemeralSecretPath ?? 'ephemeralSecret' }, value)
    }
    return config
  }

  root.querySelector('[data-act=test]').addEventListener('click', async (e) => {
    const btn = e.currentTarget
    btn.disabled = true
    const old = btn.textContent
    btn.textContent = '测试中…'
    setTip('正在测试连接…')
    try {
      const conn = readForm()
      validate(conn)
      const res = await api.testConnection(applyTemporaryCredentials(api.toMwConfig(conn)))
      const detail = [res?.message, res?.latencyMs ? `${res.latencyMs}ms` : null].filter(Boolean).join(' · ')
      if (res?.ok === true) {
        setTip(`✅ 连接成功${detail ? ' · ' + detail : ''}`, 'ok')
      } else {
        setTip(`❌ 连接失败：${res?.message || '未知原因'}`, 'err')
      }
    } catch (err) {
      setTip(`❌ ${err?.message || err}`, 'err')
    } finally {
      btn.disabled = false
      btn.textContent = old
    }
  })

  root.querySelector('[data-act=save]').addEventListener('click', async (e) => {
    const btn = e.currentTarget
    btn.disabled = true
    try {
      const conn = readForm()
      validate(conn)
      await persistSecrets(conn)
      forgetSessionCaps(conn.id)
      store.upsertConnection(conn)
      store.flush().catch(() => {})
      invalidateHomeCache(conn.id) // 配置可能已变，首页卡片需重探
      close()
      await openConnTab(conn.id)
      void api.toast(`连接「${conn.name}」已保存`, 'success')
    } catch (err) {
      setTip(`❌ ${err?.message || err}`, 'err')
      btn.disabled = false
    }
  })
}

/** 按 connectionFields 声明渲染字段组 HTML */
function renderFieldsHtml(fields, c, editing) {
  const chunks = []
  let i = 0
  while (i < fields.length) {
    const field = fields[i]
    const next = fields[i + 1]
    const html = renderFieldHtml(field, c, editing)
    if (field.half && next?.half) {
      const nextHtml = renderFieldHtml(next, c, editing)
      chunks.push(`<div class="form-cols">${html}${nextHtml}</div>`)
      i += 2
    } else {
      chunks.push(html)
      i += 1
    }
  }
  return chunks.join('')
}

function renderFieldHtml(field, c, editing) {
  const current = getByPath(c, field)
  const id = `mw-driver-field-${esc(field.key)}`
  const label = `<label for="${id}">${esc(field.label)}${field.required ? ' <span class="req" aria-hidden="true">*</span>' : ''}</label>`
  const attrs = `id="${id}" data-fk="${esc(field.key)}"${field.required ? ' aria-required="true"' : ''}`
  if (field.type === 'switch') {
    const on = current !== undefined ? !!current : !!field.default
    return `<div class="switch-row"><button type="button" class="switch ${on ? 'on' : ''}" ${attrs} role="switch" aria-checked="${on}"></button>
      <div class="sl">${label}</div></div>`
  }
  if (field.type === 'select') {
    const value = current !== undefined && current !== null ? String(current) : String(field.default ?? '')
    return `<div class="form-row">${label}
      <select ${attrs} aria-label="${esc(field.label)}">${(field.options ?? []).map((o) => `<option value="${esc(o.value)}" ${value === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
      </div>`
  }
  if (field.type === 'password') {
    const hasRef = Boolean(pathValue(c, field.secretRefPath ?? 'secretRef'))
    return `<div class="form-row">${label}
      <input type="password" ${attrs} placeholder="${editing && hasRef ? '留空保持不变' : ''}" autocomplete="new-password" />
      </div>`
  }
  if (field.type === 'number') {
    return `<div class="form-row">${label}
      <input type="number" ${attrs} value="${current !== undefined && current !== null ? esc(String(current)) : (field.default !== undefined ? esc(String(field.default)) : '')}" ${field.min !== undefined ? `min="${field.min}"` : ''} />
      </div>`
  }
  return `<div class="form-row">${label}
    <input type="text" ${attrs} value="${current !== undefined && current !== null ? esc(String(current)) : ''}" placeholder="${esc(field.placeholder ?? '')}" autocomplete="off" />
    </div>`
}

/* ———————————————— 连接首页 ———————————————— */

/** 卡片 3 格指标：metricsSpec 前 3 个 count 类指标 */
function renderCardMetrics(card, conn, overview) {
  const metricsEl = card.querySelector('[data-el=metrics]')
  const metrics = overview?.metrics || {}
  const spec = (descriptorOf(conn.kind)?.metricsSpec ?? []).filter(s => s.unit === 'count').slice(0, 3)
  const fallback = spec.length ? spec : [{ key: '', label: '指标' }, { key: '', label: '指标' }, { key: '', label: '指标' }]
  metricsEl.innerHTML = ''
  for (const d of fallback) {
    const m = document.createElement('span')
    m.className = 'm'
    const raw = metrics[d.key]
    const isLag = /lag|堆积|unack/i.test(`${d.key}${d.label}`)
    const warn = isLag && Number(raw) > 5000
    const text = raw === undefined || raw === null || raw === '' ? '—' : fmt.compact(raw)
    m.innerHTML = `<span class="k">${esc(d.label)}</span><span class="v ${warn ? 'warn' : ''}">${esc(text)}</span>`
    metricsEl.appendChild(m)
  }
}

function authLabel(conn) {
  const { integrationBadge, authLabel: label } = presentationOf(conn.kind)
  if (integrationBadge && pathValue(conn, integrationBadge.field)) return integrationBadge.label
  return conn.secretRef || conn.username ? label ?? '已配置凭据' : '未配置凭据'
}

const homeOverviewCache = new Map() // connId -> { ts, overview, error }

function cardShell(conn) {
  const card = document.createElement('button')
  card.type = 'button'
  card.className = 'conn-card'
  card.dataset.conn = conn.id
  card.innerHTML = `
    <span class="row1"><span class="cname">${esc(conn.name || conn.id)}</span>${envChip(conn.env)}<span data-el="health">${chip('检测中…', '')}</span></span>
    <span class="metrics" data-el="metrics"></span>
    <span class="foot"><span data-el="footLeft">—</span><span class="grow"></span><span data-el="footRight">${esc(authLabel(conn))}</span></span>
  `
  card.addEventListener('click', () => void openConnTab(conn.id))
  card.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    import('./tree.js').then(({ showConnectionMenu }) => showConnectionMenu(conn, e.clientX, e.clientY))
  })
  return card
}

/** 首页卡片渲染 + overview 健康懒加载（顺序拉取，卡片就绪即更新）。root = .page 容器 */
export function renderHome(root, ctx) {
  const home = document.createElement('div')
  home.className = 'home'
  home.innerHTML = `
    <h1>连接</h1>
    <div class="home-grid" data-el="grid"></div>
  `
  const grid = home.querySelector('[data-el=grid]')
  root.innerHTML = ''
  root.appendChild(home)

  const cards = new Map()
  const connections = store.connections.filter(conn => descriptorOf(conn.kind))
  for (const conn of connections) {
    const card = cardShell(conn)
    cards.set(conn.id, card)
    grid.appendChild(card)
  }
  const plus = document.createElement('button')
  plus.type = 'button'
  plus.className = 'conn-card new'
  plus.innerHTML = '<span class="plus-big">＋</span>新建连接'
  plus.addEventListener('click', () => openConnectionDrawer())
  if (kindList().length) grid.appendChild(plus)

  // 懒加载 overview（仅 5 分钟内缓存有效；页面被替换后停止更新）
  void (async () => {
    for (const conn of connections) {
      if (!home.isConnected) return
      const card = cards.get(conn.id)
      if (!card || !card.isConnected) continue
      await fillCard(card, conn)
    }
  })()
}

async function fillCard(card, conn) {
  const healthEl = card.querySelector('[data-el=health]')
  const footLeft = card.querySelector('[data-el=footLeft]')

  const cached = homeOverviewCache.get(conn.id)
  if (cached && Date.now() - cached.ts < 5 * 60 * 1000) {
    applyOverview(card, conn, cached)
    return
  }

  // 先画骨架指标（overview 到达后 applyOverview 重画）
  renderCardMetrics(card, conn, null)
  try {
    // 首页懒连接：先确保会话打开（已开则宿主复用/重开）
    await api.openConnection(conn)
    const overview = await api.mw('overview', { sessionKey: api.sessionKeyOf(conn.id) })
    const entry = { ts: Date.now(), overview, error: null }
    homeOverviewCache.set(conn.id, entry)
    if (card.isConnected) applyOverview(card, conn, entry)
  } catch (e) {
    homeOverviewCache.set(conn.id, { ts: Date.now(), overview: null, error: e?.message || String(e) })
    if (!card.isConnected) return
    healthEl.innerHTML = chip('不可达', 'bad')
    footLeft.textContent = e?.message ? String(e.message).slice(0, 60) : '连接失败'
  }
}

function applyOverview(card, conn, entry) {
  const healthEl = card.querySelector('[data-el=health]')
  const footLeft = card.querySelector('[data-el=footLeft]')
  if (entry.error) {
    healthEl.innerHTML = chip('不可达', 'bad')
    return
  }
  const overview = entry.overview || {}
  const brokers = Array.isArray(overview.brokers) ? overview.brokers : []
  const dead = brokers.filter((b) => b && b.alive === false).length
  const notes = Array.isArray(overview.notes) ? overview.notes : []
  if (dead > 0) healthEl.innerHTML = chip(`${dead} 节点离线`, 'bad')
  else if (notes.length) healthEl.innerHTML = chip(`${notes.length} 条提示`, 'warn')
  else healthEl.innerHTML = chip('健康', 'ok')

  renderCardMetrics(card, conn, overview)

  const metrics = overview.metrics || {}
  const cluster = overview.clusterName ? ` · ${String(overview.clusterName).slice(0, 14)}` : ''
  footLeft.textContent = [descriptorOf(conn.kind)?.label, metrics.version, brokers.length ? `${brokers.length} 节点${cluster}` : '', conn.readOnly ? '只读' : ''].filter(Boolean).join(' · ')
}

/** 连接配置变化后清首页缓存 */
export function invalidateHomeCache(connId) {
  if (connId === undefined) homeOverviewCache.clear()
  else homeOverviewCache.delete(connId)
}
