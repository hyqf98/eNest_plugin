/**
 * launcher.mjs — AI 助手入口。面板停靠在右侧工具窗口（openRightTool('ai') → launcher.mount(body)），
 * 首次挂载才动态加载 panel/index.mjs（A2UI 渲染层不进主 chunk）。没有悬浮球。
 */
let launcher = null

export function initAiLauncher({ onError } = {}) {
  if (launcher) return launcher

  let panel = null
  let loading = null
  let mountEl = null

  function ensurePanel() {
    if (panel) return Promise.resolve(panel)
    if (loading) return loading
    loading = import('./panel/index.mjs')
      .then(({ initAiPanel }) => initAiPanel({ mountEl, onHide: () => document.dispatchEvent(new CustomEvent('database-ai-hide')) }))
      .then((instance) => { panel = instance; return panel })
      .catch((error) => { onError?.(error); return null })
      .finally(() => { loading = null })
    return loading
  }

  /** 右工具窗口打开 AI 时调用：把面板挂进 body 并展开 */
  function mount(body) {
    mountEl = body
    return ensurePanel().then((instance) => { if (instance) instance.expand(); return instance })
  }

  launcher = {
    mount,
    collapse(options) { panel?.collapse(options) },
    /** 停靠态没有可复位的位置；保留空实现给设置页的 resetPositions 调用 */
    resetPositions() {},
    bindWorkbenchConnection() { panel?.bindWorkbenchConnection() },
    getSession: () => panel?.getSession() ?? null,
    isCollapsed: () => panel?.isCollapsed() ?? true
  }
  return launcher
}
