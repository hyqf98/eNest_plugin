/**
 * 素描本 · 主题样式台（DOM 版，零构建）
 *
 * 插件主窗口内容：把本主题的控件、图标、小窗与通知样式按真实尺寸排开，
 * 便于安装后核对。所有交互都是本地演示，不调用宿主能力。
 */
import { h } from '../../lib/dom.js'
import { icon, SKETCH_ICON_NAMES } from '../../lib/icons.js'
import { createSketchPaper, mountSketchDefs, tape } from '../../lib/sketchPrimitives.js'

// 零构建页：快捷键符号就地判定平台，不用裸包名 import
const mac = /Mac/.test(navigator.platform)

const THEME_TOKENS = [
  ['--bg', '纸张底色'], ['--surface', '卡纸'], ['--surface-2', '次级卡纸'], ['--surface-3', '叠层卡纸'],
  ['--text', '墨色'], ['--text-2', '次要文字'], ['--text-3', '弱化文字'], ['--accent', '马克笔'],
  ['--ok', '成功'], ['--danger', '危险'], ['--border', '描边'], ['--border-strong', '强描边'],
]

// 纸品派生出的四级"纸/墨"关系，全部来自语义 token，没有独立调色板。
const INKS = [
  ['--accent', '马克笔'], ['--ok', '盖章绿'], ['--link', '链接墨'], ['--danger', '盖章红'],
  ['--border-strong', '重描边'], ['--surface-3', '叠纸'],
]

function sheet(title, hint, ...children) {
  return h('section', { class: 'sk-sheet' },
    h('h2', null, title),
    hint ? h('p', { class: 'sk-hint' }, hint) : null,
    ...children)
}

function field(label, control, help, helpClass) {
  const input = control.id ? control : control.querySelector('input')
  return h('div', { class: 'sk-field' },
    h('label', { for: input.id }, label),
    control,
    help ? h('small', { class: helpClass || '' }, help) : null)
}

function buildHeader(onMode, previewMode) {
  const modes = [['follow', '跟随宿主'], ['light', '浅色'], ['dark', '深色']]
  const group = h('div', { class: 'sk-work-mode', role: 'group', 'aria-label': '预览配色' })
  const status = h('small', { class: 'sk-work-save-status', role: 'status' })
  let currentChange = 0
  const buttons = modes.map(([value, label]) => {
    const button = h('button', { type: 'button', 'aria-pressed': String(value === (previewMode ?? 'follow')) }, label)
    button.dataset.mode = value
    button.addEventListener('click', () => {
      for (const item of buttons) item.setAttribute('aria-pressed', String(item === button))
      const change = ++currentChange
      status.textContent = ''
      void onMode(value === 'follow' ? null : value).catch(() => {
        if (change === currentChange) status.textContent = '预览已切换，未能保存下次打开时的配色。'
      })
    })
    group.appendChild(button)
    return button
  })
  return h('header', { class: 'sk-work-head' },
    h('div', null,
      h('h1', null, '素描本'),
      h('p', null, '主题样式台')),
    h('div', { class: 'sk-work-pref' },
      group, h('small', null, '配色仅用于预览，不切换当前主题。'), status))
}

function buttonsSheet() {
  const row1 = h('div', { class: 'sk-row' },
    h('button', { type: 'button', class: 'sk-b primary' }, icon('spark', 15), '安装插件'),
    h('button', { type: 'button', class: 'sk-b' }, '打开插件'),
    h('button', { type: 'button', class: 'sk-b ghost' }, '取消'),
    h('button', { type: 'button', class: 'sk-b', disabled: true }, '不可用'))
  const row2 = h('div', { class: 'sk-row' })
  for (const [tone, label] of [['ink-2', '盖章绿'], ['ink-3', '链接墨'], ['ink-4', '马克笔'], ['ink-5', '盖章红']]) {
    row2.appendChild(h('button', { type: 'button', class: `sk-b ${tone}` }, label))
  }
  return sheet('按钮', '按下按钮，查看纸面压痕。样张不会安装或打开插件。', row1, row2)
}

function inputsSheet() {
  const nameInput = h('input', { id: 'sk-name', class: 'sk-input', placeholder: '输入插件名称' })
  const searchInput = h('input', { id: 'sk-search', class: 'sk-input', type: 'search', placeholder: '搜索插件、功能或指令' })
  const searchWrap = h('div', { class: 'sk-field-search' }, icon('search', 15), searchInput)
  const note = h('textarea', { id: 'sk-note', class: 'sk-input sk-textarea' })
  note.value = '记下常用的插件和快捷键。'

  const invalid = h('input', { id: 'sk-invalid', class: 'sk-input', 'aria-invalid': 'true' })
  invalid.value = '1.0'
  const locked = h('input', { id: 'sk-disabled', class: 'sk-input', disabled: true })
  locked.value = '由宿主管理'

  return sheet('输入框',
    '点进输入框，查看底线和底色的变化。',
    h('div', { class: 'sk-cols' },
      field('插件名称', nameInput, '名称会显示在市场和快捷搜索里。'),
      field('搜索', searchWrap, `${mac ? '⌘' : 'Ctrl'}F 可以在市场页直接聚焦搜索。`)),
    h('div', { class: 'sk-cols' },
      field('校验失败', invalid, '版本号需要三段数字，例如 1.0.0。', 'is-error'),
      field('已锁定', locked, '禁用态的输入框只读且降低对比度。')),
    field('备注', note))
}

