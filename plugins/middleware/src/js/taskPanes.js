/** 分屏仅引用主窗口已挂载的工作页。页面挂载、会话和关闭检查仍由 tabs.js 负责。 */
import { createPaneLayout, normalizePanes, paneIds, replacePane, splitPane } from '@enest/plugin-kit/split-panes'
import { showContextMenu } from './components.js'

const edges = { left: '分到左侧', right: '分到右侧', top: '分到上方', bottom: '分到下方' }

export function createTaskPanes({ activate, close }) {
  const host = document.getElementById('page-host')
  const tabBar = document.getElementById('conn-tabs')
  let tree = null
  let focused = null
  let eligible = new Map()
  let visible = []
  const layout = createPaneLayout({
    host, tabBar, tabSelector: '.conn-tab[draggable="true"]', getTabId: tab => tab.dataset.task,
    minWidth: 260, minHeight: 170,
    onDrop: split,
    onResizeEnd(next) { if (visible.length > 1) tree = normalizePanes(next, eligible.keys()) }
  })

  function split(source, target, edge) {
    if (!visible.length || !eligible.has(source) || !eligible.has(target) || source === target) return
    if (!Object.hasOwn(edges, edge)) return
    // 在唯一的可见页上右键时，将它与另一个已经打开的工作页并排。
    const base = visible.includes(target) ? tree : target
    tree = splitPane(base, target, source, edge)
    activate(source)
  }

  function openMenu(tab, x, y) {
    const id = tab.dataset.task
    const items = []
    if (eligible.has(id) && visible.length) {
      const target = id !== focused ? focused : visible.find(other => other !== id) ?? [...eligible.keys()].find(other => other !== id)
      if (target) {
        for (const [edge, label] of Object.entries(edges)) {
          items.push({ label, onClick: () => split(id, target, edge) })
        }
        items.push('hr')
      }
      if (visible.length > 1) {
        items.push({ label: '合并分屏', onClick() {
          if (!eligible.has(id) || !visible.length) return
          tree = id
          activate(id)
        } }, 'hr')
      }
    }
    items.push({ label: '关闭标签', onClick: () => close(id) })
    showContextMenu(x, y, items)
  }
  const onContext = event => {
    const tab = event.target.closest('.conn-tab')
    if (!tab) return
    event.preventDefault()
    openMenu(tab, event.clientX, event.clientY)
  }
  const onKey = event => {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
    const tab = event.target.closest('.conn-tab')
    if (!tab) return
    event.preventDefault()
    const rect = tab.getBoundingClientRect()
    openMenu(tab, rect.left, rect.bottom)
  }
  tabBar.addEventListener('contextmenu', onContext)
  tabBar.addEventListener('keydown', onKey)

  function render(nodes, activeId) {
    eligible = nodes
    // 设置、快速窗口和未连接占位页临时遮住原布局，回到工作页再剪枝。
    const enabled = nodes.has(activeId)
    if (enabled) {
      tree = normalizePanes(tree, nodes.keys())
      const ids = paneIds(tree)
      if (!ids.includes(activeId)) {
        const previous = ids.includes(focused) ? focused : ids[0]
        tree = previous ? replacePane(tree, previous, activeId) : activeId
      }
      focused = activeId
    }
    visible = enabled ? paneIds(tree) : []
    const shown = new Map(visible.map(id => [id, nodes.get(id)]))
    for (const tab of tabBar.querySelectorAll('[data-task]')) {
      const id = tab.dataset.task
      tab.draggable = enabled && nodes.has(id)
      tab.classList.toggle('in-split', visible.length > 1 && shown.has(id))
    }
    layout.render(enabled ? tree : null, shown)
    return shown
  }

  function neighbor(id) {
    const index = visible.indexOf(id)
    return index < 0 ? null : visible[index + 1] ?? visible[index - 1]
  }
  function destroy() {
    tabBar.removeEventListener('contextmenu', onContext)
    tabBar.removeEventListener('keydown', onKey)
    layout.destroy()
  }
  return { render, neighbor, destroy }
}
