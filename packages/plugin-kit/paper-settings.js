export const PAPER_OPTIONS = Object.freeze([
  { id: 'auto', label: '跟随明暗', desc: '在白纸和深色之间自动切换' },
  { id: 'paper', label: '白纸', desc: '白底与雾灰侧栏，石板蓝强调色' },
  { id: 'cream', label: '米黄', desc: '象牙白底与沙色侧栏，栗棕强调色' },
  { id: 'dark', label: '深色', desc: '石墨灰底，浅蓝强调色' },
  { id: 'board', label: '黑板', desc: '深绿底，鼠尾草绿强调色' },
])

// 工作台沿用已保存的 glass 偏好。默认配色直接跟随宿主，用户选定的纸面固定使用自己的色板。
const workbenchPapers = [
  { id: 'glass', label: '默认', desc: '跟随 eNest 的明暗和强调色' },
  ...PAPER_OPTIONS.filter(option => option.id !== 'auto'),
]

function workbenchPaper(value) {
  return workbenchPapers.some(option => option.id === value) ? value : 'glass'
}

/** 在工作台挂载并恢复偏好后调用。终端会监听根节点的纸面变化，同值无需触发重排。 */
export function applyWorkbenchPaper(value) {
  const preference = workbenchPaper(value)
  const paper = preference === 'glass' ? '' : preference
  for (const surface of [document.documentElement, document.getElementById('app')]) {
    if (!surface) continue
    if ((surface.dataset.paper ?? '') !== paper) {
      if (paper) surface.dataset.paper = paper
      else delete surface.dataset.paper
    }
    if (surface.dataset.paperPref !== preference) surface.dataset.paperPref = preference
  }
}

export function createWorkbenchPaperChoices(value, save) {
  return createPaperChoices({
    options: workbenchPapers,
    value: workbenchPaper(value),
    onChange(paper) {
      save(paper)
      applyWorkbenchPaper(paper)
    },
  })
}

export function createPaperChoices({ options = PAPER_OPTIONS, value, onChange }) {
  const group = document.createElement('div')
  group.className = 'wb-theme-options'
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', '纸面界面主题')
  for (const option of options) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'wb-theme-option'
    button.dataset.paperOption = option.id
    button.setAttribute('aria-pressed', String(option.id === value))
    if (option.desc) button.title = option.desc
    const swatch = document.createElement('span')
    swatch.className = 'wb-theme-swatch'
    swatch.setAttribute('aria-hidden', 'true')
    swatch.append(document.createElement('i'))
    if (option.id === 'auto') swatch.append(document.createElement('i'))
    const label = document.createElement('strong')
    label.textContent = option.label
    button.append(swatch, label)
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-pressed') === 'true') return
      onChange(option.id)
      for (const choice of group.children) choice.setAttribute('aria-pressed', String(choice === button))
    })
    group.append(button)
  }
  return group
}

export function createSettingsNotice({ title, detail, icon = 'info', action }) {
  const notice = document.createElement('div')
  notice.className = 'wb-prefs-notice'
  const namespace = 'http://www.w3.org/2000/svg'
  const symbol = document.createElementNS(namespace, 'svg')
  symbol.setAttribute('viewBox', '0 0 24 24')
  symbol.setAttribute('aria-hidden', 'true')
  const drawing = document.createElementNS(namespace, 'path')
  drawing.setAttribute('d', icon === 'lock'
    ? 'M8 10V7a4 4 0 0 1 8 0v3M6 10h12a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1ZM12 14v3'
    : 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5M12 8h.01')
  symbol.append(drawing)
  const text = document.createElement('div')
  text.className = 'wb-prefs-notice-body'
  const caption = document.createElement('strong')
  caption.setAttribute('role', 'status')
  caption.textContent = title
  text.append(caption)
  if (action) {
    action.classList.add('wb-prefs-notice-action')
    text.append(action)
  }
  if (detail) {
    const disclosure = document.createElement('details')
    const summary = document.createElement('summary')
    summary.textContent = '处理方法'
    const description = document.createElement('p')
    description.textContent = detail
    disclosure.append(summary, description)
    text.append(disclosure)
  }
  notice.append(symbol, text)
  return notice
}
