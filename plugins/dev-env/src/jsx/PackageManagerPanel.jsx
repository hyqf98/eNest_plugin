/** 包管理器专属布局：已安装列表（类型/outdated 徽章、行删除确认含 zap/purge 选项）、可升级横条、搜索安装、更新源、清理。 */
import { useCallback, useEffect, useState } from 'react'
import { Button, Checkbox, Dialog, DialogContent, DialogTitle, DialogDescription, Input, MoreMenu } from '../ui/index.jsx'
import { backend } from '../js/backend.js'
import { DetailHeader } from './DetailHeader.jsx'

const packageKey = item => `${item.type ?? ''}:${item.id ?? item.name}`

export function PackageManagerPanel({ selected, snapshot, search, say, runTask, detail, reloadCount, onRefresh }) {
  const pm = selected.pm
  const meta = snapshot?.packageManagers.find(entry => entry.id === pm)
  const hasMaintenance = pm === 'brew' || pm === 'scoop'
  const [items, setItems] = useState(null)
  const [listError, setListError] = useState('')
  const [updateError, setUpdateError] = useState('')
  const [removing, setRemoving] = useState(null) // 目标行
  const [zap, setZap] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState(null)
  const [cleanOpen, setCleanOpen] = useState(false)
  const [cleanActions, setCleanActions] = useState(null)
  const [confirmAll, setConfirmAll] = useState(false)

  useEffect(() => {
    let alive = true
    setListError('')
    setUpdateError('')
    setItems(null)
    // 先显示本地清单。Homebrew 检查可用更新可能耗时，刷新或切换目标后丢弃过期结果。
    async function loadPackages() {
      const deferOutdated = pm === 'brew'
      try {
        const result = await backend.pmList(pm, deferOutdated)
        if (!alive) return
        if (!Array.isArray(result?.items)) throw new Error('未收到包清单')
        if (result.warning) setListError(result.warning)
        setItems(result.items)
        if (!deferOutdated || !result.items.length) return
      } catch (error) {
        if (alive) setListError(error.message || '请检查包管理器是否可用')
        return
      }
      try {
        const updates = await backend.pmOutdated(pm)
        if (!alive) return
        const keys = new Set(updates.items.map(packageKey))
        setItems(current => current?.map(item => ({ ...item, outdated: keys.has(packageKey(item)) })))
      } catch (error) {
        if (alive) setUpdateError(error.message || '请稍后刷新')
      }
    }
    void loadPackages()
    return () => { alive = false }
  }, [pm, snapshot, reloadCount])

  const doSearch = useCallback(async () => {
    const q = query.trim()
    if (!q) return
    setResults(null)
    try { setResults((await backend.pmSearch(pm, q)).items ?? []) }
    catch (error) { setResults([]); say(`搜索失败：${error.message}`, 'error') }
  }, [pm, query, say])

  const install = useCallback(async (item) => {
    say(`正在安装 ${item.name}…`, 'busy')
    try {
      const spec = { kind: 'pm.install', pm, name: item.id ?? item.name, opts: { cask: item.type === 'cask' }, __label: `安装 ${item.name}` }
      const result = await runTask(spec).catch(() => backend.pmInstall(pm, item.id ?? item.name, { cask: item.type === 'cask' }))
      if (result?.taskId) return
      if (result?.ok !== false) { say(`已安装 ${item.name}`); onRefresh() }
      else say(result?.note ?? '安装失败', 'error')
    } catch (error) { say(error.message, 'error') }
  }, [pm, runTask, say, onRefresh])

  const uninstall = useCallback(async () => {
    const target = removing
    setRemoving(null)
    if (!target) return
    say(`正在卸载 ${target.name}…`, 'busy')
    try {
      const opts = { cask: target.type === 'cask', zap, purge: zap }
      const spec = { kind: 'pm.uninstall', pm, name: target.id ?? target.name, opts, __label: `卸载 ${target.name}` }
      const result = await runTask(spec).catch(() => backend.pmUninstall(pm, target.id ?? target.name, opts))
      if (result?.taskId) return
      if (result?.ok !== false) { say(result?.note ?? `已卸载 ${target.name}`); onRefresh() }
      else say(result?.note ?? '卸载失败', 'error')
    } catch (error) { say(error.message, 'error') }
    finally { setZap(false) }
  }, [pm, removing, runTask, say, zap, onRefresh])

  const upgradeAll = useCallback(async () => {
    setConfirmAll(false)
    try {
      const spec = { kind: 'pm.upgrade', pm, __label: '升级全部' }
      const result = await runTask(spec).catch(() => backend.pmUpgrade(pm, 'all'))
      if (result?.taskId) return
      if (result?.ok !== false) onRefresh()
      say(result?.ok !== false ? (result?.note ?? '升级完成') : (result?.note ?? '升级失败'), result?.ok !== false ? '' : 'error')
    } catch (error) { say(error.message, 'error') }
  }, [pm, runTask, say, onRefresh])

  async function updateSource() {
    try {
      const result = await runTask({ kind: 'pm.updateSource', pm, __label: '更新源' }).catch(() => backend.pmUpdateSource(pm))
      if (result?.taskId) return
      if (result?.ok === false) say(result.note ?? '更新源失败', 'error')
      else { say(result?.note ?? '源已更新'); onRefresh() }
    } catch (error) { say(error.message, 'error') }
  }

  const openClean = useCallback(async () => {
    setCleanOpen(true)
    setCleanActions(null)
    try { setCleanActions((await backend.pmCleanActions(pm)).actions ?? []) }
    catch (error) { setCleanActions([]); say(`清理项加载失败：${error.message}`, 'error') }
  }, [pm, say])

  const runClean = useCallback(async (action) => {
    setCleanOpen(false)
    try {
      const spec = { kind: 'pm.clean', pm, actionId: action.id, __label: action.label }
      const result = await runTask(spec).catch(() => backend.pmCleanRun(pm, action.id))
      if (result?.taskId) return
      if (result?.ok !== false) onRefresh()
      say(result?.ok !== false ? (result?.note ?? '清理完成') : (result?.note ?? '清理失败'), result?.ok !== false ? '' : 'error')
    } catch (error) { say(error.message, 'error') }
  }, [pm, runTask, say, onRefresh])

  const filter = (search ?? '').trim().toLowerCase()
  const visible = (items ?? []).filter(item => item.name.toLowerCase().includes(filter))
  const outdated = (items ?? []).filter(item => item.outdated)

  return (
    <>
      <DetailHeader detail={detail} manager={meta} selected={selected}>
        <div className="pm-toolbar">
          <Button variant="primary" onClick={() => { setSearchOpen(true); setResults(null) }}>搜索安装</Button>
          {hasMaintenance && <Button onClick={() => void openClean()}>清理</Button>}
          <MoreMenu label="⋯" ariaLabel="包管理器操作" items={[
            { key: 'update-source', label: '更新源', hidden: !hasMaintenance, onSelect: () => void updateSource() },
            { key: 'reload', label: '刷新列表', onSelect: onRefresh }
          ]} />
        </div>
      </DetailHeader>
      <div className="panel pm-panel">
        {listError && items && <p className="pm-update-error muted" role="alert" title={listError}>部分包读取失败，可从包管理器菜单刷新列表。</p>}
        {listError && !items && <div className="pk-empty-state" role="alert">
          <span>已安装包读取失败</span>
          <span className="pk-empty-hint">{listError}</span>
          <Button size="sm" onClick={onRefresh}>重新读取</Button>
        </div>}
        {!listError && items === null && <div className="pk-loading-state" role="status">正在读取已安装包…</div>}
        {items && !visible.length && <div className="pk-empty-state"><span>{filter ? '没有匹配的包' : '没有已安装包'}</span></div>}
        {visible.length > 0 && <>
          {updateError && <p className="muted pm-update-error" role="status" title={updateError}>检查更新失败，可从包管理器菜单刷新列表。</p>}
          {!listError && outdated.length > 0 && (
            <div className="outdated-bar">
              <span>可升级 {outdated.length} 项</span>
              <div className="outdated-names mono">{outdated.slice(0, 6).map(item => item.name).join(' · ')}{outdated.length > 6 ? ' …' : ''}</div>
              <Button variant="primary" size="sm" onClick={() => setConfirmAll(true)}>全部升级</Button>
            </div>
          )}
          <div className="table" role="table" aria-label="已安装包">
            <div className="table-head" role="row">
              <span className="col-name">名称</span>
              <span className="col-version">版本</span>
              <span className="col-note">类型</span>
              <span className="col-action" aria-hidden="true" />
            </div>
            {visible.map((item, index) => (
              <div key={packageKey(item)} className="table-row" role="row" style={{ '--i': Math.min(index, 16) }}>
                <span className="col-name mono" title={item.id ?? item.name}>{item.name}</span>
                <span className="col-version" title={item.note}>{item.version ?? '—'}</span>
                <span className="col-note">
                  {item.type && <span className="badge type-badge">{item.type}</span>}
                  {item.outdated && <span className="badge outdated-badge">可升级</span>}
                </span>
                <span className="col-action row-actions">
                  <Button size="sm" variant="danger" onClick={() => setRemoving(item)}>卸载</Button>
                </span>
              </div>
            ))}
          </div>
        </>}
      </div>

      <Dialog open={Boolean(removing)} onOpenChange={open => { if (!open) { setRemoving(null); setZap(false) } }}>
        <DialogContent className="dev-dialog">
          <DialogTitle>卸载 {removing?.name}</DialogTitle>
          <DialogDescription>
            将从 {meta?.label ?? pm} 卸载 <span className="mono">{removing?.name}</span>{removing?.version ? `（${removing.version}）` : ''}。
            {pm === 'scoop' && '勾选 purge 将同时清除该应用的持久化配置。'}
            {pm === 'brew' && removing?.type === 'cask' && '勾选 zap 将连同应用偏好设置一并删除。'}
          </DialogDescription>
          {pm === 'scoop' ? (
            <label className="move-data"><Checkbox checked={zap} onCheckedChange={checked => setZap(checked === true)} /><span>--purge 同时清除配置数据</span></label>
          ) : pm === 'brew' && removing?.type === 'cask' ? (
            <label className="move-data"><Checkbox checked={zap} onCheckedChange={checked => setZap(checked === true)} /><span>--zap 连偏好设置一起删除</span></label>
          ) : null}
          <div className="dialog-actions">
            <Button onClick={() => { setRemoving(null); setZap(false) }}>取消</Button>
            <Button variant="danger" onClick={() => void uninstall()}>卸载</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
        <DialogContent className="dev-dialog wide">
          <DialogTitle>搜索并安装</DialogTitle>
          <DialogDescription>输入包名搜索 {meta?.label ?? pm}，结果行内直接安装。</DialogDescription>
          <div className="search-install">
            <Input type="search" value={query} placeholder={pm === 'brew' ? '如 ripgrep' : '包名或 ID'}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void doSearch() } }} />
            <Button variant="primary" onClick={() => void doSearch()}>搜索</Button>
          </div>
          <div className="search-results">
            {results === null ? null : results.length === 0 ? <div className="pk-empty-state is-compact"><span>没有匹配结果</span></div> : results.map(item => (
              <div key={`${item.type ?? ''}${item.name}`} className="search-row">
                <span className="mono">{item.name}</span>
                {item.type && <span className="badge type-badge">{item.type}</span>}
                <span className="muted search-id">{item.id ?? ''}</span>
                <span className="row-actions"><Button size="sm" onClick={() => void install(item)}>安装</Button></span>
              </div>
            ))}
          </div>
          <div className="dialog-actions">
            <Button onClick={() => setSearchOpen(false)}>关闭</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={cleanOpen} onOpenChange={setCleanOpen}>
        <DialogContent className="dev-dialog">
          <DialogTitle>清理 {meta?.label ?? pm}</DialogTitle>
          <DialogDescription>选择要执行的清理项：</DialogDescription>
          {cleanActions === null ? <div className="pk-loading-state is-compact" role="status">正在加载清理项…</div> : cleanActions.length === 0 ? <div className="pk-empty-state is-compact"><span>没有可清理项</span></div> : (
            <div className="clean-list compact">
              {cleanActions.map(action => (
                <div key={action.id} className="clean-card">
                  <div className="clean-head"><span className="clean-label">{action.label}</span><span className={`badge risk-${action.risk}`}>{action.risk === 'cautious' ? '谨慎' : '安全'}</span></div>
                  <div className="muted clean-desc">{action.description}</div>
                  <div className="clean-actions row-actions"><Button variant="primary" size="sm" onClick={() => void runClean(action)}>执行</Button></div>
                </div>
              ))}
            </div>
          )}
          <div className="dialog-actions"><Button onClick={() => setCleanOpen(false)}>关闭</Button></div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmAll} onOpenChange={setConfirmAll}>
        <DialogContent className="dev-dialog">
          <DialogTitle>升级全部</DialogTitle>
          <DialogDescription>将升级 {outdated.length} 个包，可能需要较长时间且占用网络；过程中可取消。</DialogDescription>
          <div className="dialog-actions">
            <Button onClick={() => setConfirmAll(false)}>取消</Button>
            <Button variant="primary" onClick={() => void upgradeAll()}>开始升级</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
