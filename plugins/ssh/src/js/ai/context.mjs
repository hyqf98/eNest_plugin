/**
 * ai/context.mjs — SSH AI 助手的作用域与系统提示：作用域就是一个已保存的 SSH 连接（一台服务器）。
 * 系统提示告诉模型这是哪台机器、有哪些工具、执行命令要先确认。
 */
import { globalStore } from './bridge.mjs'

/** 当前可选的作用域：全部已保存连接，收藏的在前 */
export function scopes() {
  const store = globalStore()
  if (!store) return []
  return store.state.profiles
    .filter(profile => profile && profile.id && profile.host)
    .map(profile => ({ id: profile.id, name: profile.name || profile.host, label: profile.name || profile.host, host: profile.host, username: profile.username, port: Number(profile.port) || 22, env: profile.env, readOnly: !!profile.readOnly, favorite: !!profile.favorite }))
    .sort((a, b) => Number(b.favorite) - Number(a.favorite))
}

export function scopeOf(id) {
  if (!id) return null
  const store = globalStore()
  const profile = store?.findProfile?.(id)
  if (!profile || !profile.host) return null
  return { id: profile.id, name: profile.name || profile.host, label: profile.name || profile.host, host: profile.host, username: profile.username, port: Number(profile.port) || 22, env: profile.env, readOnly: !!profile.readOnly, favorite: !!profile.favorite }
}

/** 当前激活的作用域：活动终端会话所在的服务器，没有就取第一个 */
export function currentScope() {
  const store = globalStore()
  const bridge = globalThis.SshWorkbenchBridge
  const active = bridge?.activeSession?.()
  const fromSession = active?.profileId && active.kind !== 'local' ? scopeOf(active.profileId) : null
  return fromSession || scopes()[0] || null
}

export function systemPrompt(scope, promptSnippet = '') {
  const target = scope ? `${scope.username}@${scope.host}${scope.port !== 22 ? ':' + scope.port : ''}` : 'SSH'
  return [
    `你是 eNest 里管理 SSH 服务器的助手。当前在跟「${scope?.label || target}」（${target}）打交道。`,
    '',
    '规则：',
    '1. 回答"这台机器怎么样"先用 ssh_resources 取真实数据，不要编造 CPU、内存、磁盘数字。',
    '2. 执行命令是写操作：每一条命令都会原样给用户看，用户确认后才执行。你不要声称已经执行，只能说「已提交，等用户确认」。',
    '3. 一次只提交一条命令，不要用 && 、; 、| 把多条拼在一起，也不要把 rm -rf、mkfs、dd、shutdown 这类不可逆命令包在管道里。',
    scope?.readOnly ? '4. 这个连接是只读的，不能执行命令。直接告诉用户当前是只读连接。' : '4. 看文件、看目录、看进程都走只读工具，不要为了"看一下"去执行 cat / ls / ps。',
    '5. 用中文回答，简洁，先给结论再给依据。命令输出如果是表格或代码，用代码块原样给出。',
    '6. 需要展示图表时按 A2UI Express 格式输出；纯文字回答不必生成界面。',
    // promptSnippet 是 A2UI 渲染器给的格式说明与组件目录，告诉模型界面该怎么写
    ...(promptSnippet ? ['', promptSnippet] : []),
  ].join('\n')
}
