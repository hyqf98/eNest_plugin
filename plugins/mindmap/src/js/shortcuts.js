/**
 * shortcuts.js —— 画布上的键盘快捷键规则（纯函数，不碰 DOM）
 * 把一次按键归到一个动作上，App 拿到动作名再去执行。
 * 约定与常见导图软件一致：Tab 加子主题、回车加同级主题、空格折叠、F2 改文字。
 * 输入框、对话框、菜单里的按键不归这里管（isTyping 为真时一律返回 null）。
 */

/** 焦点在输入类元素或浮层里时，快捷键让位给它们。 */
export function isTypingTarget(target) {
  if (!target || typeof target.closest !== 'function') return false
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [data-input-context="overlay"]'))
}

/**
 * 把一次键盘事件解析成动作。
 * @param event  { key, metaKey, ctrlKey, shiftKey, altKey, isComposing, defaultPrevented }
 * @param context { hasSelection, canUndo, canRedo, editing }
 * @returns 动作名，或 null（这次按键不触发任何动作）
 */
export function resolveShortcut(event, context = {}) {
  const { hasSelection = false, canUndo = false, canRedo = false, editing = false } = context
  if (!event || event.isComposing || event.defaultPrevented) return null
  if (event.altKey) return null
  const mod = event.metaKey || event.ctrlKey
  const key = event.key

  /* 编辑文字时只有两个键归这里管：回车确认、Esc 取消。其余都交给输入框。 */
  if (editing) {
    if (key === 'Escape') return 'cancelEdit'
    if (key === 'Enter' && !event.shiftKey) return 'commitEdit'
    return null
  }

  if (mod) {
    const lower = key.toLowerCase()
    // ⌘Z / ⇧⌘Z / ⌘Y：撤销与重做
    if (lower === 'z') return event.shiftKey ? (canRedo ? 'redo' : null) : (canUndo ? 'undo' : null)
    if (lower === 'y' && canRedo) return 'redo'
    if (lower === 'f') return 'search'
    if (lower === 'a') return 'selectAll'
    // ⌘0 适配内容；⌘= / ⌘+ 放大；⌘- 缩小
    if (key === '0') return 'fit'
    if (key === '=' || key === '+') return 'zoomIn'
    if (key === '-') return 'zoomOut'
    return null
  }

  /* 没有修饰键 */
  switch (key) {
    // 新建子主题不需要事先选中：没有选中节点时落在中心主题上。
    // 空白导图的引导就是「按 Tab 长出第一条分支」，这里必须真的能用。
    case 'Tab': return 'addChild'
    // 下面这些都要作用在「选中的那个节点」上，没有选中就不触发。
    case 'Enter': return hasSelection ? 'addSibling' : null
    case 'F2': return hasSelection ? 'edit' : null
    case ' ': case 'Spacebar': return hasSelection ? 'toggleFold' : null
    case 'Backspace': case 'Delete': return hasSelection ? 'delete' : null
    case 'ArrowUp': return 'selectUp'
    case 'ArrowDown': return 'selectDown'
    case 'ArrowLeft': return 'selectLeft'
    case 'ArrowRight': return 'selectRight'
    case 'Escape': return 'escape'
    default: return null
  }
}

/** 状态栏里展示的快捷键提示，按平台给出修饰键的写法。 */
export function shortcutHints(isMac) {
  const m = isMac ? '⌘' : 'Ctrl+'
  return [
    ['Tab', '子主题'], ['Enter', '同级'], ['Space', '折叠'], ['F2', '编辑'],
    [`${m}Z`, '撤销'], [`${m}F`, '搜索'],
  ]
}
