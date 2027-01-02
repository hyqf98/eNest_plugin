/**
 * dev-env 主界面：本机环境总览和独立的详情页，
 * 包管理器实例进入专属布局（已安装/升级/搜索安装），底部任务条监听 backend.event。
 */
import * as React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import '@enest/plugin-kit/tool-settings.css'
import * as UI from '../ui/index.jsx'
import { backend, onBackendEvent } from '../js/backend.js'
import { absoluteDirectory, platformLabel } from '../js/format.js'
import { EnvList } from './EnvList.jsx'
import { DetailHeader } from './DetailHeader.jsx'
import { DepsPanel } from './DepsPanel.jsx'
import { CleanPanel } from './CleanPanel.jsx'
import { ConfigPanel } from './ConfigPanel.jsx'
import { MigrateDialog } from './MigrateDialog.jsx'
import { PackageManagerPanel } from './PackageManagerPanel.jsx'
import { TaskBar } from './TaskBar.jsx'
import { FamilyIcon, Glyph } from './icons.jsx'

const { Button, Input, MoreMenu, Segmented, Select, Dialog, DialogContent, DialogTitle, DialogDescription } = UI
const { SettingsFrame, SettingsGroup, SettingsSwitch, usePreferences } = createToolSettings(React, UI)
const DISPLAY_DEFAULTS = { showUnavailable: true }
const normalizeDisplay = prefs => ({ showUnavailable: prefs.showUnavailable !== false })

const api = () => window.enest || window.zapi
const CUSTOM_KEY = 'customEnvs'
const EMPTY_ADD_FORM = { family: 'node', label: '', rootPath: '' }
const FAMILY_OPTIONS = [
  { value: 'node', label: 'Node.js' }, { value: 'python', label: 'Python' }, { value: 'uv', label: 'uv' },
  { value: 'conda', label: 'Conda' }, { value: 'java', label: 'Java' }, { value: 'maven', label: 'Maven' },
  { value: 'gradle', label: 'Gradle' }, { value: 'go', label: 'Go' }, { value: 'rust', label: 'Rust' }
]

const EXAMPLE_PATHS = {
  node: 'node-v22', python: 'python-3.13', uv: 'uv', conda: 'miniconda3', java: 'jdk-17',
  maven: 'apache-maven-3.9', gradle: 'gradle-8', go: 'go', rust: 'rustup'
}

// 事件可能比启动回执更早返回。先按任务标识保留输出，再补上名称和取消能力。
function updateTask(tasks, taskId, update) {
  const previous = tasks.find(task => task.taskId === taskId)
  const current = update(previous ?? { taskId, label: taskId, lines: [], running: true })
  const all = previous ? tasks.map(task => task === previous ? current : task) : [...tasks, current]
  const finished = all.filter(task => !task.running).slice(-5)
  return all.filter(task => task.running || finished.includes(task))
}

function newId() { return Math.random().toString(36).slice(2, 10) }

