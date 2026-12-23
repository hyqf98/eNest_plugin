/**
 * ai/index.mjs — SSH AI 助手的装配：把工具执行、提示词、作用域交给共享包的通用对话循环，
 * 并提供右栏「助手」视图的开关。业务在 tools.mjs / context.mjs / bridge.mjs，通用能力来自 @enest/ai-assistant。
 * 工具只对已打开的终端会话生效：没登录的服务器读不到也执行不了，这是有意的（不替用户开连接）。
 */
import { createAiAssistant, toolAgentOptions } from '@enest/ai-assistant'
import { toolOf, visibleTools, toolsForModel } from './tools.mjs'
import { scopes, scopeOf, currentScope, systemPrompt } from './context.mjs'
import { globalStore, globalBridge, configure, listProfiles, listSessions, readResources, listProcesses, listPorts, listServices, listDirectory, readFile, readHistory, listSnippets, execCommand } from './bridge.mjs'

let assistant = null
let panelRoot = null
let panelOpen = false

/** 把工具调用翻成对宿主的请求。写操作（ssh_exec）走到这里时已经过了用户确认。
 * 模型没指定服务器时回落到当前作用域（正在看的那台）；作用域也没有就报错，不替用户挑一台。 */
async function executeTool(name, args, scope) {
  const tool = toolOf(name)
  if (!tool) throw new Error(`未知工具：${name}`)
  const a = args || {}
  if (!visibleTools(scope).some(item => item.name === name)) throw new Error('当前连接不支持这个操作')
  const needsProfile = !['ssh_profiles_list', 'ssh_sessions_list', 'ssh_snippets'].includes(name)
  const profileId = a.profileId || scope?.id
  if (needsProfile && !profileId) throw new Error('没有选中的服务器：请先打开一个 SSH 连接')
  switch (name) {
    case 'ssh_profiles_list': return listProfiles().then(list => list.map(({ id, name, env, username, host, port, authType, favorite, lastConnectedAt }) => ({ id, name, env, username, host, port, authType, favorite, lastConnectedAt })))
    case 'ssh_sessions_list': return listSessions()
    case 'ssh_resources': return readResources(profileId)
    case 'ssh_processes': return listProcesses(profileId)
    case 'ssh_ports': return listPorts(profileId)
    case 'ssh_services': return listServices(profileId)
    case 'ssh_sftp_list': return listDirectory(profileId, a.path)
    case 'ssh_file_read': return readFile(profileId, a.path)
    case 'ssh_history': return readHistory(profileId, a.limit)
    case 'ssh_snippets': return listSnippets()
    case 'ssh_exec': return execCommand(profileId, String(a.command || ''), a.timeoutMs)
    default: throw new Error(`未知工具：${name}`)
  }
}

/** 写操作的确认卡文案。执行命令是唯一会改动机器状态的操作：命令原样给用户看，不截断、不改写，
 * 并写明在哪台机器上执行。用户只凭这张卡决定批不批准。 */
function confirmText(name, args, scope) {
  const a = args || {}
  if (name === 'ssh_exec') {
    const targetScope = scopeOf(a.profileId) || scope
    const where = targetScope ? `${targetScope.username}@${targetScope.host}${targetScope.port !== 22 ? ':' + targetScope.port : ''}` : '当前会话'
    const extra = a.timeoutMs ? `  超时 ${a.timeoutMs} ms` : ''
    return { title: '在服务器上执行命令', summary: `${String(a.command || '').trim()}${extra}`, target: where }
  }
  return { title: '执行写操作', summary: '', target: scope?.label || '' }
}

export function createSshAssistant(host) {
  if (assistant) return assistant
  configure({ host })
  const store = globalStore()
  assistant = createAiAssistant({
    host,
    namespace: 'ssh',
    prefs: {
      get: key => store?.state.ui?.[key],
      set: (key, value) => store?.setUi({ [key]: value }),
    },
    // 对话循环：通用循环 + SSH 的工具与提示词。面板经它跑每一轮对话
    agent: toolAgentOptions({
      scopeOf,
      currentScope,
      toolDefs: scope => toolsForModel(scope),
      runTool: (name, args, scope) => executeTool(name, args, scope),
      systemPrompt,
      confirmText,
      noProviderText: () => '尚未配置 AI 模型供应商，请到 SSH 设置 → AI 助手添加。',
    }),
    // 面板用 scopes / scopeOf 列服务器、解释会话归属
    context: { scopes, scopeOf },
    // SSH 没有 SQL 要解析，执行命令的确认由循环按工具的 needsConfirm 触发
    confirm: null,
    isVisible: () => panelOpen,
    // 面板文案：共享包默认说的是数据库（「这个库有哪些表」），换成 SSH 的说法
    copy: {
      panelLabel: 'AI SSH 助手',
      placeholder: '问点什么，例如：这台机器磁盘还剩多少？',
      emptyHint: '选好服务器并打开终端后直接提问，我会调用 SSH 工具作答。',
      suggestions: {
        unbound: ['有哪些服务器', '常用命令有哪些'],
        bound: scope => ['这台机器的资源占用怎么样', '有哪些服务在监听端口', `${scope.host} 的磁盘还剩多少`],
      },
    },
    // 面板模型菜单的「配置供应商」：跳到设置页的 AI 分区（供应商列表由共享包的 mountProviderSettings 渲染）。
    // 打开设置页的函数在 workbench/index.js 的闭包里，它挂在了工作台桥上；这里经 globalBridge() 取，两边不互相 import
    openSettings: () => globalBridge()?.openSettingsPage?.('ai'),
  })
  return assistant
}

/** 右栏「助手」视图的开关：第一次打开时才加载面板模块（它带着 echarts / mermaid）。
 *  initAiPanel 返回的是面板控制器：它只负责创建并挂到挂载点（此时是隐藏的），
 *  要再调 attach(容器) 才会显示，关闭用 detach() 摘下并隐藏。两个成对使用。
 *
 *  单飞：加载面板要等动态 import，这段时间里再来的调用（用户连点、启动时自动进入 + 用户又点一次）
 *  必须复用同一次，否则会建出两个面板控制器抢同一个挂载点，后一个把前一个的界面清掉。 */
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
  if (!assistant) throw new Error('AI 助手还没装配，先调 createSshAssistant')
  const mountEl = document.getElementById('ssh-ai-body')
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
  document.getElementById('app')?.setAttribute('data-ai-open', String(next))
  const body = document.getElementById('ssh-ai-body')
  if (body) body.hidden = !next
  const button = document.getElementById('rail-ai')
  if (button) button.setAttribute('aria-pressed', String(next))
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
