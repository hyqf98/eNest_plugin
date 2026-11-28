type Message = { id: string; body: string; at?: number }
interface StreamEntry { id: string; message: Record<string, string> }
interface StreamClient {
  isOpen: boolean
  duplicate(): StreamClient
  connect(): Promise<unknown>
  destroy(): void
  on(event: string, handler: (value: unknown) => void): void
  subscribe(channel: string, listener: (message: string) => void): Promise<void>
  scan(cursor: string, options: { MATCH: string; TYPE: string; COUNT: number }): Promise<{ cursor: string; keys: string[] }>
  xRead(keys: { key: string; id: string }[], options: { BLOCK: number; COUNT: number }): Promise<Array<{ messages: StreamEntry[] }> | null>
  xRevRange(stream: string, end: string, start: string, opts: { COUNT: number }): Promise<StreamEntry[]>
  xInfoGroups(stream: string): Promise<unknown[]>
  xInfoConsumers(stream: string, group: string): Promise<unknown[]>
  xGroupCreate(stream: string, group: string, position: string, options: { MKSTREAM: boolean }): Promise<unknown>
  xGroupSetId(stream: string, group: string, position: string): Promise<unknown>
  xGroupDestroy(stream: string, group: string): Promise<unknown>
  xAdd(stream: string, id: string, values: Record<string, string>): Promise<string>
  publish(channel: string, message: string): Promise<number>
  pubSubChannels(pattern: string): Promise<string[]>
}
interface Handle { raw: unknown; readOnly: boolean; closed?: boolean }
interface Listener { client: StreamClient; mode: string; name: string; queue: Message[]; dropped: number; cursor: string; busy: boolean; error?: string; timer?: ReturnType<typeof setTimeout> }
const subscriptions = new WeakMap<Handle, Map<string, Listener>>()
const reads = new Set(['streams', 'history', 'groups', 'consumers', 'channels', 'listen.start', 'listen.poll', 'listen.stop'])
const writes = new Set(['group.create', 'group.reset', 'group.delete', 'append', 'publish'])

export function isRedisMessageViewWrite(action: string): boolean | undefined {
  return writes.has(action) ? true : reads.has(action) ? false : undefined
}

function text(value: unknown, max = 512): string {
  if (typeof value !== 'string' || !value || Buffer.byteLength(value) > max || value.includes('\0')) throw new Error('请输入有效且长度适当的内容')
  return value
}
function position(value: unknown): string {
  if (typeof value !== 'string' || !/^(?:\$|0|\d{1,20}-\d{1,20})$/.test(value)) throw new Error('位点必须是 $、0 或毫秒-序号')
  return value
}
function asMessage(entry: StreamEntry): Message {
  const pairs = Object.entries(entry.message).slice(0, 32).map(([key, value]) => [key.slice(0, 96), String(value).slice(0, 1024)])
  return { id: entry.id, body: JSON.stringify(Object.fromEntries(pairs)).slice(0, 4096) }
}
function printable(records: unknown[]): unknown[] {
  return records.slice(0, 128).map(record => Object.fromEntries(Object.entries(record || {}).slice(0, 32).map(([key, value]) => [key, String(value ?? '').slice(0, 512)])))
}
export function releaseRedisMessageScope(handle: Handle, token: string): void {
  const listeners = subscriptions.get(handle), item = listeners?.get(token)
  if (!item) return
  listeners!.delete(token); clearTimeout(item.timer); item.queue.length = 0
  if (item.client.isOpen) item.client.destroy()
  if (!listeners!.size) subscriptions.delete(handle)
}
export function closeRedisMessageView(handle: Handle): void {
  for (const token of subscriptions.get(handle)?.keys() || []) releaseRedisMessageScope(handle, token)
}
function keepAlive(handle: Handle, token: string, listener: Listener) {
  clearTimeout(listener.timer)
  listener.timer = setTimeout(() => { if (subscriptions.get(handle)?.get(token) === listener) releaseRedisMessageScope(handle, token) }, 60000)
  listener.timer.unref()
}

