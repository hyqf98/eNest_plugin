/**
 * index.mjs — @enest/ai-assistant 对外入口。
 * 业务插件的唯一接线入口是 createAiAssistant(options)；其余导出供插件自己的设置页、
 * 工作台桥接等直接复用通用能力（供应商管理、会话存储、上下文模型）。
 */

export { createAiAssistant, getOptions, clipboardWrite } from './assistant.mjs'
export { initAiPanel } from './panel/index.mjs'
// 通用对话循环：给「有工具、有作用域」的工作台插件（中间件、SSH）直接用；数据库用自己的 agent.mjs
export { createToolAgent, toolAgentOptions } from './toolAgent.mjs'
export {
  loadSessions, sessionIndex, getSession, createSession, deleteSession,
  renameSession, persistSession, autoTitle, relativeTime, flushSessions
} from './sessions.mjs'
export {
  effortName, normalizeBaseUrl, listProviders, defaultProvider, activeProvider,
  activeReasoningEffort, saveProvider, removeProvider, setDefaultProvider, fetchModels,
  toolsPayload, chat
} from './models.mjs'
export { mountModelMenu } from './modelMenu.mjs'
// 即插即用的供应商设置区块：插件在自己的设置页里留个容器挂上去
export { mountProviderSettings } from './providerSettings.mjs'
export { isWriteCall, approvalTitle, summarizeArgs } from './confirm.mjs'
export {
  AI_CONTEXT_VERSION, AI_CONTEXT_LIMITS, AI_CONTEXT_KINDS, normalizeAiContext,
  contextKindLabel, defaultContextPrompt, contextSummary, contextDetailRows,
  contextModelBlock, contextConversationLine
} from './context.mjs'
export { REASONING_EFFORTS } from './constants.mjs'
