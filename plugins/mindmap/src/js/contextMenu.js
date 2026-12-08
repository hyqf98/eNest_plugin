/**
 * contextMenu.js —— 画布右键菜单的条目（纯函数）
 * 根据「有没有选中节点、它是不是根、剪贴板里有没有东西」给出菜单项。
 * 条目格式与共享控件层 MoreMenu 一致：{ key, label, hint, danger, disabled, sep }，
 * 交给 kit 的 openMenu 或 Radix 的下拉都能直接用。这里不执行动作。
 */

/**
 * @param options
 *   hasSelection  右键落在节点上（或之前已有选中节点）
 *   isRoot        选中的是中心主题
 *   canFold       选中的节点有子节点（可以折叠或展开）
 *   folded        选中的节点当前是折叠的
 *   hasClipboard  内部剪贴板里有可以粘贴的子树
 * @returns 菜单项数组
 */
export function buildContextMenu(options = {}) {
  const { hasSelection = false, isRoot = false, canFold = false, folded = false, hasClipboard = false } = options
  if (!hasSelection) {
    return [
      // 动作名与快捷键一致：没有选中节点时，「加子主题」就是加到中心主题下。
      { key: 'addChild', label: '新建一级主题', hint: 'Tab' },
      { key: 'paste', label: '粘贴为中心主题的子主题', disabled: !hasClipboard },
      { sep: true },
      { key: 'fit', label: '适配内容', hint: '⌘0' },
      { key: 'selectAll', label: '选中整张导图', hint: '⌘A' },
      { sep: true },
      { key: 'export', label: '导出…' },
      { key: 'import', label: '导入…' },
    ]
  }
  return [
    { key: 'addChild', label: isRoot ? '新建一级主题' : '新建子主题', hint: 'Tab' },
    { key: 'addSibling', label: '新建同级主题', hint: 'Enter', disabled: isRoot },
    { key: 'edit', label: '编辑文字', hint: 'F2' },
    ...(canFold ? [{ key: 'toggleFold', label: folded ? '展开' : '折叠', hint: 'Space' }] : []),
    { sep: true },
    { key: 'cut', label: '剪切' },
    { key: 'copy', label: '复制' },
    { key: 'paste', label: '粘贴为子主题', disabled: !hasClipboard },
    { sep: true },
    { key: 'delete', label: '删除', hint: 'Del', danger: true, disabled: isRoot },
  ]
}
