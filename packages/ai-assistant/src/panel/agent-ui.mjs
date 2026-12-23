/**
 * agent-ui.mjs — AI 面板对 agent 暴露的 ui 契约对象（live 状态推送）：
 * beginTurn / pushText / pushReasoning / endStream / beginTurnEntries / syncTurnEntry / finishTurn / applyA2ui / a2uiProcessor /
 * injectToolResult / takeA2ui / confirm / notice / openInEditor / done。
 * 依赖由 panel/index.mjs 以 deps 注入（live 状态对象、A2UI host、面板节点、渲染回调，以及 agent 实例与 notice 定时器的读写器）。
 */

/**
 * @param {object} deps
 * @param {object} deps.live 面板 live 状态（可变）
 * @param {object} deps.host A2UI host（processor / ledger / createConfirmSurface / createRequestState / injectToolResult）
 * @param {HTMLElement} deps.panel 面板根节点（用 hidden 判断面板是否可见）
 * @param {() => void} deps.renderHeader / deps.syncBody / deps.bump / deps.clearNotice / deps.setRunning
 * @param {(sql: string) => void} deps.openInEditor
 * @param {() => object|null} deps.getAgent 当前 agent 实例（mount 后才有）
 * @param {(t: any) => void} deps.setNoticeTimer 写入 notice 定时器句柄（由 clearNotice 清理）
 */
export function createAgentUi({ live, host, panel, renderHeader, syncBody, bump, clearNotice, setRunning, openInEditor, getAgent, setNoticeTimer }) {
  return {
    beginTurn() {
      renderHeader()
      live.phase = 'streaming'
      live.text = ''
      live.reasoning = ''
      live.turnEntries = null
      live.surfaces = []
      bump()
      syncBody()
    },
    pushText(delta) {
      live.text += delta
      syncBody()
    },
    /** 思维链增量：与正文分开累积，PanelBody 用独立的「思考」行呈现。 */
    pushReasoning(delta) {
      live.reasoning += delta
      syncBody()
    },
    endStream() {
      live.phase = 'idle'
      bump()
      syncBody()
    },
    beginTurnEntries(entries) {
      live.turnEntries = entries
      bump()
      syncBody()
    },
    syncTurnEntry() {
      bump()
      syncBody()
    },
    finishTurn() {
      live.turnEntries = null
      live.surfaces = []
      bump()
      syncBody()
    },
    /** A2UI 线报落地（agent 解析产出 / 确认卡结算）；返回本轮新建 surfaceId 列表 */
    applyA2ui(messages) {
      if (!Array.isArray(messages) || !messages.length) return []
      const before = new Set(host.processor.getSurfaces().keys())
      host.apply(messages)
      const created = [...host.processor.getSurfaces().keys()].filter((sid) => !before.has(sid))
      live.surfaces.push(...created)
      bump()
      syncBody()
      return created
    },
    /** agent 侧 A2UI 请求处理器（绑定本 host 的渲染器能力；每 run 新建保持会话级状态） */
    a2uiProcessor() {
      try { return host.createRequestState() } catch { return null }
    },
    /** 工具结果注入本轮全部 live surfaces 的 dataModel /toolResults/<i> */
    injectToolResult(toolIndex, structured) {
      const targets = [...new Set(live.surfaces)]
      for (const surfaceId of targets) host.injectToolResult(surfaceId, toolIndex, structured)
    },
    /** 取走累积线报（持久化进 message.a2ui 后清账） */
    takeA2ui() {
      const out = host.ledger.splice(0, host.ledger.length)
      return out
    },
    confirm({ callId, name, args, target, signal, title, summary, onOpenInEditor: openSql }) {
      if (panel.hidden) {
        getAgent()?.stop()
        return Promise.resolve(false)
      }
      const card = host.createConfirmSurface({ callId, name, args, target, signal, title, summary, onOpenInEditor: openSql || openInEditor })
      live.surfaces.push(card.surfaceId)
      bump()
      syncBody()
      return card.promise
    },
    notice: (message) => {
      clearNotice()
      live.notice = String(message || '')
      bump()
      syncBody()
      setNoticeTimer(setTimeout(() => { clearNotice(); syncBody() }, 6000))
    },
    openInEditor,
    done: () => {
      setRunning(false)
      renderHeader()
      bump()
      syncBody()
    }
  }
}