export function App() {
  const kitRef = useRef(null)
  const [customEnvs, setCustomEnvs] = useState([])
  const [snapshot, setSnapshot] = useState(null)
  const [selected, setSelected] = useState(null) // { kind: 'family'|'pm', family?, pm?, id? }
  const [detail, setDetail] = useState(null)
  const [reloadCount, setReloadCount] = useState(0)
  const [tab, setTab] = useState('deps')
  const [search, setSearch] = useState('')
  const [packageSearch, setPackageSearch] = useState('')
  const [status, setStatus] = useState({ text: '正在探测开发环境…', kind: '' })
  const [tasks, setTasks] = useState([]) // [{ taskId, label, lastLine, lines, running, ok, note }]
  const [addOpen, setAddOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const display = usePreferences('display.v1', DISPLAY_DEFAULTS, normalizeDisplay)
  const [addForm, setAddForm] = useState(EMPTY_ADD_FORM)
  const [addError, setAddError] = useState('')
  const [saving, setSaving] = useState(false)
  const familyName = FAMILY_OPTIONS.find(option => option.value === addForm.family)?.label
  const examplePath = (snapshot?.platform === 'win32' ? 'C:/Tools/' : '/opt/') + EXAMPLE_PATHS[addForm.family]
  const seqRef = useRef(0)

  // 面板的加载依赖状态回调。搜索输入、任务日志和错误提示都不能触发重复探测。
  const say = useCallback((text, kind = '') => {
    setStatus({ text: kind === 'error' ? pluginErrorMessage(text, '操作失败，请查看任务日志后重试。') : text, kind })
  }, [])
  const reloadDetail = useCallback(() => setReloadCount(count => count + 1), [])

  const loadCustom = useCallback(async () => {
    try {
      const list = await api()?.storage?.get?.(CUSTOM_KEY)
      if (Array.isArray(list)) return list
    } catch { /* 首次为空 */ }
    return []
  }, [])

  const saveCustom = useCallback(async (list) => {
    try {
      await api().storage.commit([{ op: 'set', key: CUSTOM_KEY, value: list }])
      setCustomEnvs(list)
      return true
    } catch { say('自定义路径保存失败，请重试。', 'error'); return false }
  }, [])

  const refresh = useCallback(async (silent = false, paths = customEnvs) => {
    const seq = ++seqRef.current
    if (!silent) say('正在探测开发环境…', 'busy')
    try {
      const snap = await backend.snapshot(paths)
      if (seq !== seqRef.current) return
      setSnapshot(snap)
      const installedCount = snap.families.filter(family => family.installed).length
      const pmCount = snap.packageManagers.filter(pm => pm.available).length
      say(`${installedCount} 个环境 · ${pmCount} 个包管理器`, 'summary')
      setSelected(prev => {
        if (!prev) return null
        const available = prev.kind === 'pm' ? snap.packageManagers.some(pm => pm.available && pm.id === prev.pm)
          : snap.families.some(family => family.family === prev.family && family.instances.some(item => item.id === prev.id))
        return available ? prev : null
      })
    } catch (error) {
      if (seq === seqRef.current) say(`探测失败：${error.message}`, 'error')
    }
  }, [customEnvs])

  /* —— 自定义环境路径 —— */
  const changeAddOpen = useCallback(open => {
    setAddError('')
    setAddOpen(open)
    if (!open) setAddForm(EMPTY_ADD_FORM)
  }, [])

  const addCustom = useCallback(async () => {
    const family = addForm.family
    const label = addForm.label.trim() || (FAMILY_OPTIONS.find(option => option.value === family)?.label ?? family)
    const rootPath = addForm.rootPath.trim()
    if (!absoluteDirectory(rootPath, snapshot?.platform)) { setAddError('请输入包含盘符或根目录的完整路径'); return }
    const entry = { id: newId(), family, label, rootPath }
    const paths = [...customEnvs, entry]
    setSaving(true)
    const saved = await saveCustom(paths)
    setSaving(false)
    if (!saved) { setAddError('路径保存失败，请重试'); return }
    changeAddOpen(false)
    say(`已添加自定义环境 ${label}`)
    void refresh(true, paths)
  }, [addForm, changeAddOpen, customEnvs, refresh, saveCustom, snapshot?.platform])

  const removeCustom = useCallback(async (id) => {
    const paths = customEnvs.filter(entry => entry.id !== id)
    if (await saveCustom(paths)) void refresh(true, paths)
  }, [customEnvs, refresh, saveCustom])

  /* —— 任务事件订阅 —— */
  const handleTask = useCallback(message => {
    if (message?.event !== 'task') return
    const data = message.data ?? {}
    if (!data.taskId) return
    if (data.type === 'task.output') {
      setTasks(prev => updateTask(prev, data.taskId, task => ({
        ...task, lastLine: data.chunk, lines: [...task.lines.slice(-119), data.chunk]
      })))
    } else if (data.type === 'task.end') {
      setTasks(prev => updateTask(prev, data.taskId, task => ({
        ...task, running: false, ok: data.ok !== false, note: data.note
      })))
      say(data.note || (data.ok === false ? '任务失败' : '任务完成'), data.ok === false ? 'error' : '')
      void refresh(true)
    }
  }, [refresh, say])
  useEffect(() => onBackendEvent(handleTask), [handleTask])

  const runTask = useCallback(async spec => {
    const label = spec.__label ?? spec.kind
    const cancellable = !['clean.run', 'pm.clean', 'migrate.run'].includes(spec.kind)
    say(label + ' 正在启动', 'busy')
    const result = await backend.taskRun(spec, handleTask)
    if (result?.taskId) {
      setTasks(prev => updateTask(prev, result.taskId, task => ({ ...task, label, cancellable })))
      say('')
    }
    return result
  }, [handleTask, say])

  const cancelTask = useCallback(async taskId => {
    const markCancelling = cancelling => setTasks(prev => prev.map(task =>
      task.taskId === taskId && task.running ? { ...task, cancelling } : task))
    markCancelling(true)
    try {
      const result = await backend.taskCancel(taskId)
      if (!result?.ok) throw new Error('任务已结束或无法中断，请查看任务输出')
    } catch (error) {
      markCancelling(false)
      say(error.message, 'error')
    }
  }, [say])

  /* —— 详情加载 —— */
  const detailRevision = useRef(0)
  const loadDetail = useCallback(async (target) => {
    const revision = ++detailRevision.current
    if (!target) return
    try {
      const next = target.kind === 'pm' ? await backend.pmDetail(target.pm) : await backend.detail(target.family, target.id, customEnvs)
      if (revision === detailRevision.current) setDetail(next)
    } catch (error) {
      if (revision !== detailRevision.current) return
      setDetail(null)
      say(`详情加载失败：${error.message}`, 'error')
    }
  }, [customEnvs])

  const selectedKey = selected ? `${selected.kind}:${selected.family ?? selected.pm ?? ''}:${selected.id ?? ''}` : ''
  useEffect(() => {
    // 同一目标刷新时保留已有路径和用量，换目标时丢弃旧结果。
    setDetail(previous => selected && previous?.instance?.id === (selected.id ?? `pm:${selected.pm}`) ? previous : null)
    void loadDetail(selected)
    return () => { detailRevision.current++ }
  }, [selected, loadDetail, snapshot, reloadCount])
  // 换目标时页签回到第一项；详情异步返回不触发这里，避免把用户已选的页签重置。
  const firstTargetRef = useRef(true)
  useEffect(() => {
    if (firstTargetRef.current) { firstTargetRef.current = false; return }
    setTab('deps')
  }, [selectedKey])

  /* —— 初始化 —— */
  useEffect(() => {
    const kit = PluginKit.create({ title: '开发环境管理', defaults: {} })
    kitRef.current = kit
    let alive = true
    void Promise.all([loadCustom(), kit.ready]).then(([paths]) => {
      if (!alive) return
      setCustomEnvs(paths)
      void refresh(false, paths)
    })
    return () => { alive = false; seqRef.current++; kit.destroy?.() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const cap = useMemo(() => {
    if (!selected) return {}
    if (selected.kind === 'pm') {
      const adapterPm = snapshot?.packageManagers.find(pm => pm.id === selected.pm)
      return { deps: true, clean: true, configs: false, migrate: false, label: adapterPm?.label ?? selected.pm }
    }
    const capabilityMap = {
      node: { deps: true, clean: true, configs: true, migrate: true },
      python: { deps: true, clean: true, configs: true, migrate: false },
      uv: { deps: true, clean: true, configs: false, migrate: false },
      conda: { deps: true, clean: true, configs: true, migrate: false },
      java: { deps: false, clean: false, configs: false, migrate: false },
      maven: { deps: false, clean: true, configs: true, migrate: true },
      gradle: { deps: false, clean: true, configs: true, migrate: true },
      go: { deps: true, clean: true, configs: true, migrate: false },
      rust: { deps: true, clean: true, configs: true, migrate: false }
    }
    return capabilityMap[selected.family] ?? {}
  }, [selected, snapshot])

  const selectedFamily = selected?.kind === 'family' ? snapshot?.families.find(family => family.family === selected.family) : null
  const tabs = [{ value: 'deps', label: '依赖' }, { value: 'clean', label: '清理' }, { value: 'configs', label: '配置' }]
    .filter(item => cap[item.value])
  const activeTab = cap[tab] ? tab : tabs[0]?.value
  const showSearch = !selected || selected.kind === 'pm' || activeTab === 'deps'

  return (
    <main className="app">
      <header>
        {selected && <Button className="env-back" onClick={() => { setSelected(null); setPackageSearch('') }}>返回总览</Button>}
        {showSearch && <div className="dev-searchbox">
          <span className="dev-searchbox-icon" aria-hidden="true"><Glyph name="search" size={15} /></span>
          <Input id="search" type="search" placeholder={selected ? '搜索包名' : '搜索环境、版本或路径'} aria-label="搜索" value={selected ? packageSearch : search}
            onChange={(event) => selected ? setPackageSearch(event.target.value) : setSearch(event.target.value)} />
        </div>}
        <div className="head-actions">
          {snapshot && !selected && status.kind === 'summary' && <span className="head-summary muted">{platformLabel(snapshot.platform)} · {status.text}</span>}
          {!selected && <Button variant="primary" onClick={() => changeAddOpen(true)}>添加路径</Button>}
          <Button onClick={() => setSettingsOpen(true)}>设置</Button>
          <MoreMenu label="更多" ariaLabel="更多操作" items={[
            { key: 'reprobe', label: '重新探测全部', onSelect: () => void refresh() },
            { key: 'reload', label: '刷新详情', hidden: !selected, onSelect: reloadDetail }
          ]} />
        </div>
      </header>

      <div className="workspace">
        {!selected || !snapshot ? <EnvList
          snapshot={snapshot} onSelect={setSelected} search={search} loadError={status.kind === 'error' ? status.text : ''}
          showUnavailable={display.value.showUnavailable}
          customEnvs={customEnvs} onRemoveCustom={removeCustom}
        /> : <section className="detail" aria-label="环境详情">
          {selected.kind === 'pm' ? (
            <PackageManagerPanel selected={selected} snapshot={snapshot} search={packageSearch} say={say} runTask={runTask}
              detail={detail} reloadCount={reloadCount} onRefresh={reloadDetail} />
          ) : (
            <>
              <DetailHeader detail={detail} family={selectedFamily} selected={selected} />
              {activeTab && <div className="tabs-row">
                <Segmented value={activeTab} onChange={setTab} ariaLabel="详情页签" options={tabs} />
                {cap.migrate && <MigrateDialog key={selectedKey} platform={snapshot.platform} selected={selected} say={say} runTask={runTask} />}
              </div>}
              {activeTab && <div className="panel">
                {activeTab === 'deps' && <DepsPanel selected={selected} cap={cap} search={packageSearch} say={say} />}
                {activeTab === 'clean' && <CleanPanel selected={selected} say={say} runTask={runTask} />}
                {activeTab === 'configs' && <ConfigPanel selected={selected} say={say} />}
              </div>}
            </>
          )}
        </section>}
      </div>

      <TaskBar tasks={tasks} onCancel={cancelTask} />

      <footer className="status" role="status" data-kind={status.kind} hidden={Boolean(selected) && status.kind === 'summary'}>
        {snapshot && status.kind === 'busy' && !tasks.some(task => task.running) && <span className="enest-runner" aria-hidden="true" />}
        {snapshot || status.kind === 'error' ? status.text : null}
      </footer>

      <SettingsFrame open={settingsOpen} onClose={() => setSettingsOpen(false)} title="开发环境设置" status={display.status}>
        <SettingsGroup title="环境列表">
          <SettingsSwitch label="显示未安装的环境"
            checked={display.value.showUnavailable} disabled={!display.ready}
            onChange={value => void display.setPreference('showUnavailable', value)} />
        </SettingsGroup>
      </SettingsFrame>

      <Dialog open={addOpen} onOpenChange={open => { if (!saving) changeAddOpen(open) }}>
        <DialogContent className="dev-dialog">
          <DialogTitle><FamilyIcon family={addForm.family} />添加自定义环境路径</DialogTitle>
          <DialogDescription>把不在常规位置的开发环境登记进来（只读展示，不修改系统）。</DialogDescription>
          <div className="form">
            <label>工具</label>
            <Select value={addForm.family} onChange={(family) => setAddForm(prev => ({ ...prev, family }))} options={FAMILY_OPTIONS} ariaLabel="工具" disabled={saving} />
            <label>名称</label>
            <Input aria-label="名称" disabled={saving} value={addForm.label} placeholder={familyName} onChange={(event) => setAddForm(prev => ({ ...prev, label: event.target.value }))} />
            <label>路径</label>
            <Input aria-label="路径" disabled={saving} className="pk-mono" value={addForm.rootPath} placeholder={examplePath}
              onChange={event => { setAddError(''); setAddForm(prev => ({ ...prev, rootPath: event.target.value })) }} />
            <p className="dev-path-note" role="status" data-error={!!addError}>{addError || '请填写绝对路径，包含盘符或根目录。'}</p>
          </div>
          <div className="dialog-actions">
            <Button disabled={saving} onClick={() => changeAddOpen(false)}>取消</Button>
            <Button variant="primary" disabled={saving} onClick={() => void addCustom()}>登记路径</Button>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  )
}
