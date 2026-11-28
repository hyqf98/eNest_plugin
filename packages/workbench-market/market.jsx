import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import * as ToggleGroup from '@radix-ui/react-toggle-group'
import { createDialog } from '@enest/plugin-kit/workbench'
import './style.css'

const emptyState = { installed: [], catalog: [], sources: [], errors: [] }
const markets = new Map()
const maxRemoteOperations = 4
const formatSize = bytes => !Number.isSafeInteger(bytes) || bytes < 1 ? '' : bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1048576).toFixed(2)} MiB`
const errorText = error => String(error?.message || error || '操作失败').slice(0, 500)
const driverResource = id => `driver:${id.toLowerCase()}`
const sourceResource = source => `source:${source.toLowerCase()}`

function marketState(result) {
  if (!result || !Array.isArray(result.installed) || !Array.isArray(result.catalog) || !Array.isArray(result.sources) || !Array.isArray(result.errors)) throw new Error('驱动市场返回了不兼容的数据，请更新工作台。')
  return result
}

function mount(title, render, onClose) {
  const sheet = createDialog({ title, className: 'driver-market', onClose: () => { root.unmount(); onClose?.() } })
  const root = createRoot(sheet.body)
  root.render(render(sheet.close))
  return sheet
}

function Button({ children, primary, ...props }) {
  return <button type="button" className={`pk-btn${primary ? ' pk-btn-primary' : ''}`} {...props}>{children}</button>
}

function MarketPanel({ target, call, onChange, hasSettings, onSettings }) {
  const [state, setState] = useState(emptyState)
  const [tab, setTab] = useState('catalog')
  const [search, setSearch] = useState('')
  const [repository, setRepository] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState({ local: { action: 'state' }, remote: [] })
  const [refreshing, setRefreshing] = useState(false)
  const mounted = useRef(false)
  const pending = useRef({ local: null, remote: new Set() })
  const refreshingNow = useRef(false)
  const reconciled = useRef(Promise.resolve())

  function reconcile(changed = false) {
    const update = reconciled.current.then(async () => {
      const result = marketState(await call('extensions.state', [{}], { timeoutMs: 60000 }))
      if (mounted.current) setState(result)
      if (changed) await onChange?.(result)
      return result
    })
    reconciled.current = update.catch(() => {})
    return update
  }

  async function perform(action, resource, task) {
    const jobs = pending.current, remote = action === 'install' || action === 'addSource'
    if (!mounted.current || jobs.remote.has(resource)) return
    if (remote ? jobs.remote.size >= maxRemoteOperations || jobs.local?.action === 'state' || jobs.local?.resource === resource : jobs.local) return
    if (remote) jobs.remote.add(resource)
    else jobs.local = { action, resource }
    const showBusy = () => setBusy({ local: jobs.local, remote: [...jobs.remote] })
    showBusy(); setMessage('')
    try {
      return await task()
    } catch (error) { if (mounted.current) setMessage(errorText(error)) }
    finally {
      if (remote) jobs.remote.delete(resource)
      else jobs.local = null
      if (mounted.current) showBusy()
    }
  }

  async function mutate(action, input, { changed = false, note = '' } = {}) {
    marketState(await call(`extensions.${action}`, [input], { timeoutMs: 300000 }))
    const result = await reconcile(changed)
    if (mounted.current && note) setMessage(note)
    return result
  }

  function run(action, input, options) {
    const resource = input.id ? driverResource(input.id) : sourceResource(input.repository ?? input.source)
    return perform(action, resource, () => mutate(action, input, options))
  }

  async function refresh(ifStale = false) {
    if (refreshingNow.current) return
    refreshingNow.current = true; setRefreshing(true)
    try {
      marketState(await call('extensions.refresh', [{ ifStale }], { timeoutMs: 60000 }))
      if (mounted.current) await reconcile()
    } catch (error) { if (mounted.current) setState(previous => ({ ...previous, errors: [errorText(error)] })) }
    finally { refreshingNow.current = false; if (mounted.current) setRefreshing(false) }
  }

  useEffect(() => {
    mounted.current = true
    void (async () => {
      const snapshot = await perform('state', '', reconcile)
      if (mounted.current && snapshot) await refresh(true)
    })()
    return () => { mounted.current = false }
  }, [])

  function importZip() {
    return perform('importLocal', '', async () => {
      const [file] = await window.enest.localFiles.pick({ kind: 'file', access: 'read', multiple: false })
      if (!mounted.current || !file) return
      if (!/\.zip$/i.test(file.name)) throw new Error('请选择标准驱动 ZIP，不是源码包或 .enestplugin。')
      await mutate('importLocal', { handleId: file.id }, { changed: true, note: '本地包已导入。请在「已安装」中查看来源与信任状态。' })
    })
  }

  const sourceLabel = id => !id || id === 'local' ? '本地导入' : state.sources.find(source => source.id === id)?.label || id
  const query = search.trim().toLocaleLowerCase()
  const matches = item => !query || [item.name, item.id, item.description, item.source].some(value => String(value || '').toLocaleLowerCase().includes(query))
  const rows = (tab === 'installed' ? state.installed : state.catalog).filter(matches)
  const labels = { catalog: '可安装', installed: `已安装 (${state.installed.length})`, sources: '来源' }
  const remoteBlocked = resource => busy.local?.action === 'state' || busy.local?.resource === resource || busy.remote.length >= maxRemoteOperations || busy.remote.includes(resource)
  const localBlocked = resource => !!busy.local || busy.remote.includes(resource)
  const progress = busy.local ? busy.local.action === 'state' ? '正在读取本机驱动…' : '正在处理本地操作，请留意原生确认窗口…'
    : busy.remote.length ? `正在处理 ${busy.remote.length} 项在线操作，本地驱动仍可使用…` : refreshing && tab === 'catalog' ? '正在刷新在线目录，本地驱动仍可使用…' : ''

  return <section className="dm-panel" aria-label="驱动管理">
    <p className="dm-lead">{target === 'middleware' ? '中间件' : '数据库'}驱动按需安装，离线仍可使用。驱动能以当前用户身份运行本机代码，请只安装你信任的来源。</p>
    <div className="dm-toolbar"><ToggleGroup.Root className="pk-segmented" type="single" value={tab} onValueChange={value => { if (value) setTab(value) }} aria-label="市场分类">
      {Object.entries(labels).map(([value, label]) => <ToggleGroup.Item className="pk-segmented-item" key={value} value={value}>{label}</ToggleGroup.Item>)}
    </ToggleGroup.Root><div className="dm-actions"><Button disabled={localBlocked('')} onClick={importZip}>导入 ZIP</Button><Button disabled={busy.local?.action === 'state' || refreshing} onClick={() => refresh()}>刷新目录</Button></div></div>
    {tab !== 'sources' && <input className="pk-input dm-search" type="search" aria-label="搜索驱动" placeholder="搜索名称、驱动 ID 或来源" value={search} onChange={event => setSearch(event.target.value)} />}
    <div role="status" aria-live="polite" className="dm-status">{[progress, message].filter(Boolean).join(' ')}</div>
    {state.errors.length > 0 && <div className="dm-notice" role="status">{state.errors.map((error, index) => <div key={index}>{errorText(error?.message || error?.error || error)}</div>)}</div>}
    {tab === 'sources' ? <>
      <ul className="dm-list">{state.sources.map(source => <li key={source.id} className="dm-row"><div className="dm-copy"><strong>{source.label || source.id}</strong><small>{source.official ? '官方 GitHub 发布源' : '用户添加的 GitHub 发布源'} · {source.repository || source.id}</small></div>{!source.official && <Button disabled={localBlocked(sourceResource(source.id))} onClick={() => run('removeSource', { source: source.id })}>移除来源</Button>}</li>)}</ul>
      <form className="dm-add" onSubmit={async event => {
        event.preventDefault()
        const selected = repository.trim()
        if (selected && await run('addSource', { repository: selected }) && mounted.current) setRepository(current => current.trim() === selected ? '' : current)
      }}>
        <label htmlFor="dm-repository">添加第三方 GitHub 仓库</label><div className="dm-toolbar"><input id="dm-repository" className="pk-input" placeholder="owner/repository" value={repository} onChange={event => setRepository(event.target.value)} required maxLength={256} /><button type="submit" className="pk-btn" disabled={!repository.trim() || remoteBlocked(sourceResource(repository.trim()))}>添加来源</button></div>
        <small>读取仓库的标准发布索引。添加来源并不授权执行其中的代码。</small>
      </form>
    </> : <ul className="dm-list">{rows.map(item => {
      const installed = state.installed.find(entry => entry.id === item.id)
      const same = installed?.version === item.version && installed.source === item.source
      const blocked = !!installed && installed.source !== item.source
      const resource = driverResource(item.id), localDisabled = localBlocked(resource)
      const size = tab === 'installed' ? formatSize(item.installedBytes) : formatSize(item.size)
      const footprint = size && (tab === 'installed' ? `占用 ${size}${item.rollbackBytes ? `（含回退版本 ${formatSize(item.rollbackBytes)}）` : ''}` : `下载 ${size}`)
      return <li key={`${item.source}:${item.id}:${item.version}`} className="dm-row"><div className="dm-copy"><strong>{item.name || item.id}</strong><small>{[item.version, sourceLabel(item.source), footprint].filter(Boolean).join(' · ')}</small>{item.description && <span>{item.description}</span>}{tab === 'installed' && <small>{!item.trusted ? '未信任，不会执行' : item.enabled ? '已启用' : '已停用'}</small>}</div>
        <div className="dm-actions">{tab === 'installed' ? <>
          {item.enabled && item.trusted && onSettings && hasSettings?.(item.id) && <Button disabled={localDisabled} onClick={() => perform('settings', resource, () => onSettings(item.id))}>设置</Button>}
          {!item.trusted ? <Button primary disabled={localDisabled} onClick={() => run('trust', { id: item.id }, { changed: true })}>确认信任</Button> : <Button disabled={localDisabled} onClick={() => run(item.enabled ? 'disable' : 'enable', { id: item.id }, { changed: true })}>{item.enabled ? '停用' : '启用'}</Button>}
          {item.canRollback && <Button disabled={localDisabled} onClick={() => run('rollback', { id: item.id }, { changed: true })}>回退版本</Button>}
          <Button disabled={localDisabled} onClick={() => run('uninstall', { id: item.id }, { changed: true })}>卸载</Button>
        </> : <Button primary={!same && !blocked} disabled={remoteBlocked(resource) || same || blocked} onClick={() => run('install', { id: item.id, source: item.source, version: item.version }, { changed: true, note: '安装完成，请在「已安装」中查看状态。' })}>{same ? '已安装' : blocked ? '已绑定其他来源' : installed ? '安装此版本' : '安装'}</Button>}</div></li>
    })}{!rows.length && <li className="dm-empty">{query ? '没有匹配的驱动。' : tab === 'installed' ? '还没有安装驱动。可从目录选择，也可以导入本地 ZIP。' : '本地目录暂无可用驱动。可刷新目录、添加 GitHub 来源或导入离线 ZIP。'}</li>}</ul>}
  </section>
}

export function openDriverMarket({ target, call, onChange, hasSettings, onSettings }) {
  if (typeof call !== 'function' || !['database', 'middleware'].includes(target)) throw new Error('无效的驱动市场上下文')
  const current = markets.get(target)
  if (current?.dialog.open) { current.dialog.focus(); return current }
  const sheet = mount('驱动市场', () => <MarketPanel {...{ target, call, onChange, hasSettings, onSettings }} />, () => markets.delete(target))
  markets.set(target, sheet)
  return sheet
}

const shortText = (value, limit) => typeof value === 'string' && value.length > 0 && value.length <= limit

function validField(field) {
  if (!field || typeof field.key !== 'string' || !/^[a-z][\w.-]{0,79}$/i.test(field.key) || ['constructor', 'prototype', '__proto__'].includes(field.key) || !shortText(field.label, 160)) return false
  if (/password|secret|credential|privatekey|apikey|token/i.test(field.key.replace(/[._-]/g, ''))) return false
  if (field.description !== undefined && !shortText(field.description, 1024) || field.required !== undefined && typeof field.required !== 'boolean') return false
  if (field.type === 'boolean') return field.default === undefined || typeof field.default === 'boolean'
  if (field.type === 'text') return field.default === undefined || typeof field.default === 'string' && field.default.length <= 2048
  if (field.type === 'number') return [field.min, field.max, field.default].every(value => value === undefined || Number.isFinite(value)) && !(field.min > field.max || field.default < field.min || field.default > field.max)
  if (field.type !== 'select' || !Array.isArray(field.options) || !field.options.length || field.options.length > 128) return false
  const options = field.options
  return options.every(option => option && shortText(option.label, 160) && (shortText(option.value, 256) || Number.isFinite(option.value))) && new Set(options.map(option => String(option.value))).size === options.length && (field.default === undefined || options.some(option => option.value === field.default))
}

function settingValue(field, value) {
  const invalid = () => { throw new Error(`请检查「${field.label}」的值`) }
  if (value === '' || value == null) return field.required ? invalid() : undefined
  if (field.type === 'boolean') return typeof value === 'boolean' ? value : invalid()
  if (field.type === 'number') {
    if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return invalid()
    const number = Number(value)
    return Number.isFinite(number) && !(number < field.min || number > field.max) ? number : invalid()
  }
  if (field.type === 'text') return typeof value === 'string' && value.length <= 2048 ? value : invalid()
  const option = field.options.find(item => String(item.value) === String(value))
  return option ? option.value : invalid()
}

function SettingsForm({ fields, values, onSave, close }) {
  const [draft, setDraft] = useState(() => Object.fromEntries(fields.map(field => [field.key, values[field.key] ?? field.default ?? (field.type === 'boolean' ? false : '')])))
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const set = (key, value) => setDraft(previous => ({ ...previous, [key]: value }))
  return <form className="dm-settings" onSubmit={async event => {
    event.preventDefault(); if (busy) return; setBusy(true); setError('')
    try {
      const output = Object.fromEntries(fields.flatMap(field => {
        const value = settingValue(field, draft[field.key]); return value === undefined ? [] : [[field.key, value]]
      }))
      await onSave(output); close()
    } catch (reason) { setError(errorText(reason)); setBusy(false) }
  }}>
    {fields.map(field => <label className="dm-field" key={field.key}><span>{field.label || field.key}</span>
      {field.type === 'boolean' ? <input type="checkbox" checked={draft[field.key] === true} onChange={event => set(field.key, event.target.checked)} /> : field.type === 'select' ? <select className="pk-input" value={draft[field.key]} required={field.required} onChange={event => set(field.key, event.target.value)}><option value="">请选择</option>{field.options.map(option => <option key={String(option.value)} value={option.value}>{option.label}</option>)}</select> : <input className="pk-input" type={field.type} value={draft[field.key]} min={field.min} max={field.max} required={field.required} maxLength={2048} onChange={event => set(field.key, event.target.value)} />}
      {field.description && <small>{field.description}</small>}</label>)}
    {error && <p role="alert">{error}</p>}<div className="dm-actions"><Button disabled={busy} onClick={close}>取消</Button><button className="pk-btn pk-btn-primary" type="submit" disabled={busy}>{busy ? '保存中…' : '保存'}</button></div>
  </form>
}

export function openDriverSettings({ title, fields, values = {}, onSave }) {
  assertFields(fields)
  if (typeof onSave !== 'function') throw new Error('缺少驱动设置保存入口')
  return mount(title || '驱动设置', close => <SettingsForm {...{ fields, values, onSave, close }} />)
}

function assertFields(fields) {
  if (!Array.isArray(fields) || fields.length > 64 || !fields.every(validField) || new Set(fields.map(field => field.key)).size !== fields.length) throw new Error('驱动设置声明无效')
}

export async function openDriverSettingsPage({ call, extensionId, view, fields, load, save, isCurrent }) {
  assertFields(fields)
  if (view?.type !== 'settings' || typeof load !== 'function' || typeof save !== 'function' || typeof isCurrent !== 'function') throw new Error('无效的驱动设置页面')
  const keys = new Set(fields.map(field => field.key))
  let writing = false
  const { openExtensionView } = await import('./extensionView.js')
  return openExtensionView({ call, extensionId, viewId: view.id, viewType: 'settings', title: view.title, invoke: async (action, input, { signal }) => {
    const current = () => { if (signal.aborted || !isCurrent()) throw new Error('驱动已更新或设置页面已关闭') }
    current()
    if (!['settings.read', 'settings.save'].includes(action) || writing) throw new Error('设置操作不可用')
    if (action === 'settings.save') writing = true
    try {
      const saved = await load(); current()
      const changes = action === 'settings.save' ? input.values : {}
      if (!changes || Object.getPrototypeOf(changes) !== Object.prototype || Object.keys(changes).some(key => !keys.has(key))) throw new Error('只能保存本驱动声明的非敏感字段')
      const values = Object.fromEntries(fields.flatMap(field => {
        const value = Object.hasOwn(changes, field.key) ? changes[field.key] : saved?.[field.key] ?? field.default
        if (value == null && action === 'settings.read') return []
        const valid = settingValue(field, value)
        return valid === undefined ? [] : [[field.key, valid]]
      }))
      if (action === 'settings.save') { current(); await save(values); current() }
      return values
    } finally { if (action === 'settings.save') writing = false }
  } })
}
