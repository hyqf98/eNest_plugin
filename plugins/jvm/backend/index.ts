/** 插件只对页面暴露诊断操作，连接、目标和长任务分别绑定后端代次与取消信号。 */
import { randomUUID } from 'node:crypto'
import {
  configureHostBridge,
  connectTransport,
  disposeHostBridge,
  receiveHostReply,
  removeTrustedHost,
} from '@enest/ssh-backend/transport'
import { hostFor, link, type Host, type Route } from './channel'
import { basic, check, discover, type Candidate } from './discover'
import { Collector } from './collector'
import { analyseFiles, collect, save, type Current } from './operations'
import {
  limits,
  type Analysis,
  type Job,
  type JobType,
  type JobUpdate,
  type Profile,
  type Sample,
  type Session,
} from '../src/shared/contracts'

interface Port {
  postMessage(message: unknown): void
  on(name: 'message', cb: (event: { data: any }) => void): void
}
const channel = (process as NodeJS.Process & { parentPort?: Port }).parentPort
if (!channel) throw new Error('请从 eNest 打开 JVM 洞察。')
const port: Port = channel
const lifetime = new AbortController()
let owner = '',
  host: Host,
  current: Current | undefined,
  opening: AbortController | undefined
const sources = new Map<string, { route: Route; controller: AbortController }>()
const candidates = new Map<string, Candidate>()
const pending = new Set<number>()
const scanning = new Set<string>()
let sampling = false,
  paused = false,
  interval = 2,
  timer: ReturnType<typeof setTimeout> | undefined
let task: { job: Job; controller: AbortController } | undefined
let replayBusy = false,
  closing = false

