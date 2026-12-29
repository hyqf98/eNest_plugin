/** 隔离设置页只消费 enestSettings 发布的字段。书签、草稿和焦点都限于本次会话。 */
import { h, setStyle } from '../lib/dom.js'
import { icon } from '../lib/icons.js'
import { SKETCH_PALETTES } from '../lib/palettes.js'

const root = document.getElementById('settings-root')
const startup = document.getElementById('startup')
const bookmarks = document.getElementById('bookmarks')
const sheet = document.getElementById('sheet')
const fields = document.getElementById('fields')
const status = document.getElementById('status')
const narrow = matchMedia('(max-width: 740px)')
const drafts = new Map()
const confirmed = new Map()
let bridge = window.enestSettings
let snapshot
let activeGroup
let saving = false

function label(zh, en) {
  return snapshot.locale === 'en-US' ? en : zh
}

function feedback(message = '', kind = '') {
  status.textContent = message
  status.dataset.kind = kind
  status.classList.toggle('pk-loading-state', kind === 'saving')
  status.classList.toggle('is-compact', kind === 'saving')
}

/** 原生确认期间宿主只受理一笔操作。按宿主回执恢复失败字段，成功值等下一帧快照核准。 */
async function commit(field, value) {
  if (saving || field.disabled) return
  if (value === field.value) {
    drafts.delete(field.id)
    renderFields()
    return
  }
  saving = true
  fields.setAttribute('aria-busy', 'true')
  feedback(label('正在保存…', 'Saving…'), 'saving')
  const before = snapshot.revision
  try {
    const result = await bridge.action({ type: 'set', fieldId: field.id, value })
    if (!result.ok) {
      if (result.error?.startsWith('cancelled')) {
        feedback(label('已取消修改', 'Change cancelled'))
        return
      }
      throw new Error(result.error)
    }
    if (before === snapshot.revision) confirmed.set(field.id, value)
    feedback(label(`已保存「${field.label}」`, `Saved: ${field.label}`), 'ok')
  } catch {
    feedback(label(`「${field.label}」保存失败，请重试`, `Could not save ${field.label}. Try again.`), 'error')
  } finally {
    saving = false
    fields.removeAttribute('aria-busy')
    drafts.delete(field.id)
    renderFields()
  }
}

async function openNative(section) {
  try {
    const result = await bridge.action({ type: 'native', section: section.id })
    if (!result.ok) throw new Error(result.error)
  } catch {
    feedback(label('打开失败，请再次点击入口', 'Could not open settings. Try again.'), 'error')
  }
}

function inputProps(field) {
  return {
    id: `input-${field.id}`, disabled: field.disabled, 'aria-label': field.label,
    'aria-describedby': field.help || field.description ? `help-${field.id}` : null,
  }
}

/** 取色器可能停留较久，方向键也不授予写入资格。只在新点击或回车时提交草稿。 */
function editable(field, input, paint) {
  const value = () => field.type === 'color' ? input.value : input.valueAsNumber
  const apply = () => {
    if (!input.reportValidity()) return
    void commit(field, value())
  }
  const cancel = () => {
    drafts.delete(field.id)
    renderFields()
  }
  const actions = h('div', { class: 'edit-actions' },
    h('button', { type: 'button', onClick: cancel }, label('取消', 'Cancel')),
    h('button', { type: 'button', class: 'apply', onClick: apply }, label('应用', 'Apply')))
  actions.hidden = !drafts.has(field.id)
  let pointer = false
  input.addEventListener('pointerdown', () => { pointer = input.type === 'range' })
  input.addEventListener('pointercancel', () => { pointer = false })
  input.addEventListener('keydown', event => {
    pointer = false
    if (actions.hidden) return
    if (event.key === 'Escape') cancel()
    if (event.key === 'Enter') {
      event.preventDefault()
      apply()
    }
  })
  input.addEventListener('input', () => {
    paint()
    if (pointer) return
    if (value() === field.value) drafts.delete(field.id)
    else drafts.set(field.id, { original: field.value, value: value() })
    actions.hidden = !drafts.has(field.id)
  })
  input.addEventListener('change', () => {
    if (pointer) apply()
    pointer = false
  })
  paint()
  return actions
}

