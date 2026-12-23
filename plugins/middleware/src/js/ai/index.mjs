/**
 * ai/index.mjs — 中间件 AI 助手的装配：把工具执行、提示词、作用域交给共享包的通用对话循环，
 * 并提供右侧面板的开关。业务本身在 tools.mjs / context.mjs，通用能力来自 @enest/ai-assistant。
 */
import api from '@mw/api.js'
// host() 只在 api/bridge.js 里导出，api.js 没有转出去（api/index.js 的导出清单里没有它）
import { host } from '@mw/api/bridge.js'
import store from '@mw/store.js'
import { descriptorOf } from '@mw/kinds.js'
import { normalizeRequest, checkDelivery } from '@mw/protocol.js'
import { createAiAssistant, toolAgentOptions } from '@enest/ai-assistant'
import { toolOf, visibleTools, toolsForModel } from './tools.mjs'
import { scopes, scopeOf, systemPrompt } from './context.mjs'

let assistant = null
let panelRoot = null
let panelOpen = false

/** 当前连接的驱动描述符：工具列表按它的能力过滤 */
function descriptorOfScope(scope) {
  return scope?.kind ? descriptorOf(scope.kind) : null
}

/** 把工具调用翻成后端请求。写操作走到这里时已经过了用户确认。
 *  会话键、只读判定、参数翻译都和页面走同一套：sessionKeyFor 按当前模式（主窗口 / Quick 小窗）给键，
 *  normalizeRequest 把表单字段翻成后端契约。页面改了这里自动跟着变，不会出现页面能删、AI 删不掉。 */
async function executeTool(name, args, scope) {
  const tool = toolOf(name)
  if (!tool) throw new Error(`未知工具：${name}`)
  if (!scope?.id) throw new Error('没有选中的中间件连接')
  const descriptor = descriptorOfScope(scope)
  if (!visibleTools(descriptor).some(item => item.name === name)) {
    throw new Error(`${descriptor?.label || scope.kind} 不支持这个操作`)
  }
  const { sessionKeyFor, currentMode } = await import('@mw/tabs.js')
  const mode = currentMode()
  if (tool.write && (scope.readOnly || mode === 'quick')) {
    throw new Error(scope.readOnly ? '当前连接是只读的，不能执行写操作' : 'Quick 小窗里是只读的，不能执行写操作')
  }
  await ensureConnected(scope.id)
  const request = normalizeRequest(tool.action, tool.extra(args || {}), scope.kind)
  const result = await api.mw(tool.action, { ...request, sessionKey: sessionKeyFor(scope.id), surface: mode })
  // 发消息 / 重发：驱动可能「没报错但没送达」，按页面的同一套规则检查
  if (tool.action === 'messages.send' || tool.action === 'messages.resend') checkDelivery(result)
  return result ?? { ok: true }
}

/** 工具执行前确保这个连接有会话；没有就按用户点开连接的流程开一个 */
async function ensureConnected(connectionId) {
  const { ensureSession } = await import('@mw/tabs.js')
  const info = await ensureSession(connectionId)
  if (info == null) throw new Error('连接已删除或不可用')
  return info
}

