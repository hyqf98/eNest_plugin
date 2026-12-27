/**
 * Discover —— 发现页。居中搜索框加分类，下面是卡片网格。
 * 没有搜索词时显示各源的热门；输入后停 400 毫秒再搜，多个源并行，结果合并。
 */
import { useEffect, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { backend } from '../js/backend.js'
import { fmtCount } from '../js/markdown.js'

const icon = name => <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(name) }} />
const SOURCE_LABEL = { modelscope: '魔搭', skillhub: 'SkillHub', skillssh: 'skills.sh', clawhub: 'ClawHub' }
const DEBOUNCE_MS = 400

export function Discover({ installedIds, onOpen, onInstall }) {
  const [query, setQuery] = useState('')
  const [entries, setEntries] = useState([])
  const [errors, setErrors] = useState([])
  const [loading, setLoading] = useState(false)
  const [favs, setFavs] = useState(() => new Set())
  const timer = useRef(0)
  const seq = useRef(0)

  const run = async q => {
    const id = ++seq.current
    setLoading(true)
    try {
      const r = await backend.search(q, 20)
      if (id !== seq.current) return
      setEntries(r.entries)
      setErrors(r.errors)
    } catch (e) {
      if (id === seq.current) setErrors([{ source: '*', message: e?.message ?? String(e) }])
    } finally { if (id === seq.current) setLoading(false) }
  }

  useEffect(() => { void run('') }, [])

  const onInput = e => {
    const q = e.target.value
    setQuery(q)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void run(q.trim()), DEBOUNCE_MS)
  }

  const toggleFav = (e, id) => { e.stopPropagation(); setFavs(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n }) }

  return (
    <main className={`sm-discover${query ? ' sm-searching' : ''}`}>
      <div className="sm-search-stage">
        <label className="sm-search">
          {icon('search')}
          <input value={query} onChange={onInput} placeholder="搜索技能" aria-label="搜索技能" autoComplete="off" />
          {!query && <span className="sm-kbd">/</span>}
        </label>
      </div>
      <div className="sm-discover-body">
        {errors.length > 0 && (
          <div className="sm-offline" role="status">{icon('warn')}<span>这些来源暂时连不上：{errors.map(x => SOURCE_LABEL[x.source] ?? x.source).join('、')}。显示其他来源的结果。</span></div>
        )}
        <div className="sm-grid-head">
          <h2>{query ? `“${query}” 的结果` : '热门技能'}</h2>
          <span className="sm-hint">{loading ? '正在搜索…' : `${entries.length} 个`}</span>
        </div>
        {entries.length === 0 && !loading && !errors.length && (
          <div className="sm-empty">{icon('search')}<div>没有找到相关技能</div><button type="button" className="sm-btn" onClick={() => onInstall(null)}>从链接安装</button></div>
        )}
        <div className="sm-grid">
          {entries.map(entry => (
            <button type="button" key={`${entry.source}:${entry.id}`} className="sm-card" onClick={() => onOpen(entry)} aria-label={`打开 ${entry.name}`}>
              <span className="sm-card-top">
                <span className="sm-card-icon">{icon('grid')}</span>
                <span className="sm-card-name">{entry.name}</span>
                {installedIds.has(entry.name) ? <span className="sm-card-installed" title="已安装">{icon('check')}</span> : null}
              </span>
              <span className="sm-card-desc">{entry.descriptionZh || entry.description}</span>
              <span className="sm-card-meta"><span className={`sm-dot sm-dot-${entry.source}`} />{SOURCE_LABEL[entry.source]}{entry.downloads ? ` · ${fmtCount(entry.downloads)} 次安装` : ''}</span>
              <span role="button" tabIndex={0} className={`sm-star${favs.has(entry.id) ? ' sm-star-on' : ''}`} aria-label="收藏" aria-pressed={favs.has(entry.id)} onClick={e => toggleFav(e, entry.id)} onKeyDown={e => { if (e.key === 'Enter') toggleFav(e, entry.id) }}>{icon('star')}</span>
            </button>
          ))}
        </div>
      </div>
    </main>
  )
}
