/**
 * 任务管理器主界面：左侧设备曲线与功能导航，主区按当前视图提供搜索和刷新控制。
 * 整机指标供状态栏和历史页使用，切到其他页时停掉进程列表扫描。
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { backendMethods, call } from './backend'
import { formatBytes, formatClock, formatUptime } from './format'
import { useSamples } from './useSamples'
import { useThemeMode } from './useThemeMode'
import { Vitals, type Device } from './Vitals'
import { ChartMotion } from './LiveChart'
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
import { CpuIcon, FolderIcon, GridIcon, HistoryIcon, InfoIcon, ListIcon, NetworkIcon, PowerIcon, PulseIcon, SearchIcon, SettingsIcon, TreeIcon } from './icons'
import type { SortDir, SortKey } from './processGroups'
import type { HardwareInfo } from '../shared/contracts'

const MONITOR = [
  { key: 'processes', icon: ListIcon, label: '进程' },
  { key: 'performance', icon: PulseIcon, label: '性能' },
] as const

const MANAGEMENT = [
  { key: 'services', icon: CpuIcon, label: '服务' },
  { key: 'startup', icon: PowerIcon, label: '启动' },
  { key: 'connections', icon: NetworkIcon, label: '连接' },
  { key: 'files', icon: FolderIcon, label: '文件占用' },
  { key: 'history', icon: HistoryIcon, label: '历史' },
] as const

const PREFERENCES = [
  { key: 'settings', icon: SettingsIcon, label: '设置' },
  { key: 'about', icon: InfoIcon, label: '关于' },
] as const

type Page = (typeof MONITOR | typeof MANAGEMENT | typeof PREFERENCES)[number]
type TabKey = Page['key']

// 左栏放得下设备读数和曲线时复用同一组图表，窄窗改在实时视图上方显示。
const dashboardQuery = window.matchMedia('(min-width: 920px) and (min-height: 650px)')
function watchDashboard(update: () => void) {
  dashboardQuery.addEventListener('change', update)
  return () => dashboardQuery.removeEventListener('change', update)
}

export function App({ initialTab = 'processes', performanceRequest = 0 }: { initialTab?: TabKey; performanceRequest?: number } = {}) {
  const [tab, setTab] = useState<TabKey>(initialTab)
  const dashboard = useSyncExternalStore(watchDashboard, () => dashboardQuery.matches)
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
        if (alive) setNotice(pluginErrorMessage(error, '无法读取设备信息，请重新打开插件。'))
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
      if (!result.cancelled) setNotice(pluginErrorMessage(result.message, '结束进程失败，请检查操作权限。'))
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
  // 进程列表与设备读数分开到达。首帧之前只在正文提示一次，空列表也算已收到数据。
  const awaitingSample = tab === 'processes' ? !samples.processesAt : tab === 'performance' && !samples.fast
  const vitals = samples.fast && <Vitals fast={samples.fast} curve={samples.curve} dark={dark} onSelect={openDevice}
    active={tab === 'performance' ? device : undefined} />
  const pageButton = (item: Page) => (
    <button key={item.key} type="button" className={tab === item.key ? 'tm-tab active' : 'tm-tab'}
      title={item.label} aria-label={item.label} aria-current={tab === item.key ? 'page' : undefined}
      onClick={() => setTab(item.key)}>
      <item.icon size={17} /><span>{item.label}</span>
    </button>
  )

  return (
    <div className="tm" data-dashboard={dashboard} data-motion={motion ? 'on' : 'off'}
      style={{
        '--tm-easing': display.fps ? 'steps(' + Math.max(2, Math.round(display.fps * .2)) + ', end)' : 'ease-out',
        '--tm-wave-easing': display.fps ? 'steps(' + Math.round(display.fps * 3.4) + ', end)' : 'linear',
      } as React.CSSProperties}>
      <nav className="tm-tabs" aria-label="系统监控">
        <div className="tm-nav-group" role="group" aria-label="实时监控">{MONITOR.map(pageButton)}</div>
        {dashboard && <ChartMotion.Provider value={motion ? display : null}>{vitals}</ChartMotion.Provider>}
        <div className="tm-nav-group" role="group" aria-label="系统管理">{MANAGEMENT.map(pageButton)}</div>
        <div className="tm-nav-group tm-preferences">{PREFERENCES.map(pageButton)}</div>
      </nav>
      <header className="tm-top">
        {searchable && <label className="tm-search">
          <span className="tm-search-icon"><SearchIcon size={15} /></span>
          <input
            type="search"
            value={search}
            placeholder={tab === 'processes' ? '搜索名称、PID、路径' : '搜索当前页'}
            onChange={event => setSearch(event.target.value)}
          />
        </label>}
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
          <button type="button" className="tm-icon-btn tm-sample-action" onClick={togglePause}>
            {paused ? '恢复采样' : '暂停采样'}
          </button>
          <button type="button" className="tm-icon-btn tm-sample-action" disabled={paused} onClick={() => void call(backendMethods.sampleOnce).catch(error => setNotice(pluginErrorMessage(error, '刷新失败，请稍后重试。')))}>
            刷新
          </button>
        </div>}
      </header>

      <ChartMotion.Provider value={motion ? display : null}>
        <main className="tm-body" data-tab={tab}>
          {(samples.error || notice) && <p className="tm-notice" role="status">{samples.error || notice}</p>}
          {live && !dashboard && !awaitingSample && vitals}
          {awaitingSample && !samples.error && (paused ? (
            <div className="pk-empty-state" role="status">已暂停采样</div>
          ) : (
            <div className="pk-loading-state" role="status">{tab === 'processes' ? '正在读取进程…' : '正在采样…'}</div>
          ))}
          {tab === 'processes' && !awaitingSample ? (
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
          {tab === 'performance' && !awaitingSample ? <PerformancePage device={device} fast={samples.fast} curve={samples.curve} hardware={hardware} /> : null}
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
        {(paused || samples.error || samples.fast) && <span className="tm-status-item tm-sample-time">
          <PulseIcon size={15} />
          {paused ? '已暂停采样' : samples.error ? '刷新失败' : '更新于'}
          {samples.fast && <time className="tm-status-value" dateTime={new Date(samples.fast.at).toISOString()}>{formatClock(samples.fast.at)}</time>}
        </span>}
        {status.threads != null ? <span className="tm-status-item">线程 <span className="tm-status-value">{status.threads.toLocaleString('zh-CN')}</span></span> : null}
        {status.handles != null ? <span className="tm-status-item">句柄 <span className="tm-status-value">{status.handles.toLocaleString('zh-CN')}</span></span> : null}
        {status.cached != null ? <span className="tm-status-item">缓存 <span className="tm-status-value">{formatBytes(status.cached)}</span></span> : null}
        {status.uptime != null && <span className="tm-status-item">已运行 <span className="tm-status-value">{formatUptime(status.uptime)}</span></span>}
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

