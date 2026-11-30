import { state, setUiPref } from '../store.js'
import { bindDrag, clamp, EDGE } from './drag.mjs'
import { registerAiPanel } from './registry.mjs'

const FAB_SIZE = 40
const DEFAULT_FAB = { right: 40, bottom: 16 }
let launcher = null

export function initAiLauncher({ onError } = {}) {
  if (launcher) return launcher

  let panel = null
  let loading = null
  let requestedOpen = false
  let dragOrigin = null

  const fab = document.createElement('button')
  fab.type = 'button'
  fab.className = 'dbai-fab'
  fab.title = 'AI 助手'
  fab.setAttribute('aria-label', fab.title)
  fab.setAttribute('aria-expanded', 'false')
  fab.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3zM18.5 14.5l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9.9-2.3z" fill="currentColor"/></svg>'
  document.body.append(fab)

  function applyFabLayout() {
    const pos = state.ui.aiFabPos || DEFAULT_FAB
    const maxX = window.innerWidth - FAB_SIZE - EDGE
    const maxY = window.innerHeight - FAB_SIZE - EDGE
    fab.style.left = `${Math.round(clamp(pos.x ?? window.innerWidth - pos.right - FAB_SIZE, EDGE, maxX))}px`
    fab.style.top = `${Math.round(clamp(pos.y ?? window.innerHeight - pos.bottom - FAB_SIZE, EDGE, maxY))}px`
  }

  function expand() {
    requestedOpen = true
    if (panel) {
      panel.expand()
      return Promise.resolve(panel)
    }
    if (loading) return loading
    if (state.ui.aiPanelCollapsed !== false) setUiPref('aiPanelCollapsed', false)
    fab.setAttribute('aria-busy', 'true')
    fab.title = '正在加载 AI 助手'
    loading = import('./panel.mjs')
      .then(({ initAiPanel }) => initAiPanel(fab))
      .then((instance) => {
        panel = instance
        fab.setAttribute('aria-controls', panel.panel.id)
        if (requestedOpen) panel.expand()
        return panel
      })
      .catch((error) => {
        requestedOpen = false
        setUiPref('aiPanelCollapsed', true)
        onError?.(error)
        return null
      })
      .finally(() => {
        loading = null
        fab.removeAttribute('aria-busy')
        fab.title = 'AI 助手'
      })
    return loading
  }

  function collapse() {
    requestedOpen = false
    if (panel) panel.collapse()
    else setUiPref('aiPanelCollapsed', true)
  }

  function toggle() {
    if (loading) return
    if (panel && !panel.isCollapsed()) collapse()
    else void expand()
  }

  bindDrag(fab, {
    onDragStart() {
      fab.classList.add('dragging')
      dragOrigin = fab.getBoundingClientRect()
    },
    onMove({ dx, dy }) {
      if (!dragOrigin) return
      fab.style.left = `${clamp(dragOrigin.left + dx, EDGE, window.innerWidth - FAB_SIZE - EDGE)}px`
      fab.style.top = `${clamp(dragOrigin.top + dy, EDGE, window.innerHeight - FAB_SIZE - EDGE)}px`
    },
    onDragEnd(moved) {
      fab.classList.remove('dragging')
      dragOrigin = null
      if (!moved) return
      const rect = fab.getBoundingClientRect()
      setUiPref('aiFabPos', { x: rect.left, y: rect.top })
    },
    onClick: toggle
  })
  fab.addEventListener('click', (event) => { if (event.detail === 0) toggle() })
  applyFabLayout()
  window.addEventListener('resize', applyFabLayout)

  launcher = {
    expand,
    collapse,
    resetPositions() {
      setUiPref('aiFabPos', undefined)
      if (panel) panel.resetPositions()
      else setUiPref('aiPanelPos', undefined)
      applyFabLayout()
    },
    bindWorkbenchConnection() { panel?.bindWorkbenchConnection() },
    getSession: () => panel?.getSession() ?? null,
    isCollapsed: () => panel?.isCollapsed() ?? true
  }
  registerAiPanel(launcher)
  if (state.ui.aiPanelCollapsed === false) void expand()
  return launcher
}