/** 写操作的确认卡文案：把要执行的动作写成用户看得懂的一句话。标题说做什么，摘要列出关键参数。 */
function confirmText(name, args, scope) {
  const a = args || {}
  const title = {
    mw_messages_send: '发送消息',
    mw_topic_create: '创建 Topic',
    mw_topic_delete: '删除 Topic',
    mw_topic_update: '修改 Topic 配置',
    mw_topic_purge: '清空 Topic 消息',
    mw_partitions_grow: '扩分区',
    mw_exchange_create: '创建交换机',
    mw_exchange_delete: '删除交换机',
    mw_binding_delete: '删除绑定',
    mw_config_alter: '修改配置',
    mw_group_reset_offsets: '重置消费组位移',
    mw_client_kick: '断开客户端',
    mw_messages_resend: '重新投递消息',
  }[name] || '执行写操作'
  const subject = a.name || a.topic || `${a.exchange || ''}${a.queue ? ` → ${a.queue}` : ''}` || a.groupId || a.clientId || ''
  const rest = Object.entries(a)
    .filter(([key]) => !['name', 'topic', 'exchange', 'queue', 'confirmed'].includes(key))
    .map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`)
    .join('  ')
  return { title, summary: [subject, rest].filter(Boolean).join('  '), target: scope?.label || '' }
}

export function createMiddlewareAssistant() {
  if (assistant) return assistant
  // store 把状态拍平成 getter 暴露（store.ui / store.tasks / store.activeTask），没有 store.state
  const currentScope = () => scopeOf(store.tasks.find(item => item.id === store.activeTask)?.connectionId) || scopes()[0] || null
  assistant = createAiAssistant({
    host: host(),
    namespace: 'mw',
    prefs: {
      get: key => store.ui?.[key],
      set: (key, value) => store.setUi(key, value),
    },
    // 对话循环：通用循环 + 中间件的工具与提示词。面板经它跑每一轮对话
    agent: toolAgentOptions({
      scopeOf,
      currentScope,
      toolDefs: scope => toolsForModel(descriptorOfScope(scope)),
      runTool: (name, args, scope) => executeTool(name, args, scope),
      systemPrompt,
      confirmText,
      noProviderText: () => '尚未配置 AI 模型供应商，请到中间件设置 → AI 助手添加。',
    }),
    // 面板用 scopes / scopeOf 列连接、解释会话归属
    context: { scopes, scopeOf },
    // 中间件没有 SQL 要解析，写操作确认由循环按工具的 needsConfirm 触发
    confirm: null,
    isVisible: () => panelOpen,
    // 面板文案：共享包默认说的是数据库（「这个库有哪些表」），换成中间件的说法
    copy: {
      panelLabel: 'AI 中间件助手',
      placeholder: '问点什么，例如：有哪些 Topic？',
      emptyHint: '选好连接后直接提问，我会调用中间件工具作答。',
      suggestions: {
        unbound: ['有哪些连接', '当前连接是什么中间件'],
        bound: scope => ['有哪些 Topic？', '消费组的堆积情况怎么样', `看一眼 ${scope.label} 的概览`],
      },
    },
    // 面板模型菜单的「配置供应商」：跳到设置页的 AI 分区（供应商列表由共享包的 mountProviderSettings 渲染）。
    // 和上面一样动态 import，避免 ai/index.mjs ↔ tabs.js 成环
    openSettings: async () => (await import('@mw/tabs.js')).openSettings('ai'),
  })
  return assistant
}

/** 右侧面板的开关：第一次打开时才加载面板模块（它带着 echarts / mermaid，不打开不加载）。
 *  initAiPanel 返回的是面板控制器：它只负责创建并挂到挂载点（此时是隐藏的），
 *  要再调 attach(容器) 才会显示，关闭用 detach() 摘下并隐藏。两个成对使用。
 *
 *  单飞：加载面板要等动态 import，这段时间里再来的调用（用户连点竖条格）必须复用同一次，
 *  否则会建出两个面板控制器抢同一个挂载点，后一个把前一个的界面清掉。 */
let panelTask = null
export function togglePanel(force) {
  const next = typeof force === 'boolean' ? force : !panelOpen
  if (panelTask) {
    // 正在开关：等它结束，再按这次的意图走一遍（那时会自己判断要不要动）
    return panelTask.then(() => togglePanel(next), () => togglePanel(next))
  }
  if (next === panelOpen) return Promise.resolve(panelOpen)
  panelTask = settlePanel(next).finally(() => { panelTask = null })
  return panelTask
}

async function settlePanel(next) {
  createMiddlewareAssistant()
  const mountEl = document.getElementById('mw-ai-body')
  if (next) {
    if (!panelRoot) {
      const { initAiPanel } = await import('@enest/ai-assistant')
      panelRoot = await initAiPanel({ mountEl, onHide: () => { void togglePanel(false) } })
    }
    panelRoot.attach(mountEl, { mode: 'dock', onHide: () => { void togglePanel(false) } })
  } else if (panelRoot) {
    panelRoot.cancelCurrent?.()
    panelRoot.detach()
  }
  // 状态只在成功后改：上面任何一步抛错，面板状态都停在原处，用户下次点还能重试
  // （并发请求由 panelTask 排队，不会读到这里的中间状态）
  panelOpen = next
  const rail = document.getElementById('mw-ai-rail')
  const pane = document.getElementById('mw-ai-pane')
  document.getElementById('app')?.setAttribute('data-ai-open', String(next))
  if (rail) rail.setAttribute('aria-pressed', String(next))
  if (pane) pane.hidden = !next
  return panelOpen
}

export function isPanelOpen() { return panelOpen }

/** 插件销毁：停掉对话、摘下面板、清掉共享包里的实例 */
export function disposeAssistant() {
  try { panelRoot?.detach?.() } catch { /* 面板已不在 */ }
  panelRoot = null
  assistant = null
  panelOpen = false
}
