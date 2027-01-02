/** 会话控制器。异步回包只对发起时的会话有效；切换目标会结束旧连接上的采样任务。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import type {} from '@enest/plugin-sdk'
import {
  limits,
  type Discovery,
  type Dump,
  type Heap,
  type Job,
  type JobType,
  type JobUpdate,
  type Profile,
  type Sample,
  type Session,
  type Target,
} from './shared/contracts'
import type { Tab } from './analysis'

export const api = window.enest
export function call<T>(method: string, ...args: unknown[]) {
  if (!api?.backend) return Promise.reject(new Error('请在 eNest 中加载插件，以访问本机和文件。'))
  return api.backend.call<T>('jvm.' + method, args, { timeoutMs: 360000 })
}
export const errorText = (error: unknown) => pluginErrorMessage(error, '操作失败，请检查应用和连接状态后重试。')
const profileKey = 'insight.profiles'
const rateKey = (id: string) => 'insight.rate.' + id
export function persist(key: string, value: unknown) {
  return api.storage.commit([{ op: 'set', key, value }])
}
function append(session: Session, s: Sample): Session {
  if (!s.frame) return session
  const cutoff = s.frame.at - limits.history
  const frames = [...(session.frames || []), s.frame].filter((f) => f.at >= cutoff).slice(-limits.frames)
  const events = [...(session.events || []), ...(s.events || [])]
    .filter((e) => e.at >= cutoff)
    .slice(-limits.events)
  return { ...session, frames, events }
}

export function useWorkbench() {
  const [list, update] = useState<Record<string, Discovery>>({})
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [loading, load] = useState('')
  const [discoveryError, markFailure] = useState('')
  const [importedAt, markImport] = useState(0)
  const [status, notice] = useState('')
  const [error, report] = useState('')
  const [session, setSession] = useState<Session>()
  const [base, setBase] = useState<Heap>()
  const [tab, navigate] = useState<Tab>('洞察')
  const [rate, setRate] = useState(2)
  const [paused, pause] = useState(false)
  const [stale, stop] = useState(false)
  const [replay, setReplay] = useState(0)
  const [job, showJob] = useState<Job>()
  const task = useRef<{ job: Job; dumps: Dump[]; handles: string[]; name: string }>()
  const active = useRef<Session>()
  active.current = session
  const ticket = useRef(0)
  const busy = !!loading || !!job
  const clear = () => {
    report('')
    notice('')
  }
  const fail = (e: unknown) => report(errorText(e))
  const reset = (s?: Session) => {
    setSession(s)
    active.current = s
    pause(false)
    stop(false)
    setReplay(0)
    setBase(undefined)
    if (s?.mode === 'file') navigate(s.heap ? '大对象' : s.dumps?.length ? '线程栈' : '代码热点')
    else navigate('洞察')
  }
  function release() {
    const handles = task.current?.handles
    if (handles?.length) void api.localFiles.release(handles).catch(() => {})
    task.current = undefined
    showJob(undefined)
  }
  const refresh = useCallback(
    async (
      source: string,
      action: () => Promise<Discovery> = () => call('list', source),
      onError: (error: unknown) => void = fail,
    ) => {
      const token = ++ticket.current
      load('正在查找 Java 应用…')
      clear()
      try {
        const data = await action()
        if (token !== ticket.current) return false
        update((old) => ({ ...old, [source]: data }))
        if (source === 'local') markFailure('')
        return true
      } catch (e) {
        if (token === ticket.current) {
          if (source === 'local') markFailure(errorText(e))
          onError(e)
        }
        return false
      } finally {
        if (token === ticket.current) load('')
      }
    },
    [],
  )
  useEffect(() => {
    if (!api?.backend) {
      report('请在 eNest 中打开 JVM 洞察。')
      return
    }
    void api.storage
      .get(profileKey)
      .then((value) => {
        if (Array.isArray(value)) setProfiles(value.filter((p) => p?.id && p.host))
      })
      .catch(fail)
    void refresh('local')
    function completed(value: JobUpdate) {
      if (!task.current || value.id !== task.current.job.id) return
      const { dumps, name } = task.current
      if (value.result?.dumps) dumps.push(...value.result.dumps)
      if (!value.done) {
        showJob(value)
        return
      }
      release()
      if (value.cancelled) {
        notice('已取消任务')
        return
      }
      if (value.error || !value.result) {
        report(pluginErrorMessage(value.error, '没有返回分析结果，请重新发起分析。'))
        return
      }
      const result = value.result
      const old = active.current
      if (value.type === 'import') {
        markImport(Date.now())
        const previous = old?.heap
        if (old?.mode !== 'file') void call('close').catch(fail)
        reset({
          ...result,
          dumps,
          id: value.id,
          mode: 'file',
          target: { source: 'file', id: value.id, name, pid: 0 },
        })
        if (result.heap) setBase(previous)
        return
      }
      if (!old || old.id !== value.session) return
      if (value.type === 'threads') {
        setSession((s) => s && { ...s, dumps: [...(s.dumps || []), ...dumps].slice(-limits.dumps) })
        navigate('线程栈')
      } else if (result.heap) {
        setBase(old.heap)
        setSession((s) => s && { ...s, heap: result.heap })
        navigate('大对象')
      } else if (value.type === 'native' || value.type === 'loaders') {
        const key = value.type === 'native' ? 'nativeMemory' : 'loaderStats'
        setSession((s) => s && { ...s, env: { ...s.env, [key]: result.note } })
      } else {
        setSession((s) => {
          if (!s) return s
          const before = (s.events || []).filter(
            (e) => e.kind === 'gc' || e.at < (result.from || 0) || e.at > (result.to || Infinity),
          )
          const events = [...before, ...(result.events || []).filter((e) => e.kind !== 'gc')]
            .sort((a, b) => a.at - b.at)
            .slice(-limits.events)
          return { ...s, events, note: result.note, from: result.from, to: result.to }
        })
        navigate('代码热点')
      }
    }
    function receive(raw: unknown) {
      const { event, data } = raw as { event: string; data: any }
      if (event === 'jvm.job') completed(data)
      if (event === 'jvm.sample' && data.session === active.current?.id) {
        if (data.error) {
          stop(true)
          release()
          report(pluginErrorMessage(data.error, '采集已停止，请刷新列表并重新选择应用。'))
          setReplay(0)
        } else setSession((old) => (old?.id === data.session ? append(old!, data) : old))
      }
      if (event === 'jvm.lost' || event === 'backend.exit') {
        const source = event === 'jvm.lost' ? data.source : undefined
        update((old) => Object.fromEntries(Object.entries(old).filter(([id]) => source && id !== source)))
        if (active.current?.mode === 'file' || !active.current) {
          if (!source && task.current) {
            release()
            report('诊断任务已中断，请重新导入文件。')
          }
          return
        }
        if (!source || source === active.current.target.source) {
          stop(true)
          release()
          setReplay(0)
          report('采集连接已断开，当前保留断开前的数据。请刷新列表并重新选择应用。')
        }
      }
    }
    api.on('backend.event', receive)
    return () => {
      ticket.current++
      api.off('backend.event', receive)
      release()
      void call('close').catch(() => {})
    }
  }, [refresh])

  async function attach(target: Target) {
    if (task.current) return
    const token = ++ticket.current
    clear()
    load('正在连接 ' + target.name + '…')
    try {
      const saved = Number(await api.storage.get(rateKey(target.source)))
      const seconds =
        Number.isInteger(saved) && saved >= 1 && saved <= 300 ? saved : target.source === 'local' ? 2 : 5
      if (token !== ticket.current) return
      const value = await call<Session>('attach', target.id, seconds)
      if (token === ticket.current) {
        setRate(seconds)
        reset(value)
      }
    } catch (e) {
      if (token === ticket.current) {
        stop(true)
        fail(e)
      }
    } finally {
      if (token === ticket.current) load('')
    }
  }
  async function run(type: JobType, seconds?: number) {
    if (task.current || loading) return
    clear()
    let handles: string[] = [],
      name = ''
    load('正在准备…')
    try {
      if (type === 'import') {
        const files = await api.localFiles.pick({ kind: 'file', multiple: true })
        if (!files?.length) return
        handles = files.map((f) => f.id)
        name = files[0].name + (files.length > 1 ? ' 等 ' + files.length + ' 份' : '')
      }
      const started = await call<Job>('job', type, session?.id || '', seconds || 0, handles)
      task.current = { job: started, dumps: [], handles, name }
      showJob(started)
    } catch (e) {
      if (handles.length) void api.localFiles.release(handles).catch(() => {})
      fail(e)
    } finally {
      load('')
    }
  }
  async function changeRate(n: number) {
    if (!session || !Number.isInteger(n) || n < 1 || n > 300) return
    try {
      const value = await call<number>('interval', session.id, n)
      if (active.current?.id === session.id) setRate(value)
      await persist(rateKey(session.target.source), n)
    } catch (e) {
      fail(e)
    }
  }
  async function toggleReplay() {
    if (!session) return
    load('正在切换回看…')
    clear()
    try {
      setReplay(await call<number>('replay', session.id, !replay))
    } catch (e) {
      fail(e)
    } finally {
      load('')
    }
  }
  async function disconnect(id: string) {
    await call('disconnect', id)
    update((old) => Object.fromEntries(Object.entries(old).filter(([key]) => key !== id)))
    if (active.current?.target.source === id) {
      reset()
      release()
    }
  }
  async function saveProfiles(next: Profile[]) {
    await persist(profileKey, next)
    setProfiles(next)
  }
  async function remove(p: Profile) {
    await disconnect(p.id)
    await saveProfiles(profiles.filter((x) => x.id !== p.id))
    if (p.secretRef) await api.vault.remove(p.secretRef)
  }
  async function close() {
    ticket.current++
    load('')
    clear()
    release()
    reset()
    await call('close').catch(fail)
  }
  return {
    session,
    tab,
    navigate,
    profiles,
    saveProfiles,
    remove,
    disconnect,
    refresh,
    attach,
    list,
    discoveryError,
    importedAt,
    rate,
    changeRate,
    stale,
    busy,
    paused,
    replay,
    toggleReplay,
    base,
    job,
    run,
    close,
    status,
    error,
    clear,
    notice,
    fail,
    loading,
    cancel: () => call('cancel', job?.id).catch(fail),
    pause: () => call<boolean>('pause', session?.id, !paused).then(value => {
      if (active.current?.id === session?.id) pause(value)
    }).catch(fail),
    sample: () => call('sample', session?.id).catch(fail),
  }
}
export type Workbench = ReturnType<typeof useWorkbench>
