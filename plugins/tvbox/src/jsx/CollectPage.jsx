import { useEffect, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { call } from '../js/api.js'
import { Card } from './HomePage.jsx'
import { Empty } from './widgets.jsx'

/** 搜索站点和网盘，命中后将来源追加到结果筛选器。 */
export function CollectPage({ params, onOpenVod, onBack }) {
  const { keyword, sites } = params
  const [results, setResults] = useState([])
  const [source, setSource] = useState('')
  const [searching, setSearching] = useState(true)

  useEffect(() => {
    // 关键词切换后，旧搜索即使晚返回也不能追加到新列表。
    let cancelled = false
    setResults([]); setSearching(true); setSource('')
    const searchable = (sites ?? []).filter(s => !s.disabled && s.searchable !== 0)
    const jobs = searchable.map(async s => {
      const list = await call('site.search', [s.key, keyword, 1], { timeoutMs: 90_000 })
      if (cancelled) return
      if (list?.list?.length) setResults(prev => [...prev, { siteKey: s.key, siteName: s.name, list: list.list }])
    })
    const cloudJob = call('openlist.search', [keyword], { timeoutMs: 60_000 })
      .then(items => {
        if (cancelled || !items?.length) return
        setResults(prev => [...prev, { siteKey: 'openlist', siteName: '网盘', list: items.map(({ __total, ...v }) => v) }])
      })
      .catch(() => { /* 未配网盘或失败静默 */ })
    void Promise.allSettled([...jobs, cloudJob]).finally(() => { if (!cancelled) setSearching(false) })
    return () => { cancelled = true }
  }, [keyword, sites])

  const doneCount = results.length
  const total = results.reduce((sum, result) => sum + result.list.length, 0)
  const activeList = !source
    ? results.flatMap(r => r.list.map(v => ({ ...v, siteName: r.siteName })))
    : results.find(r => r.siteKey === source)?.list ?? []

  return (
    <div className="tb-empty-page">
      <div className="tb-page-head tb-results-head">
        {onBack ? (
          <button className="pk-iconbtn pk-iconbtn--sm" title="返回" aria-label="返回" onClick={onBack} dangerouslySetInnerHTML={{ __html: pkIcon('back') }} />
        ) : null}
        <div>
          <h2 className="tb-page-title" title={keyword}>「{keyword}」</h2>
          {(!searching || total > 0) && <p className="tb-muted">
            {searching ? <span className="pk-loading-state is-compact" role="status">搜索中…（{doneCount} 站已返回）</span> : `${doneCount} 站命中 · 共 ${total} 条`}
          </p>}
        </div>
        <select className="tb-content-picker" aria-label="筛选搜索结果来源" value={source} onChange={event => setSource(event.target.value)}>
          <option value="">全部来源（{total}）</option>
          {results.map(result => (
            <option key={result.siteKey} value={result.siteKey}>{result.siteName}（{result.list.length}）</option>
          ))}
        </select>
      </div>
      {searching && !total && <div className="pk-loading-state" role="status">正在搜索影片…</div>}
      <div className="tb-grid">
        {activeList.slice(0, 300).map((v, i) => (
          <Card
            key={`${v.siteKey}-${v.vod_id}-${i}`}
            item={v}
            sub={v.siteName}
            onOpen={() => {
              // 网盘条目：vod_id 形如 file:<sign>:<path>，直接取直链播放
              if (v.siteKey?.startsWith('openlist:')) {
                void call('openlist.play', [v.siteKey.slice(9), decodeURIComponent(v.vod_id.replace(/^file:[^:]*:/, ''))], { timeoutMs: 30_000 })
                  .then(play => window.open(play.url, '_blank'))
                  .catch(e => alert(pluginErrorMessage(e, '网盘播放失败，请检查网盘授权后重试。')))
                return
              }
              onOpenVod(v)
            }}
          />
        ))}
      </div>
      {!searching && !activeList.length ? <Empty title="暂无搜索结果" hint="试试缩短关键词，或搜索影片的其他名称。" /> : null}
    </div>
  )
}
