/** 贴图工具条：按动作列表生成按钮；贴图窗口没有剪贴板与文件桥，动作统一回传所有者页面。 */

/**
 * Ctrl+C 的目标：取字模式下选中了文字就复制文字，否则复制整张图片。
 * 拖动模式下不选字，一律复制图片。只选中空白不算选中文字——
 * 否则会复制出一个看不见的空格，用户以为复制图片没反应。
 */
export function copyTarget(selecting, selectedText) {
  return selecting && String(selectedText || '').trim().length > 0 ? 'text' : 'image'
}

/**
 * @param toolbar 工具条容器
 * @param actions 按顺序排列的动作：{ id, label, title, onSelect, hidden? }
 * @returns {(id: string, changes: { hidden?: boolean, label?: string, title?: string }) => void} 更新单个按钮
 */
export function createPinBar(toolbar, actions) {
  toolbar.replaceChildren()
  const buttons = new Map()
  for (const action of actions) {
    const button = document.createElement('button')
    button.type = 'button'
    button.id = `bar-${action.id}`
    button.textContent = action.label
    button.title = action.title
    button.addEventListener('click', () => action.onSelect())
    toolbar.appendChild(button)
    buttons.set(action.id, button)
  }
  return (id, changes) => {
    const button = buttons.get(id)
    if (!button) return
    if (changes.hidden !== undefined) button.hidden = changes.hidden
    if (changes.label !== undefined) button.textContent = changes.label
    if (changes.title !== undefined) button.title = changes.title
  }
}

/** 右键菜单：每次打开时按当前状态重建，空菜单不显示。 */
export function openPinMenu(menu, x, y, items) {
  menu.replaceChildren()
  for (const item of items) {
    if (item.hidden) continue
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute('role', 'menuitem')
    button.textContent = item.label
    button.addEventListener('click', () => { menu.hidden = true; item.onSelect() })
    menu.appendChild(button)
  }
  if (!menu.children.length) return
  menu.hidden = false
  menu.scrollTop = 0
  menu.style.left = `${Math.max(0, Math.min(x, innerWidth - menu.offsetWidth))}px`
  menu.style.top = `${Math.max(0, Math.min(y, innerHeight - menu.offsetHeight))}px`
}
