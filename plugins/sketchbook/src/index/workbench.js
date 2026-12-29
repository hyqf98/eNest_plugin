/** 样式台的便签、通知与试色都在本页预览，只有配色模式交给入口保存。 */
import { h, setText } from '../../lib/dom.js'
import { icon, SKETCH_ICON_NAMES } from '../../lib/icons.js'
import { createSketchPaper, mountSketchDefs, tape } from '../../lib/sketchPrimitives.js'

const THEME_TOKENS = [
  ['--bg', '桌面底色'], ['--surface', '纸张'], ['--surface-2', '衬纸'], ['--surface-3', '叠纸'],
  ['--text', '正文'], ['--text-2', '说明'], ['--text-3', '注释'], ['--accent', '主色'],
  ['--ok', '成功'], ['--danger', '警告'], ['--link', '链接'], ['--border', '边线'], ['--border-strong', '重边线'],
]

const ICON_LABELS = {
  search: '搜索', refresh: '刷新', settings: '设置', close: '关闭', download: '下载', check: '勾选',
  upgrade: '更新', arrowLeft: '向左', plus: '添加', star: '收藏', tag: '标签', folder: '文件夹',
  spark: '星光', sun: '太阳', moon: '月亮', pin: '图钉', layers: '图层', compass: '指南针',
  briefcase: '工具箱', code: '代码', pen: '钢笔', media: '播放', grid: '网格', book: '笔记本',
  arrowRight: '向右', chevronDown: '展开', trash: '删除', leaf: '叶子', globe: '地球',
}

function modePicker(previewMode, onMode) {
  const modes = [['follow', '跟随宿主'], ['light', '浅色'], ['dark', '深色']]
  const group = h('div', { class: 'sk-work-mode sk-segments', role: 'group', 'aria-label': '预览配色' })
  const status = h('small', { class: 'sk-work-save-status', role: 'status' })
  let currentChange = 0
  for (const [value, label] of modes) {
    const button = h('button', {
      type: 'button', 'data-mode': value, 'aria-pressed': String(value === (previewMode ?? 'follow')),
    }, label)
    button.addEventListener('click', async () => {
      for (const item of group.children) item.setAttribute('aria-pressed', String(item === button))
      const change = ++currentChange
      status.textContent = ''
      try {
        await onMode(value === 'follow' ? null : value)
      } catch {
        // 连续切换时，先前的保存失败不能覆盖当前选择的反馈。
        if (change === currentChange) status.textContent = '配色保存失败，点选当前模式重试。'
      }
    })
    group.append(button)
  }
  return h('div', { class: 'sk-work-pref' }, group, status)
}

function deskPicker(palettes, onPalette) {
  const group = h('fieldset', { class: 'sk-work-desks' }, h('legend', null, '桌面试色'))
  const choices = palettes.map(palette => {
    const radio = h('input', { type: 'radio', name: 'desk', value: palette.id, 'aria-label': palette.name })
    radio.addEventListener('change', () => onPalette(palette.id))
    group.append(h('label', { title: palette.name }, radio,
      h('i', { style: { '--desk-sample': palette.css || palette.swatch } }),
      h('span', null, palette.name), icon('check', 17)))
    return radio
  })
  return {
    group,
    sync(id) {
      for (const radio of choices) radio.checked = radio.value === id
    },
  }
}

