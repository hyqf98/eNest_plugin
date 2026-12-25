/**
 * InstallDialog —— 安装对话框。三种用法：
 * 1. 从发现页点「安装」：entry 有来源信息，直接列工具让用户勾；
 * 2. 从链接安装：先粘地址，列出仓库里的技能让用户勾，再选工具；
 * 3. 已安装的改「装到哪些工具」：relink，只改软链不重新下载。
 * 默认勾「上次的选择」；还没装过就按本机已装的工具全勾。
 */
import { useEffect, useMemo, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { Checkbox, Dialog, DialogContent, DialogTitle, DialogDescription, Input } from '../ui/index.jsx'
import { backend } from '../js/backend.js'
import { fmtCount } from '../js/markdown.js'

const icon = name => <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(name) }} />

/** 默认勾哪些工具：上次的选择；没装过就本机有目录的全勾。 */
function defaultPicked(settings, tools) {
  if (Array.isArray(settings?.lastTools)) return new Set(settings.lastTools.filter(id => tools.some(t => t.id === id)))
  return new Set(tools.filter(t => t.present).map(t => t.id))
}

/**
 * 安装完成后的一句话。统一管理和独立拷贝分开说：拷贝模式下没有「链接」，
 * 目标位置已被占用时后端会换个文件夹名，这里要点出来，不让用户以为装到了原名字下。
 * tools 用来把工具编号换成界面上显示的名字（编号 agents 在界面上叫「通用目录」）。
 */
function installMessage(r, tools = []) {
  const toolName = id => tools.find(t => t.id === id)?.name ?? id
  const items = r.unify ? (r.links ?? []) : (r.copies ?? [])
  const done = items.filter(l => l.ok)
  const renamedIn = done.filter(l => l.renamed && l.dirName).map(l => `${toolName(l.toolId)}那份存成了 ${l.dirName}`)
  const failed = items.filter(l => !l.ok)
  let text = `已安装 ${r.name}`
  if (r.renamed && r.dir) text += `（同名已有，存为 ${r.dir.split('/').pop()}）`
  text += r.unify ? `，链接到 ${done.length} 个工具` : `，拷贝到 ${done.length} 个工具目录`
  if (renamedIn.length) text += `；位置已被占用，${renamedIn.join('，')}`
  if (failed.length === 1) text += `；${toolName(failed[0].toolId)} 没装上：${failed[0].error ?? ''}`
  else if (failed.length > 1) text += `；${failed.length} 个工具没装上`
  return text
}

function ToolList({ tools, picked, toggle }) {
  return (
    <div className="sm-pick-list" role="group" aria-label="装到哪些工具">
      <div className="sm-pick-head"><Checkbox checked={picked.size > 0 && picked.size === tools.length} onCheckedChange={v => toggle(v ? tools.map(t => t.id) : [])} aria-label="全选" /><span>已选 {picked.size} 个</span></div>
      {tools.map(t => (
        <label key={t.id} className={`sm-tool-row${t.present ? '' : ' sm-tool-off'}`}>
          <Checkbox checked={picked.has(t.id)} onCheckedChange={() => toggle(t.id)} aria-label={t.name} />
          <span className="sm-set-label">{t.name}</span>
          <span className="sm-mono sm-tool-path">{t.path}</span>
          {t.copyOnly ? <span className="sm-tag">只能拷贝</span> : null}
          {!t.present ? <span className="sm-tag">未安装</span> : null}
        </label>
      ))}
    </div>
  )
}