/** 浏览器取色器使用六位色值，兼容旧设置中的短色值、命名色和带透明度的颜色。 */
function colorHex(color) {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color
  const context = h('canvas', { width: 1, height: 1 }).getContext('2d')
  context.fillStyle = color
  if (context.fillStyle.startsWith('#')) return context.fillStyle
  context.fillRect(0, 0, 1, 1)
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data
  return '#' + [r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join('')
}

function colorControl(field) {
  const input = h('input', { ...inputProps(field), type: 'color' })
  input.value = colorHex(drafts.get(field.id)?.value ?? field.value)
  const code = h('code')
  const actions = editable(field, input, () => { code.textContent = input.value })
  return h('div', { class: 'color-control' }, h('label', {}, input, code), actions)
}

function numberControl(field) {
  const bounded = Number.isFinite(field.min) && Number.isFinite(field.max)
  const input = h('input', {
    ...inputProps(field), type: bounded ? 'range' : 'number', required: !bounded,
    min: field.min, max: field.max, step: field.step ?? 'any',
    value: drafts.get(field.id)?.value ?? field.value,
  })
  const out = bounded ? h('output', { for: input.id }) : null
  const actions = editable(field, input, () => {
    if (!out) return
    const ratio = (input.valueAsNumber - field.min) / (field.max - field.min || 1)
    setStyle(input, '--range-fill', `${ratio * 100}%`)
    out.textContent = activeGroup === 'appearance:hand' ? Math.round(input.valueAsNumber * 100) + '%' : input.value
  })
  return h('div', { class: 'slider-control' }, input, out, actions)
}

function switchControl(field) {
  const input = h('input', { ...inputProps(field), type: 'checkbox', role: 'switch', checked: field.value === true })
  input.addEventListener('change', () => { void commit(field, input.checked) })
  return h('label', { class: 'switch-control' }, input, h('i', { 'aria-hidden': 'true' }),
    input.checked ? label('开启', 'On') : label('关闭', 'Off'))
}

function selectControl(field) {
  const cards = field.presentation === 'cards'
  const choices = (field.options ?? []).map((option, index) => {
    const active = field.value === option.value
    const palette = cards && SKETCH_PALETTES.find(item => item.id === option.value)
    return h('button', {
      id: `input-${field.id}-${index}`, type: 'button', disabled: field.disabled,
      'aria-pressed': String(active), title: cards ? null : option.description,
      onClick: () => { if (!active) void commit(field, option.value) },
    },
    palette && h('span', { class: 'sample', style: { '--paint': palette.css }, 'aria-hidden': 'true' },
      h('i'), active && icon('check', 20)),
    h('span', {}, option.label), cards && option.description && h('small', {}, option.description))
  })
  return h('div', { ...inputProps(field), role: 'group', class: cards ? 'samples' : 'segmented' }, choices)
}

function fieldRow(descriptor) {
  const field = confirmed.has(descriptor.id) ? { ...descriptor, value: confirmed.get(descriptor.id) } : descriptor
  const help = field.help || field.description
  const control = { color: colorControl, select: selectControl, number: numberControl, switch: switchControl }[field.type]
  return h('div', {
    class: 'field', dataset: { type: field.type, fieldId: field.id, presentation: field.presentation },
    'aria-disabled': field.disabled ? 'true' : null,
  }, h('div', { class: 'caption' }, h('strong', {}, field.label),
    help && h('p', { id: `help-${field.id}` }, help)),
  control ? control(field) : h('span', {}, label('请在 eNest 设置中调整', 'Open in eNest settings')))
}

function groupTitle(group) {
  return group.id === 'general' ? label('窗口与语言', 'Window & language') : group.title
}

/** 快照可能在回执前后到达。保留焦点、当前滚动位置，以及原值未变化的编辑草稿。 */
function renderFields() {
  const group = snapshot.groups.find(item => item.id === activeGroup)
  if (!group) return
  const focused = document.activeElement
  const focusId = focused.id || focused.closest('.field')?.querySelector('input')?.id
  const scroll = sheet.scrollTop
  const rows = []
  let colors = null
  for (const field of group.fields) {
    if (field.type === 'color') {
      if (!colors) {
        colors = h('div', { class: 'colors' })
        rows.push(colors)
      }
      colors.append(fieldRow(field))
    } else {
      colors = null
      rows.push(fieldRow(field))
    }
  }
  const title = document.getElementById('group-title')
  title.textContent = groupTitle(group)
  title.title = title.textContent
  if (activeGroup === 'appearance:hand') {
    rows.unshift(h('div', { class: 'handwriting' },
      h('p', {}, label('山海可期，落笔成画。', 'A sketch by the sea.')),
      h('span', {}, 'Sketchbook  ·  Aa Bb Cc  ·  0123456789')))
  }
  if (group.fields.some(field => field.confirmation)) {
    rows.unshift(h('p', { class: 'notice' }, label('修改插件设置时，eNest 会请你确认。', 'eNest will ask you to confirm changes to plugin settings.')))
  }
  fields.replaceChildren(...rows)
  sheet.scrollTop = scroll
  if (focusId && !focused.isConnected) document.getElementById(focusId)?.focus({ preventScroll: true })
}

function selectGroup(button) {
  for (const tab of bookmarks.children) {
    const active = tab === button
    tab.tabIndex = active ? 0 : -1
    tab.setAttribute('aria-selected', String(active))
  }
  fields.setAttribute('aria-labelledby', button.id)
  button.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  if (activeGroup !== button.dataset.group) {
    activeGroup = button.dataset.group
    sheet.scrollTop = 0
    feedback()
  }
  renderFields()
  renderNative()
}

function orientTabs() {
  bookmarks.setAttribute('aria-orientation', narrow.matches ? 'horizontal' : 'vertical')
  bookmarks.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
narrow.addEventListener('change', orientTabs)
bookmarks.addEventListener('keydown', event => {
  const previous = narrow.matches ? 'ArrowLeft' : 'ArrowUp'
  const next = narrow.matches ? 'ArrowRight' : 'ArrowDown'
  const current = event.target
  const target = {
    Home: bookmarks.firstElementChild, End: bookmarks.lastElementChild,
    [previous]: current.previousElementSibling ?? bookmarks.lastElementChild,
    [next]: current.nextElementSibling ?? bookmarks.firstElementChild,
  }[event.key]
  if (!target) return
  event.preventDefault()
  target.focus({ preventScroll: true })
  selectGroup(target)
})

function renderGroups() {
  const hadFocus = bookmarks.contains(document.activeElement)
  const theme = snapshot.groups.filter(group => group.id.startsWith('appearance:'))
  const other = snapshot.groups.filter(group => !group.id.startsWith('appearance:'))
  const groups = [...theme, ...other]
  const buttons = groups.map((group, index) => h('button', {
    id: `tab-${index}`, type: 'button', role: 'tab', 'aria-controls': 'fields',
    title: groupTitle(group), dataset: { group: group.id }, onClick: event => selectGroup(event.currentTarget),
  }, h('span', {}, groupTitle(group))))
  bookmarks.replaceChildren(...buttons)
  bookmarks.setAttribute('aria-label', label('设置分组', 'Settings groups'))
  const active = buttons.find(button => button.dataset.group === activeGroup) ?? buttons[0]
  if (!active) return
  selectGroup(active)
  if (hadFocus) active.focus({ preventScroll: true })
  orientTabs()
}

/** 宿主导航已提供系统分区，当前页只放相关入口，完整列表收在窗口与语言下。 */
function renderNative() {
  const native = document.getElementById('native')
  const plugins = document.getElementById('plugins')
  const hand = activeGroup === 'appearance:hand'
  const sections = (snapshot.nativeSections ?? []).filter(section =>
    activeGroup === 'general' || (hand && section.id === 'theme'))
  native.hidden = !sections.length
  if (native.hidden) return
  const system = sections.filter(section => !section.id.startsWith('p:'))
  const installed = sections.filter(section => section.id.startsWith('p:'))
  const link = section => h('button', {
    type: 'button', id: `native-${section.id}`, onClick: () => openNative(section),
  }, hand ? label('前往「主题」选择或导入手写字体', 'Choose or import handwriting fonts in Theme') : section.title, icon('arrowLeft', 17))
  const focused = document.activeElement
  document.getElementById('native-title').textContent = label('在 eNest 中打开', 'Open in eNest')
  document.getElementById('native-links').replaceChildren(...system.map(link))
  plugins.hidden = !installed.length
  plugins.querySelector('summary').textContent = label('插件设置', 'Plugin settings')
  plugins.querySelector('.links').replaceChildren(...installed.map(link))
  if (!focused.isConnected) document.getElementById(focused.id)?.focus({ preventScroll: true })
}

function applyAppearance() {
  const html = document.documentElement
  const { mode, fonts = {}, components = {}, tokens = {}, animation } = snapshot.appearance
  html.lang = snapshot.locale
  html.toggleAttribute('data-embedded', Boolean(window.enestSettings))
  html.dataset.theme = mode
  html.dataset.anim = animation
  for (const key of ['bg', 'surface', 'surface-2', 'surface-3', 'text', 'text-2', 'text-3', 'accent', 'ok', 'danger', 'border', 'border-strong']) {
    setStyle(html, `--${key}`, tokens[`--${key}`])
  }
  // 宿主把两种自选手写字体合成到 body，表单仍使用清晰的正文字体。
  const handwriting = fonts.latin || fonts.cjk
  setStyle(html, '--font', handwriting ? null : fonts.body)
  setStyle(html, '--font-heading', handwriting ? fonts.body : fonts.heading)
  setStyle(html, '--font-mono', fonts.mono)
  setStyle(html, '--scale', fonts.scale)
  for (const key of ['controlRadius', 'cardRadius', 'panelRadius', 'borderWidth']) {
    setStyle(html, `--${key}`, Number.isFinite(components[key]) ? `${components[key]}px` : null)
  }
  const desktop = snapshot.groups.flatMap(group => group.fields).find(field =>
    field.presentation === 'cards' && SKETCH_PALETTES.some(item => item.id === field.value))
  const palette = SKETCH_PALETTES.find(item => item.id === desktop?.value)
  setStyle(html, '--paint', palette?.css)
}

function accept(next) {
  if (next?.version !== 1 || next.revision <= snapshot?.revision) return
  snapshot = next
  confirmed.clear()
  const current = new Map(next.groups.flatMap(group => group.fields.map(field => [field.id, field])))
  for (const [id, draft] of drafts) {
    const field = current.get(id)
    if (!field || field.disabled || field.value !== draft.original) drafts.delete(id)
  }
  applyAppearance()
  renderGroups()
  root.hidden = false
  startup.hidden = true
}

/** 开发预览只在 Vite 中加载本包声明，沿用隔离页实际可见的字段类型。 */
async function previewBridge() {
  const { loadPreviewTheme } = await import('../src/shared/previewTheme.js')
  const pack = await loadPreviewTheme()
  const mode = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  const variant = pack.variants[mode]
  const appearance = { ...variant, mode, tokens: { ...pack.tokens, ...variant.tokens } }
  const types = { switch: 'switch', select: 'select', slider: 'number', token: 'color', color: 'color' }
  const groups = pack.settings.groups.map(group => ({
    id: `appearance:${group.id}`, title: group.title,
    fields: group.fields.filter(field => types[field.type]).map(field => ({
      ...field, id: field.key, type: types[field.type],
      value: field.binding.target === 'token' ? appearance.tokens[field.binding.key] : field.default,
    })),
  })).filter(group => group.fields.length)
  const nativeSections = [
    { id: 'general', title: '系统、账号、性能与安全' },
    { id: 'theme', title: '主题切换与本地媒体' },
    { id: 'dev', title: '开发者工具' },
  ]
  const preview = { version: 1, revision: 1, locale: 'zh-CN', appearance, groups, nativeSections }
  let notify
  return {
    ready() {},
    getState: async () => structuredClone(preview),
    onState(listener) {
      notify = listener
      return () => { notify = null }
    },
    async action(action) {
      if (action.type === 'native') {
        feedback('请在 eNest 中打开这个设置项。')
        return { ok: true }
      }
      const field = groups.flatMap(group => group.fields).find(item => item.id === action.fieldId)
      if (!field) return { ok: false }
      field.value = action.value
      const { target, key } = field.binding
      if (target === 'token') appearance.tokens[key] = action.value
      if (target === 'font') appearance.fonts[key] = action.value
      if (target === 'component') appearance.components[key] = action.value
      if (target === 'animation') appearance.animation = action.value
      preview.revision++
      notify?.(structuredClone(preview))
      return { ok: true }
    },
  }
}

function showStartupError(message) {
  startup.classList.remove('pk-loading-state')
  startup.textContent = message
}

async function boot() {
  if (!bridge && import.meta.env?.DEV) bridge = await previewBridge()
  if (!bridge) {
    showStartupError('请从 eNest 中打开素描本设置。')
    return
  }
  // 宿主按时限等待 ready，握手优先于首帧读取和渲染。
  bridge.ready()
  const off = bridge.onState(accept)
  window.addEventListener('pagehide', off, { once: true })
  accept(await bridge.getState())
}

boot().catch(() => {
  if (root.hidden) showStartupError('暂时读不到设置，请重新打开设置页。')
})