function notePage() {
  const title = h('input', {
    class: 'sk-input sk-note-title', 'aria-label': '便签标题', placeholder: '写个标题',
    maxlength: 40, value: '周末去写生', 'aria-describedby': 'sk-note-error',
  })
  const body = h('textarea', {
    class: 'sk-input sk-note-body', 'aria-label': '便签正文', placeholder: '写点什么…', maxlength: 300,
  }, '沿着小溪走到老桥，画一画岸边的芦苇。\n记得带上水彩、折叠凳和一壶茶。')
  const handwritten = h('input', { type: 'checkbox', role: 'switch', checked: true })
  const starred = h('input', { type: 'checkbox' })
  const reset = h('button', { type: 'button', class: 'sk-btn sk-btn--quiet' }, icon('refresh', 16), '恢复示例')
  const preview = h('button', {
    type: 'button', class: 'sk-btn sk-btn--primary', 'aria-expanded': 'false', 'aria-controls': 'sk-notice',
  }, icon('spark', 16), '预览通知')
  const error = h('small', { id: 'sk-note-error', role: 'status' })
  const noticeTitle = h('strong')
  const noticeBody = h('p')
  const close = h('button', { type: 'button', class: 'sk-round', 'aria-label': '关闭通知' }, icon('close', 16))
  const notice = h('div', { id: 'sk-notice', class: 'sk-notice-demo', hidden: true },
    icon('book', 23), h('div', { role: 'status' }, noticeTitle, noticeBody), close)
  const note = h('div', { class: 'sk-note' }, tape({ width: 82, height: 19, tilt: -4 }),
    h('div', { class: 'sk-note-bar' }, icon('pen', 18), '便签小窗',
      h('label', { class: 'sk-switch' }, handwritten, h('i', { 'aria-hidden': 'true' }), '手写正文')),
    h('div', { class: 'sk-note-editor' }, title, error, body),
    h('div', { class: 'sk-note-tools' },
      h('label', { class: 'sk-check' }, starred, h('b', { 'aria-hidden': 'true' }, icon('check', 14)), '标为重要'),
      reset, preview))

  function setOpen(open) {
    preview.setAttribute('aria-expanded', String(open))
    notice.hidden = !open
    if (open) notice.scrollIntoView({ block: 'nearest' })
  }
  function sync() {
    const name = title.value.trim()
    note.classList.toggle('is-handwritten', handwritten.checked)
    note.classList.toggle('is-starred', starred.checked)
    title.setAttribute('aria-invalid', String(!name))
    setText(error, name ? '' : '写个标题后就能预览通知。')
    preview.disabled = !name
    if (!name) setOpen(false)
    setText(noticeTitle, (starred.checked ? '重要 · ' : '') + name)
    setText(noticeBody, body.value.trim())
  }
  note.addEventListener('input', sync)
  reset.addEventListener('click', () => {
    title.value = title.defaultValue
    body.value = body.defaultValue
    handwritten.checked = true
    starred.checked = false
    setOpen(false)
    sync()
  })
  preview.addEventListener('click', () => setOpen(notice.hidden))
  close.addEventListener('click', () => {
    setOpen(false)
    preview.focus()
  })
  sync()
  return h('div', { class: 'sk-note-page' }, note, notice,
    h('small', null, '仅在这里试写，关闭样式台后清空。'))
}

function iconsPage() {
  const search = h('input', { type: 'search', class: 'sk-input', 'aria-label': '搜索图标', placeholder: '搜索图标' })
  const size = h('input', { type: 'range', class: 'sk-range', 'aria-label': '图标大小', min: 16, max: 40, value: 24 })
  const value = h('output')
  const grid = h('div', { class: 'sk-icons' })
  const empty = h('div', { class: 'sk-icons-empty', role: 'status', hidden: true },
    icon('search', 24), h('span', null, '找不到这个图标，换个名字试试。'))
  const cells = SKETCH_ICON_NAMES.map(name => {
    const label = ICON_LABELS[name] || name
    const cell = h('div', { class: 'sk-icon-cell', title: name }, icon(name, 24), label)
    grid.append(cell)
    return { cell, keywords: (name + label).toLowerCase() }
  })
  search.addEventListener('input', () => {
    const query = search.value.trim().toLowerCase()
    for (const { cell, keywords } of cells) cell.hidden = !keywords.includes(query)
    empty.hidden = cells.some(({ cell }) => !cell.hidden)
  })
  function resize() {
    value.textContent = size.value + ' px'
    grid.style.setProperty('--icon-size', size.value + 'px')
    size.style.setProperty('--sk-range-fill', (size.value - size.min) / (size.max - size.min) * 100 + '%')
  }
  size.addEventListener('input', resize)
  resize()
  return h('div', { class: 'sk-icon-page' },
    h('div', { class: 'sk-icon-tools' }, h('label', null, icon('search', 18), search), size, value), grid, empty)
}

