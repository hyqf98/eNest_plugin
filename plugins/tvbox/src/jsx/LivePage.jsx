import { useEffect, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { call } from '../js/api.js'
import { createPlayer } from '../js/player.js'
import { Empty, useKit } from './widgets.jsx'

/** 直播页可按分组或关键词选择频道，小窗里将频道列表移至画面下方。 */
export function LivePage({ onBack, onGoConfig }) {
  const [sources, setSources] = useState([])
  const [sourceIndex, setSourceIndex] = useState(0)
  const [groups, setGroups] = useState([])
  const [groupIndex, setGroupIndex] = useState(0)
  const [channelKey, setChannelKey] = useState('')
  const [lineIndex, setLineIndex] = useState(0)
  const [filter, setFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const containerRef = useRef(null)
  const artRef = useRef(null)
  const kit = useKit()

  // 直播源列表
  useEffect(() => {
    void (async () => {
      try {
        const result = await call('live.list')
        setSources(result.sources ?? [])
        if (result.inlineGroups?.length) setGroups(result.inlineGroups)
        if (result.inlineGroups?.length || !result.sources?.length) setLoading(false)
      } catch (e) {
        setError(e?.message || String(e))
        setLoading(false)
      }
    })()
  }, [])

  // 快速切换来源时，旧请求的分组和错误都不能覆盖已选来源。
  useEffect(() => {
    if (!sources.length || groups.length) return
    let active = true
    void (async () => {
      setLoading(true)
      setError('')
      try {
        const list = await call('live.groups', [sourceIndex], { timeoutMs: 60_000 })
        if (!active) return
        setGroups(list)
        setGroupIndex(0)
      } catch (e) {
        if (active) setError(e?.message || String(e))
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => { active = false }
  }, [sources, sourceIndex, groups.length])

  const group = groups[groupIndex]
  const channels = (group?.channels ?? []).filter(c => !filter || c.name.toLowerCase().includes(filter.toLowerCase()))
  const channel = group?.channels.find(c => `${groupIndex}:${c.name}` === channelKey)
  const url = channel?.urls?.[lineIndex % (channel?.urls?.length || 1)]

  // 播放当前频道（Artplayer + hls，url 变化重建）
  useEffect(() => {
    if (!url || !containerRef.current) return
    artRef.current?.destroy()
    const art = createPlayer({
      container: containerRef.current,
      url,
      kind: /\.m3u8(\?|$)/i.test(url) ? 'hls' : 'mp4',
      live: true,
      onError: (msg) => setError(`${msg}（可尝试切换线路）`),
    })
    artRef.current = art
    return () => { artRef.current?.destroy(); artRef.current = null }
  }, [url])

  useEffect(() => () => { artRef.current?.destroy() }, [])

  if (!sources.length && !groups.length) {
    if (loading) return <div className="pk-loading-state" role="status">正在加载直播源…</div>
    return (
      <Empty title={error ? '无法加载直播源' : '暂无直播源'} hint={error ? pluginErrorMessage(error, '请检查直播源配置后重试。') : '请在设置中导入含直播频道的配置。'}>
        <button className="pk-btn pk-btn-primary" onClick={onGoConfig}>管理数据源</button>
      </Empty>
    )
  }

  return (
    <div className="tb-live">
      <div className="tb-live-video">
        <div ref={containerRef} className="tb-player-art" />
        {!channel && !error ? <div className="tb-player-center tb-live-hint">选择频道开始观看</div> : null}
        {error ? (
          <div className="tb-player-center">
            <div className="tb-live-error-text">{pluginErrorMessage(error, '直播加载失败，请切换频道或线路。')}</div>
            <div className="tb-live-error-actions">
              {channel && channel.urls.length > 1 ? <button className="tb-player-icon-btn" onClick={() => { setError(''); setLineIndex(i => i + 1) }}>换线路（{(lineIndex + 1) % channel.urls.length + 1}/{channel.urls.length}）</button> : null}
              <button className="pk-iconbtn pk-iconbtn--sm" title="返回列表" aria-label="返回列表" onClick={() => { setError(''); setChannelKey('') }} dangerouslySetInnerHTML={{ __html: pkIcon('back') }} />
              <button className="tb-player-icon-btn" onClick={() => onBack?.()}>退出直播</button>
            </div>
          </div>
        ) : null}
        {channel ? (
          <div className="tb-live-osd">
            <span className="tb-live-osd-name">{channel.name}</span>
            {channel.urls.length > 1 ? <button className="tb-player-icon-btn" onClick={() => setLineIndex(i => i + 1)}>线路 {lineIndex % channel.urls.length + 1}/{channel.urls.length}</button> : null}
            <button className="tb-player-icon-btn" onClick={() => onBack?.()}>退出</button>
          </div>
        ) : null}
      </div>
      <div className="tb-live-sidebar">
        <div className="tb-live-groups">
          {sources.length > 1 ? (
            <select
              className="tb-live-search tb-live-source"
              aria-label="直播源"
              value={sourceIndex}
              onChange={e => {
                setLoading(true)
                setSourceIndex(Number(e.target.value))
                setGroups([])
                setChannelKey('')
              }}
            >
              {sources.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
            </select>
          ) : null}
          {groups.map((g, i) => (
            <button
              type="button"
              key={`${g.name}-${i}`}
              aria-pressed={i === groupIndex}
              className={`tb-live-group-item glass-nav-item${i === groupIndex ? ' pk-active' : ''}`}
              onClick={() => { setGroupIndex(i); setChannelKey('') }}
            >
              {g.name}
            </button>
          ))}
        </div>
        <div className="tb-live-channels">
          <input className="pk-input tb-live-search" aria-label="过滤频道名" placeholder="过滤频道名…" value={filter} onChange={e => setFilter(e.target.value)} />
          {loading && !groups.length && <div className="pk-loading-state" role="status">正在加载频道…</div>}
          {channels.map((c, i) => {
            const key = `${groupIndex}:${c.name}`
            return (
              <button
                type="button"
                key={`${c.name}-${i}`}
                aria-pressed={key === channelKey}
                className={`tb-live-channel${key === channelKey ? ' is-playing' : ''}`}
                onClick={() => { setChannelKey(key); setLineIndex(0); setError('') }}
              >
                <span>{c.name}</span>
                {c.urls.length > 1 ? <span className="tb-muted">{c.urls.length} 线路</span> : null}
              </button>
            )
          })}
          {!loading && !channels.length ? <div className="pk-empty-state is-compact" role="status"><span>没有频道{filter ? `匹配「${filter}」` : ''}</span></div> : null}
        </div>
      </div>
    </div>
  )
}
