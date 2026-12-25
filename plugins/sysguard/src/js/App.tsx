/**
 * 任务管理器主界面：顶栏（页签 + 搜索 + 视图切换）、主体（各页签）、底部状态栏。
 * 整机指标供状态栏和历史页使用，切到其他页时停掉进程列表扫描。
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { backendMethods, call } from './backend'
import { formatBytes, formatClock, formatUptime } from './format'
import { useSamples } from './useSamples'
import { useThemeMode } from './useThemeMode'
import { Vitals, type Device } from './Vitals'
import { ChartMotion } from './LiveChart'
import { MotionControls } from './MotionControls'
import { currentDisplay, inactive, motionReduced, subscribeDisplay } from './display'
import { ProcessTable } from './ProcessTable'
import { Specs } from './Specs'
import { PerformancePage } from './pages/PerformancePage'
import { ServicesPage } from './pages/ServicesPage'
import { StartupPage } from './pages/StartupPage'
import { ConnectionsPage } from './pages/ConnectionsPage'
import { HistoryPage } from './pages/HistoryPage'
import { FileLocksPage } from './pages/FileLocksPage'
import { SettingsPage } from './pages/SettingsPage'
import { AboutPage } from './pages/AboutPage'
import { CpuIcon, FolderIcon, GridIcon, HistoryIcon, InfoIcon, ListIcon, NetworkIcon, PauseIcon, PlayIcon, PowerIcon, PulseIcon, RefreshIcon, SearchIcon, SettingsIcon, TreeIcon } from './icons'
import type { SortDir, SortKey } from './processGroups'
import type { HardwareInfo } from '../shared/contracts'

const TABS = [
  { key: 'processes', icon: ListIcon, label: '进程' },
  { key: 'performance', icon: PulseIcon, label: '性能' },
  { key: 'services', icon: CpuIcon, label: '服务' },
  { key: 'startup', icon: PowerIcon, label: '启动' },
  { key: 'connections', icon: NetworkIcon, label: '连接' },
  { key: 'history', icon: HistoryIcon, label: '历史' },
  { key: 'files', icon: FolderIcon, label: '文件占用' },
  { key: 'settings', icon: SettingsIcon, label: '设置' },
  { key: 'about', icon: InfoIcon, label: '关于' },
] as const

type TabKey = (typeof TABS)[number]['key']

export function App({ initialTab = 'processes', performanceRequest = 0 }: { initialTab?: TabKey; performanceRequest?: number } = {}) {
  const [tab, setTab] = useState<TabKey>(initialTab)
  const [search, setSearch] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('cpu')
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  const [aggregate, setAggregate] = useState(true)
  const [hideSystem, setHideSystem] = useState(false)
  const [paused, setPaused] = useState(false)
  const [selected, setSelected] = useState<number | null>(null)
  const [hardware, setHardware] = useState<HardwareInfo | null>(null)
  const [platform, setPlatform] = useState<{ platform: string; elevated: boolean; canDisconnect: boolean } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [device, setDevice] = useState<Device>('cpu')
  const display = useSyncExternalStore(subscribeDisplay, currentDisplay)
  const reduced = useSyncExternalStore(subscribeDisplay, motionReduced)
  const hidden = useSyncExternalStore(subscribeDisplay, inactive)
  const dark = useThemeMode()
  const live = tab === 'processes' || tab === 'performance'
  const searchable = ['processes', 'services', 'startup', 'connections'].includes(tab)
  const samples = useSamples({ wantProcesses: tab === 'processes' && !paused, hidden, paused, intervalMs: display.intervalMs })
  const openDevice = useCallback((next: Device) => {
    setDevice(next)
    setTab('performance')
  }, [])
  useEffect(() => {
    if (performanceRequest) setTab('performance')
  }, [performanceRequest])

  // 硬件信息只读一次
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const [hello, hw] = await Promise.all([call<typeof platform>(backendMethods.hello), call<HardwareInfo>(backendMethods.hardware)])
        if (!alive) return
        setPlatform(hello)
        setHardware(hw)
      } catch (error) {
        if (alive) setNotice(error instanceof Error ? error.message : String(error))
      }
    })()
    return () => { alive = false }
  }, [])

  const togglePause = () => setPaused(value => !value)

  const onSort = useCallback((key: SortKey) => {
    setSortKey(prev => {
      if (prev === key) {
        setSortDir(dir => (dir === 'desc' ? 'asc' : 'desc'))
        return prev
      }
      setSortDir('desc')
      return key
    })
  }, [])

  /** 结束进程。取消授权或失败时返回 false，调用方据此决定要不要刷新列表。 */
  const killProcess = useCallback(async (process: { pid: number; name: string }): Promise<boolean> => {
    const result = await call<{ ok: boolean; message?: string; cancelled?: boolean }>(backendMethods.processKill, [process.pid, 'TERM'])
    if (!result.ok) {
      if (!result.cancelled) setNotice(result.message ?? '结束进程失败')
      return false
    }
    setNotice(`已结束 ${process.name}`)
    setSelected(null)
    return true
  }, [])

  const onContextMenu = useCallback((event: React.MouseEvent, process: { pid: number; name: string }) => {
    event.preventDefault()
    // 右键直接用系统自绘菜单
    const menu = (window as unknown as { PluginKit?: { openMenu?: (source: unknown, items: unknown[], onPick: (key: string) => void) => void } }).PluginKit?.openMenu
    if (!menu) return
    menu(event, [['kill', '结束进程', { danger: true }]], key => { if (key === 'kill') void killProcess(process) })
  }, [killProcess])

  const status = useMemo(() => buildStatus(samples.fast), [samples.fast])
  const motion = display.animate && !reduced && !hidden && !paused

  return (
    <div className="tm" data-motion={motion ? 'on' : 'off'}
      style={{
        '--tm-easing': display.fps ? 'steps(' + Math.max(2, Math.round(display.fps * .2)) + ', end)' : 'ease-out',
        '--tm-wave-easing': display.fps ? 'steps(' + Math.round(display.fps * 3.4) + ', end)' : 'linear',
      } as React.CSSProperties}>
      <header className="tm-top">
        <nav className="tm-tabs" role="tablist" aria-label="视图">
          {TABS.map(item => (
            <button
              key={item.key}
              type="button"
              role="tab"
              className={`tm-tab${tab === item.key ? ' active' : ''}`}
              aria-selected={tab === item.key}
              onClick={() => setTab(item.key)}
            >
              <item.icon size={16} />{item.label}
            </button>
          ))}
        </nav>
        {searchable && <label className="tm-search">
          <span className="tm-search-icon"><SearchIcon size={15} /></span>
          <input
            type="search"
            value={search}
            placeholder={tab === 'processes' ? '搜索名称、PID、路径' : '搜索当前页'}
            onChange={event => setSearch(event.target.value)}
          />
        </label>}
        {tab === 'performance' && <MotionControls />}
        {live && <div className="tm-tools">
          {tab === 'processes' ? (
            <>
              <button
                type="button"
                className={`tm-icon-btn${hideSystem ? ' active' : ''}`}
                title={hideSystem ? '显示系统进程' : '隐藏系统进程'}
                aria-pressed={hideSystem}
                onClick={() => setHideSystem(value => !value)}
              >
                <GridIcon size={16} />
              </button>
              <button type="button" className={`tm-icon-btn${aggregate ? ' active' : ''}`} title={aggregate ? '按应用聚合' : '按进程列表'} onClick={() => setAggregate(value => !value)}>
                {aggregate ? <ListIcon size={16} /> : <TreeIcon size={16} />}
              </button>
            </>
          ) : null}
          <button type="button" className={`tm-icon-btn${paused ? ' active' : ''}`} title={paused ? '继续刷新' : '暂停刷新'} onClick={togglePause}>
            {paused ? <PlayIcon size={16} /> : <PauseIcon size={16} />}
          </button>
          <button type="button" className="tm-icon-btn" disabled={paused} title="刷新" onClick={() => void call(backendMethods.sampleOnce).catch(() => undefined)}>
            <RefreshIcon size={16} />
          </button>
        </div>}
      </header>

      <ChartMotion.Provider value={motion ? display : null}>
        <main className="tm-body" data-tab={tab}>
          {(samples.error || notice) && <p className="tm-notice" role="status">{samples.error || notice}</p>}
          {live && <Vitals fast={samples.fast} curve={samples.curve} dark={dark} onSelect={openDevice}
            active={tab === 'performance' ? device : undefined} />}
          {tab === 'processes' ? (
            <div className="tm-process-layout">
              <div className="tm-process-main">
                <ProcessTable
                  dark={dark}
                  processes={samples.processes}
                  aggregate={aggregate}
                  search={search}
                  hideSystem={hideSystem}
                  sortKey={sortKey}
                  sortDir={sortDir}
                  onSort={onSort}
                  onKill={killProcess}
                  onContextMenu={onContextMenu}
                  selected={selected}
                  onSelect={setSelected}
                />
              </div>
              <div className="tm-specs-slot">
                <Specs hardware={hardware} />
              </div>
            </div>
          ) : null}
          {tab === 'performance' ? <PerformancePage device={device} fast={samples.fast} curve={samples.curve} hardware={hardware} /> : null}
          {tab === 'services' ? <ServicesPage search={search} /> : null}
          {tab === 'startup' ? <StartupPage search={search} /> : null}
          {tab === 'connections' ? <ConnectionsPage search={search} platform={platform} onKill={killProcess} /> : null}
          {tab === 'history' ? <HistoryPage /> : null}
          {tab === 'files' ? <FileLocksPage /> : null}
          {tab === 'settings' ? <SettingsPage /> : null}
          {tab === 'about' ? <AboutPage platform={platform} hardware={hardware} /> : null}
        </main>
      </ChartMotion.Provider>

      <footer className="tm-status">
        <span className="tm-status-item tm-sample-time">
          <PulseIcon size={15} />
          {paused ? '已暂停' : samples.error ? '刷新失败' : samples.fast ? '更新于' : '正在采样…'}
          {samples.fast && <time className="tm-status-value" dateTime={new Date(samples.fast.at).toISOString()}>{formatClock(samples.fast.at)}</time>}
        </span>
        {status.threads != null ? <span className="tm-status-item">线程 <span className="tm-status-value">{status.threads.toLocaleString('zh-CN')}</span></span> : null}
        {status.handles != null ? <span className="tm-status-item">句柄 <span className="tm-status-value">{status.handles.toLocaleString('zh-CN')}</span></span> : null}
        {status.cached != null ? <span className="tm-status-item">缓存 <span className="tm-status-value">{formatBytes(status.cached)}</span></span> : null}
        <span className="tm-status-item">已运行 <span className="tm-status-value">{formatUptime(status.uptime)}</span></span>
        <span className="tm-status-spacer" />
        {live && !paused && <span className="tm-status-item">{!display.animate || reduced ? '动画已关闭' : display.fps ? '动画上限 ' + display.fps + ' 帧/秒' : '动画跟随屏幕'}</span>}
        <span className={`tm-badge${platform?.elevated ? ' accent' : ''}`}>{platform?.elevated ? '管理员' : '标准权限'}</span>
      </footer>
    </div>
  )
}

function buildStatus(fast: ReturnType<typeof useSamples>['fast']) {
  return {
    threads: fast?.counts.threadCount ?? null,
    handles: fast?.counts.handleCount ?? null,
    cached: fast?.memory.cachedBytes ?? null,
    uptime: fast?.counts.uptimeSec ?? null,
  }
}