function send(message: object) {
  if (closing || lifetime.signal.aborted) return
  if (Buffer.byteLength(JSON.stringify(message)) > 7800000) throw new Error('结果过大，请减少同时打开的文件。')
  port.postMessage(message)
}
function message(error: unknown) {
  return String(error instanceof Error ? error.message : error).slice(0, 520)
}
function notify(event: string, data: unknown) {
  send({ event: 'jvm.' + event, data })
}
async function lease(reason: string) {
  const token = randomUUID()
  await host('activity.acquire', { token, reason })
  return () => {
    void host('activity.release', { token }).catch(() => {})
  }
}
function number(value: unknown, max: number) {
  if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > max)
    throw new Error('请填写 1 到 ' + max + ' 之间的整数。')
  return Number(value)
}
function stop() {
  opening?.abort()
  opening = undefined
  task?.controller.abort()
  task = undefined
  clearTimeout(timer)
  const old = current
  current = undefined
  if (old) {
    const finish = () => {
      old.controller.abort()
      old.release()
    }
    if (old.collector) return old.collector.close().finally(finish)
    finish()
  }
  return Promise.resolve()
}
async function drop(source: string) {
  const old = sources.get(source)
  sources.delete(source)
  for (const [id, c] of candidates) if (c.target.source === source) candidates.delete(id)
  if (current?.candidate.target.source === source) await stop()
  old?.controller.abort()
}
async function find(source: string, session: { route: Route; controller: AbortController }) {
  if (scanning.has(source)) throw new Error('正在查找应用，请稍等。')
  scanning.add(source)
  try {
    const result = await discover(source, session.route)
    session.route.signal.throwIfAborted()
    for (const [id, c] of candidates) if (c.target.source === source) candidates.delete(id)
    for (const c of result.candidates) candidates.set(c.target.id, c)
    return result.data
  } finally {
    scanning.delete(source)
  }
}
async function connect(profile: Profile, key?: string) {
  if (!/^[\da-f-]{36}$/i.test(profile.id) || (profile.key && !key)) throw new Error('请重新选择私钥或检查连接。')
  const source = profile.id
  await drop(source)
  const controller = link(lifetime.signal)
  const route: Route = { host, signal: controller.signal }
  const session = { route, controller }
  sources.set(source, session)
  try {
    route.client = await connectTransport(
      owner,
      {
        host: profile.host,
        port: profile.port,
        username: profile.username,
        secretRef: profile.secretRef,
        privateKeyHandleId: profile.key ? key : undefined,
      },
      controller.signal,
    )
    route.client.once('close', () => {
      if (sources.get(source) !== session || controller.signal.aborted) return
      notify('lost', { source })
      void drop(source)
    })
    return await find(source, session)
  } catch (error) {
    if (sources.get(source) === session) await drop(source)
    throw error
  }
}
function schedule(wait = interval * 1000) {
  clearTimeout(timer)
  if (current && !paused) timer = setTimeout(() => void sample(), wait)
}
async function sample() {
  const active = current
  if (!active || sampling) return
  sampling = true
  clearTimeout(timer)
  try {
    const value = active.collector
      ? await active.collector.request<Sample>('sample')
      : { frame: await basic(active.candidate) }
    if (active === current) notify('sample', { ...value, session: active.session.id })
  } catch (error) {
    if (active === current) {
      notify('sample', { session: active.session.id, error: message(error), stopped: true })
      void stop()
    }
  } finally {
    sampling = false
    schedule()
  }
}
async function attach(id: string, seconds: number): Promise<Session> {
  const selected = candidates.get(id)
  if (!selected) throw new Error('应用列表已更新，请重新选择进程。')
  const rate = number(seconds, 300)
  const previous = stop()
  const controller = (opening = link(selected.route.signal))
  const candidate = { ...selected, route: { ...selected.route, signal: controller.signal } }
  const session: Session = { id: randomUUID(), target: candidate.target, mode: 'basic' }
  let collector: Collector | undefined, release: (() => void) | undefined
  try {
    await previous
    controller.signal.throwIfAborted()
    const detail = await Collector.attach(candidate).catch((error) => {
      session.env = { note: message(error) }
      return undefined
    })
    controller.signal.throwIfAborted()
    if (detail) {
      collector = detail.collector
      session.mode = 'live'
      session.env = detail.env
    } else {
      await check(candidate)
      session.env = {
        ...session.env,
        note: (session.env?.note || '已选择基础监控。') + ' 当前读取系统和可用的 Java 统计。',
        args: candidate.command.split(/\s+/).filter((x) => /^-X(?:m[sxn]|ss)\d+\w?$|^-XX:\w+=[0-9.]+\w?$/.test(x)),
      }
    }
    const first = collector
      ? await collector.request<Sample>('sample')
      : { frame: await basic(candidate), events: [] }
    session.frames = first.frame ? [first.frame] : []
    session.events = first.events
    release = await lease('JVM 实时分析')
    controller.signal.throwIfAborted()
    current = { session, candidate, collector, controller, release }
    interval = rate
    paused = false
    schedule()
    return session
  } catch (error) {
    await collector?.close()
    release?.()
    controller.abort()
    throw error
  } finally {
    if (opening === controller) opening = undefined
  }
}
function active(id: string) {
  if (!current || id !== current.session.id) throw new Error('当前分析已结束，请重新连接。')
  return current
}
async function replay(id: string, enable: boolean) {
  const target = active(id)
  if (!target.collector || !target.session.env?.recording || replayBusy || task)
    throw new Error('请等待任务结束，或检查飞行记录能力。')
  replayBusy = true
  try {
    if (enable) target.replay = await target.collector.request<number>('record 0')
    else {
      await target.collector.request('stop')
      target.replay = undefined
    }
    return target.replay || 0
  } finally {
    replayBusy = false
  }
}