function colorPage() {
  const grid = h('div', { class: 'sk-swatches' })
  const feedback = h('span', { class: 'sk-copy-feedback', role: 'status' })
  let request = 0
  const clipboard = (window.enest || window.zapi)?.clipboard
  const values = THEME_TOKENS.map(([token, label]) => {
    const code = h('code')
    const sample = h('i', { 'aria-hidden': 'true' })
    const swatch = h(clipboard?.writeText ? 'button' : 'div', { class: 'sk-swatch' },
      sample, label, code)
    if (clipboard?.writeText) {
      swatch.type = 'button'
      swatch.title = '复制' + label + '色值'
      swatch.addEventListener('click', async () => {
        const color = code.textContent
        if (!color) return
        const current = ++request
        swatch.append(feedback)
        setText(feedback, '复制中…')
        try {
          const copied = await clipboard.writeText(color)
          if (current === request) setText(feedback, copied === false ? '失败，点此重试' : '已复制')
        } catch {
          if (current === request) setText(feedback, '失败，点此重试')
        }
      })
    }
    grid.append(swatch)
    return { token, code, sample }
  })
  return {
    grid,
    sync(tokens) {
      request++
      feedback.remove()
      for (const { token, code, sample } of values) {
        // 宿主可能覆盖同名变量，色样与复制值以本页预览的配色为准。
        const color = tokens[token] || ''
        sample.style.backgroundColor = color
        setText(code, color)
      }
    },
  }
}

/** 右页的彩色书签只切换显示，试写和检索内容留在各自的纸页上。 */
function samplePages(pages) {
  const tabs = h('div', { class: 'sk-index', role: 'tablist', 'aria-label': '样式预览' })
  const compact = matchMedia('(max-width: 760px)')
  function orient() {
    tabs.setAttribute('aria-orientation', compact.matches ? 'horizontal' : 'vertical')
  }
  compact.addEventListener('change', orient)
  orient()
  const scroll = h('div', { class: 'sk-work-scroll' })
  const buttons = pages.map(([name, label, glyph, content], index) => {
    const button = h('button', {
      type: 'button', role: 'tab', id: 'sk-tab-' + name, 'aria-controls': 'sk-page-' + name,
      'aria-label': label, title: label,
    }, icon(glyph, 17), h('span', null, label))
    const page = h('section', { id: 'sk-page-' + name, role: 'tabpanel', 'aria-labelledby': button.id, tabIndex: 0 }, content)
    tabs.append(button)
    scroll.append(page)
    button.addEventListener('click', () => select(index))
    button.addEventListener('keydown', event => {
      const last = pages.length - 1
      const previous = index ? index - 1 : last
      const following = index === last ? 0 : index + 1
      const keys = { Home: 0, End: last, ArrowUp: previous, ArrowDown: following, ArrowLeft: previous, ArrowRight: following }
      if (!Object.hasOwn(keys, event.key)) return
      event.preventDefault()
      const next = keys[event.key]
      select(next)
      buttons[next].focus()
    })
    return button
  })
  function select(index) {
    buttons.forEach((button, position) => {
      button.setAttribute('aria-selected', String(index === position))
      button.tabIndex = index === position ? 0 : -1
      scroll.children[position].hidden = index !== position
    })
    scroll.scrollTop = 0
  }
  select(0)
  return {
    element: h('main', { class: 'sk-work-main' }, tabs, scroll),
    dispose() { compact.removeEventListener('change', orient) },
  }
}

export function mountWorkbench(container, { onMode, previewMode, palettes = [], onPalette }) {
  mountSketchDefs(document.body)
  const desks = deskPicker(palettes, onPalette)
  const colors = colorPage()
  const rail = h('aside', { class: 'sk-work-rail', 'aria-label': '主题样式预览' },
    modePicker(previewMode, onMode), desks.group)
  const main = samplePages([
    ['note', '便签试写', 'pen', notePage()],
    ['icons', '手绘图标', 'spark', iconsPage()],
    ['colors', '主题色板', 'layers', colors.grid],
  ])
  const root = h('div', { class: 'sk-work' }, createSketchPaper(), h('div', { class: 'sk-work-inner' }, rail, main.element))
  container.replaceChildren(root)
  return {
    sync(appearance) {
      desks.sync(appearance.background?.palette)
      colors.sync(appearance.tokens)
    },
    dispose() { main.dispose(); root.remove() },
  }
}
