/**
 * 任务管理器主界面：顶栏（页签 + 搜索 + 视图切换）、主体（各页签）、底部状态栏。
 * 采样只在进程页和性能页需要，切到其他页时停掉进程列表扫描以省资源。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { backendMethods, call, onBackendExit } from './backend'
import { formatBytes, formatUptime } from './format'
import { useSamples } from './useSamples'
import { useThemeMode } from './useThemeMode'
import { Vitals } from './Vitals'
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
import { GridIcon, ListIcon, PauseIcon, PlayIcon, RefreshIcon, SearchIcon, TreeIcon } from './icons'
import type { SortDir, SortKey } from './processGroups'
import type { HardwareInfo } from '../shared/contracts'

const TABS = [
  { key: 'processes', label: '进程' },
  { key: 'performance', label: '性能' },
  { key: 'services', label: '服务' },
  { key: 'startup', label: '启动' },
  { key: 'connections', label: '连接' },
  { key: 'history', label: '历史' },
  { key: 'files', label: '文件占用' },
  { key: 'settings', label: '设置' },
  { key: 'about', label: '关于' },
] as const

type TabKey = (typeof TABS)[number]['key']

export function App({ initialTab = 'processes' }: { initialTab?: TabKey } = {}) {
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

  // 只有进程页需要进程列表，其他页不扫，省掉每分钟几百次进程扫描
  const needProcesses = tab === 'processes' && !paused
  const samples = useSamples({ wantProcesses: needProcesses })
  useThemeMode()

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

  // 后端异常退出时提示
  useEffect(() => onBackendExit(() => setNotice('后端已停止，重新打开插件即可恢复')), [])

  const togglePause = useCallback(() => {
    setPaused(prev => {
      const next = !prev
      void call(next ? backendMethods.sampleStop : backendMethods.sampleStart).catch(() => undefined)
      return next
    })
  }, [])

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

  return (
    <div className="tm">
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
              {item.label}
            </button>
          ))}
        </nav>
        <label className="tm-search">
          <span className="tm-search-icon"><SearchIcon size={15} /></span>
          <input
            type="search"
            value={search}
            placeholder={tab === 'processes' ? '搜索名称、PID、路径' : '搜索当前页'}
            onChange={event => setSearch(event.target.value)}
          />
        </label>
        <div className="tm-tools">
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
              <button type="button" className={`tm-icon-btn${paused ? ' active' : ''}`} title={paused ? '继续刷新' : '暂停刷新'} onClick={togglePause}>
                {paused ? <PlayIcon size={16} /> : <PauseIcon size={16} />}
              </button>
            </>
          ) : null}
          <button type="button" className="tm-icon-btn" title="刷新" onClick={() => void call(backendMethods.sampleOnce).catch(() => undefined)}>
            <RefreshIcon size={16} />
          </button>
        </div>
      </header>

      <main className="tm-body" data-tab={tab}>
        {notice ? <p className="tm-notice" role="status">{notice}</p> : null}
        {tab === 'processes' ? (
          <>
            <Vitals fast={samples.fast} curve={samples.curve} />
            <div className="tm-process-layout">
              <div className="tm-process-main">
                <ProcessTable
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
          </>
        ) : null}
        {tab === 'performance' ? <PerformancePage fast={samples.fast} curve={samples.curve} hardware={hardware} /> : null}
        {tab === 'services' ? <ServicesPage search={search} /> : null}
        {tab === 'startup' ? <StartupPage search={search} /> : null}
        {tab === 'connections' ? <ConnectionsPage search={search} platform={platform} onKill={killProcess} /> : null}
        {tab === 'history' ? <HistoryPage /> : null}
        {tab === 'files' ? <FileLocksPage /> : null}
        {tab === 'settings' ? <SettingsPage /> : null}
        {tab === 'about' ? <AboutPage platform={platform} hardware={hardware} /> : null}
      </main>

      <footer className="tm-status">
        <span className="tm-status-item">版本 <span className="tm-status-value">0.1.0</span></span>
        {status.threads != null ? <span className="tm-status-item">线程 <span className="tm-status-value">{status.threads.toLocaleString('zh-CN')}</span></span> : null}
        {status.handles != null ? <span className="tm-status-item">句柄 <span className="tm-status-value">{status.handles.toLocaleString('zh-CN')}</span></span> : null}
        {status.cached != null ? <span className="tm-status-item">缓存 <span className="tm-status-value">{formatBytes(status.cached)}</span></span> : null}
        <span className="tm-status-item">已运行 <span className="tm-status-value">{formatUptime(status.uptime)}</span></span>
        <span className="tm-status-spacer" />
        <span className="tm-status-item">{paused ? '已暂停' : '每秒刷新'}</span>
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

