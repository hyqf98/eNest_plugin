/**
 * Discover —— 发现页。列表在阅读详情期间保留滚动位置。
 * 没有搜索词时显示各源的热门；输入后停 400 毫秒再搜，多个源并行，结果合并。
 */
import { useEffect, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { backend } from '../js/backend.js'
import { fmtCount } from '../js/markdown.js'

const icon = name => <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(name) }} />
const SOURCE_LABEL = { modelscope: '魔搭', skillhub: 'SkillHub', skillssh: 'skills.sh', clawhub: 'ClawHub' }
const DEBOUNCE_MS = 400

export function Discover({ query, match, jobs, favs, toggleFav, onOpen }) {
  const [entries, setEntries] = useState([])
  const [errors, setErrors] = useState([])
  const [loading, setLoading] = useState(true)

  // 输入后立即让旧查询失效，避免等待下一次搜索时被旧结果提前结束加载。
  useEffect(() => {
    setLoading(true); setErrors([])
    let stale = false
    const timer = setTimeout(async () => {
      try {
        const result = await backend.search(query.trim(), 20)
        if (stale) return
        setEntries(result.entries)
        setErrors(result.errors)
      } catch (error) {
        if (stale) return
        setEntries([])
        setErrors([{ source: '*', message: error?.message ?? String(error) }])
      } finally {
        if (!stale) setLoading(false)
      }
    }, query.trim() ? DEBOUNCE_MS : 0)
    return () => { stale = true; clearTimeout(timer) }
  }, [query])

  return (
    <main className="sm-discover">
      <div className="sm-discover-body">
        {errors.length > 0 && entries.length > 0 && (
          <div className="sm-offline" role="status">{icon('warn')}<span>这些来源暂时连不上：{errors.map(x => SOURCE_LABEL[x.source] ?? x.source).join('、')}。显示其他来源的结果。</span></div>
        )}
        {entries.length > 0 && <div className="sm-grid-head">
          <h2>{query ? `“${query}” 的结果` : '热门技能'}</h2>
          <span className="sm-hint">{loading ? <span className="pk-loading-state is-compact" role="status">正在搜索…</span> : `${entries.length} 个`}</span>
        </div>}
        {!entries.length && loading && <div className="pk-loading-state sm-empty" role="status">正在搜索…</div>}
        {!entries.length && !loading && (
          <div className="sm-empty pk-empty-state" role="status">
            <span className="pk-empty-icon">{icon(errors.length ? 'warn' : 'search')}</span>
            <span>{errors.length ? '暂时无法读取技能列表' : '没有找到相关技能'}</span>
          </div>
        )}
        <div className="sm-grid">
          {entries.map(entry => {
            const key = entry.source + ':' + entry.id
            const installing = jobs.some(job => job.target.source === entry.source && job.target.id === entry.id && ['pending', 'running'].includes(job.status))
            return (
              <article className="sm-card" key={key}>
                <button type="button" className="sm-card-open" onClick={() => onOpen(entry)} aria-label={'打开 ' + entry.name}>
                  <span className="sm-card-name" title={entry.name}>{entry.name}</span>
                  <span className="sm-card-desc">{entry.descriptionZh || entry.description}</span>
                  <span className="sm-card-meta">{SOURCE_LABEL[entry.source]}{entry.downloads ? ' · ' + fmtCount(entry.downloads) + ' 次安装' : ''}
                    {installing ? <span>安装中</span> : match(entry) && <span className="sm-card-installed">已安装</span>}
                  </span>
                </button>
                <button type="button" className="sm-star" aria-label={'收藏 ' + entry.name} aria-pressed={favs.has(key)} onClick={() => toggleFav(key)}>{icon('star')}</button>
              </article>
            )
          })}
        </div>
      </div>
    </main>
  )
}
