/**
 * dev-env 主界面：本机环境总览和独立的详情页，
 * 包管理器实例进入专属布局（已安装/升级/搜索安装），底部任务条监听 backend.event。
 */
import * as React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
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
import { Glyph } from './icons.jsx'

const { Button, Input, MoreMenu, Segmented, Select, Dialog, DialogContent, DialogTitle, DialogDescription, SettingsGear } = UI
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

function newId() { return Math.random().toString(36).slice(2, 10) }

export function App() {
  const kitRef = useRef(null)
  const [customEnvs, setCustomEnvs] = useState([])
  const [snapshot, setSnapshot] = useState(null)
  const [selected, setSelected] = useState(null) // { kind: 'family'|'pm', family?, pm?, id? }
  const [detail, setDetail] = useState(null)
  const [tab, setTab] = useState('deps')
  const [search, setSearch] = useState('')
  const [packageSearch, setPackageSearch] = useState('')
  const [status, setStatus] = useState({ text: '正在探测开发环境…', kind: '' })
  const [tasks, setTasks] = useState([]) // [{ taskId, label, lastLine, lines, running, ok, note }]
  const [addOpen, setAddOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const display = usePreferences('display.v1', DISPLAY_DEFAULTS, normalizeDisplay)
  const [addForm, setAddForm] = useState(EMPTY_ADD_FORM)
  const seqRef = useRef(0)

  const say = (text, kind = '') => setStatus({ text, kind })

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
      say(`探测完成：${installedCount} 个环境家族 · ${pmCount} 个包管理器`)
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
    setAddOpen(open)
    if (!open) setAddForm(EMPTY_ADD_FORM)
  }, [])

  const addCustom = useCallback(async () => {
    const family = addForm.family
    const label = addForm.label.trim() || (FAMILY_OPTIONS.find(option => option.value === family)?.label ?? family)
    const rootPath = addForm.rootPath.trim()
    if (!absoluteDirectory(rootPath, snapshot?.platform)) { say('请输入包含盘符或根目录的完整路径', 'error'); return }
    const entry = { id: newId(), family, label, rootPath }
    const paths = [...customEnvs, entry]
    if (!await saveCustom(paths)) return
    changeAddOpen(false)
    say(`已添加自定义环境 ${label}`)
    void refresh(true, paths)
  }, [addForm, changeAddOpen, customEnvs, refresh, saveCustom, snapshot?.platform])

  const removeCustom = useCallback(async (id) => {
    const paths = customEnvs.filter(entry => entry.id !== id)
    if (await saveCustom(paths)) void refresh(true, paths)
  }, [customEnvs, refresh, saveCustom])

  /* —— 任务事件订阅 —— */
  const taskHandlersRef = useRef(null)
  useEffect(() => {
    const handleTask = (message) => {
      if (message?.event !== 'task') return
      const data = message.data ?? {}
      if (data.type === 'task.output') {
        setTasks(prev => prev.map(task => task.taskId === data.taskId
          ? { ...task, lastLine: data.chunk, lines: [...task.lines.slice(-120), data.chunk] }
          : task))
      } else if (data.type === 'task.end') {
        setTasks(prev => prev.map(task => task.taskId === data.taskId
          ? { ...task, running: false, ok: data.ok !== false, note: data.note }
          : task))
        say(data.ok !== false ? (data.note ?? '任务完成') : (data.note ?? '任务失败'), data.ok !== false ? '' : 'error')
        void refresh(true)
      }
    }
    const pushTask = (spec, taskId) => {
      setTasks(prev => [...prev.slice(-4), { taskId, label: spec.__label ?? taskId, lastLine: '', lines: [], running: true, ok: null, note: null }])
    }
    taskHandlersRef.current = { pushTask }
    return onBackendEvent(handleTask)
  }, [refresh])

  const runTask = useCallback(async (spec) => {
    const label = spec.__label ?? spec.kind
    try {
      const result = await backend.taskRun(spec, null)
      if (result?.taskId) taskHandlersRef.current?.pushTask({ ...spec, __label: label }, result.taskId)
      say(`${label} 已开始`, 'busy')
      return result
    } catch (error) {
      say(`${label} 启动失败：${error.message}`, 'error')
      throw error
    }
  }, [])

  const cancelTask = useCallback(async (taskId) => {
    try { await backend.taskCancel(taskId); say(`已请求取消 ${taskId}`) } catch (error) { say(error.message, 'error') }
  }, [])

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
    setDetail(null)
    void loadDetail(selected)
    return () => { detailRevision.current++ }
  }, [selected, loadDetail])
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

  return (
    <main className="app">
      <header>
        <div className="head-title">
          {selected && <Button className="env-back" onClick={() => { setSelected(null); setPackageSearch('') }}>返回总览</Button>}
          <span className="dev-brand-glyph" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 7 4 12l4 5M16 7l4 5-4 5" />
              <path d="M13.5 5.5 10.5 18.5" />
            </svg>
          </span>
          <span className="dev-brand-name">开发环境</span>
          <span className="dev-brand-sep" aria-hidden="true" />
          <span className="muted">{snapshot ? `${platformLabel(snapshot.platform)} · ${snapshot.families.filter(f => f.installed).length} 个家族` : '探测中…'}</span>
        </div>
        <div className="head-actions">
          <div className="dev-searchbox">
            <span className="dev-searchbox-icon" aria-hidden="true"><Glyph name="search" size={15} /></span>
            <Input id="search" type="search" placeholder={selected ? '搜索包名' : '搜索环境、版本或路径'} aria-label="搜索" value={selected ? packageSearch : search}
              onChange={(event) => selected ? setPackageSearch(event.target.value) : setSearch(event.target.value)} />
          </div>
          <SettingsGear className="pk-set-inline" onClick={() => setSettingsOpen(true)} />
          <MoreMenu label="⋯" ariaLabel="更多操作" items={[
            { key: 'reprobe', label: '重新探测全部', onSelect: () => void refresh() },
            { key: 'reload', label: '刷新详情', hidden: !selected, onSelect: () => { if (selected) void loadDetail(selected) } }
          ]} />
        </div>
      </header>

      <div className="workspace">
        {!selected || !snapshot ? <EnvList
          snapshot={snapshot} onSelect={setSelected} search={search} loadError={status.kind === 'error' ? status.text : ''}
          showUnavailable={display.value.showUnavailable}
          customEnvs={customEnvs} onRemoveCustom={removeCustom} onAddCustom={() => changeAddOpen(true)}
        /> : <section className="detail" aria-label="环境详情">
          {selected.kind === 'pm' ? (
            <PackageManagerPanel selected={selected} snapshot={snapshot} search={packageSearch} say={say} runTask={runTask} detail={detail} />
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

      <footer className="status" role="status" data-kind={status.kind}>{status.text}</footer>

      <SettingsFrame open={settingsOpen} onClose={() => setSettingsOpen(false)} title="开发环境设置" status={display.status}>
        <SettingsGroup title="环境列表">
          <SettingsSwitch label="显示未安装的环境"
            checked={display.value.showUnavailable} disabled={!display.ready}
            onChange={value => void display.setPreference('showUnavailable', value)} />
        </SettingsGroup>
      </SettingsFrame>

      <Dialog open={addOpen} onOpenChange={changeAddOpen}>
        <DialogContent className="dev-dialog">
          <DialogTitle>添加自定义环境路径</DialogTitle>
          <DialogDescription>把不在常规位置的开发环境登记进来（只读展示，不修改系统）。</DialogDescription>
          <div className="form">
            <label>家族</label>
            <Select value={addForm.family} onChange={(family) => setAddForm(prev => ({ ...prev, family }))} options={FAMILY_OPTIONS} ariaLabel="家族" />
            <label>名称</label>
            <Input value={addForm.label} placeholder="如 JDK 21（Custom）" onChange={(event) => setAddForm(prev => ({ ...prev, label: event.target.value }))} />
            <label>路径</label>
            <Input className="pk-mono" value={addForm.rootPath} placeholder={snapshot?.platform === 'win32' ? 'C:/Java/jdk-21' : '/opt/jdk-21'} onChange={(event) => setAddForm(prev => ({ ...prev, rootPath: event.target.value }))} />
          </div>
          <div className="dialog-actions">
            <Button variant="ghost" onClick={() => changeAddOpen(false)}>取消</Button>
            <Button variant="primary" onClick={() => void addCustom()}>保存</Button>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  )
}