export async function redisMessageView(handle: Handle, view: string, action: string, raw: unknown, signal: AbortSignal, token: string): Promise<unknown> {
  signal.throwIfAborted()
  const write = isRedisMessageViewWrite(action)
  if (view !== 'messages' || write === undefined || !token || handle.closed || write && handle.readOnly) throw new Error('Redis 当前会话不允许此操作')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Redis 视图参数无效')
  const input = raw as Record<string, unknown>, client = handle.raw as StreamClient
  if (action === 'listen.stop') { releaseRedisMessageScope(handle, token); return true }
  if (action === 'listen.poll') {
    const listener = subscriptions.get(handle)?.get(token)
    if (!listener || listener.error) throw new Error(listener?.error || '监听已停止，请重新开始')
    if (listener.busy) throw new Error('已有一次监听读取正在进行')
    keepAlive(handle, token, listener)
    if (listener.mode === 'pubsub') { const dropped = listener.dropped; listener.dropped = 0; return { messages: listener.queue.splice(0, 32), dropped } }
    listener.busy = true
    try {
      const result = await listener.client.xRead([{ key: listener.name, id: listener.cursor }], { BLOCK: 1500, COUNT: 32 })
      signal.throwIfAborted()
      if (subscriptions.get(handle)?.get(token) !== listener) throw new Error('监听已停止')
      const entries = result?.[0]?.messages || []
      if (entries.length) listener.cursor = entries[entries.length - 1].id
      return { messages: entries.map(asMessage), dropped: 0 }
    } finally { listener.busy = false }
  }
  if (action === 'streams') {
    const pattern = typeof input.pattern === 'string' && input.pattern ? text(input.pattern) : '*'
    const cursor = String(input.cursor || '0'); if (!/^\d{1,20}$/.test(cursor)) throw new Error('无效的分页游标')
    const result = await client.scan(cursor, { MATCH: pattern, TYPE: 'stream', COUNT: 100 }); return { cursor: result.cursor, streams: result.keys.slice(0, 500) }
  }
  if (action === 'channels') {
    const prefix = text(input.name).replace(/[\\*?\[\]]/g, '\\$&')
    return (await client.pubSubChannels(`${prefix}*`)).slice(0, 200)
  }
  const name = text(input.name)
  if (action === 'history') return (await client.xRevRange(name, '+', '-', { COUNT: 64 })).map(asMessage)
  if (action === 'groups') return printable(await client.xInfoGroups(name))
  if (action === 'consumers') return printable(await client.xInfoConsumers(name, text(input.group)))
  if (action === 'group.create') return client.xGroupCreate(name, text(input.group), position(input.position), { MKSTREAM: true })
  if (action === 'group.reset') return client.xGroupSetId(name, text(input.group), position(input.position))
  if (action === 'group.delete') return client.xGroupDestroy(name, text(input.group))
  if (action === 'append') return client.xAdd(name, '*', { [text(input.field || 'data', 128)]: text(input.payload, 32768) })
  if (action === 'publish') return client.publish(name, text(input.payload, 32768))
  if (input.mode !== 'streams' && input.mode !== 'pubsub') throw new Error('未知的监听模式')
  releaseRedisMessageScope(handle, token)
  const listeners = subscriptions.get(handle) || new Map<string, Listener>()
  if (listeners.size >= 8) throw new Error('当前连接的监听数量已达上限')
  const subscriber = client.duplicate(), listener: Listener = { client: subscriber, name, mode: input.mode, queue: [], dropped: 0, cursor: '$', busy: false }
  listeners.set(token, listener); subscriptions.set(handle, listeners); keepAlive(handle, token, listener)
  subscriber.on('error', () => { listener.error = 'Redis 监听连接异常，请重新开始' })
  const guard = () => { signal.throwIfAborted(); if (handle.closed || subscriptions.get(handle)?.get(token) !== listener) throw new Error('监听已取消') }
  try {
    await subscriber.connect(); guard()
    if (listener.mode === 'streams') {
      const previous = await subscriber.xRevRange(name, '+', '-', { COUNT: 1 })
      listener.cursor = previous[0]?.id || '0-0'
    } else await subscriber.subscribe(name, payload => {
      if (subscriptions.get(handle)?.get(token) !== listener) return
      if (listener.queue.length >= 128) { listener.queue.shift(); listener.dropped++ }
      listener.queue.push({ id: name, at: Date.now(), body: payload.slice(0, 4096) })
    })
    guard(); return true
  } catch (error) { if (subscriptions.get(handle)?.get(token) === listener) releaseRedisMessageScope(handle, token); else if (subscriber.isOpen) subscriber.destroy(); throw error }
}
