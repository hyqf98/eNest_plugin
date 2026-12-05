/**
 * mcp/shared.js — MCP 处理器共用的响应封装、入参规整、截断与确认校验
 *
 * 安全约束（docs/developer/mcp.md）：
 * - 执行阶段限时 60s、结果 ≤1MiB；exec 与 files.read/docker logs 在各工具族里兜底截断，
 *   截断时置 truncated 标记让调用方收窄范围。
 * - 绝不弹交互框：这里没有任何 prompt / pick 调用。
 */

export const TEXT_CAP = 700 * 1024 // 单段文本截断线：给 1MiB JSON 封装留余量
export const EXEC_CAP = 400 * 1024 // exec 的 stdout+stderr 共享预算（两段合计须低于 TEXT_CAP）
export const LIST_CAP = 2000 // system.* / sftp.list 条目上限，超出截断并标记

/** connect 成功后记录默认会话，供后续工具省略 sessionId（模块级，跨工具族共享） */
export const lastSession = { sessionId: '' }

export const ok = (text, structured) => ({
  content: [{ type: 'text', text }],
  ...(structured !== undefined ? { structuredContent: structured } : {}),
})

export const err = (message) => ({ isError: true, content: [{ type: 'text', text: message }] })

/** 动作函数 → handler：业务校验失败与远端错误统一为 isError 文本 */
export function wrap(run) {
  return async (args) => {
    try {
      return await run(args || {})
    } catch (error) {
      return err('执行失败：' + String((error && error.message) || error || '未知错误'))
    }
  }
}

export function str(value, max) {
  if (value == null) return ''
  const text = typeof value === 'string' ? value : String(value)
  return max ? text.slice(0, max) : text
}

/** 截断长文本：返回 { text, truncated } */
export function capText(value) {
  const text = String(value ?? '')
  return text.length > TEXT_CAP ? { text: text.slice(0, TEXT_CAP), truncated: true } : { text, truncated: false }
}

/** 按 cap 截断字符串并报告实际用量 */
export function takeShare(value, cap, used) {
  const text = String(value ?? '')
  const room = Math.max(0, cap - used)
  return { text: text.slice(0, room), truncated: text.length > room, length: text.length }
}

/** 列表截断：返回 { items, truncated } */
export function capList(value) {
  const items = Array.isArray(value) ? value : []
  return items.length > LIST_CAP ? { items: items.slice(0, LIST_CAP), truncated: true } : { items, truncated: false }
}

export function ensureSession(args) {
  const sessionId = str(args.sessionId, 128) || lastSession.sessionId
  if (!sessionId) throw new Error('当前没有已连接的 SSH 会话，请先调用 connect')
  return sessionId
}

/** workbench 复合通道：host.ssh.workbench({ action, sessionId, ...values }) */
export function workbench(api, action, values) {
  const raw = api.raw
  if (!raw?.ssh?.workbench) throw new Error('请更新 eNest 以使用 SSH 工作台')
  return raw.ssh.workbench({ action, ...values })
}

export function requireConfirmed(args, what) {
  if (args.confirmed !== true) {
    throw new Error('该操作需要确认：请核对目标后以 confirmed:true 重新调用（' + what + '）')
  }
}
