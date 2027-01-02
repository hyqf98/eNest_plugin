/**
 * 工作区连接环境列表、编辑器与保存确认。
 *
 * 查看项（selected）和生效环境（switchedTo）是两件事：点左栏只换查看项，
 * 只有确认覆盖才会申请写入系统文件。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import { logError } from '@enest/plugin-kit/log'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { createStore } from '../js/store.js'
import { backend } from '../js/backend.js'
import { fabAction } from '../js/fab.js'
import { COMMON_ID, SYSTEM_ID, composeContent, validateName } from '../js/model.js'
import { EnvironmentTabs } from './EnvironmentTabs.jsx'
import { Editor } from './Editor.jsx'
import { AskNameDialog, ConfirmDialog, UnsavedDialog } from './Dialogs.jsx'

const SOURCE = 'hosts-manager'
const { SettingsFrame, SettingsGroup, SettingsSwitch, SettingsSelect, usePreferences } = createToolSettings(React, UI)
const editorDefaults = { wrap: true, fontSize: 13 }
const fontSizes = [12, 13, 14, 16, 18]
const CREATE = Symbol('create')
const api = () => window.enest || window.zapi
function mappingChanges(before, after) {
  const lines = text => new Set(text.split('\n').map(line => line.split('#')[0].trim().split(/\s+/).join(' ')).filter(Boolean))
  const existing = lines(before)
  const incoming = lines(after)
  return { added: [...incoming].filter(line => !existing.has(line)), removed: [...existing].filter(line => !incoming.has(line)) }
}

const normalized = text => text.replace(/\r\n/g, '\n').trimEnd()

export function App() {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const editor = usePreferences('hosts-manager.editor.v1', editorDefaults, value => ({
    wrap: value.wrap !== false,
    fontSize: fontSizes.includes(value.fontSize) ? value.fontSize : editorDefaults.fontSize,
  }))
  const [store] = useState(() => createStore({ get: key => api()?.storage?.get(key), set: (key, value) => api()?.storage?.set(key, value), flush: () => api()?.storage?.flush?.() }))
  const [data, setData] = useState(() => store.data)
  const [ready, setReady] = useState(false)
  const [selected, setSelected] = useState(SYSTEM_ID)
  /** 用户改过的内容；null 表示还没改，和已保存的一样 */
  const [draft, setDraft] = useState(null)
  const [system, setSystem] = useState({ content: '', path: '', readError: '', loaded: false })
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const operationBusy = useRef(false)
  const [verifyWrite, setVerifyWrite] = useState(null)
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
      return result
    } catch (error) {
      const readError = pluginErrorMessage(error, '请检查系统文件的读取权限后重试。')
      setSystem(current => ({ ...current, loaded: false, readError }))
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
  const report = useCallback((message, context = '') => {
    setFailure(context + pluginErrorMessage(message, '请检查文件权限后重试。'))
    logError(SOURCE, context + message)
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
    if (operationBusy.current) return false
    operationBusy.current = true
    setBusy(true)
    try {
      await operation()
      setFailure('')
      return true
    } catch (error) {
      report(error.message, '保存失败。')
      return false
    } finally { operationBusy.current = false; setBusy(false) }
  }

  const save = next => {
    if (busy) return
    setPendingSelect(null)
    if (selected === SYSTEM_ID || !dirty) {
      if (!system.loaded || verifyWrite) return
      const content = selected === SYSTEM_ID ? draft : store.contentFor(selected)
      setWriteRequest({ id: selected, content, next, expected: system.content })
      return
    }
    void saveLocal(async () => {
      await store.saveContent(selected, draft)
      proceed(next)
    })
  }

  const verifySystemWrite = async (request) => {
    const fresh = await refreshSystem()
    if (!fresh) {
      setVerifyWrite(request)
      report('系统文件已写入，回读失败。请先重新核对系统内容。')
      return
    }
    setVerifyWrite(null)
    if (normalized(fresh.content) !== normalized(request.content)) {
      report('系统文件回读与写入内容不同，请查看系统当前内容并核对。')
      return
    }
    setFailure('')
    if (request.id === SYSTEM_ID) {
      if (latest.current.selected === SYSTEM_ID && latest.current.draft === request.content) proceed(request.next)
    } else await store.markSwitched(request.id).catch(error => report(error.message, '系统文件已核对，环境标记保存失败。'))
  }

  const confirmWrite = async () => {
    if (operationBusy.current || !writeRequest || !system.loaded || verifyWrite) return
    const request = writeRequest
    operationBusy.current = true
    setBusy(true)
    setFailure('')
    try {
      const write = request.id === SYSTEM_ID ? backend.saveSystem : backend.apply
      const result = await write(request.content, request.expected)
      if (result.cancelled) { setWriteRequest(null); return }
      if (result.stale) { setWriteRequest(null); await refreshSystem(); report(result.message); return }
      if (result.unverified || result.mismatch) {
        setWriteRequest(null)
        setVerifyWrite(request)
        setSystem(current => ({ ...current, loaded: false }))
        report(result.message)
        return
      }
      if (!result.ok) { report(result.message || '写入失败，请重试。'); return }
      setWriteRequest(null)
      await verifySystemWrite(request)
    } catch (error) {
      // 请求中断时可能已经完成写入，需要核对文件后才能重试。
      setWriteRequest(null)
      setVerifyWrite(request)
      setSystem(current => ({ ...current, loaded: false }))
      report(error.message, '未确认写入结果，请核对系统内容。')
    } finally { operationBusy.current = false; setBusy(false) }
  }

  const recheckSystem = async () => {
    if (operationBusy.current) return
    operationBusy.current = true
    setBusy(true)
    try {
      if (verifyWrite) await verifySystemWrite(verifyWrite)
      else if (await refreshSystem()) setFailure('')
    } finally { operationBusy.current = false; setBusy(false) }
  }

  if (!ready) return <div className="hm-app hm-loading"><div className="pk-loading-state" role="status">正在读取…</div></div>
  if (store.blocked) return <div className="hm-app hm-loading"><p className="pk-empty-state" role="alert"><span>读取本地数据失败，已停止写入。请重新打开插件。</span></p></div>

  const fab = fabAction({ selected, dirty, switchedTo })
  const manual = writeRequest?.id === SYSTEM_ID
  const applied = data.environments.find(item => item.id === data.switchedTo)
  const inUse = Boolean(applied && (selected === COMMON_ID || selected === applied.id))
  const plannedText = selected === SYSTEM_ID ? draft : inUse
    ? composeContent(selected === COMMON_ID ? draft ?? savedText : data.common,
      selected === COMMON_ID ? applied.content : draft ?? savedText)
    : null
  const changed = system.loaded && plannedText !== null && normalized(plannedText) !== normalized(system.content)
  const changedLines = writeRequest ? mappingChanges(writeRequest.expected, writeRequest.content) : null

  return (
    <div className="hm-app">
      <EnvironmentTabs
        common={data.common}
        system={system}
        draft={draft}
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
        preferences={editor.value}
        onSettings={() => setSettingsOpen(true)}
        action={fab}
        actionDisabled={busy || (fab?.action !== 'save' && (!system.loaded || Boolean(verifyWrite)))}
        onSave={() => save(null)}
        selected={selected}
        environments={data.environments}
        switchedTo={switchedTo}
        text={draft ?? savedText}
        readOnly={busy || (selected === SYSTEM_ID && !system.loaded)}
        dirty={dirty}
        systemPath={system.path}
        verifyNeeded={Boolean(verifyWrite || system.readError)} onRecheck={() => void recheckSystem()}
        pendingChanges={changed}
        onChange={value => setDraft(value === savedText ? null : value)}
      />

      <SettingsFrame open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Hosts 管理设置" closeLabel="关闭" status={editor.status}>
        <SettingsGroup title="编辑器">
          <SettingsSelect label="字号" choices={fontSizes.map(size => [size, `${size} 像素`])}
            value={editor.value.fontSize} disabled={!editor.ready}
            onChange={size => void editor.setPreference('fontSize', Number(size))} />
          <SettingsSwitch label="长行自动换行" checked={editor.value.wrap} disabled={!editor.ready}
            onChange={wrap => void editor.setPreference('wrap', wrap)} />
        </SettingsGroup>
      </SettingsFrame>

      {failure && (
        <p className="hm-notice is-error" role="alert">
          <span>{failure}</span>
          <UI.Button size="sm" onClick={() => setFailure('')}>关闭</UI.Button>
        </p>
      )}
      {!failure && system.readError && <p className="hm-notice is-error" role="alert">读取系统 hosts 失败。{system.readError}</p>}

      {askName && <AskNameDialog
        request={askName}
        onCancel={() => setAskName(null)}
        onSubmit={async value => {
          const request = askName
          if (!await saveLocal(async () => {
            if (request.mode === 'create') {
              const environment = await store.createEnvironment(value)
              proceed(environment.id)
            } else await store.renameEnvironment(request.id, value)
          })) throw new Error('保存失败，请核对名称后重试。')
          setAskName(null)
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
        confirmLabel={manual ? '确认写入' : '确认应用'}
        busy={busy}
        onCancel={() => setWriteRequest(null)}
        onConfirm={confirmWrite}
      >
        <span>{manual ? '编辑后的内容' : '公共规则和环境模板'}将完整覆盖 {system.path || '系统 hosts 文件'}。</span>
        {changedLines && <span className="hm-diff-summary">
          新增 {changedLines.added.length} 行映射，移除 {changedLines.removed.length} 行映射。
          {[...changedLines.added.slice(0, 3).map(line => '+ ' + line), ...changedLines.removed.slice(0, 3).map(line => '− ' + line)]
            .map((line, index) => <code key={index}>{line}</code>)}
        </span>}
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
