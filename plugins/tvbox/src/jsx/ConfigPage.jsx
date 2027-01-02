import { useCallback, useEffect, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { call, clearHistory, loadFavorites, loadHistory, removeHistoryEntry } from '../js/api.js'
import { extractQuality, isQualityOnly } from './HomePage.jsx'
import { Empty, ErrorBox, useKit } from './widgets.jsx'
import { Switch } from '../ui/index.jsx'

/** 配置/设置页：数据源直接展开（当前配置的全部站点，可启停）+ 配置地址管理 + 多仓线路 */
export function ConfigPage({ onConfigChanged }) {
  const [list, setList] = useState([])
  const [siteList, setSites] = useState(null)
  const sites = siteList ?? []
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [depot, setDepot] = useState(null)   // 多仓线路选择
  const [notice, setNotice] = useState('')
  const kit = useKit()

  const refresh = useCallback(async () => {
    setError('')
    try {
      setList(await call('config.list'))
      const current = await call('config.current')
      setNotice(current?.notice ?? '')
      setSites(await call('site.list'))
    } catch (e) {
      setError(e?.message || String(e))
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const addConfig = async () => {
    if (!url.trim() || busy) return
    setBusy(true); setError('')
    try {
      const result = await call('config.add', [url.trim(), name.trim()], { timeoutMs: 90_000 })
      if (result?.depot?.length && !result?.id) {
        // 多仓入口：展示线路选择
        setDepot(result.depot)
      } else {
        await call('config.use', [result.id])
        setUrl(''); setName(''); setAdding(false)
        onConfigChanged?.()
      }
      await refresh()
    } catch (e) {
      setError(e?.message || String(e))
    } finally {
      setBusy(false)
    }
  }

  const useDepotLine = async lineUrl => {
    setBusy(true); setError('')
    try {
      const result = await call('config.add', [lineUrl, ''], { timeoutMs: 90_000 })
      if (result?.id) await call('config.use', [result.id])
      setDepot(null); setUrl(''); setAdding(false)
      onConfigChanged?.()
      await refresh()
    } catch (e) {
      setError(e?.message || String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="tb-body tb-empty-page tb-config-page">
      <div className="tb-config-head">
        <div>
          <h2 className="tb-page-title">数据源</h2>
          <p className="tb-muted">{sites.length ? `${sites.length} 个站点，可单独启用或停用。` : '从配置地址导入后可逐个管理站点。'}</p>
        </div>
        <button className="pk-btn pk-btn-sm" onClick={() => setAdding(!adding)}>
          <span className="tb-btn-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(adding ? 'close' : 'plus') }} />
          {adding ? '取消添加' : '添加数据源'}
        </button>
      </div>
      <ErrorBox error={error} onRetry={refresh} />
      {notice ? <div className="tb-error">{notice}</div> : null}

      {adding ? (
        <div className="tb-config-import">
          <input className="pk-input tb-flat-input" aria-label="数据源配置地址" placeholder="配置地址 https://…/tvbox.json" value={url} onChange={e => setUrl(e.target.value)} />
          <input className="pk-input tb-flat-input" aria-label="数据源名称" placeholder="名称（可选）" value={name} onChange={e => setName(e.target.value)} />
          <button className="pk-btn pk-btn-primary" disabled={busy || !url.trim()} onClick={addConfig}>{busy ? <><span className="enest-runner" aria-hidden="true" />导入中…</> : '导入'}</button>
        </div>
      ) : null}

      {depot ? (
        <div className="tb-config-list tb-config-list--pad">
          <h3>多仓线路</h3>
          {depot.map((line, i) => (
            <div key={i} className="tb-config-item">
              <div className="tb-config-copy">
                <div className="name">{line.name}</div>
                <div className="url">{line.url}</div>
              </div>
              <button className="pk-btn pk-btn-sm" disabled={busy} onClick={() => useDepotLine(line.url)}>使用</button>
            </div>
          ))}
        </div>
      ) : null}

      <div className="tb-config-list">
        {list.some(c => c.url) ? <h3>已导入的配置</h3> : null}
        {list.filter(c => c.url).map(c => (
          <div key={c.id} className={`tb-config-item${c.current ? ' is-current' : ''}`}>
            <div className="tb-config-copy">
              <div className="name">{c.name}{c.current ? '（当前）' : ''}</div>
              <div className="url">{c.url} · {c.sites} 站点</div>
            </div>
            <div className="tb-config-item-actions">
              {!c.current ? <button className="pk-btn pk-btn-sm" onClick={async () => { try { await call('config.use', [c.id]); onConfigChanged?.(); await refresh() } catch (e) { setError(e?.message || String(e)) } }}>切换</button> : null}
              {c.current ? <button className="pk-btn pk-btn-sm" onClick={async () => { try { await call('config.reload'); onConfigChanged?.(); await refresh() } catch (e) { setError(e?.message || String(e)) } }}>重载</button> : null}
            <button className="pk-iconbtn pk-iconbtn--sm" data-tone="danger" title="删除配置" aria-label="删除" onClick={async () => {
              if (!window.confirm(`删除配置「${c.name}」？`)) return
              try { await call('config.remove', [c.id]); onConfigChanged?.(); await refresh() } catch (e) { setError(e?.message || String(e)) }
            }} dangerouslySetInnerHTML={{ __html: pkIcon('trash') }} />
            </div>
          </div>
        ))}
      </div>
      {!siteList && !error && <div className="pk-loading-state" role="status">正在读取站点…</div>}
      <div className="tb-config-list">
        {sites.length > 0 ? <h3>站点</h3> : null}
        {sites.map(s => (
          <div key={s.key} className="tb-config-item">
            <div className="tb-config-copy">
              <div className="name">{s.name}</div>
              <div className={`url${s.error ? ' is-error' : ''}`}>
                {s.error
                  ? <span className="tb-config-error"><span className="tb-btn-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('warn') }} />{pluginErrorMessage(s.error, '站点加载失败，请检查数据源配置。')}</span>
                  : `t${s.type}${s.searchable !== 0 ? ' · 可搜索' : ' · 仅浏览'}`}
              </div>
            </div>
            {s.changeable !== 0 ? (
              <Switch
                aria-label={`启用 ${s.name}`}
                checked={!s.disabled}
                onCheckedChange={async enabled => {
                  const disabled = !enabled
                  setSites(prev => prev.map(x => x.key === s.key ? { ...x, disabled } : x))
                  try { await call('site.setEnabled', [s.key, disabled]) } catch (err) { kit?.toast(err?.message || String(err), 'error') }
                }}
              />
            ) : null}
          </div>
        ))}
        {siteList && !sites.length && !error ? <Empty title="暂无数据源" hint="点击「添加数据源」导入配置地址。" /> : null}
      </div>
    </div>
  )
}

/** 收藏 / 历史：卡片墙（封面 + 副行；历史按时间倒序，点卡片续播/进详情） */
export function ListPage({ mode, onModeChange, onOpenVod, onPlayResume }) {
  const [list, setList] = useState(null)
  const [error, setError] = useState('')
  const refresh = useCallback(async () => {
    setError('')
    try {
      const raw = mode === 'history' ? await loadHistory() : await loadFavorites()
      // 历史按观看时间倒序（saveHistoryEntry 头插已近似，这里显式按 at 排序兜底）
      setList([...raw].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)))
    } catch (e) {
      setError(e?.message || String(e))
    }
  }, [mode])

  useEffect(() => { setList(null); void refresh() }, [refresh])

  return (
    <div className="tb-body tb-empty-page tb-library-page" data-library={mode}>
      <div className="tb-library-meta">
        <select className="tb-content-picker" aria-label="我的影视" value={mode} onChange={event => onModeChange(event.target.value)}>
          <option value="keep">我的收藏</option>
          <option value="history">观看历史</option>
        </select>
        {list && <span className="tb-muted">{list.length} 部</span>}
        {mode === 'history' && list?.length > 0 && (
          <button className="pk-iconbtn pk-iconbtn--sm" data-tone="danger" title="清空历史" aria-label="清空历史"
            onClick={async () => { await clearHistory(); await refresh() }} dangerouslySetInnerHTML={{ __html: pkIcon('trash') }} />
        )}
      </div>
      <ErrorBox error={error} onRetry={refresh} />
      {list ? (
        <>
          <div className="tb-grid">
            {list.map(h => (
              <ListCard
                key={`${h.siteKey}-${h.vodId}`}
                item={h}
                mode={mode}
                onOpen={() => (mode === 'history' ? onPlayResume?.(h) : onOpenVod?.(h))}
                onRemove={mode === 'history' ? async e => { e.stopPropagation(); await removeHistoryEntry(h.siteKey, h.vodId); await refresh() } : null}
              />
            ))}
          </div>
          {!list.length ? <Empty title={mode === 'history' ? '暂无观看记录' : '暂无收藏'}
            hint={mode === 'history' ? '开始播放后，观看进度会自动保存。' : '在影片详情页点击收藏，即可添加。'} /> : null}
        </>
      ) : !error && <div className="pk-loading-state" role="status">正在加载列表…</div>}
    </div>
  )
}

/** 历史/收藏卡片：封面 + 名称 + 副行（历史：看到哪集/进度；收藏：站点/备注） */
function ListCard({ item, mode, onOpen, onRemove }) {
  const [src, setSrc] = useState('')
  const [hover, setHover] = useState(false)
  useEffect(() => {
    let alive = true
    void import('../js/api.js').then(async ({ loadPoster }) => {
      const url = await loadPoster(item.vodPic, item.siteKey)
      if (alive) setSrc(url)
    })
    return () => { alive = false }
  }, [item.vodPic, item.siteKey])
  const sub = mode === 'history'
    ? [item.episodeName, item.positionSec > 10 ? `看到 ${Math.floor(item.positionSec / 60)} 分` : '', item.siteName].filter(Boolean).join(' · ')
    : [item.siteName, item.remarks].filter(Boolean).join(' · ')
  return (
    <div
      className="tb-card"
      role="button"
      tabIndex={0}
      onKeyDown={event => {
        if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          onOpen()
        }
      }}
      onClick={onOpen}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      title={item.vodName}
    >
      <div className="tb-card-poster">
        {src ? <img src={src} alt={item.vodName} loading="lazy" /> : <div className="tb-card-fallback" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('film') }} />}
        {(() => {
          const q = item.quality ? { label: item.quality, cls: item.quality === 'HD' ? 'hd' : '' } : extractQuality(item.vodName, item.remarks)
          return q ? <span className={`tb-card-quality ${q.cls}`}>{q.label}</span> : null
        })()}
        {mode === 'history' && item.positionSec > 10 ? <span className="tb-card-remark">{item.episodeName || Math.floor(item.positionSec / 60) + '分'}</span> : null}
        {mode === 'keep' && item.remarks && !isQualityOnly(item.remarks) ? <span className="tb-card-remark">{item.remarks}</span> : null}
        {hover && onRemove ? (
          <button
            className="tb-card-remove"
            aria-label="移除该记录"
            title="移除该记录"
            onClick={e => { e.stopPropagation(); void onRemove(e) }}
          dangerouslySetInnerHTML={{ __html: pkIcon('close') }} />
        ) : null}
      </div>
      <div className="tb-card-info">
        {mode === 'history' && <span className="tb-resume" aria-label="继续播放" dangerouslySetInnerHTML={{ __html: pkIcon('play', 17) }} />}
        <div className="tb-card-name">{item.vodName || item.vod_name}</div>
        {sub ? <div className="tb-card-sub">{sub}</div> : null}
        <div className="tb-card-sub is-muted">{formatDate(item.at)}</div>
      </div>
    </div>
  )
}

/** 收藏/历史卡片的日期：中文习惯的年月日，无效时间不显示 */
function formatDate(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
}
