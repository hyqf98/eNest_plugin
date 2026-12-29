/** 托盘只取当前内核的运行快照，既不恢复历史会话，也不启动新的内核。 */
import { randomUUID } from 'node:crypto'
import { request as http } from 'node:http'
import { request as https } from 'node:https'

interface Task {
  title: string
  source: 'web' | 'quick' | 'subagent'
  startedAt?: number
  updatedAt?: number
  phase?: string
}

function displayTitle(value: unknown, id: string): string {
  const title = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  if (title && !/(?:[a-z]+:\/\/|(?:^|\s)(?:[a-z]:[\\/]|\/|~\/)|(?:token|api[_-]?key|secret)\s*[:=]|\bsk-[\w-]{10,})/i.test(title)) return title.slice(0, 80)
  return '会话 ' + id.replace(/[^a-z0-9]/gi, '').slice(-6)
}

/** 每个快速对话进程独立记录状态，退出后整组失效。只采集会话标题和阶段，不读取消息正文。 */
export class QuickTasks {
  private readonly active = new Map<string, Task>()
  private readonly titles = new Map<string, string>()
  private readonly children = new Set<string>()

  notify(method: string, params: Record<string, unknown>): void {
    // 子会话创建和运行是两个独立事件，先收到哪一个都只统计已经运行的会话。
    if (method === 'subagent.started' || method === 'subagent.finished') {
      const child = params.childSessionId
      if (typeof child !== 'string' || !child || child.length > 256) return
      if (method === 'subagent.finished') {
        this.children.delete(child)
        this.active.delete(child)
        this.titles.delete(child)
      } else {
        this.children.add(child)
        const task = this.active.get(child)
        if (task) task.source = 'subagent'
      }
      return
    }
    const id = params.sessionId
    if (typeof id !== 'string' || !id || id.length > 256) return
    const task = this.active.get(id)
    if (method === 'session.status') {
      if (params.status !== 'running') this.active.delete(id)
      else if (!task) this.active.set(id, {
        title: this.titles.get(id) || displayTitle(null, id),
        source: this.children.has(id) ? 'subagent' : 'quick',
        startedAt: Date.now()
      })
      return
    }
    if (method !== 'session.event') return
    const event = params.event as { type?: string; data?: { title?: unknown } } | undefined
    if (event?.type === 'session/title') {
      const title = displayTitle(event.data?.title, id)
      if (this.titles.size >= 128) this.titles.delete(this.titles.keys().next().value!)
      this.titles.set(id, title)
      if (task) task.title = title
    }
    if (!task) return
    switch (event?.type) {
      case 'tool/call': task.phase = '调用工具'; break
      case 'step/start': case 'assistant/message': task.phase = '生成回复'; break
      // 同一运行状态可能连续处理多轮，只有 session.status 能结束计时。
      case 'tool/result': case 'turn/start': case 'turn/end': task.phase = '处理中'; break
    }
  }

  list(): Task[] { return [...this.active.values()] }
}

interface WebProcess { readyUrl?: string; port: number }
interface SessionRow {
  sessionId?: string
  running?: boolean
  updatedAt?: number
  origin?: string
  projections?: { values?: { title?: unknown } }
}

// 只通过已获宿主授权的本机子进程连接。授权回执仅在这一进程存活期间复用。
const connections = new WeakMap<WebProcess, string>()
function localRequest(endpoint: URL, path: string, signal: AbortSignal, post?: { cookie: string; body: string }) {
  const request = endpoint.protocol === 'https:' ? https : http
  return new Promise<{ status?: number; cookie?: string; body: string }>((resolve, reject) => {
    const req = request({
      hostname: endpoint.hostname === '[::1]' ? '::1' : '127.0.0.1', port: endpoint.port, agent: false, path, signal,
      method: post ? 'POST' : 'GET',
      headers: { host: endpoint.host, ...(post ? { cookie: post.cookie, 'content-type': 'application/json' } : {}) }
    }, res => {
      const chunks: Buffer[] = []
      let size = 0
      res.on('error', reject)
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > 2 * 1024 * 1024) res.destroy(new Error('DSH 会话快照过大'))
        else chunks.push(chunk)
      })
      // /connect 返回重定向及连接凭据。只接收凭据，永不跟随重定向。
      res.on('end', () => resolve({ status: res.statusCode, cookie: res.headers['set-cookie']?.[0]?.split(';')[0], body: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    req.end(post?.body)
  })
}

export async function webTasks(web: WebProcess, lifetime: AbortSignal): Promise<Task[]> {
  const endpoint = new URL(web.readyUrl!)
  const token = endpoint.searchParams.get('token')
  if (!token || !['http:', 'https:'].includes(endpoint.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname)
    || Number(endpoint.port) !== web.port) throw new Error('DSH 本地服务未就绪')
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(1500)])
  let cookie = connections.get(web)
  if (!cookie) {
    const response = await localRequest(endpoint, '/connect?' + new URLSearchParams({ token, interactions: 'none' }), signal)
    if (response.status !== 302 || !response.cookie) throw new Error('DSH 本地连接不可用')
    cookie = response.cookie
    connections.set(web, cookie)
  }
  const rpcId = randomUUID()
  const body = JSON.stringify({ type: 'client-request', rpcId, method: 'session/list', payload: { args: { _request: {} } } })
  const response = await localRequest(endpoint, '/api/session/list', signal, { cookie, body })
  if (response.status === 401) connections.delete(web)
  if (response.status !== 200) throw new Error('DSH 会话查询失败')
  const reply = JSON.parse(response.body)
  const rows: SessionRow[] = reply?.result?.value?.items
  if (reply?.rpcId !== rpcId || reply.result?.ok !== true || !Array.isArray(rows)) throw new Error('DSH 会话快照不可用')
  const tasks: Task[] = []
  for (const row of rows) {
    if (row?.running !== true || typeof row.sessionId !== 'string') continue
    tasks.push({
      title: displayTitle(row.projections?.values?.title, row.sessionId),
      source: row.origin === 'subagent' ? 'subagent' : 'web',
      updatedAt: Number.isSafeInteger(row.updatedAt) ? row.updatedAt : undefined
    })
  }
  return tasks
}
