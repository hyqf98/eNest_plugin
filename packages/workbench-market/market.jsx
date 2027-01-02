import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import * as ToggleGroup from '@radix-ui/react-toggle-group'
import { createDialog } from '@enest/plugin-kit/workbench'
import { releaseHandles } from '@enest/plugin-kit/file-inputs'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { driverIdentity } from './driverIdentity.js'
import { catalogEntries, catalogFailureSource, driverBadge, readPackageFolder } from './catalog.js'
import './style.css'

const markets = new Map()
const folderHandles = new Map()
const maxRemoteOperations = 4
const formatSize = bytes => !Number.isSafeInteger(bytes) || bytes < 1 ? '' : bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1048576).toFixed(2)} MiB`
const errorText = error => String(error?.message || error || '操作失败').slice(0, 500)
const driverResource = id => `driver:${id.toLowerCase()}`
const sourceResource = source => `source:${source.toLowerCase()}`
const permissionDenied = error => ['permission-denied', 'interaction-required'].includes(error?.code) || /^permission denied(?::|$)/i.test(errorText(error))
const backendUnavailable = error => (permissionDenied(error) && /\bbackend\.node\b/i.test(errorText(error))) || /^(?:plugin (?:runtime is closing or stale|backend (?:closed|exited|failed|replaced|initialization failed|request timed out))|previous plugin backend is still retiring|extension runtime is disposed)$/i.test(errorText(error)) || /^(?:当前宿主不支持驱动扩展|插件缺少本机后端|插件「[^」]+」(?:缺少本机后端入口|的本机后端尚未构建))/.test(errorText(error))
const marketAuthority = () => ({ ready: false, reading: false, refreshing: false, local: null, remote: new Set(), reconciled: Promise.resolve(), files: [] })
const listOf = (value, valid) => Array.isArray(value) && value.every(valid)
const isText = value => typeof value === 'string'
const isDriver = item => item && [item.id, item.name, item.version, item.source].every(value => isText(value) && value.length)

// 驱动操作的提示只用于界面。后端状态判定与 onReadStatus 仍使用原始错误。
const driverMessages = new Map([
  ['This eNest version does not provide a private extension store; update eNest', '当前版本无法保存驱动，请先更新 eNest。'],
  ['The driver has active sessions or views; close them first', '驱动仍在使用中，请先关闭相关连接和窗口。'],
  ['Expected GitHub OWNER/REPO', '请按「所有者/仓库名」填写 GitHub 仓库。'],
  ['The official source cannot be removed', '无法移除官方来源。'],
  ['The extension source changed while its index was downloading; retry from the market', '下载时来源已更改，请刷新目录后重试。'],
  ['The driver or source changed while the ZIP was downloading; retry from the market', '下载时驱动或来源已更改，请刷新目录后重试。'],
  ['No approved prior driver version is available', '没有可回退的驱动版本，请刷新目录后选择其他版本。'],
  ['Unused driver files could not be cleaned; retry from the market.', '暂时无法清理旧驱动文件，请稍后在驱动市场重试。']
])

function driverErrorMessage(error, fallback = '驱动操作失败，请刷新目录后重试。') {
  return driverMessages.get(errorText(error)) ?? pluginErrorMessage(error, fallback)
}

function marketState(result) {
  if (!result || !listOf(result.installed, isDriver) || !listOf(result.catalog, isDriver) || !listOf(result.sources, source => source && isText(source.id) && source.id.length && (source.label === undefined || isText(source.label))) || !listOf(result.errors, isText)) throw new Error('驱动市场返回了不兼容的数据，请更新工作台。')
  return result
}

function mount(title, render, { settings = false, onClose } = {}) {
  const sheet = createDialog({ title, className: settings ? 'driver-market driver-settings dm-form-dialog' : 'driver-market dm-catalog-dialog', onClose: () => { root.unmount(); onClose?.() } })
  const root = createRoot(sheet.body)
  root.render(render(sheet.close))
  return sheet
}

function Button({ children, primary, ...props }) {
  return <button type="button" className={`pk-btn${primary ? ' pk-btn-primary' : ''}`} {...props}>{children}</button>
}

function DriverRow({ driverId, name, origin, badge, ready, version, releaseCount, size, children, versions }) {
  const [expanded, setExpanded] = useState(false), versionId = useId()
  const identity = driverId && driverIdentity(driverId, name)
  return <li className="dm-entry">
    <div className="dm-row">
      <div className="dm-identity"><span className="wd-driver-mark" data-ink={identity?.ink ?? 'source'} aria-hidden="true">{identity ? identity.letters : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M7 8v8m2-4h4a4 4 0 0 0 4-4"/><circle cx="7" cy="5" r="2.5"/><circle cx="17" cy="5" r="2.5"/><circle cx="7" cy="19" r="2.5"/></svg>}</span>
        <div className="dm-copy"><strong>{name}</strong>{origin && <small>{origin}</small>}</div>
      </div>
      <div className="dm-metadata">{version ? <span>v{version}</span> : releaseCount > 1 && <small>{releaseCount} 个版本</small>}{size && <small>{size}</small>}</div>
      {badge && <span className={`dm-badge${ready ? ' dm-ready' : ''}`}>{badge}</span>}
      <div className="dm-actions">{children}{versions && <Button data-versions-toggle="" aria-expanded={expanded} aria-controls={versionId} onClick={() => setExpanded(value => !value)}>选择版本</Button>}</div>
    </div>
    {versions && <div className="dm-versions" id={versionId} hidden={!expanded}>{expanded && versions}</div>}
  </li>
}

function sourceSummary(source, target) {
  const counts = source.counts
  if (!counts) return '尚未读取目录'
  if (!counts.published) return '来源索引为空，尚未列出驱动包'
  if (!counts.forTarget) return '此来源未列出' + (target === 'middleware' ? '中间件' : '数据库') + '驱动'
  if (!counts.compatible) return '此来源的驱动与当前系统或处理器不兼容'
  return '适用于当前系统的驱动包 ' + counts.compatible + ' 个'
}

function MarketPanel({ target, call, onChange, onReadStatus, hasSettings, onSettings }) {
  const [{ state, problem }, setSnapshot] = useState({ state: null, problem: null })
  const loaded = !!state
  const [tab, setTab] = useState('catalog')
  const [search, setSearch] = useState('')
  const [repository, setRepository] = useState('')
  const [message, setMessage] = useState('')
  const [folder, setFolder] = useState(null)
  const [folderError, setFolderError] = useState('')
  const [refreshError, setRefreshError] = useState('')
  const [busy, setBusy] = useState({ local: null, remote: [] })
  const [refreshing, setRefreshing] = useState(false)
  const authority = useRef(null)
  const active = scope => !!scope && authority.current === scope
  const showBusy = scope => setBusy({ local: scope.local, remote: [...scope.remote] })

  // 关闭市场时保留用户选择的目录用于下次刷新。导入中的子项等后端结束再释放。
  function releaseFolder(scope, forget) {
    if (!scope) return
    if (forget) {
      const id = folderHandles.get(target)
      if (id) scope.files.push({ id })
      folderHandles.delete(target)
    }
    if (scope.local?.action !== 'importLocal') void releaseHandles(window.enest.localFiles, scope.files.splice(0))
  }

  async function reportReadStatus(scope, issue) {
    try { await onReadStatus?.(issue) }
    catch (error) { if (!issue && active(scope)) setMessage(driverErrorMessage(error, '无法同步驱动状态，请稍后重试。')) }
  }

  function invalidate(scope, error) {
    if (!active(scope)) return
    authority.current = marketAuthority()
    releaseFolder(scope, true)
    const issue = { denied: permissionDenied(error), code: error?.code, detail: errorText(error) }
    setSnapshot({ state: null, problem: { denied: issue.denied, detail: driverErrorMessage(error, '请重新打开工作台后重试。') } })
    setFolder(null); setFolderError(''); setRefreshError(''); setMessage('')
    setRepository(''); setSearch(''); setRefreshing(false)
    showBusy(authority.current)
    void reportReadStatus(authority.current, issue)
  }

  function reconcile(scope, changed = false) {
    const update = scope.reconciled.then(async () => {
      if (!active(scope)) return
      let result
      try { result = marketState(await call('extensions.state', [{}], { timeoutMs: 60000 })) }
      catch (error) { invalidate(scope, error); return }
      if (!active(scope)) return
      if (!scope.ready && onReadStatus) await reportReadStatus(scope, null)
      if (!active(scope)) return
      scope.ready = true
      setSnapshot({ state: result, problem: null })
      if (changed) await onChange?.(result)
      return result
    })
    scope.reconciled = update.catch(() => {})
    return update
  }

  async function perform(action, resource, task) {
    const scope = authority.current, remote = action === 'install' || action === 'addSource'
    if (!scope?.ready || scope.remote.has(resource)) return
    if (remote ? scope.remote.size >= maxRemoteOperations || scope.local?.resource === resource : scope.local) return
    if (remote) scope.remote.add(resource)
    else scope.local = { action, resource }
    showBusy(scope); setMessage('')
    try {
      const result = await task(scope)
      if (active(scope)) return result
    } catch (error) {
      if (active(scope)) {
        if (backendUnavailable(error)) invalidate(scope, error)
        else setMessage(driverErrorMessage(error))
      }
    } finally {
      if (remote) scope.remote.delete(resource)
      else scope.local = null
      if (active(scope)) showBusy(scope)
      else releaseFolder(scope, false)
    }
  }

  async function reconcileFailure(scope, error) {
    if (!active(scope)) return
    if (backendUnavailable(error)) { invalidate(scope, error); return }
    return reconcile(scope)
  }

  async function mutate(scope, action, input, { changed = false, note = '' } = {}) {
    if (!active(scope)) return
    try { marketState(await call(`extensions.${action}`, [input], { timeoutMs: 300000 })) }
    catch (error) {
      if (await reconcileFailure(scope, error)) throw error
      return
    }
    if (!active(scope)) return
    const result = await reconcile(scope, changed)
    if (!result || !active(scope)) return
    if (note) setMessage(note)
    return result
  }

  function run(action, input, options) {
    const resource = input.id ? driverResource(input.id) : sourceResource(input.repository ?? input.source)
    return perform(action, resource, scope => mutate(scope, action, input, options))
  }

  async function refresh(scope, ifStale = false) {
    if (!active(scope) || !scope.ready || scope.refreshing) return
    scope.refreshing = true; setRefreshing(true)
    try {
      try { marketState(await call('extensions.refresh', [{ ifStale }], { timeoutMs: 60000 })) }
      catch (error) {
        const current = await reconcileFailure(scope, error)
        if (current && active(scope)) setRefreshError(driverErrorMessage(error, '请检查网络和驱动来源后重试。'))
        return
      }
      const current = await reconcile(scope)
      if (!current || !active(scope)) return
      setRefreshError('')
      if (!ifStale) {
        const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
        const failed = current.errors.filter(error => current.sources.some(source => source.id.toLowerCase() === catalogFailureSource(error)))
        const count = new Set(current.catalog.map(item => item.id)).size
        setMessage(time + ' · 已检查 ' + current.sources.length + ' 个来源，' + (failed.length ? failed.length + ' 个读取失败' : '找到 ' + count + ' 种在线驱动'))
      }
    } finally {
      scope.refreshing = false
      if (active(scope)) setRefreshing(false)
    }
  }

  async function loadState() {
    const scope = authority.current
    if (!scope || scope.ready || scope.reading) return
    scope.reading = true
    setSnapshot({ state: null, problem: null })
    const result = await reconcile(scope)
    scope.reading = false
    if (!result || !active(scope)) return
    const handleId = folderHandles.get(target)
    if (handleId) void perform('folder', 'folder', current => readFolder(current, handleId))
    await refresh(scope, true)
  }

  useEffect(() => {
    authority.current = marketAuthority()
    const host = window.enest
    const onBackendEvent = event => {
      if (event?.event === 'backend.exit' && (authority.current?.ready || authority.current?.reading)) {
        const code = event.data?.code
        invalidate(authority.current, Number.isInteger(code) ? `本机驱动后端已退出（退出码 ${code}）` : '本机驱动后端已退出')
      }
    }
    let unsubscribe
    try { unsubscribe = host?.on?.('backend.event', onBackendEvent) } catch {}
    void loadState()
    return () => {
      releaseFolder(authority.current, false)
      authority.current = null
      try {
        if (typeof unsubscribe === 'function') unsubscribe()
        else host?.off?.('backend.event', onBackendEvent)
      } catch {}
    }
  }, [])

  function importZip() {
    return perform('importLocal', '', async scope => {
      const files = window.enest.localFiles
      const picked = await files.pick({ kind: 'file', access: 'read', multiple: false })
      try {
        const file = picked[0]
        if (!active(scope) || !file) return
        if (!/\.zip$/i.test(file.name)) throw new Error('请选择标准驱动 ZIP，不是源码包或 .enestplugin。')
        await mutate(scope, 'importLocal', { handleId: file.id }, { changed: true, note: '已导入驱动' })
      } finally { await releaseHandles(files, picked) }
    })
  }

  function failFolder(scope, error) {
    if (!active(scope)) return
    releaseFolder(scope, true)
    setFolder(null)
    setFolderError(driverErrorMessage(error, '请检查所选目录是否仍可访问。'))
  }

  async function readFolder(scope, handleId) {
    if (!active(scope)) return
    releaseFolder(scope, false)
    setFolder(null); setFolderError('')
    try {
      const next = await readPackageFolder(target, handleId, window.enest.localFiles)
      scope.files = next.packages.map(item => ({ id: item.handleId }))
      if (!active(scope)) { releaseFolder(scope, false); return }
      setFolder(next); setFolderError('')
      return next
    } catch (error) { failFolder(scope, error) }
  }

  function chooseFolder() {
    return perform('folder', 'folder', async scope => {
      let selected
      try { [selected] = await window.enest.localFiles.pick({ kind: 'directory', access: 'read', multiple: false }) }
      catch (error) { failFolder(scope, error); return }
      if (!selected) return
      if (!active(scope)) { await releaseHandles(window.enest.localFiles, [selected]); return }
      releaseFolder(scope, true)
      folderHandles.set(target, selected.id)
      const next = await readFolder(scope, selected.id)
      if (!next || !active(scope)) return
      if (next.packages.length) { setTab('catalog'); setSearch('') }
      else setMessage('此目录没有匹配的驱动包')
    })
  }

  function removeFolder() {
    const scope = authority.current
    if (!scope?.ready || scope.local) return
    releaseFolder(scope, true)
    setFolder(null); setFolderError(''); setMessage('')
  }

  function refreshCatalog() {
    const scope = authority.current
    if (!scope?.ready || scope.local || scope.refreshing) return
    setMessage('')
    if (folder) void perform('folder', 'folder', current => readFolder(current, folder.id))
    return refresh(scope)
  }

  const sourceLabel = id => id === 'builtin' ? '内置' : id === 'local' ? '本地 ZIP' : state?.sources.find(source => source.id.toLowerCase() === id.toLowerCase())?.label || id
  const query = search.trim().toLocaleLowerCase()
  const results = useRef(null)
  useLayoutEffect(() => { if (results.current) results.current.scrollTop = 0 }, [tab, query, loaded])
  const entries = useMemo(() => state ? catalogEntries(refreshError ? { ...state, catalog: [] } : state, folder?.packages ?? []) : [], [state, folder, refreshError])
  const rows = entries.filter(row => {
    if (tab === 'installed' && !row.installed) return false
    if (!query) return true
    const versions = tab === 'installed' ? [row.installed] : [row.installed, ...row.releases]
    return [row.name, row.id, ...versions.filter(Boolean).map(item => sourceLabel(item.source))].some(value => value?.toLocaleLowerCase().includes(query))
  })
  const labels = { catalog: '驱动目录', installed: loaded ? `已安装 (${state.installed.length})` : '已安装', sources: '来源' }
  const sourceIds = new Set(state?.sources.map(source => source.id.toLowerCase()))
  const onlineErrors = state?.errors.filter(error => sourceIds.has(catalogFailureSource(error))) ?? []
  const catalogErrors = state?.errors.filter(error => !sourceIds.has(catalogFailureSource(error))) ?? []
  const emptyCatalog = tab === 'catalog' && !query && !entries.length
  const failed = source => refreshError || onlineErrors.find(error => source.id.toLowerCase() === catalogFailureSource(error))
  const remoteBlocked = resource => busy.local?.resource === resource || busy.remote.length >= maxRemoteOperations || busy.remote.includes(resource)
  const localBlocked = resource => !!busy.local || busy.remote.includes(resource)

  function installedActions(item) {
    const resource = driverResource(item.id), disabled = localBlocked(resource)
    return <>
      {item.enabled && item.trusted && onSettings && hasSettings?.(item.id) && <Button aria-disabled={disabled} onClick={event => {
        if (disabled) return
        event.currentTarget.focus({ preventScroll: true })
        return perform('settings', resource, async scope => {
          const current = await reconcile(scope)
          if (active(scope) && current?.installed.some(driver => driver.id === item.id && driver.enabled && driver.trusted)) await onSettings(item.id)
        })
      }}>设置</Button>}
      {tab === 'installed' && !item.builtin && <>
        {!item.trusted ? <Button primary disabled={disabled} onClick={() => run('trust', { id: item.id }, { changed: true })}>确认信任</Button> : <Button disabled={disabled} onClick={() => run(item.enabled ? 'disable' : 'enable', { id: item.id }, { changed: true })}>{item.enabled ? '停用' : '启用'}</Button>}
        {item.canRollback && <Button disabled={disabled} onClick={() => run('rollback', { id: item.id }, { changed: true })}>回退版本</Button>}
        <Button disabled={disabled} onClick={() => run('uninstall', { id: item.id }, { changed: true })}>{item.builtinVersion ? '恢复内置版' : '卸载'}</Button>
      </>}
    </>
  }

  function installButton(item, installed) {
    const resource = driverResource(item.id), local = !!item.handleId
    const conflict = installed && !installed.builtin && installed.source.toLowerCase() !== item.source.toLowerCase()
    const pendingInstall = busy.remote.includes(resource) || busy.local?.action === 'importLocal' && busy.local?.resource === resource
    return <Button disabled={conflict || (local ? localBlocked(resource) : remoteBlocked(resource))} onClick={() => run(local ? 'importLocal' : 'install', { id: item.id, version: item.version, ...(local ? { handleId: item.handleId } : { source: item.source }) }, { changed: true, note: '已安装驱动' })}>{pendingInstall ? '安装中…' : conflict ? '已绑定其他来源' : '安装'}</Button>
  }

  function driverRow(row) {
    const { id, name, installed, releases } = row
    const choices = tab === 'catalog' ? releases : [], single = !installed && choices.length === 1 ? choices[0] : null
    const size = installed && formatSize(installed.builtin ? installed.bundledBytes : installed.installedBytes)
    const footprint = size && `${installed.builtin ? '随包' : '占用'} ${size}${installed.rollbackBytes ? `（含回退 ${formatSize(installed.rollbackBytes)}）` : ''}`
    const source = installed ? !installed.builtin && installed.source : single && !single.handleId && single.source
    const versions = !single && choices.length > 0 && <ul>{choices.map(item => <li key={`${item.source}:${item.version}`}><span><b>v{item.version}</b><small>{[sourceLabel(item.source), formatSize(item.size)].filter(Boolean).join(' · ')}</small></span>{installButton(item, installed)}</li>)}</ul>
    return <DriverRow key={id} driverId={id} name={name} origin={source && sourceLabel(source)} version={installed?.version ?? single?.version} releaseCount={choices.length} size={footprint || (single && formatSize(single.size))} badge={driverBadge(row, loaded)} ready={installed?.enabled && installed.trusted} versions={versions}>{installed ? installedActions(installed) : single && installButton(single, null)}</DriverRow>
  }

  if (!loaded) return <section className="dm-panel dm-unavailable" aria-label="驱动管理">
    <div className="dm-results" aria-busy={!problem}>
      {problem ? <div className="dm-problem">
        <strong role="status">{problem.denied ? '本机后端未运行' : '无法读取本机驱动'}</strong>
        <Button onClick={loadState}>重试</Button>
        <details><summary>错误详情</summary><small>{problem.detail}</small></details>
      </div> : <p className="dm-empty" role="status">正在读取本机驱动…</p>}
    </div>
  </section>

  return <section className="dm-panel" data-short-list={tab !== 'sources' && entries.length > 0 && entries.length <= 2 ? entries.length : undefined} aria-label="驱动管理">
    <div className="dm-controls">
      <div className="dm-toolbar"><ToggleGroup.Root className="pk-segmented" type="single" value={tab} onValueChange={value => { if (value) { setTab(value); setMessage('') } }} aria-label="市场分类">
        {Object.entries(labels).map(([value, label]) => <ToggleGroup.Item className="pk-segmented-item" key={value} value={value}>{label}</ToggleGroup.Item>)}
      </ToggleGroup.Root>{tab !== 'sources' && <div className="dm-actions"><Button disabled={localBlocked('')} onClick={importZip}>导入 ZIP</Button>{tab === 'catalog' && <Button disabled={!!busy.local || refreshing} onClick={refreshCatalog}>{refreshing ? '刷新中…' : '刷新目录'}</Button>}</div>}</div>
      {tab !== 'sources' && <input className="pk-input dm-search" type="search" aria-label="搜索驱动" placeholder="搜索驱动" value={search} onChange={event => setSearch(event.target.value)} />}
    </div>
    <div role="status" aria-live="polite" className="dm-status">{message}</div>
    <div className="dm-results" ref={results} role="region" tabIndex={0} aria-label={tab === 'sources' ? '驱动来源' : '驱动列表'}>
      {tab !== 'installed' && <>
        {onlineErrors.length > 0 && <details className="dm-notice" open={emptyCatalog}><summary>在线来源读取失败</summary>
          {onlineErrors.map((error, index) => <small key={index}>
            {sourceLabel(catalogFailureSource(error))} · {driverErrorMessage(error.slice(error.indexOf(':') + 1).trim(), '请检查网络和驱动来源后重试。')}
          </small>)}
        </details>}
        {catalogErrors.length > 0 && <details className="dm-notice"><summary>驱动目录提示</summary>{catalogErrors.map((error, index) => <small key={index}>{driverErrorMessage(error)}</small>)}</details>}
        {refreshError && <details className="dm-notice" open={emptyCatalog}><summary>未能刷新在线来源</summary><small>{refreshError}</small></details>}
        {folderError && <details className="dm-notice"><summary>无法读取本地目录，请重新选择</summary><small>{folderError}</small></details>}
      </>}
      {tab === 'sources' ? <>
        {!!state.sources.length && <ul className="dm-list" aria-label="GitHub 发布源">{state.sources.map(source => <DriverRow key={source.id} name={source.label || source.id} origin={failed(source) ? '读取失败，请检查网络和代理设置' : sourceSummary(source, target)} badge={source.official ? '官方' : '第三方'}>{!source.official && <Button disabled={localBlocked(sourceResource(source.id))} onClick={() => run('removeSource', { source: source.id })}>移除来源</Button>}</DriverRow>)}</ul>}
        <form className="dm-add" onSubmit={async event => {
          event.preventDefault()
          const selected = repository.trim(), scope = authority.current
          if (selected && await run('addSource', { repository: selected }) && active(scope)) setRepository(current => current.trim() === selected ? '' : current)
        }}>
          <label htmlFor="dm-repository">GitHub 仓库</label><div className="dm-toolbar"><input id="dm-repository" className="pk-input" placeholder="owner/repository" value={repository} onChange={event => setRepository(event.target.value)} required maxLength={256} /><button type="submit" className="pk-btn" disabled={!repository.trim() || remoteBlocked(sourceResource(repository.trim()))}>添加来源</button></div>
        </form>
        <div className="dm-folder"><div><strong>本地包目录</strong>{folder && <small>{folder.name} · {folder.packages.length} 个包</small>}</div><div className="dm-actions"><Button disabled={!!busy.local} onClick={chooseFolder}>{folder ? '更换目录' : '选择目录'}</Button>{folder && <Button disabled={!!busy.local} onClick={removeFolder}>移除来源</Button>}</div></div>
      </> : rows.length ? <ul className={`dm-list${tab === 'catalog' ? ' dm-catalog' : ''}`} aria-label={tab === 'installed' ? '已安装驱动' : '驱动目录'}>{rows.map(driverRow)}</ul> : emptyCatalog ? (
        <div className="dm-catalog-empty pk-empty-state" role="status" aria-busy={refreshing}>
          {refreshing ? <strong>正在读取驱动目录…</strong> : <>
            <strong>{onlineErrors.length || refreshError ? '请检查网络和代理设置后重试' : '当前没有可安装的驱动'}</strong>
            {state.sources.filter(source => !failed(source)).map(source => (
              <span key={source.id}>{source.label || source.id} · {sourceSummary(source, target)}</span>
            ))}
            <p>可在「来源」中添加其他仓库、选择本地驱动目录，或直接导入 ZIP 驱动包。</p>
            <Button onClick={() => { setTab('sources'); setMessage('') }}>管理来源</Button>
          </>}
        </div>
      ) : <p className="dm-empty pk-empty-state">{query ? '没有匹配的驱动' : '暂无已安装驱动'}</p>}
    </div>
  </section>
}

export function openDriverMarket({ target, call, onChange, onReadStatus, hasSettings, onSettings }) {
  if (typeof call !== 'function' || !['database', 'middleware'].includes(target)) throw new Error('无效的驱动市场上下文')
  const current = markets.get(target)
  if (current?.dialog.open) { current.dialog.focus(); return current }
  const sheet = mount('驱动市场', () => <MarketPanel {...{ target, call, onChange, onReadStatus, hasSettings, onSettings }} />, { onClose: () => markets.delete(target) })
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
  const formId = useId()
  const [draft, setDraft] = useState(() => Object.fromEntries(fields.map(field => [field.key, values[field.key] ?? field.default ?? (field.type === 'boolean' ? false : '')])))
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const set = (key, value) => setDraft(previous => ({ ...previous, [key]: value }))
  const documented = fields.filter(field => field.description)
  return <form className="dm-settings" onSubmit={async event => {
    event.preventDefault(); if (busy) return; setBusy(true); setError('')
    try {
      const output = Object.fromEntries(fields.flatMap(field => {
        const value = settingValue(field, draft[field.key]); return value === undefined ? [] : [[field.key, value]]
      }))
      await onSave(output); close()
    } catch (reason) { setError(driverErrorMessage(reason, '无法保存驱动设置，请检查填写的内容。')); setBusy(false) }
  }}>
    <div className="dm-fields" role="region" aria-label="驱动设置字段" tabIndex={0}>{fields.map(field => {
      const id = `${formId}-field-${field.key}`, hintId = `${formId}-hint-${field.key}`, boolean = field.type === 'boolean'
      const accessible = { id, 'aria-describedby': field.description ? hintId : undefined }
      return <div className={boolean ? 'dm-field dm-check' : 'dm-field'} key={field.key}><label htmlFor={id}>{field.label}</label>
        {boolean ? <input {...accessible} type="checkbox" checked={draft[field.key] === true} onChange={event => set(field.key, event.target.checked)} />
          : field.type === 'select' ? <select {...accessible} className="pk-input" data-pk-native="" value={draft[field.key]} required={field.required} onChange={event => set(field.key, event.target.value)}>
            <option value="">请选择</option>{field.options.map(option => <option key={String(option.value)} value={option.value}>{option.label}</option>)}
          </select>
            : <input {...accessible} className="pk-input" type={field.type} value={draft[field.key]} min={field.min} max={field.max} required={field.required} maxLength={field.type === 'text' ? 2048 : undefined} onChange={event => set(field.key, event.target.value)} />}
      </div>
    })}
    {!!documented.length && <details className="dm-help"><summary>参数说明</summary><dl>{documented.map(field => <React.Fragment key={field.key}><dt>{field.label}</dt><dd id={`${formId}-hint-${field.key}`}>{field.description}</dd></React.Fragment>)}</dl></details>}</div>
    {error && <p role="alert">{error}</p>}
    <div className="dm-actions"><Button disabled={busy} onClick={close}>取消</Button><button className="pk-btn pk-btn-primary" type="submit" disabled={busy}>{busy ? '保存中…' : '保存'}</button></div>
  </form>
}

export function openDriverSettings({ title, fields, values = {}, onSave }) {
  assertFields(fields)
  if (typeof onSave !== 'function') throw new Error('缺少驱动设置保存入口')
  return mount(title || '驱动设置', close => <SettingsForm {...{ fields, values, onSave, close }} />, { settings: true })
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
