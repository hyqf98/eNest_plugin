/**
 * App —— 主组件。管页面切换和全局状态。
 * 页面：发现（默认）、已安装、详情（左右对照）、编辑。设置是右侧滑出的弹层。
 * 侧栏：只有图标，鼠标贴左边缘滑出，移开 600 毫秒自动收回。
 * 顶栏右上角：「下载」菜单（从链接安装、扫描本机）和「设置」。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { logError } from '@enest/plugin-kit/log'
import { TooltipProvider } from '../ui/index.jsx'
import { ErrorBoundary } from './ErrorBoundary.jsx'
import { backend } from '../js/backend.js'
import { grantState, onChange as onFileChange, splitEventPath, startWatch, stopWatch } from '../js/watcher.js'
import { Discover } from './Discover.jsx'
import { Installed } from './Installed.jsx'
import { Detail } from './Detail.jsx'
import { Editor } from './Editor.jsx'
import { SettingsPanel } from './SettingsPanel.jsx'
import { InstallDialog } from './InstallDialog.jsx'
import { TopTools } from './TopTools.jsx'

const SOURCE = 'skill-manager'
const RAIL_CLOSE_MS = 600

export function App() {
  const [view, setView] = useState({ name: 'discover' })
  const [data, setData] = useState(null)       // { home, settings, tools, skills, errors }
  const [error, setError] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [installAsk, setInstallAsk] = useState(null)   // { entry } 或 { repo, skills }
  const [toast, setToast] = useState(null)
  const [railOpen, setRailOpen] = useState(false)
  const railTimer = useRef(0)
  const alive = useRef(true)

  const load = useCallback(async () => {
    try {
      const result = await backend.scanInstalled()
      if (alive.current) { setData(result); setError('') }
    } catch (e) {
      logError(SOURCE, `扫描本机技能失败：${e?.message ?? e}`)
      if (alive.current) setError(`扫描失败：${e?.message ?? e}`)
    }
  }, [])

  useEffect(() => {
    alive.current = true
    void load()
    // 文件变化：技能目录增删了就重扫。macOS 的递归监听会连父目录一起报，一次改动来好几条事件，去抖 300 毫秒
    void startWatch()
    let rescanTimer = 0
    const off = onFileChange(events => {
      if (events[0]?.kind === 'overflow') { void load(); return }
      const paths = events.map(e => e.relativePath).filter(Boolean)
      // 只动了某个技能里的文件，不影响已安装列表，不重扫
      if (paths.length && paths.every(p => (splitEventPath(p)?.file ?? '') !== '')) return
      clearTimeout(rescanTimer)
      rescanTimer = setTimeout(() => void load(), 300)
    })
    return () => { alive.current = false; off(); stopWatch(); clearTimeout(rescanTimer) }
  }, [load])

  const notify = useCallback(message => {
    setToast(message)
    clearTimeout(notify._t)
    notify._t = setTimeout(() => setToast(null), 2800)
  }, [])

  const patchSettings = useCallback(async patch => {
    const next = await backend.patchSettings(patch)
    setData(d => d ? { ...d, settings: next } : d)
    return next
  }, [])

  const openInstall = useCallback(ask => setInstallAsk(ask), [])
  const closeInstall = useCallback(() => setInstallAsk(null), [])

  const installedIds = useMemo(() => new Set((data?.skills ?? []).filter(s => !s.invalid).map(s => s.name)), [data])
  const grant = data ? grantState() : null

  const nav = view.from ?? view.name
  const armClose = () => { clearTimeout(railTimer.current); railTimer.current = setTimeout(() => setRailOpen(false), RAIL_CLOSE_MS) }

  // 键盘：[ 切换侧栏，/ 聚焦搜索，Esc 收侧栏和设置。靠悬停唤出对键盘和动作慢的人都不友好
  useEffect(() => {
    const inEditable = t => t instanceof Element && !!t.closest('input, textarea, [contenteditable]')
    const onKey = e => {
      if (e.key === 'Escape') { if (settingsOpen) { setSettingsOpen(false); return } if (railOpen) { setRailOpen(false); return } }
      if (e.key === '[' && !inEditable(e.target)) { setRailOpen(o => !o); e.preventDefault() }
      if (e.key === '/' && view.name === 'discover' && !inEditable(e.target)) { e.preventDefault(); document.querySelector('.sm-search input')?.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [railOpen, settingsOpen, view.name])

  return (
    <ErrorBoundary>
    <TooltipProvider>
      <div className="sm-root" data-view={view.name}>
        {/* 左边缘唤出区 */}
        <div className="sm-edge" onMouseEnter={() => setRailOpen(true)} onMouseMove={() => setRailOpen(true)} />
        {!railOpen && <div className="sm-edge-hint" aria-hidden="true" />}
        <nav className={`sm-rail${railOpen ? ' sm-rail-open' : ''}`} aria-label="导航" aria-hidden={!railOpen} onFocus={() => clearTimeout(railTimer.current)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) armClose() }} onMouseEnter={() => clearTimeout(railTimer.current)} onMouseLeave={armClose}>
          <button type="button" className="sm-rail-btn" aria-current={nav === 'discover' ? 'page' : 'false'} onClick={() => { setView({ name: 'discover' }); setRailOpen(false) }} title="发现">
            <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('search') }} /><span className="sm-rail-label">发现</span>
          </button>
          <button type="button" className="sm-rail-btn" aria-current={nav === 'installed' ? 'page' : 'false'} onClick={() => { setView({ name: 'installed' }); setRailOpen(false) }} title="已安装">
            <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('download') }} />
            {data ? <span className="sm-rail-badge">{data.skills.filter(s => !s.invalid).length}</span> : null}
            <span className="sm-rail-label">已安装</span>
          </button>
        </nav>

        <TopTools
          onInstallFromLink={() => openInstall({ repo: null, skills: null, askUrl: true })}
          onScan={() => { void load().then(() => notify('已扫描本机')) }}
          onSettings={() => setSettingsOpen(true)}
        />

        {view.name === 'discover' && <Discover installedIds={installedIds} tools={data?.tools ?? []} grant={grant} onOpen={entry => setView({ name: 'detail', entry, from: 'discover' })} onInstall={entry => openInstall({ entry })} />}
        {view.name === 'installed' && <Installed data={data} error={error} grant={grant} onOpen={skill => setView({ name: 'detail', skill, from: 'installed' })} onRelink={skill => openInstall({ skill, relink: true })} onChanged={load} notify={notify} />}
        {view.name === 'detail' && <Detail entry={view.entry} skill={view.skill} data={data} onSettings={() => setSettingsOpen(true)}
          onBack={() => setView({ name: view.from ?? 'discover' })}
          onEdit={file => setView({ name: 'editor', skill: view.skill, file, from: view.from ?? 'discover' })}
          onInstall={entry => openInstall({ entry })} notify={notify} />}
        {view.name === 'editor' && <Editor skill={view.skill} file={view.file} onBack={() => setView({ name: 'detail', skill: view.skill, from: view.from ?? 'discover' })} notify={notify} />}

        <SettingsPanel open={settingsOpen} onClose={() => setSettingsOpen(false)} settings={data?.settings} tools={data?.tools ?? []} onChange={patchSettings} onPathGranted={() => { void startWatch(); void load() }} />
        <InstallDialog ask={installAsk} onClose={closeInstall} tools={data?.tools ?? []} settings={data?.settings} onInstalled={() => { void load(); setView({ name: 'installed' }) }} notify={notify} />

        {toast && <div className="sm-toast" role="status">
          <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('success') }} />{toast}
        </div>}
      </div>
    </TooltipProvider>
    </ErrorBoundary>
  )
}
