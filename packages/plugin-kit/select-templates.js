/**
 * select-templates.js — 下拉触发器和选项节点结构，不注册事件、不管理原生值或生命周期。
 */
export function createSelectView(native, originalClass, excludedClasses) {
  const wrapper = document.createElement('div')
  const carried = originalClass ? originalClass.split(/\s+/).filter(token => token && !excludedClasses.has(token)) : []
  wrapper.className = 'pk-select' + (carried.length ? ' ' + carried.join(' ') : '')
  const trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.className = 'pk-select-trigger'
  trigger.disabled = native.disabled
  trigger.setAttribute('role', 'combobox')
  trigger.setAttribute('aria-haspopup', 'listbox')
  trigger.setAttribute('aria-expanded', 'false')
  // 可访问名：aria-label 优先；包裹式 label 只取其直接文本节点（排除 option 文本）
  const labelEl = native.labels && native.labels[0]
  const labelText = labelEl
    ? [...labelEl.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join(' ').trim()
    : ''
  trigger.setAttribute('aria-label', String(native.getAttribute('aria-label') || labelText || '下拉选择').trim())
  const valueEl = document.createElement('span')
  valueEl.className = 'pk-select-value'
  trigger.append(valueEl)
  const menu = document.createElement('div')
  menu.className = 'pk-select-menu'
  menu.setAttribute('role', 'listbox')
  menu.hidden = true
  wrapper.append(trigger, menu)
  return { wrapper, trigger, valueEl, menu }
}

export function renderSelectOptions(menu, options) {
  const frag = document.createDocumentFragment()
  let lastGroup = null
  for (const opt of options) {
    if (opt.group && opt.group !== lastGroup) {
      const head = document.createElement('div')
      head.className = 'pk-select-group'
      head.textContent = opt.group
      frag.append(head)
      lastGroup = opt.group
    }
    const item = document.createElement('div')
    item.className = 'pk-select-option' + (opt.disabled ? ' disabled' : '')
    item.dataset.value = opt.value
    item.setAttribute('role', 'option')
    item.textContent = opt.label
    frag.append(item)
  }
  menu.replaceChildren(frag)
}