function switchesSheet() {
  const toggle = h('input', { type: 'checkbox' })
  toggle.checked = true
  const check = h('input', { type: 'checkbox' })
  check.checked = true

  const tags = h('div', { class: 'sk-row' },
    h('span', { class: 'sk-tag' }, '默认'),
    h('span', { class: 'sk-tag is-ok' }, '已安装'),
    h('span', { class: 'sk-tag is-marker' }, '可更新'),
    h('span', { class: 'sk-tag is-danger' }, '已停用'))

  return sheet('开关与选择',
    '切换样张不会更改系统设置。',
    h('div', { class: 'sk-row sk-choices' },
      h('label', { class: 'sk-switch' }, toggle, h('i', { 'aria-hidden': 'true' }), '开机自启'),
      h('label', { class: 'sk-check' }, check, h('b', { 'aria-hidden': 'true' }, icon('check', 13)), '在市场里显示这个插件')),
    tags)
}

function iconsSheet() {
  const grid = h('div', { class: 'sk-icons' })
  for (const name of SKETCH_ICON_NAMES) {
    grid.appendChild(h('div', { class: 'sk-icon-cell', title: name }, icon(name, 21), h('span', null, name)))
  }
  return sheet('图标', '圆头笔画，按 24 × 24 网格绘制。', grid)
}

function windowsSheet() {
  const bar = h('div', { class: 'sk-window-bar' },
    h('i'), h('i'), h('i'), h('strong', null, '素描本'))
  const body = h('div', { class: 'sk-window-body' },
    h('input', { class: 'sk-input', placeholder: '快速记录…' }),
    h('div', { class: 'sk-window-line w70' }),
    h('div', { class: 'sk-window-line w45' }),
    h('div', { class: 'sk-row' },
      h('button', { type: 'button', class: 'sk-b primary' }, '保存'),
      h('button', { type: 'button', class: 'sk-b ghost' }, '关闭')))
  const notice = h('div', { class: 'sk-notice-demo' },
    h('div', null,
      h('strong', null, '已安装「剪贴板」'),
      h('p', null, '插件市场完成了 1 个安装任务，可以从已安装页打开。')))

  return sheet('小窗样式',
    '快捷搜索、独立小窗和通知样张。',
    h('div', { class: 'sk-window-demo' },
      h('div', { class: 'sk-window' }, bar, body),
      notice))
}

function paletteSheet(palettes) {
  const tokens = h('div', { class: 'sk-swatches' })
  for (const [token, label] of THEME_TOKENS) {
    tokens.appendChild(h('div', { class: 'sk-swatch' },
      h('i', { style: { background: `var(${token})` } }), h('span', null, label)))
  }
  const inks = h('div', { class: 'sk-swatches' })
  for (const [token, label] of INKS) {
    inks.appendChild(h('div', { class: 'sk-swatch' },
      h('i', { style: { background: `var(${token})` } }), h('span', null, label)))
  }
  const paletteSwatches = h('div', { class: 'sk-swatches' })
  for (const palette of palettes) {
    paletteSwatches.appendChild(h('div', { class: 'sk-swatch' },
      h('i', { style: { background: palette.swatch || palette.css } }), h('span', null, palette.name)))
  }
  return sheet('色板', '查看浅色和深色下的纸张、墨色与桌面配色。', tokens, inks, paletteSwatches)
}

export function mountWorkbench(container, onMode, palettes = [], previewMode = null) {
  mountSketchDefs(document.body)
  const sheets = [buttonsSheet(), inputsSheet(), switchesSheet(), iconsSheet(), windowsSheet(), paletteSheet(palettes)]
  const index = h('nav', { class: 'sk-index', 'aria-label': '样式目录' })
  const scroll = h('main', { class: 'sk-work-scroll' }, ...sheets)
  const entries = sheets.map((section, position) => {
    section.id = `sk-sheet-${position}`
    section.tabIndex = -1
    section.style.setProperty('--sheet-index', position)
    section.append(tape({ left: 80, width: 54, height: 13, tilt: position % 2 ? 2 : -4 }))
    const button = h('button', { type: 'button', 'aria-controls': section.id }, section.querySelector('h2').textContent)
    button.addEventListener('click', () => {
      section.focus({ preventScroll: true })
      section.scrollIntoView({ block: 'start', inline: 'nearest' })
      syncIndex()
    })
    index.append(button)
    return button
  })
  let selected = -1
  function syncIndex() {
    let next = Math.max(0, sheets.findLastIndex(section => section.offsetTop <= scroll.scrollTop + 40))
    if (scroll.scrollHeight - scroll.scrollTop <= scroll.clientHeight + 1) {
      const focused = sheets.findIndex(section => section === document.activeElement && section.offsetTop >= scroll.scrollTop - 1)
      if (focused >= 0) next = focused
      else if (scroll.scrollHeight > scroll.clientHeight) next = sheets.length - 1
    }
    if (next === selected) return
    entries[selected]?.removeAttribute('aria-current')
    entries[next].setAttribute('aria-current', 'location')
    selected = next
  }
  const inner = h('div', { class: 'sk-work-inner' }, h('aside', { class: 'sk-work-rail' }, buildHeader(onMode, previewMode), index), scroll)
  const root = h('div', { class: 'sk-work' },
    createSketchPaper(), inner)
  container.replaceChildren(root)
  scroll.addEventListener('scroll', syncIndex, { passive: true })
  const observer = new ResizeObserver(syncIndex)
  observer.observe(scroll)
  for (const section of sheets) observer.observe(section)
  syncIndex()
  return () => { observer.disconnect(); scroll.removeEventListener('scroll', syncIndex); root.remove() }
}
