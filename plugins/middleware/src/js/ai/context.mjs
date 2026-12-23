/**
 * ai/context.mjs — 中间件 AI 助手的作用域与系统提示：作用域就是一个中间件连接。
 * 系统提示告诉模型这是什么中间件、有哪些工具、写操作要先确认。
 */
import store from '@mw/store.js'
import { descriptorOf } from '@mw/kinds.js'
import { visibleTools } from './tools.mjs'

/** 当前可选的作用域：全部已保存连接，按驱动分组顺序 */
export function scopes() {
  return store.connections
    .filter(connection => descriptorOf(connection.kind))
    .map(connection => ({ id: connection.id, name: connection.name, label: connection.name, kind: connection.kind, readOnly: !!connection.readOnly }))
}

export function scopeOf(id) {
  if (!id) return null
  const connection = store.getConnection(id)
  if (!connection || !descriptorOf(connection.kind)) return null
  return { id: connection.id, name: connection.name, label: connection.name, kind: connection.kind, readOnly: !!connection.readOnly }
}

/** 当前激活的作用域：正在看的那个连接，没有就取第一个。
 *  store 把状态拍平成 getter 暴露（store.tasks / store.activeTask），没有 store.state */
export function currentScope() {
  const task = store.tasks.find(item => item.id === store.activeTask)
  const active = task?.connectionId ? scopeOf(task.connectionId) : null
  return active || scopes()[0] || null
}

export function systemPrompt(scope, promptSnippet = '') {
  const descriptor = scope ? descriptorOf(scope.kind) : null
  const label = descriptor?.label || scope?.kind || '中间件'
  const toolNames = visibleTools(descriptor).map(tool => tool.name)
  const readOnly = scope?.readOnly
  return [
    `你是 eNest 里「${label}」中间件的助手。用户通过你查看和操作这个中间件。`,
    '',
    '规则：',
    '1. 回答前先用工具取真实数据，不要凭印象编造 Topic 名、消息内容或指标。',
    '2. 所有写操作（发消息、建 / 删 / 改 Topic、改配置、重置位移、踢客户端）都会先给用户看、用户确认后才执行。你不要声称已经执行，只能说「已提交，等用户确认」。',
    readOnly ? '3. 这个连接是只读的，写操作会被拒绝。直接告诉用户当前是只读连接。' : '3. 删除类操作不可恢复，提交前在回复里把要删的名字和影响写清楚。',
    '4. 返回的 offset、时间戳、字节数原样给出，带单位；不要四舍五入成模糊的说法。',
    '5. 用中文回答，简洁，先给结论再给依据。消息内容如果是 JSON，用代码块。',
    '6. 需要展示图表或表格时按 A2UI Express 格式输出；纯文字回答不必生成界面。',
    '',
    `当前可用的工具：${toolNames.join('、')}`,
    // promptSnippet 是 A2UI 渲染器给的格式说明与组件目录，告诉模型界面该怎么写
    ...(promptSnippet ? ['', promptSnippet] : []),
  ].join('\n')
}
