/** 列表保留在来源页，详情与编辑独占可操作区域。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { logError } from '@enest/plugin-kit/log'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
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

function installedMatch(entry, skills) {
  if (!entry) return null
  const candidates = (skills ?? []).filter(skill => !skill.invalid && !skill.isLink)
  const matches = candidates.filter(skill => {
    const origin = skill.origin
    if (!origin) return false
    if (entry.clawhub) return entry.clawhub.slug === origin.clawhub?.slug && entry.clawhub.ownerHandle === origin.clawhub?.ownerHandle && entry.source === origin.source
    if (!entry.repo || !origin.repo) return false
    return entry.repo.owner === origin.repo.owner && entry.repo.repo === origin.repo.repo
      && String(entry.repo.subpath ?? '') === String(origin.repo.subpath ?? '')
      && (entry.source !== 'skillssh' || skill.name === entry.name)
  })
  if (matches.length) return matches[0]
  const legacy = candidates.filter(skill => !skill.origin && skill.name === entry.name)
  return legacy.length === 1 ? legacy[0] : null
}


export function App() {
  const [view, setView] = useState({ name: 'discover' })
  const [data, setData] = useState(null)       // { home, settings, tools, skills, errors }
  const [error, setError] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [grant, setGrant] = useState(null)
  const [installAsk, setInstallAsk] = useState(null)   // { entry } 或 { repo, skills }
  const [toast, setToast] = useState(null)
  const [queries, setQueries] = useState({ discover: '', installed: '' })
  const [favs, setFavs] = useState(() => new Set())
  const [jobs, setJobs] = useState([])
  const scanId = useRef(0)
  const toastTimer = useRef(0)
  const returnFocus = useRef(null)
  const alive = useRef(true)

  const load = useCallback(async () => {
    const id = ++scanId.current
    try {
      const result = await backend.scanInstalled()
      if (!alive.current || id !== scanId.current) return
      setData(result); setError('')
      return result
    } catch (e) {
      logError(SOURCE, `扫描本机技能失败：${e?.message ?? e}`)
      if (alive.current && id === scanId.current) setError(pluginErrorMessage(e, '本机技能扫描失败，请检查目录权限后重试。'))
    }
  }, [])

  useEffect(() => {
    alive.current = true
    void load()
    // 文件变化：技能目录增删了就重扫。macOS 的递归监听会连父目录一起报，一次改动来好几条事件，去抖 300 毫秒
    void grantState().then(state => {
      if (alive.current) setGrant(previous => previous ?? state)
    }).catch(() => {})
    let rescanTimer = 0
    const off = onFileChange(events => {
      if (events[0]?.kind === 'overflow') { void load(); return }
      const paths = events.map(e => e.relativePath).filter(Boolean)
      // 只动了某个技能里的文件，不影响已安装列表，不重扫
      if (paths.length && paths.every(p => (splitEventPath(p)?.file ?? '') !== '')) return
      clearTimeout(rescanTimer)
      rescanTimer = setTimeout(() => void load(), 300)
    })
    return () => { alive.current = false; off(); clearTimeout(rescanTimer); clearTimeout(toastTimer.current) }
  }, [load])

  useEffect(() => {
    if (!grant?.active) return
    void startWatch(grant)
    return stopWatch
  }, [grant])

  const notify = useCallback(message => {
    setToast(message)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2800)
  }, [])

  const patchSettings = useCallback(async patch => {
    const next = await backend.patchSettings(patch)
    setData(d => d ? { ...d, settings: next } : d)
    return next
  }, [])

  const openInstall = ask => {
    returnFocus.current = document.activeElement
    setInstallAsk(ask)
  }
  const closeInstall = () => {
    setInstallAsk(null)
    requestAnimationFrame(() => returnFocus.current?.focus({ preventScroll: true }))
  }
  const scan = async () => {
    const result = await load()
    if (result) notify(result.errors?.length ? '部分目录无法读取，详情见已安装' : '已扫描本机')
  }
  const toggleFav = key => setFavs(prev => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })
  const nav = view.from ?? view.name
  const listing = nav === view.name
  const match = entry => installedMatch(entry, data?.skills)
  const skill = view.skill ?? match(view.entry)
  const running = jobs.some(job => ['pending', 'running'].includes(job.status))
  const pending = jobs.filter(job => job.status !== 'success').length
  const favKey = view.entry ? view.entry.source + ':' + view.entry.id : skill?.path
  useEffect(() => {
    const onKey = e => {
      if (settingsOpen && e.key === 'Escape' && !e.defaultPrevented) setSettingsOpen(false)
      if (settingsOpen || installAsk || !listing || e.target.closest?.('input,textarea,[contenteditable]')) return
      if (e.key === '[') { e.preventDefault(); document.querySelector('.sm-top-tools [aria-current="page"]')?.focus() }
      if (e.key === '/') { e.preventDefault(); document.querySelector('.sm-search input')?.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [installAsk, settingsOpen, listing])

  return (
    <ErrorBoundary>
    <TooltipProvider>
      <div className="sm-root" data-view={view.name}>
        <div className="sm-listing" hidden={!listing} inert={settingsOpen ? '' : undefined}>
          <TopTools nav={nav} onNav={name => setView({ name })} query={queries[nav]} onQuery={query => setQueries(prev => ({ ...prev, [nav]: query }))}
            onInstallFromLink={() => openInstall(running ? { results: true } : { askUrl: true })}
            onScan={scan} pending={pending} hasResults={jobs.length > 0} onResults={() => openInstall({ results: true })}
            onSettings={() => setSettingsOpen(true)} />
          {nav === 'discover' && <Discover query={queries.discover} match={match} jobs={jobs} favs={favs} toggleFav={toggleFav}
            onOpen={entry => setView({ name: 'detail', entry, from: nav })} />}
          {nav === 'installed' && <Installed query={queries.installed} data={data} error={error} grant={grant}
            onOpen={skill => setView({ name: 'detail', skill, from: nav })} onRelink={skill => openInstall({ skill, relink: true })} onChanged={load} notify={notify} />}
        </div>
        {view.name === 'detail' && <Detail entry={view.entry} skill={skill} data={data} onSettings={() => setSettingsOpen(true)}
          onBack={() => setView({ name: nav })} onChanged={load} favorite={favs.has(favKey)} toggleFav={() => toggleFav(favKey)}
          onEdit={file => setView({ ...view, name: 'editor', skill, file })}
          onInstall={entry => openInstall(running ? { results: true } : { entry })} running={running} notify={notify} />}
        {view.name === 'editor' && <Editor key={skill.path + '/' + view.file} skill={skill} file={view.file}
          onPick={file => setView({ ...view, file })} onBack={() => setView({ ...view, name: 'detail' })} notify={notify} />}

        <SettingsPanel open={settingsOpen} onClose={() => setSettingsOpen(false)} settings={data?.settings} tools={data?.tools ?? []} onChange={patchSettings} onGrantChange={state => { setGrant(state); void load() }} />
        <InstallDialog ask={installAsk} onClose={closeInstall} data={data} onInstalled={load} jobs={jobs} setJobs={setJobs} notify={notify} />
        {toast && <div className="sm-toast" role="status">{toast}</div>}
      </div>
    </TooltipProvider>
    </ErrorBoundary>
  )
}