export function InstallDialog({ ask, onClose, tools, settings, onInstalled, notify }) {
  const open = !!ask
  const [picked, setPicked] = useState(() => new Set())
  const [url, setUrl] = useState('')
  const [repo, setRepo] = useState(null)        // { repo, skills }
  const [chosen, setChosen] = useState(() => new Set())
  const [parsing, setParsing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setPicked(ask.entry || ask.relink ? defaultPicked(settings, tools) : new Set())
    setUrl(''); setRepo(null); setChosen(new Set()); setError('')
  }, [open, ask])

  const toggle = idOrIds => setPicked(prev => {
    const n = new Set(prev)
    if (Array.isArray(idOrIds)) return new Set(idOrIds)
    n.has(idOrIds) ? n.delete(idOrIds) : n.add(idOrIds)
    return n
  })

  const parse = async () => {
    setParsing(true); setError('')
    try { const r = await backend.listRepo(url.trim()); setRepo(r); if (r.skills.length === 1) setChosen(new Set([0])) }
    catch (e) { setError(e?.message ?? String(e)) }
    finally { setParsing(false) }
  }

  const doInstall = async () => {
    setBusy(true); setError('')
    try {
      const targets = ask.entry ? [ask.entry] : [...chosen].map(i => {
        const s = repo.skills[i]
        return { source: 'github', name: s.name || repo.repo.repo, repo: { ...repo.repo, subpath: s.subpath }, description: s.description }
      })
      for (const target of targets) {
        const r = await backend.install({ ...target, toolIds: [...picked] })
        notify(installMessage(r, tools))
      }
      onInstalled()
      onClose()
    } catch (e) { setError(e?.message ?? String(e)) }
    finally { setBusy(false) }
  }

  const doRelink = async () => {
    setBusy(true); setError('')
    try { await backend.relink(ask.skill.dir, [...picked]); notify(`已更新 ${ask.skill.name} 的软链`); onInstalled(); onClose() }
    catch (e) { setError(e?.message ?? String(e)) }
    finally { setBusy(false) }
  }

  const unify = settings?.unify ?? true
  const entry = ask?.entry
  const canSubmit = picked.size > 0 && (entry || ask?.relink || (repo && chosen.size > 0))

  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="sm-dialog sm-dialog-wide" aria-describedby={undefined}>
        <DialogTitle>{ask?.relink ? `${ask.skill.name} 装到哪些工具` : entry ? `安装 ${entry.name}` : '从链接安装'}</DialogTitle>
        <DialogDescription className="sm-dialog-lead">
          {ask?.relink ? (unify ? '勾选的工具目录里会建一个软链，指向主副本。取消勾选就删掉那个软链。' : '统一管理已关闭，这个技能是各工具目录里的独立拷贝，不能在这里改。')
            : entry ? <>{entry.descriptionZh || entry.description}{entry.downloads ? <span className="sm-dialog-meta">{fmtCount(entry.downloads)} 次安装</span> : null}</>
            : '粘贴 GitHub 仓库地址，会列出仓库里的技能供你勾选。'}
        </DialogDescription>

        <div className="sm-dialog-body">
          {!entry && !ask?.relink && (
            <>
              <div className="sm-url-row"><Input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://github.com/owner/repo" aria-label="仓库地址" onKeyDown={e => { if (e.key === 'Enter') void parse() }} /><button type="button" className="sm-btn" onClick={() => void parse()} disabled={parsing || !url.trim()}>{parsing ? '解析中…' : '解析'}</button></div>
              {repo && (
                <div className="sm-pick-list sm-pick-gap" role="group" aria-label="仓库里的技能">
                  <div className="sm-pick-head"><Checkbox checked={chosen.size === repo.skills.length} onCheckedChange={v => setChosen(v ? new Set(repo.skills.map((_, i) => i)) : new Set())} aria-label="全选" /><span>已选 {chosen.size} / {repo.skills.length} 个</span></div>
                  {repo.skills.map((s, i) => (
                    <label key={i} className="sm-tool-row sm-pick-skill"><Checkbox checked={chosen.has(i)} onCheckedChange={() => setChosen(prev => { const n = new Set(prev); n.has(i) ? n.delete(i) : n.add(i); return n })} aria-label={s.name} /><span className="sm-set-label">{s.name || repo.repo.repo}</span><span className="sm-set-note sm-pick-desc">{s.description}</span></label>
                  ))}
                </div>
              )}
            </>
          )}
          <div className="sm-sub-head"><span>装到哪些工具</span><span>{unify ? '主副本会下到 ' + (settings?.mainPath ?? '').replace(/^\/Users\/[^/]+/, '~') : '统一管理已关闭，各目录一份拷贝'}</span></div>
          {!(ask?.relink && !unify) && <ToolList tools={tools} picked={picked} toggle={toggle} />}
        </div>

        {error && <div className="sm-error sm-dialog-error" role="alert">{icon('error')}{error}</div>}
        <div className="sm-dialog-foot">
          <button type="button" className="sm-btn" onClick={onClose}>取消</button>
          <button type="button" className="sm-btn sm-btn-primary" disabled={!canSubmit || busy} onClick={() => void (ask?.relink ? doRelink() : doInstall())}>
            {icon(ask?.relink ? 'link' : 'download')}{busy ? '处理中…' : ask?.relink ? `保存到 ${picked.size} 个工具` : `安装${entry ? '' : ` ${chosen.size} 个`}到 ${picked.size} 个${unify ? '工具' : '目录'}`}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