function start(type: JobType, id: string, seconds?: number, handles?: unknown) {
  if (task || replayBusy) throw new Error('已有分析任务，请先完成或取消。')
  if (!['threads', 'import', 'histogram', 'record', 'replay', 'native', 'loaders'].includes(type))
    throw new Error('未知分析任务。')
  const target = type === 'import' ? undefined : active(id)
  if (type === 'record') number(seconds, limits.maxSeconds)
  const controller = link(target?.controller.signal ?? lifetime.signal)
  const job: Job = { id: randomUUID(), session: id, type, seconds, started: Date.now(), label: '准备分析' }
  task = { job, controller }
  const emit = (patch: Partial<JobUpdate>) => {
    if (task?.job === job) notify('job', { ...job, ...patch })
  }
  const progress = (label: string) => emit({ label })
  // 先返回任务号，受控的分段结果逐一发给页面，避免多份转储合并超出消息预算。
  setImmediate(async () => {
    let release: (() => void) | undefined
    try {
      release = await lease('JVM 诊断任务')
      controller.signal.throwIfAborted()
      const result: Analysis = target
        ? await collect(job, target, controller.signal, progress)
        : await analyseFiles({ host, signal: controller.signal }, handles, progress)
      controller.signal.throwIfAborted()
      for (const dump of result.dumps || []) emit({ result: { dumps: [dump] } })
      delete result.dumps
      emit({ done: true, result })
    } catch (error) {
      emit({
        done: true,
        error: controller.signal.aborted ? undefined : message(error),
        cancelled: controller.signal.aborted,
      })
    } finally {
      release?.()
      controller.abort()
      if (task?.job === job) task = undefined
    }
  })
  return job
}

async function dispatch(method: string, args: any[]) {
  const [id, value] = args
  switch (method) {
    case 'jvm.list': {
      const source = sources.get(id)
      if (!source) throw new Error('连接已断开，请重新登录。')
      return find(id, source)
    }
    case 'jvm.connect':
      return connect(id, value)
    case 'jvm.disconnect':
      if (id !== 'local') await drop(id)
      return true
    case 'jvm.forget': {
      if (
        !(await host('dialog.confirm', {
          title: '重新核对服务器身份',
          message: '清除已保存的 ' + String(id).slice(0, 280) + ' 指纹？下次连接请核实新指纹。',
        }))
      )
        return false
      return removeTrustedHost(owner, id)
    }
    case 'jvm.attach':
      return attach(id, value)
    case 'jvm.close':
      await stop()
      return true
    case 'jvm.interval':
      active(id)
      interval = number(value, 300)
      schedule()
      return interval
    case 'jvm.pause':
      active(id)
      paused = !!value
      schedule(0)
      return paused
    case 'jvm.sample':
      active(id)
      void sample()
      return true
    case 'jvm.replay':
      return replay(id, !!value)
    case 'jvm.job':
      return start(id, value, args[2], args[3])
    case 'jvm.cancel':
      if (task?.job.id === id) task?.controller.abort()
      return true
    case 'jvm.save':
      await save(host, id, value)
      return true
    default:
      throw new Error('未识别的 JVM 操作。')
  }
}
async function shutdown() {
  if (closing) return
  closing = true
  // 先让目标机停止自己的录制并退出，再释放传输通道。宿主给予约 900 毫秒的关闭窗口。
  await Promise.race([stop(), new Promise((resolve) => setTimeout(resolve, 730))])
  lifetime.abort()
  disposeHostBridge()
  port.postMessage({ type: 'shutdown.complete', ok: true })
  setImmediate(() => process.exit(0))
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
port.on('message', ({ data }) => {
  if (data?.type === 'host.response') {
    receiveHostReply(data)
    return
  }
  if (data?.type === 'shutdown') {
    shutdown()
    return
  }
  if (closing) return
  if (data?.type === 'init') {
    if (
      owner ||
      data.context?.protocolVersion !== 1 ||
      typeof data.pluginId !== 'string' ||
      !Number.isSafeInteger(data.generation) ||
      !Number.isSafeInteger(data.wcId)
    )
      return
    owner = data.pluginId
    configureHostBridge(owner, (packet) => port.postMessage(packet))
    host = hostFor(owner)
    const controller = link(lifetime.signal)
    sources.set('local', { controller, route: { host, signal: controller.signal } })
    return
  }
  if (
    !owner ||
    data?.pluginId !== owner ||
    !Number.isSafeInteger(data.id) ||
    !Array.isArray(data.args) ||
    pending.has(data.id)
  )
    return
  const id = data.id
  pending.add(id)
  void dispatch(data.method, data.args)
    .then((result) => send({ id, ok: true, data: result }))
    .catch((error) => send({ id, ok: false, error: message(error) }))
    .finally(() => pending.delete(id))
})
