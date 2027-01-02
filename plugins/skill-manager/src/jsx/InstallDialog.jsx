/** 提交前按地址与请求序号核对解析结果，提交后按技能和工具保存回执。 */
import { useEffect, useRef, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { Checkbox, Dialog, DialogContent, DialogTitle, DialogDescription, DialogOverlay, Input } from '../ui/index.jsx'
import { backend } from '../js/backend.js'

const labels = { pending: '等待安装', running: '安装中', success: '成功', failed: '失败', unknown: '结果待核对' }
const sourceName = entry => entry?.clawhub ? entry.clawhub.ownerHandle + '/' + entry.clawhub.slug
  : entry?.repo ? [entry.repo.owner, entry.repo.repo, ...(entry.repo.subpath || [])].join('/') : entry?.source

function defaultPicked(ask, data) {
  const available = (data?.tools ?? []).filter(tool => tool.present)
  if (ask?.relink) {
    const path = ask.skill.path
    return new Set(data.skills.filter(skill => skill.path === path || skill.linkTarget === path).map(skill => skill.toolId))
  }
  const last = data?.settings?.lastTools
  return new Set(available.filter(tool => !last || last.includes(tool.id)).map(tool => tool.id))
}

function toggle(set, id) {
  const next = new Set(set)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

function expectedPaths(settings, tools) {
  return { unify: settings.unify, mainPath: settings.mainPath, paths: Object.fromEntries(tools.map(t => [t.id, t.path])) }
}

function ToolList({ tools, picked, setPicked }) {
  const available = tools.filter(tool => tool.present)
  return (
    <div className="sm-pick-list" role="group" aria-label="安装目标">
      <div className="sm-pick-head">
        <Checkbox disabled={!available.length} checked={picked.size > 0 && picked.size === available.length}
          onCheckedChange={checked => setPicked(new Set(checked ? available.map(t => t.id) : []))} aria-label="全选可用工具" />
        <span>目标工具</span><span className="sm-hint">{available.length} 个可用</span>
      </div>
      {tools.map(tool => (
        <label key={tool.id} className={'sm-tool-row' + (tool.present ? '' : ' sm-tool-off')}>
          <Checkbox checked={picked.has(tool.id)} disabled={!tool.present} onCheckedChange={() => setPicked(prev => toggle(prev, tool.id))} aria-label={tool.name} />
          <span className="sm-set-label">{tool.name}</span>
          <span className="sm-mono sm-tool-path">{tool.path}</span>
          {!tool.present ? <span className="sm-tag">未安装</span> : tool.copyOnly && <span className="sm-tag">仅拷贝</span>}
        </label>
      ))}
    </div>
  )
}

function Results({ jobs }) {
  const grouped = Map.groupBy(jobs, job => job.target)
  return (
    <div className="sm-dialog-body" aria-live="polite">
      {[...grouped].map(([target, group], index) => (
        <section className="sm-results" key={index}>
          <strong>{target.name}</strong> · {sourceName(target)}
          {group[0].resume && <div className="sm-mono">主副本 {group[0].resume.dir}</div>}
          {group.map(job => (
            <div key={job.tool.id} className="sm-result-row">
              <span>{job.tool.name}</span>
              <span className="sm-mono">{job.path || job.tool.path}</span>
              <span data-status={job.status}>{labels[job.status]}</span>
              {job.message && <span className="sm-result-note">
                {job.status === 'success' ? job.message : pluginErrorMessage(job.message, '请重新扫描本机技能，核对安装结果。')}
              </span>}
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}

export function InstallDialog({ ask, onClose, data, onInstalled, jobs, setJobs, notify }) {
  const [picked, setPicked] = useState(() => new Set())
  const [url, setUrl] = useState('')
  const [repo, setRepo] = useState(null)
  const [chosen, setChosen] = useState(() => new Set())
  const [parsing, setParsing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')
  const sequence = useRef(0)
  const parsingId = useRef(null)
  const locked = useRef(false)
  const alive = useRef(true)
  const tools = data?.tools ?? []
  const settings = data?.settings
  const entry = ask?.entry
  const results = ask?.results || submitted
  const selected = tools.filter(tool => tool.present && picked.has(tool.id))
  const count = entry || ask?.relink ? 1 : chosen.size
  const ready = !!settings && !parsing && !busy && count > 0 && selected.length === picked.size && picked.size > 0 &&
    (entry || (ask?.relink && settings.unify) || (repo?.url === url.trim() && repo.id === sequence.current))
  const failed = jobs.filter(job => job.status === 'failed')
  const unknown = jobs.some(job => job.status === 'unknown')

  const reset = address => {
    sequence.current++
    parsingId.current = null
    setUrl(address); setRepo(null); setChosen(new Set()); setPicked(new Set())
    setParsing(false); setError('')
  }
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; sequence.current++ }
  }, [])
  useEffect(() => {
    reset('')
    setSubmitted(false)
    if (ask?.entry || ask?.relink) setPicked(defaultPicked(ask, data))
  }, [ask])
  const close = () => {
    if (ask?.relink && locked.current) return
    reset(''); onClose()
  }
  const parse = async () => {
    const address = url.trim()
    if (!address || parsingId.current || locked.current) return
    reset(url)
    const id = sequence.current
    parsingId.current = id
    setParsing(true)
    try {
      const result = await backend.listRepo(address)
      if (id !== sequence.current) return
      setRepo({ ...result, url: address, id })
      setPicked(defaultPicked(ask, data))
      if (result.skills.length === 1) setChosen(new Set([0]))
    } catch (error) {
      if (id === sequence.current) setError(pluginErrorMessage(error, '技能仓库读取失败，请检查仓库地址后重试。'))
    } finally {
      if (id === sequence.current) { parsingId.current = null; setParsing(false) }
    }
  }

  const run = async work => {
    if (!work.length || locked.current) return
    locked.current = true
    setBusy(true); setError('')
    // 首次提交和失败重试都复核位置。刷新后不再按当前勾选项解释先前的任务。
    const patch = (job, values) => setJobs(list => list.map(item => item.target === job.target && item.tool.id === job.tool.id ? { ...item, ...values } : item))
    try {
      const snapshot = await backend.scanInstalled()
      for (const job of work) {
        const actual = snapshot.tools.find(t => t.id === job.tool.id)
        if (!actual?.present || actual.path !== job.tool.path || job.unify !== snapshot.settings.unify || job.mainPath !== snapshot.settings.mainPath) {
          throw new Error('安装位置已变，请重新扫描并选择目标')
        }
      }
      if (!alive.current) return
      for (const [target, group] of Map.groupBy(work, job => job.target)) {
        if (!alive.current) return
        const selectedTools = group.map(job => job.tool)
        for (const job of group) patch(job, { status: 'running', message: '', started: Date.now() })
        try {
          const result = await backend.install({ ...target, toolIds: selectedTools.map(t => t.id), resume: group[0].resume,
            expected: expectedPaths(snapshot.settings, selectedTools) })
          const items = result.unify ? result.links : result.copies
          for (const job of group) {
            const item = items?.find(item => item.toolId === job.tool.id)
            const resume = result.dir ? { dir: result.dir, installedAt: result.installedAt } : null
            const dir = item?.dirName || result.dir?.split('/').pop()
            const retryable = item?.ok === false && (!result.unify || !!resume?.installedAt)
            patch(job, { status: item?.ok ? 'success' : retryable ? 'failed' : 'unknown', resume,
              path: dir ? job.tool.path + '/' + dir : job.tool.path,
              message: [item?.error, result.warning].filter(Boolean).join('，') })
          }
        } catch (error) {
          // 传输异常可能发生在落盘后，只有明确的逐项失败回执可以重试。
          for (const job of group) patch(job, { status: 'unknown', message: error.message })
        }
      }
    } catch (error) {
      for (const job of work) patch(job, { status: 'failed', message: error.message })
    } finally {
      locked.current = false
      if (alive.current) { setBusy(false); void onInstalled() }
    }
  }

  const submit = async () => {
    if (!ready || locked.current || parsingId.current) return
    if (ask.relink) {
      locked.current = true
      setBusy(true); setError('')
      try {
        const result = await backend.relink(ask.skill.path, [...picked], expectedPaths(settings, selected))
        void onInstalled()
        if (!result.ok) throw new Error(result.links.filter(link => !link.ok).map(link => link.error).join('，'))
        notify('已更新工具链接'); onClose()
      } catch (error) { setError(pluginErrorMessage(error, '工具链接更新失败，请检查目标目录后重试。')) }
      finally { locked.current = false; setBusy(false) }
      return
    }
    const targets = entry ? [entry] : [...chosen].map(index => {
      const skill = repo.skills[index]
      return { source: 'github', name: skill.name || repo.repo.repo, repo: { ...repo.repo, subpath: skill.subpath } }
    })
    const work = targets.flatMap(target => selected.map(tool => ({ target, tool, status: 'pending', unify: settings.unify, mainPath: settings.mainPath })))
    setJobs(work); setSubmitted(true)
    void run(work)
  }

  const rescan = async () => {
    if (locked.current) return
    locked.current = true
    setBusy(true); setError('')
    const scan = await onInstalled()
    locked.current = false
    setBusy(false)
    if (!scan) { setError('扫描未完成，请重新扫描'); return }
    setJobs(list => list.map(job => {
      if (job.status !== 'unknown') return job
      const match = scan.skills.find(skill => skill.toolId === job.tool.id && !skill.invalid && skill.origin &&
        skill.origin.source === job.target.source && sourceName(skill.origin) === sourceName(job.target) &&
        skill.origin.installedAt >= job.started && skill.name === job.target.name)
      return match ? { ...job, status: 'success', path: match.path, message: '已扫描到匹配的技能' }
        : { ...job, message: '扫描无法确认结果，请前往已安装核对目录' }
    }))
  }

  return (
    <Dialog open={!!ask} onOpenChange={open => { if (!open) close() }}>
      <DialogOverlay />
      <DialogContent className="sm-dialog">
        <DialogTitle>{results ? '本次安装' : ask?.relink ? '调整工具链接' : entry ? '选择安装位置' : '从链接安装'}</DialogTitle>
        <DialogDescription>{results ? '关闭后可从「更多」查看进度。' : entry ? entry.name + ' · ' + sourceName(entry)
          : ask?.relink ? '取消勾选会移除指向此技能的软链。' : '输入 GitHub 仓库地址，解析后选择技能和目标工具。'}</DialogDescription>
        {results ? <Results jobs={jobs} /> : <div className="sm-dialog-body">
          {!entry && !ask?.relink && <>
            <div className="sm-url-row">
              <Input value={url} onChange={event => reset(event.target.value)} placeholder="https://github.com/owner/repo" aria-label="仓库地址"
                onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void parse() } }} />
              <button type="button" className="sm-btn" onClick={parse} disabled={parsing || !url.trim()}>{parsing ? '解析中' : '解析'}</button>
            </div>
            {repo && <div className="sm-pick-list sm-pick-gap" role="group" aria-label="仓库里的技能">
              <div className="sm-pick-head">
                <Checkbox aria-label="全选技能" checked={chosen.size === repo.skills.length} onCheckedChange={checked => setChosen(new Set(checked ? repo.skills.map((_, i) => i) : []))} />
                {repo.repo.owner}/{repo.repo.repo} · {repo.skills.length} 个技能
              </div>
              {repo.skills.map((skill, i) => (
                <label key={i} className="sm-tool-row sm-pick-skill">
                  <Checkbox checked={chosen.has(i)} onCheckedChange={() => setChosen(prev => toggle(prev, i))} aria-label={skill.name || repo.repo.repo} />
                  <span className="sm-set-label">{skill.name || repo.repo.repo}</span>
                  <span className="sm-set-note">{skill.subpath.join('/') || '/'} {skill.description}</span>
                </label>
              ))}
            </div>}
          </>}
          {(repo || entry || ask?.relink) && <>
            <div className="sm-sub-head">{settings?.unify ? '主副本位置 · ' + settings.mainPath : '每个目标目录各保存一份'}</div>
            <ToolList tools={tools} picked={picked} setPicked={setPicked} />
          </>}
        </div>}
        {error && <div className="sm-error sm-dialog-error" role="alert">{error}</div>}
        <div className="sm-dialog-foot">
          <span className="sm-hint">{results ? jobs.filter(job => job.status === 'success').length + ' / ' + jobs.length + ' 项成功'
            : count + ' 个技能 · ' + selected.length + ' 个工具'}</span>
          <button type="button" className="sm-btn" disabled={ask?.relink && busy} onClick={close}>{results ? '关闭' : '取消'}</button>
          {results && unknown && <button type="button" className="sm-btn" disabled={busy} onClick={rescan}>重新扫描</button>}
          {results && failed.length > 0 && <button type="button" className="sm-btn sm-btn-primary" disabled={busy} onClick={() => run(failed)}>重试失败项</button>}
          {!results && <button type="button" className="sm-btn sm-btn-primary" disabled={!ready} onClick={submit}>{ask?.relink ? '保存' : '安装'}</button>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
