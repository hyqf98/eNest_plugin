/**
 * 环境变量管理主界面：顶栏（标题/平台徽标/搜索/刷新/MoreMenu）
 * + 左侧范围窄栏 + 右侧变量表（行展开详情、PATH 专用编辑器）
 * + 编辑/新增/设置/备份管理 Dialog。设置经 enest.storage 持久化，
 * 写操作把 settings 附带给后端。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input, MoreMenu, Select, Segmented, Switch } from '../ui/index.jsx'
import { backend, demoMode } from '../js/backend.js'
import { formatSize, formatWhen, originLabel, scopeLabel, tildePath } from '../js/format.js'
import { PathEditor } from './PathEditor.jsx'
import { VarDialog } from './VarDialog.jsx'
import { SettingsDialog } from './SettingsDialog.jsx'
import { BackupsDialog } from './BackupsDialog.jsx'

const api = () => window.enest || window.zapi
const SETTINGS_KEY = 'settings'
const DEFAULT_SETTINGS = { macTarget: 'zshenv', launchctlSync: false, wrapValues: false }
const MAC_TARGET_PATH = { zshenv: '~/.zshenv', zprofile: '~/.zprofile', zshrc: '~/.zshrc' }
const LINUX_TARGET_PATH = '~/.profile'
const MAC_TARGETS = [
  { value: 'zshenv', label: '.zshenv' },
  { value: 'zprofile', label: '.zprofile' },
  { value: 'zshrc', label: '.zshrc' }
]
/** 范围菜单：图标（线性 1.7 描边，与壳内视觉一致）+ 一句说明 */
const SCOPE_ICONS = {
  user: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /><circle cx="12" cy="7" r="4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>,
  machine: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /><path d="M7 20h10M12 16v4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>,
  process: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 5h6v6H4zM14 5h6v6h-6zM4 15h6v4H4zM14 13h6v6h-6z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /></svg>,
  persistent: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>,
  path: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 4 4 12l5 8M15 4l5 8-5 8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
}
const SCOPE_HINTS = {
  user: '当前用户登录会话',
  machine: '全机生效（需提权）',
  process: 'eNest 插件进程内',
  persistent: '写入 shell 受管块',
  path: '逐条查看与排序'
}

function sameNameConflict(vars) {
  const seen = new Set()
  const conflicted = new Set()
  for (const item of vars) {
    if (seen.has(item.name)) conflicted.add(item.name)
    seen.add(item.name)
  }
  return conflicted
}

