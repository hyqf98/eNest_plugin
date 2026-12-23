/**
 * ai/tools.mjs — SSH AI 助手的工具定义。
 *
 * 取舍：只读能力全部给（连接、资源、进程 / 端口 / 服务、远程目录、文件内容、命令历史）；
 * 写操作只开放「执行一条命令」，且每一条都先给用户看、确认后才执行。
 * 删文件、改权限、写文件、发信号、改服务这些**不给内置助手**——它们的破坏面大且不可撤销，
 * 需要时用户走 MCP 或自己操作。sessionKey 式的会话标识由本模块按当前会话补上，模型不填。
 */

export const TOOL_DEFS = [
  {
    name: 'ssh_profiles_list',
    description: '列出所有已保存的 SSH 连接：名称、环境、用户、主机、端口、认证方式、是否收藏、上次连接时间。',
    parameters: { type: 'object', properties: {}, required: [] },
    read: true,
  },
  {
    name: 'ssh_sessions_list',
    description: '列出当前打开的终端会话（哪些服务器正连着）。',
    parameters: { type: 'object', properties: {}, required: [] },
    read: true,
  },
  {
    name: 'ssh_resources',
    description: '读取一台服务器的实时资源：CPU、内存、磁盘、网络、负载、运行时长、进程数、温度。回答"这台机器现在怎么样"用这个。',
    parameters: { type: 'object', properties: { profileId: { type: 'string', description: '连接 id，省略则取当前会话的服务器' } }, required: [] },
    read: true,
  },
  {
    name: 'ssh_processes',
    description: '列出一台服务器上的进程：pid、名称、用户、CPU、内存、启动时间。',
    parameters: { type: 'object', properties: { profileId: { type: 'string' } }, required: [] },
    read: true,
  },
  {
    name: 'ssh_ports',
    description: '列出一台服务器上监听的端口：协议、地址、端口、对应进程。',
    parameters: { type: 'object', properties: { profileId: { type: 'string' } }, required: [] },
    read: true,
  },
  {
    name: 'ssh_services',
    description: '列出一台服务器上的系统服务及状态。',
    parameters: { type: 'object', properties: { profileId: { type: 'string' } }, required: [] },
    read: true,
  },
  {
    name: 'ssh_sftp_list',
    description: '列出一台服务器上的一个目录：名称、类型（文件 / 目录）、大小、修改时间。',
    parameters: { type: 'object', properties: { profileId: { type: 'string' }, path: { type: 'string', description: '目录的绝对路径，默认 ~' } }, required: [] },
    read: true,
  },
  {
    name: 'ssh_file_read',
    description: '读一台服务器上的一个文本文件的内容（只读，不会修改）。',
    parameters: { type: 'object', properties: { profileId: { type: 'string' }, path: { type: 'string', description: '文件的绝对路径' } }, required: ['path'] },
    read: true,
  },
  {
    name: 'ssh_history',
    description: '查看用户在某台服务器上最近敲过的命令（需要用户开了"记录历史"）。',
    parameters: { type: 'object', properties: { profileId: { type: 'string' }, limit: { type: 'integer', description: '最多几条，默认 20' } }, required: [] },
    read: true,
  },
  {
    name: 'ssh_snippets',
    description: '列出用户保存的常用命令片段。',
    parameters: { type: 'object', properties: {}, required: [] },
    read: true,
  },
  /* ── 写操作：唯一的一个，每条都先确认 ── */
  {
    name: 'ssh_exec',
    description: '在一台服务器上执行一条 shell 命令并返回输出。这是写操作：命令会原样给用户看，用户确认后才执行。不要用它绕过确认，也不要一次拼多条命令。',
    parameters: {
      type: 'object',
      properties: {
        profileId: { type: 'string', description: '在哪台服务器上执行，省略则取当前会话' },
        command: { type: 'string', description: '要执行的命令，一条，不加换行' },
        timeoutMs: { type: 'integer', description: '超时毫秒数，默认 30000，最大 120000' },
      },
      required: ['command'],
    },
    needsConfirm: true, write: true,
  },
]

/** 内置助手对当前连接全部可见（SSH 没有驱动能力差异）；只读连接不开放写操作 */
export function visibleTools(scope) {
  return TOOL_DEFS.filter(tool => !(tool.write && scope?.readOnly))
}

/** 给对话循环的工具定义：扁平的 { name, description, parameters, needsConfirm }。
 *  循环按 name 找定义、按 needsConfirm 决定要不要先问用户；翻成 OpenAI 的 function 格式由共享包的
 *  toolsPayload 做，这里不要多包一层（包了循环就按 name 找不到，执行命令前的确认也会被跳过）。 */
export function toolsForModel(scope) {
  return visibleTools(scope).map(tool => ({ name: tool.name, description: tool.description, parameters: tool.parameters, needsConfirm: !!tool.needsConfirm }))
}

export function toolOf(name) {
  return TOOL_DEFS.find(tool => tool.name === name) || null
}
