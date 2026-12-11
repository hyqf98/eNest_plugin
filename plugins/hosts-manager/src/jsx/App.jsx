/**
 * App —— 把左栏、右栏、对话框和悬浮按钮串起来。
 *
 * 查看项（selected）和生效环境（switchedTo）是两件事：点左栏只换查看项，
 * 只有点悬浮按钮的「切换」才会写系统文件。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { logError } from '@enest/plugin-kit/log'
import { createStore } from '../js/store.js'
import { backend } from '../js/backend.js'
import { fabAction } from '../js/fab.js'
import { COMMON_ID, SYSTEM_ID, validateName } from '../js/model.js'
import { Sidebar } from './Sidebar.jsx'
import { Editor } from './Editor.jsx'
import { AskNameDialog, ConfirmDialog, UnsavedDialog } from './Dialogs.jsx'

const SOURCE = 'hosts-manager'
const api = () => window.enest || window.zapi

export function App() {
  const [store] = useState(() => createStore({ get: key => api()?.storage?.get(key), set: (key, value) => api()?.storage?.set(key, value), flush: () => api()?.storage?.flush?.() }))
  const [data, setData] = useState(() => store.data)
  const [ready, setReady] = useState(false)
  const [selected, setSelected] = useState(SYSTEM_ID)
  /** 用户改过的内容；null 表示还没改，和已保存的一样 */
  const [draft, setDraft] = useState(null)
  const [system, setSystem] = useState({ content: '', path: '', readError: '' })
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const [askName, setAskName] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [pendingSelect, setPendingSelect] = useState(null)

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
      setSystem({ content: result.content ?? '', path: result.path ?? '', readError: result.readError ?? '' })
    } catch (error) {
      setSystem(current => ({ ...current, readError: error.message }))
    }
  }, [])
  useEffect(() => { void refreshSystem() }, [refreshSystem])

  /** 当前查看项对应的已保存文本。渲染时现算，文本框重挂载时直接用它当初始内容 */
  const savedText = (() => {
    if (selected === SYSTEM_ID) return system.content
    if (selected === COMMON_ID) return data.common
    return data.environments.find(item => item.id === selected)?.content ?? ''
  })()
  const dirty = draft !== null

  // 关闭前有没保存的内容就存好。回调读最新的值，所以只注册一次
  const latest = useRef({ dirty, selected, draft, savedText, store })
  latest.current = { dirty, selected, draft, savedText, store }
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

  const select = id => {
    if (id === selected) return
    if (dirty) { setPendingSelect(id); return }
    setDraft(null)
    setSelected(id)
  }

  const save = async () => {
    const text = draft ?? savedText
    if (selected === SYSTEM_ID) {
      setBusy(true)
      try {
        const result = await backend.saveSystem(text)
        if (result.cancelled) return
        if (!result.ok) { report(result.message || '写入失败'); return }
        setFailure('')
        await refreshSystem()
        setDraft(null)
      } catch (error) {
        report(error.message)
      } finally { setBusy(false) }
      return
    }
    await store.saveContent(selected, text)
    setDraft(null)
  }

  const switchEnvironment = async () => {
    const content = store.contentFor(selected)
    setBusy(true)
    try {
      const result = await backend.apply(content)
      if (result.cancelled) return
      if (!result.ok) { report(result.message || '切换失败'); return }
      setFailure('')
      await store.markSwitched(selected)
    } catch (error) {
      report(error.message)
    } finally { setBusy(false) }
  }

  const runFab = () => {
    const action = fabAction({ selected, dirty, switchedTo: store.data.switchedTo })
    if (action?.action === 'save') void save()
    else if (action?.action === 'saveSystem') void save()
    else if (action?.action === 'switch') void switchEnvironment()
  }

  if (!ready) return <div className="hm-app hm-loading">正在读取…</div>

  const fab = fabAction({ selected, dirty, switchedTo: store.data.switchedTo })

  return (
    <div className="hm-app">
      <Sidebar
        environments={data.environments}
        selected={selected}
        switchedTo={data.switchedTo}
        busy={busy}
        onSelect={select}
        onCreate={() => setAskName({ mode: 'create', title: '新建环境', okText: '新建', validate: value => validateName(value, store.data.environments) })}
        onRename={environment => setAskName({ mode: 'rename', id: environment.id, title: '改名', okText: '保存', defaultValue: environment.name, validate: value => validateName(value, store.data.environments, environment.id) })}
        onDelete={environment => setDeleteTarget(environment)}
      />
      <Editor
        selected={selected}
        environments={data.environments}
        switchedTo={data.switchedTo}
        initialText={savedText}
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
          disabled={busy}
          onClick={runFab}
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
      {system.readError && <p className="hm-notice is-error" role="alert">读取系统 hosts 失败：{system.readError}</p>}

      <AskNameDialog
        request={askName}
        onCancel={() => setAskName(null)}
        onSubmit={async value => {
          const request = askName
          setAskName(null)
          if (request.mode === 'create') {
            const environment = await store.createEnvironment(value)
            if (environment) { setDraft(null); setSelected(environment.id) }
          } else {
            await store.renameEnvironment(request.id, value)
          }
        }}
      />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`删除「${deleteTarget?.name ?? ''}」？`}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          const target = deleteTarget
          setDeleteTarget(null)
          if (selected === target.id) { setSelected(SYSTEM_ID); setDraft(null) }
          await store.deleteEnvironment(target.id)
        }}
      >
        只删除插件里的这个环境。系统 hosts 文件不会被改动
        {store.data.switchedTo === deleteTarget?.id ? '，仍然是这个环境的内容' : ''}。
      </ConfirmDialog>
      <UnsavedDialog
        open={Boolean(pendingSelect)}
        name={nameOf(selected)}
        onSave={async () => { await store.saveContent(selected, draft); setDraft(null); setSelected(pendingSelect); setPendingSelect(null) }}
        onDiscard={() => { setDraft(null); setSelected(pendingSelect); setPendingSelect(null) }}
        onCancel={() => setPendingSelect(null)}
      />
    </div>
  )
}