export function App() {
  const [snapshot, setSnapshot] = useState(null)
  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState({ text: '', kind: '' })
  const [scope, setScope] = useState('')
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [expanded, setExpanded] = useState(null)
  const [settings, setSettings] = useState(DEFAULT_SETTINGS)
  const [dialog, setDialog] = useState(null) // {kind:'edit'|'create', item?}
  const [confirmState, setConfirmState] = useState(null) // {kind:'delete'|'restore', target, text, retryElevate}
  const [backups, setBackups] = useState([])
  const [pathParts, setPathParts] = useState(null)
  const [pathEditing, setPathEditing] = useState({ dirty: false, saving: false })
  const busyRef = useRef(false)

  const report = (text, kind = '') => setStatus({ text, kind })
  const isMac = snapshot?.platform === 'darwin'
  const isWin = snapshot?.platform === 'win32'
  const isLinux = snapshot?.platform === 'linux'
  // macOS/Linux 持久写入同走受管块（目标分别是 ~/.zsh* 与 ~/.profile）。
  const isPosix = isMac || isLinux

  // —— 设置持久化：enest.storage（demo fixture 与真实宿主都提供） ——
  const persistSettings = useCallback(async (next) => {
    await api().storage.commit([{ op: 'set', key: SETTINGS_KEY, value: next }])
    setSettings(next)
  }, [])

  // —— 首启：读设置 + snapshot ——
  const loadSnapshot = useCallback(async () => {
    if (busyRef.current) return
    busyRef.current = true
    setLoading(true)
    try {
      const result = await backend.snapshot()
      setSnapshot(result)
      setScope(prev => (result.scopes.some(item => item.id === prev) ? prev : defaultScope(result)))
      report('')
    } catch (error) {
      report(`读取失败：${error.message}`, 'error')
    } finally {
      setLoading(false)
      busyRef.current = false
    }
  }, [])

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const stored = await api()?.storage?.get?.(SETTINGS_KEY)
        if (alive && stored && typeof stored === 'object') {
          setSettings({
            macTarget: MAC_TARGETS.some(t => t.value === stored.macTarget) ? stored.macTarget : 'zshenv',
            launchctlSync: stored.launchctlSync === true,
            wrapValues: stored.wrapValues === true,
          })
        }
      } catch { /* 读取失败用默认值 */ }
      if (alive) await loadSnapshot()
    })()
    return () => { alive = false }
  }, [loadSnapshot])

  function defaultScope(result) {
    const posix = result?.platform === 'darwin' || result?.platform === 'linux'
    const preferred = posix ? 'persistent' : 'user'
    return result?.scopes.some(item => item.id === preferred) ? preferred : (result?.scopes[0]?.id ?? '')
  }

  // —— 搜索防抖 120ms ——
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim().toLowerCase()), 120)
    return () => clearTimeout(timer)
  }, [query])

  // —— 数据派生 ——
  const conflicted = useMemo(() => (snapshot ? sameNameConflict(snapshot.vars) : new Set()), [snapshot])
  const scopeVars = useMemo(() => {
    if (!snapshot) return []
    return snapshot.vars.filter(item => item.scope === scope)
  }, [snapshot, scope])
  const filteredVars = useMemo(() => {
    if (!debouncedQuery) return scopeVars
    return scopeVars.filter(item =>
      item.name.toLowerCase().includes(debouncedQuery) || String(item.value).toLowerCase().includes(debouncedQuery))
  }, [scopeVars, debouncedQuery])

  const scopeInfo = snapshot?.scopes.find(item => item.id === scope)

  // —— path 范围数据 ——
  useEffect(() => {
    if (scope !== 'path' || pathParts) return
    let current = true
    void backend.pathParts(scope)
      .then(parts => { if (current) setPathParts(parts) })
      .catch(error => { if (current) report('读取 PATH 失败，' + error.message, 'error') })
    return () => { current = false }
  }, [scope, pathParts])

  // —— 写操作 ——
  const saveVar = useCallback(async ({ name, value }, retryElevate) => {
    const targetScope = isPosix ? 'persistent' : scope
    try {
      const result = await backend.setVar({ name, value, scope: targetScope, settings, elevate: retryElevate === true })
      if (result?.needsElevation) {
        setConfirmState({
          kind: 'elevate', target: { name, value },
          text: `写入系统变量 ${name} 需要管理员权限，是否现在提权写入？（将弹出系统确认框）`
        })
        return { ok: false }
      }
      if (result?.ok) {
        report(`${name} 已写入${result.elevated ? '（提权）' : ''}${result.note ? ' · ' + result.note : ''}`)
        setDialog(null)
        await loadSnapshot()
        return { ok: true }
      }
      throw new Error(result?.note || '未知错误')
    } catch (error) {
      const message = `写入失败：${error.message}`
      report(message, 'error')
      return { ok: false, error: message }
    }
  }, [isPosix, scope, settings, loadSnapshot])

  const deleteVar = useCallback(async (item, retryElevate) => {
    const targetScope = isPosix ? 'persistent' : item.scope
    try {
      const result = await backend.deleteVar({
        name: item.name, scope: targetScope, settings, elevate: retryElevate === true,
        ...(isPosix ? { managed: item.managed, origin: item.origin } : {})
      })
      if (result?.needsElevation) {
        setConfirmState({
          kind: 'elevate-delete', target: item,
          text: `删除系统变量 ${item.name} 需要管理员权限，是否现在提权删除？（将弹出系统确认框）`
        })
        return
      }
      if (result?.ok) {
        report(`${item.name} 已删除${result.note ? ' · ' + result.note : ''}`)
        await loadSnapshot()
      } else {
        report(`删除失败：${result?.note || '未知错误'}`, 'error')
      }
    } catch (error) {
      report(`删除失败：${error.message}`, 'error')
    }
  }, [isPosix, settings, loadSnapshot])

  const savePath = useCallback(async (entries) => {
    const result = await saveVar({ name: 'PATH', value: entries.join(':') })
    return result.ok
  }, [saveVar])

  // —— 备份 ——
  const openBackups = useCallback(async () => {
    setBackups([])
    setDialog({ kind: 'backups' })
    try {
      setBackups(await backend.listBackups())
    } catch (error) {
      report(`读取备份失败：${error.message}`, 'error')
    }
  }, [])

  const restoreBackup = useCallback(async (file) => {
    try {
      const result = await backend.restoreBackup(file)
      report(result.note || `已恢复 ${tildePath(file)}`)
      setConfirmState(null)
      setDialog(null)
      await loadSnapshot()
    } catch (error) {
      report(`恢复失败：${error.message}`, 'error')
    }
  }, [loadSnapshot])

  const openManagedFolder = useCallback(async () => {
    try {
      await backend.openManagedFolder('')
      report(isLinux ? '已在文件管理器中打开' : '已在 Finder 中打开')
    } catch (error) {
      report(error.message, 'error')
    }
  }, [isLinux])

  // —— 确认框回调 ——
  const confirmAction = useCallback(async () => {
    const current = confirmState
    setConfirmState(null)
    if (!current) return
    if (current.kind === 'delete') await deleteVar(current.target)
    else if (current.kind === 'elevate') await saveVar(current.target, true)
    else if (current.kind === 'elevate-delete') await deleteVar(current.target, true)
    else if (current.kind === 'restore') await restoreBackup(current.target)
  }, [confirmState, deleteVar, saveVar, restoreBackup])

  const askDelete = (item) => setConfirmState({
    kind: 'delete', target: item,
    text: isPosix
      ? `将备份 ${managedTargetPath}，然后从 eNest 管理块中删除变量 ${item.name}。`
      : `将删除${item.scope === 'machine' ? '系统' : '用户'}变量 ${item.name}。`
  })

  // —— 渲染 ——
  const platformBadge = loading ? '' : isMac ? 'macOS' : isWin ? 'Windows' : isLinux ? 'Linux' : String(snapshot?.platform ?? '')
  const canCreate = scope && scope !== 'process' && scope !== 'path'
  const pathVar = snapshot?.vars.find(item => item.name === 'PATH' && item.scope === 'process')
  const expandedItem = expanded !== null ? filteredVars[expanded] : null
  const managedTargetPath = isLinux ? LINUX_TARGET_PATH : (MAC_TARGET_PATH[settings.macTarget] ?? '')
  const pathEntries = useMemo(() => {
    const managed = snapshot?.vars.find(item => item.name === 'PATH' && item.scope === 'persistent' &&
      item.managed && item.origin?.endsWith(managedTargetPath.slice(1)))
    if (managed) return managed.value.split(':').filter(Boolean)
    return pathParts?.entries ?? (pathVar ? pathVar.value.split(':').filter(Boolean) : [])
  }, [snapshot, managedTargetPath, pathParts, pathVar])

  const moreItems = [
    { key: 'settings', label: '设置', onSelect: () => setDialog({ kind: 'settings' }) },
    { key: 'backups', label: '备份管理', onSelect: openBackups, hidden: !isPosix },
    { key: 'open-folder', label: '打开受管块所在文件夹', onSelect: openManagedFolder, hidden: !isPosix },
  ]

  function selectScope(id) {
    if (id === scope) return
    if (scope === 'path' && pathEditing.saving) return
    if (scope === 'path' && pathEditing.dirty && !window.confirm('切换范围会丢弃未保存的 PATH 修改，确认切换？')) return
    report('')
    setScope(id)
    setExpanded(null)
    setPathParts(null)
  }

  return (
    <main className="app" data-wrap-values={settings.wrapValues || undefined}>
      <header>
        <div className="header-search">
          <span className="search-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('search') }} />
          <input
            id="query" type="search" placeholder="搜索名称或值…" aria-label="搜索变量"
            className="glass-field"
            data-input-context="editor" value={query}
            onChange={(e) => { setExpanded(null); setQuery(e.target.value) }}
            onKeyDown={(e) => { if (e.key === 'Escape' && e.target.value) { e.preventDefault(); setQuery('') } }}
          />
        </div>
        <div className="header-actions">
          {platformBadge && <span className="pill pill-platform" data-platform={snapshot.platform}>{platformBadge}</span>}
          <button type="button" className="pk-btn pk-btn-ghost pk-btn-sm" disabled={loading} onClick={() => void loadSnapshot()}>刷新</button>
          <MoreMenu
            label="更多" ariaLabel="插件更多操作" buttonClassName="header-more pk-btn-sm"
            items={moreItems}
          />
        </div>
      </header>

      <div className="workspace">
        <nav className="scopes" aria-label="变量范围">
          {snapshot?.scopes.length > 0 && (
            <Select className="scope-picker" value={scope} ariaLabel="选择变量范围" onChange={selectScope}
              options={snapshot.scopes.map(item => ({ value: item.id, label: item.id === 'path' ? item.label : item.label + ' · ' + item.count }))} />
          )}
          {(snapshot?.scopes ?? []).map((item) => (
            <button
              key={item.id} type="button"
              className={'scope-item' + (scope === item.id ? ' active' : '')}
              aria-pressed={scope === item.id}
              title={item.label}
              onClick={() => selectScope(item.id)}
            >
              <span className="scope-icon" aria-hidden="true">{SCOPE_ICONS[item.id] ?? SCOPE_ICONS.process}</span>
              <span className="scope-copy">
                <span className="scope-line">
                  <span className="scope-label">{item.label}</span>
                  {item.id !== 'path' && <span className="scope-count">{item.count}</span>}
                </span>
                <span className="scope-hint">{SCOPE_HINTS[item.id] ?? ''}</span>
              </span>
            </button>
          ))}
          {loading && snapshot && <div className="scope-loading pk-loading-state is-compact" role="status">刷新中…</div>}
          {canCreate && <button type="button" className="pk-btn pk-btn-primary scope-create" onClick={() => setDialog({ kind: 'create' })}>
            新增变量
          </button>}
        </nav>

        <section className="table-col">
          {isWin && scope === 'machine' && (
            <div className="scope-hint">写入系统变量需要管理员权限，失败时会请求提权（弹出系统 UAC 确认）。</div>
          )}
          {isPosix && (scope === 'persistent' || scope === 'path') && (
            <div className="scope-hint">保存到 {managedTargetPath} 的 eNest 管理区。</div>
          )}

          {scope === 'process' && <div className="scope-hint">当前进程的变量只读。</div>}
          {scope === 'path' ? (
            <PathEditor
              mac={isMac}
              entries={pathEntries}
              sources={isMac ? pathParts?.sources : undefined}
              loading={!pathParts && !pathVar}
              onEditState={setPathEditing}
              onSave={savePath}
              status={status}
            />
          ) : (
            <div className="table-wrap">
              <div className="table-head" role="row">
                <span className="col-name">名称</span>
                <span className="col-value">值</span>
                <span className="col-origin">来源</span>
                <span className="col-actions" aria-hidden="true"></span>
              </div>
              <div className="table-body" role="rowgroup">
                {loading && !filteredVars.length && <div className="pk-loading-state" role="status">正在读取环境变量…</div>}
                {!loading && !filteredVars.length && (
                  <div className="pk-empty-state" role="status"><span>{debouncedQuery ? '没有匹配的变量' : '该范围暂无变量'}</span></div>
                )}
                {filteredVars.map((item, index) => (
                  <div
                    key={`${item.scope}:${item.name}:${item.line ?? 0}:${index}`}
                    className={'row' + (expanded === index ? ' expanded' : '')}
                    data-row-actions
                    style={{ '--i': Math.min(index, 16) }}
                    onClick={() => setExpanded(expanded === index ? null : index)}
                  >
                    <div className="row-line" role="row">
                      <span className="col-name">
                        <span className="var-name">{item.name}</span>
                        {item.managed && <span className="pill pill-managed">managed</span>}
                        {conflicted.has(item.name) && <span className="pill pill-warn">冲突</span>}
                        {item.hasReference && <span className="pill pill-soft">含动态引用</span>}
                      </span>
                      <span className="col-value" title={item.value}>{item.value || <span className="empty-value">（空）</span>}</span>
                      <span className="col-origin" title={item.origin ?? ''}>{originLabel(item)}</span>
                      {item.scope !== 'process' && <span className="col-actions pk-row-actions" onClick={(e) => e.stopPropagation()}>
                        {/* 行内编辑/删除改图标：两列文字按钮在 40px 行里把变量值挤窄，图标只占 48px。 */}
                        <button type="button" className="pk-iconbtn pk-iconbtn--sm" aria-label={`编辑 ${item.name}`}
                          title={`编辑 ${item.name}`} onClick={() => setDialog({ kind: 'edit', item })}
                          dangerouslySetInnerHTML={{ __html: pkIcon('edit') }} />
                        <button type="button" className="pk-iconbtn pk-iconbtn--sm" data-tone="danger" aria-label={`删除 ${item.name}`}
                          disabled={isPosix && (!item.managed || !item.origin?.endsWith(managedTargetPath.slice(1)))}
                          title={`删除 ${item.name}`} onClick={() => askDelete(item)}
                          dangerouslySetInnerHTML={{ __html: pkIcon('trash') }} />
                      </span>}
                    </div>
                    {expanded === index && (
                      <div className="row-detail" onClick={(e) => e.stopPropagation()}>
                        <dl>
                          <dt>值</dt><dd className="mono variable-value">{item.value || '（空）'}</dd>
                          <dt>范围</dt><dd>{scopeLabel(item.scope)}</dd>
                          <dt>来源</dt><dd className="mono">{item.origin ? originLabel(item) : '当前进程'}</dd>
                          {item.line !== undefined && <><dt>行号</dt><dd className="mono">{item.line}</dd></>}
                          {item.exported === false && <><dt>export</dt><dd>无 export 前缀</dd></>}
                        </dl>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      <div className="status" role="status" data-kind={status.kind}>
        {status.text || (scope !== 'path' && scopeInfo && <>
          {scopeInfo.label} · {debouncedQuery && '匹配 ' + filteredVars.length + ' 项 / '}共 {scopeVars.length} 项
        </>)}
      </div>

      <VarDialog
        dialog={dialog}
        isMac={isMac}
        isLinux={isLinux}
        targetPath={managedTargetPath}
        existing={snapshot?.vars.map(item => item.name) ?? []}
        onClose={() => setDialog(null)}
        onSave={saveVar}
      />

      <SettingsDialog
        open={dialog?.kind === 'settings'}
        isMac={isMac}
        isLinux={isLinux}
        settings={settings}
        onApply={persistSettings}
        onClose={() => setDialog(null)}
      />

      <BackupsDialog
        open={dialog?.kind === 'backups'}
        backups={backups}
        privateBackups={snapshot?.privateBackups}
        onRefresh={openBackups}
        onRestore={({ file, target }) => setConfirmState({
          kind: 'restore', target: file,
          text: `将用备份 ${tildePath(file)} 恢复 ${tildePath(target) || '原配置文件'}。如果已有配置，恢复前会先备份当前内容。`
        })}
        onClose={() => setDialog(null)}
      />

      <Dialog open={Boolean(confirmState)} onOpenChange={(open) => { if (!open) setConfirmState(null) }}>
        <DialogContent aria-describedby="confirm-text">
          <DialogTitle>{confirmState?.kind === 'restore' ? '恢复备份' : confirmState?.kind === 'delete' ? '删除变量' : '请求提权'}</DialogTitle>
          <DialogDescription id="confirm-text">{confirmState?.text}</DialogDescription>
          <div className="dialog-actions">
            <Button onClick={() => setConfirmState(null)}>取消</Button>
            <Button variant="danger" onClick={() => void confirmAction()}>
              {confirmState?.kind === 'elevate' || confirmState?.kind === 'elevate-delete' ? '提权继续' : '确认'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  )
}
