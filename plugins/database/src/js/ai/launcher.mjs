/**
 * launcher.mjs — AI 助手入口与工作台上下文桥。
 * 面板停靠在右侧工具窗口（openRightTool('ai') → launcher.mount(body)），首次挂载才动态加载
 * 面板（A2UI 渲染层不进主 chunk）。工作台通过 openWithContext 显式打开助手。
 * 通用层来自共享包 @enest/ai-assistant；这里在加载面板前装配一次 createAiAssistant，
 * 把数据库自己的连接、工具、SQL 确认和偏好交给它。
 */
import { rt } from '../runtime.js'
import { storageGet, storageSet, storageRemove, Vault } from '../api.js'
import { state, setUiPref, getConnection } from '../store.js'
import { activeWorkspaceTab } from '../workspaceState.js'
import { maskSql, planSqlScript } from '../executionParser.js'
import { createAgent, setBoundConnection, getBoundConnection, getBoundScope } from './agent.mjs'

let launcher = null

export function initAiLauncher({ onError } = {}) {
  if (launcher) {
    if (typeof onError === 'function') launcher.onError = onError
    return launcher
  }

  let panel = null
  let loading = null
  let mountPromise = null
  let mountEl = null
  let errorHandler = onError
  let attachedMode = 'none'
  let taskOpener = null
  let assistantOptions = null

  const dockHideHandler = () => document.dispatchEvent(new CustomEvent('database-ai-hide'))

  /** 当前作用域：活动查询会话所在的连接优先，其次左侧选中的连接（与面板原来读取 state 的顺序一致） */
  function currentScopes() {
    const active = state.sessions.find((item) => item.id === state.activeSessionId) || null
    const connection = active ? getConnection(active.connectionId) : getConnection(state.selectedConnectionId)
    if (!connection) return []
    return [{
      connectionId: connection.id,
      database: String(active?.database || connection.database || ''),
      schema: String(active?.schema || connection.schema || '')
    }]
  }

  /** 装配通用层：只做一次；之后面板、模型菜单、会话存储都从这一个实例取依赖 */
  function configureAssistant(createAiAssistant) {
    if (assistantOptions) return
    assistantOptions = {
      // 联网能力取宿主对象（与原 models.mjs 的 window.enest || window.zapi 一致）；存储与密钥沿用 api.js 的
      // 包装：保留 toStorageJson 校验、STORAGE_WRITE_FAILED / HOST_LAG 错误码，持久化内容与报错和切换前相同
      host: {
        ...(window.enest || window.zapi),
        storage: { get: storageGet, set: storageSet, remove: storageRemove },
        vault: Vault
      },
      namespace: 'db',
      prefs: { get: (key) => state.ui[key], set: (key, value) => setUiPref(key, value) },
      agent: { create: createAgent, setBound: setBoundConnection, getBound: getBoundConnection, getBoundScope: getBoundScope },
      context: {
        scopes: currentScopes,
        scopeOf: (id) => (id ? getConnection(id) : null),
        items: () => [],
        describe: () => ({ kind: '', title: '', summary: '', detailRows: [] }),
        systemPrompt: () => ''
      },
      confirm: { plan: planSqlScript, mask: maskSql },
      isVisible: () => activeWorkspaceTab()?.kind === 'assistant'
    }
    void createAiAssistant(assistantOptions)
  }

  function ensurePanel() {
    if (panel) return Promise.resolve(panel)
    if (loading) return loading
    loading = import('@enest/ai-assistant')
      .then((assistant) => {
        // createAiAssistant 由同一个包实例提供，保证面板、模型菜单、会话存储读的是同一份 options
        configureAssistant(assistant.createAiAssistant)
        return assistant.initAiPanel({ mountEl, onHide: dockHideHandler })
      })
      .then((instance) => { panel = instance; return panel })
      .catch((error) => { errorHandler?.(error); return null })
      .finally(() => { loading = null })
    return loading
  }

  /** 右工具窗口打开 AI 时调用：把面板挂进 body 并展开 */
  function mount(body) {
    mountEl = body
    const task = ensurePanel().then((instance) => {
      if (instance) {
        instance.attach(body, { mode: 'dock', onHide: dockHideHandler })
        attachedMode = 'dock'
      }
      return instance
    })
    mountPromise = task
    void task.finally(() => { if (mountPromise === task) mountPromise = null })
    return task
  }

  /** 完整窗口主区挂载：同一实例从右侧工具窗迁移过来，不重建会话或 A2UI host。 */
  async function mountMain(container) {
    const instance = await ensurePanel()
    if (!instance) throw new Error('AI 助手加载失败')
    instance.attach(container, { mode: 'main', onHide: null })
    attachedMode = 'main'
    mountEl = container
    return instance
  }

  function detach() {
    panel?.detach?.()
    if (attachedMode !== 'none') attachedMode = 'none'
  }

  /** 关闭助手任务时的明确失效入口；迁移挂载只走 detach/mountMain，不调用这里。 */
  function invalidateTask() {
    panel?.invalidateTask?.()
    attachedMode = 'none'
    mountEl = null
    taskOpener = null
  }

  async function ensureVisiblePanel() {
    if (attachedMode === 'main') {
      if (taskOpener) {
        try { await taskOpener() } catch { /* 主区标签不可用时仍保留当前面板 */ }
      }
      if (panel?.panel?.isConnected) {
        panel.expand?.()
        return panel
      }
    }
    if (attachedMode !== 'dock' && typeof rt.ui.openAssistantTask === 'function') {
      try { await rt.ui.openAssistantTask() } catch { /* 主区不可用时退回右侧工具窗 */ }
      const instance = panel || (mountPromise ? await mountPromise : loading ? await loading : null)
      if (instance?.panel?.isConnected) {
        instance.expand?.()
        return instance
      }
    }
    if (rt.dom.rightPanel?.hidden || rt.rightMode !== 'ai') {
      if (typeof rt.ui.openRightTool !== 'function') throw new Error('工作台尚未就绪，无法打开 AI 助手')
      rt.ui.openRightTool('ai')
    }
    if (panel) {
      panel.expand?.()
      return panel
    }
    const pending = mountPromise || loading || ensurePanel()
    const instance = await pending
    if (!instance) throw new Error('AI 助手加载失败')
    instance.expand?.()
    return instance
  }

  async function openWithContext(attachment, options = {}) {
    const instance = await ensureVisiblePanel()
    return instance.openWithContext(attachment, options)
  }

  launcher = {
    mount,
    mountMain,
    ensurePanel,
    detach,
    invalidateTask,
    openWithContext,
    collapse(options) { panel?.collapse(options) },
    /** 停靠态没有可复位的位置；保留空实现给设置页的 resetPositions 调用 */
    resetPositions() {},
    bindWorkbenchConnection() { panel?.bindWorkbenchConnection() },
    getSession: () => panel?.getSession() ?? null,
    isCollapsed: () => panel?.isCollapsed() ?? true,
    getBusy: () => panel?.getBusy?.() ?? false,
    cancelCurrent: () => panel?.cancelCurrent?.(),
    getMountMode: () => attachedMode,
    setTaskOpener(opener) { taskOpener = typeof opener === 'function' ? opener : null },
    getPanel: () => panel,
    set onError(handler) { errorHandler = handler }
  }
  return launcher
}

/** 公共桥接入口：调用方可以明确指定 compose 或 send，默认 compose。 */
export function openAssistantWithContext(attachment, options = {}) {
  return initAiLauncher().openWithContext(attachment, options)
}

export function getAssistantBridge() {
  const instance = initAiLauncher()
  return {
    openWithContext: (attachment, options = {}) => instance.openWithContext(attachment, options),
    getBusy: () => instance.getBusy(),
    cancelCurrent: () => instance.cancelCurrent()
  }
}
