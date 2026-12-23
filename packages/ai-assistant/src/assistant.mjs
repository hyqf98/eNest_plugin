/**
 * assistant.mjs — AI 助手通用层的实例入口。
 * createAiAssistant(options) 由业务插件在启动时调用一次，把宿主对象、存储命名空间、偏好读写、
 * 工具、上下文解释、确认流程和可见性判断交给通用层；面板与各模块统一经 getOptions() 取依赖，
 * 不再直接 import 任何业务插件的代码。未创建实例就使用面板属于接线错误，直接抛出。
 */

let current = null

/**
 * @param {object} options
 * @param {object} options.host 宿主对象（window.enest 一类）：net.fetch / net.onChunk / storage / vault / clipboard
 * @param {string} options.namespace 存储键前缀，如 'db' / 'mw' / 'ssh'
 * @param {{ get(key: string): any, set(key: string, value: any): void }} options.prefs 读写 aiModelProviderId / aiReasoningEffort
 * @param {object} options.agent 对话循环：面板经它创建循环并取当前作用域。
 *   { create(ui), setBound(id, scope), getBound(), getBoundScope() }；
 *   数据库传自己的 agent.mjs，其他插件用 toolAgentOptions({ toolDefs, runTool, systemPrompt, ... }) 生成。
 * @param {object} options.context 作用域解释：scopes / scopeOf（面板用它们列连接、解释会话归属）；
 *   items / describe / systemPrompt 由插件自己的循环使用，面板不读。
 * @param {{ plan(text: string, dialect: string, options?: object): any[], mask(text: string, dialect: string, keepIdentifiers?: boolean): string } | null} options.confirm
 *   只给确认卡的 db_query 分支解析 SQL 用；没有 SQL 确认需求的插件传 null。
 * @param {() => boolean} options.isVisible 面板是否可见（控制滚动跟随等）
 * @param {() => void} [options.openSettings] 面板模型菜单里「配置供应商」的回调，由插件打开自己的设置页并定位到 AI 区。
 *   不给时回落为派发 database-open-settings 事件（数据库插件在监听）。
 * @param {object} [options.copy] 面板文案。非数据库插件用它换掉写死的数据库说法：
 *   { panelLabel, placeholder, emptyHint, suggestions: { unbound: string[], bound: (connection) => string[] } }。
 *   每一项都可省略，省略的就是数据库默认文案（数据库不传，行为不变）。
 */
export function createAiAssistant(options) {
  current = options
  return {
    configure(next) {
      current = { ...(current || {}), ...(next || {}) }
      return current
    },
    getOptions() {
      return current
    }
  }
}

/** 包内各模块读取当前实例依赖的唯一入口。 */
export function getOptions() {
  if (!current) throw new Error('AI 助手尚未初始化：请先在插件启动时调用 createAiAssistant(options)')
  return current
}

/** 写剪贴板；宿主接口缺失或调用失败时返回 false，不抛出（与各插件原有的 clipboardWrite 行为一致）。 */
export async function clipboardWrite(text) {
  try {
    return await getOptions().host?.clipboard?.writeText?.(text)
  } catch {
    return false
  }
}
