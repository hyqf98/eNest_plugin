/**
 * App —— 把左栏、右栏、对话框和悬浮按钮串起来。
 *
 * 查看项（selected）和生效环境（switchedTo）是两件事：点左栏只换查看项，
 * 只有确认覆盖才会申请写入系统文件。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { logError } from '@enest/plugin-kit/log'
import { createStore } from '../js/store.js'
import { backend } from '../js/backend.js'
import { fabAction } from '../js/fab.js'
import { COMMON_ID, SYSTEM_ID, composeContent, validateName } from '../js/model.js'
import { Sidebar } from './Sidebar.jsx'
import { Editor } from './Editor.jsx'
import { AskNameDialog, ConfirmDialog, UnsavedDialog } from './Dialogs.jsx'

const SOURCE = 'hosts-manager'
const CREATE = Symbol('create')
const api = () => window.enest || window.zapi
const normalized = text => text.replace(/\r\n/g, '\n').trimEnd()

export function App() {
  const [store] = useState(() => createStore({ get: key => api()?.storage?.get(key), set: (key, value) => api()?.storage?.set(key, value), flush: () => api()?.storage?.flush?.() }))
  const [data, setData] = useState(() => store.data)
  const [ready, setReady] = useState(false)
  const [selected, setSelected] = useState(SYSTEM_ID)
  /** 用户改过的内容；null 表示还没改，和已保存的一样 */
  const [draft, setDraft] = useState(null)
  const [system, setSystem] = useState({ content: '', path: '', readError: '', loaded: false })
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [askName, setAskName] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [pendingSelect, setPendingSelect] = useState(null)
  const [writeRequest, setWriteRequest] = useState(null)

  useEffect(() => {
    let alive = true
    void (async () => {
      await store.load()
      if (!alive) return
      setData(store.data)
      setSelected(store.selected)
      setReady(true)
    })()
    const unsubscribe = store.subscribe(() => setData({ ...store.data }))
    return () => { alive = false; unsubscribe() }
  }, [store])

  // 系统文件内容在打开插件和每次写入后各读一次
  const refreshSystem = useCallback(async () => {
    try {
      const result = await backend.snapshot()
      if (typeof result.content !== 'string' || result.readError) throw new Error(result.readError || '没有读取到文件内容')
      setSystem({ content: result.content, path: result.path ?? '', readError: '', loaded: true })
      return true
    } catch (error) {
      setSystem(current => ({ ...current, loaded: false, readError: error.message }))
      return false
    }
  }, [])
  useEffect(() => { void refreshSystem() }, [refreshSystem])

  const savedText = (() => {
    if (selected === SYSTEM_ID) return system.content
    if (selected === COMMON_ID) return data.common
    return data.environments.find(item => item.id === selected)?.content ?? ''
  })()
  const dirty = draft !== null
  const switchedTo = useMemo(() => {
    if (!system.loaded || !data.switchedTo) return null
    const environment = data.environments.find(item => item.id === data.switchedTo)
    if (!environment) return null
    return normalized(composeContent(data.common, environment.content)) === normalized(system.content) ? environment.id : null
  }, [data, system])

  // 关闭前有没保存的内容就存好。回调读最新的值，所以只注册一次
  const latest = useRef({ dirty, selected, draft, store })
  latest.current = { dirty, selected, draft, store }
  useEffect(() => api()?.onBeforeClose?.(async () => {
    const current = latest.current
    if (current.dirty && current.selected !== SYSTEM_ID) await current.store.saveContent(current.selected, current.draft)
  }), [])

  /** 写系统文件失败时显示在界面上，同时记一条日志 */
  const report = useCallback(message => {
    setFailure(message)
    logError(SOURCE, message)
  }, [])

  const nameOf = useCallback(id => {
    if (id === SYSTEM_ID) return '系统当前'
    if (id === COMMON_ID) return '公共'
    return store.environment(id)?.name ?? ''
  }, [store])

  const proceed = id => {
    setPendingSelect(null)
    setDraft(null)
    if (id === CREATE) {
      setAskName({ mode: 'create', title: '新建环境', okText: '新建', validate: value => validateName(value, store.data.environments) })
    } else if (id) setSelected(id)
  }

  const select = id => {
    if (busy || id === selected) return
    if (dirty) { setPendingSelect(id); return }
    proceed(id)
  }

  const saveLocal = async operation => {
    if (busy) return
    setBusy(true)
    try {
      await operation()
      setFailure('')
    } catch (error) {
      report(`保存失败：${error.message}。请重试。`)
    } finally { setBusy(false) }
  }

  const save = next => {
    if (busy) return
    setPendingSelect(null)
    if (selected === SYSTEM_ID || !dirty) {
      if (!system.loaded) return
      const content = selected === SYSTEM_ID ? draft : store.contentFor(selected)
      setWriteRequest({ id: selected, content, next })
      return
    }
    void saveLocal(async () => {
      await store.saveContent(selected, draft)
      proceed(next)
    })
  }

  const confirmWrite = async () => {
    if (busy || !writeRequest || !system.loaded) return
    const { id, content, next } = writeRequest
    const manual = id === SYSTEM_ID
    setWriteRequest(null)
    setBusy(true)
    setFailure('')
    try {
      const result = manual ? await backend.saveSystem(content) : await backend.apply(content)
      if (result.cancelled) return
      if (!result.ok) { report(result.message || '写入失败，请重试。'); return }
      if (!await refreshSystem()) return
      if (manual) proceed(next)
      else await store.markSwitched(id).catch(error => report(`系统文件已写入，但环境标记保存失败：${error.message}`))
    } catch (error) {
      report(error.message)
    } finally { setBusy(false) }
  }

  if (!ready) return <div className="hm-app hm-loading">正在读取…</div>
  if (store.blocked) return <div className="hm-app hm-loading"><p role="alert">读取本地数据失败，已停止写入。请重新打开插件。</p></div>

  const fab = fabAction({ selected, dirty, switchedTo })
  const manual = writeRequest?.id === SYSTEM_ID

  return (
    <div className="hm-app">
      <Sidebar
        environments={data.environments}
        selected={selected}
        switchedTo={switchedTo}
        busy={busy}
        onSelect={select}
        onCreate={() => select(CREATE)}
        onRename={environment => setAskName({ mode: 'rename', id: environment.id, title: '改名', okText: '保存', defaultValue: environment.name, validate: value => validateName(value, store.data.environments, environment.id) })}
        onDelete={environment => setDeleteTarget(environment)}
      />
      <Editor
        selected={selected}
        environments={data.environments}
        switchedTo={switchedTo}
        text={draft ?? savedText}
        readOnly={busy || (selected === SYSTEM_ID && !system.loaded)}
        dirty={dirty}
        systemPath={system.path}
        onChange={value => setDraft(value === savedText ? null : value)}
      />

      {fab && (
        <button
          type="button"
          className="pk-fab-main hm-fab"
          aria-label={fab.label}
          title={fab.label}
          disabled={busy || (fab.action !== 'save' && !system.loaded)}
          onClick={() => save(null)}
        >
          <span className="hm-fab-icon" dangerouslySetInnerHTML={{ __html: pkIcon(fab.action === 'switch' ? 'play' : 'save', 18) }} />
          <span className="hm-fab-badge" dangerouslySetInnerHTML={{ __html: pkIcon('check', 9) }} />
        </button>
      )}

      {failure && (
        <p className="hm-notice is-error" role="alert">
          <span>{failure}</span>
          <button type="button" className="hm-notice-close" aria-label="关闭提示" onClick={() => setFailure('')}>×</button>
        </p>
      )}
      {!failure && system.readError && <p className="hm-notice is-error" role="alert">读取系统 hosts 失败：{system.readError}。请重新打开插件。</p>}

      {askName && <AskNameDialog
        request={askName}
        onCancel={() => setAskName(null)}
        onSubmit={value => {
          const request = askName
          setAskName(null)
          void saveLocal(async () => {
            if (request.mode === 'create') {
              const environment = await store.createEnvironment(value)
              proceed(environment.id)
            } else await store.renameEnvironment(request.id, value)
          })
        }}
      />}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`删除「${deleteTarget?.name ?? ''}」？`}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          const target = deleteTarget
          setDeleteTarget(null)
          void saveLocal(async () => {
            await store.deleteEnvironment(target.id)
            if (selected === target.id) proceed(SYSTEM_ID)
          })
        }}
      >
        只删除插件里的这个环境。系统 hosts 文件不会被改动
        {switchedTo === deleteTarget?.id ? '，仍然是这个环境的内容' : ''}。
      </ConfirmDialog>
      <ConfirmDialog
        open={Boolean(writeRequest)}
        title={manual ? '保存到系统？' : `切换到「${nameOf(writeRequest?.id)}」？`}
        confirmLabel={manual ? '确认写入' : '确认切换'}
        onCancel={() => setWriteRequest(null)}
        onConfirm={confirmWrite}
      >
        {manual ? '编辑后的内容' : '公共内容和所选环境'}将完整覆盖系统 hosts 文件，不会自动备份。
        {writeRequest?.content.trim() ? '未包含的条目会丢失。' : '本次内容为空，会清空系统文件。'}
      </ConfirmDialog>
      <UnsavedDialog
        open={Boolean(pendingSelect)}
        name={nameOf(selected)}
        onSave={() => save(pendingSelect)}
        onDiscard={() => proceed(pendingSelect)}
        onCancel={() => setPendingSelect(null)}
      />
    </div>
  )
}
