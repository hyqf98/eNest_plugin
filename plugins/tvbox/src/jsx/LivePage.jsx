import { useEffect, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { call } from '../js/api.js'
import { createPlayer } from '../js/player.js'
import { ErrorBox, useKit } from './widgets.jsx'

/** 直播页：左双栏（分组→频道，搜索过滤）+ 右侧 Artplayer；多线路循环切换 */
export function LivePage({ onBack }) {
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
      } catch (e) {
        setError(e?.message || String(e))
      }
    })()
  }, [])

  // 拉取源分组
  useEffect(() => {
    if (!sources.length || groups.length) return
    void (async () => {
      setLoading(true); setError('')
      try {
        const list = await call('live.groups', [sourceIndex], { timeoutMs: 60_000 })
        setGroups(list)
        setGroupIndex(0)
      } catch (e) {
        setError(e?.message || String(e))
      } finally {
        setLoading(false)
      }
    })()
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

  return (
    <div className="tb-live">
      <div className="tb-live-video">
        <div ref={containerRef} className="tb-player-art" />
        {!channel && !error ? <div className="tb-player-center tb-live-hint">选择左侧频道开始观看</div> : null}
        {error ? (
          <div className="tb-player-center">
            <div className="tb-live-error-text">{error}</div>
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
      <div className="tb-live-sidebar glass-surface">
        <div className="tb-live-groups">
          {sources.length > 1 ? (
            <select className="tb-live-search tb-live-source" value={sourceIndex} onChange={e => { setSourceIndex(Number(e.target.value)); setGroups([]); setChannelKey('') }}>
              {sources.map((s, i) => <option key={i} value={i}>{s.name}</option>)}
            </select>
          ) : null}
          {groups.map((g, i) => (
            <div key={`${g.name}-${i}`} className={`tb-live-group-item glass-nav-item${i === groupIndex ? ' pk-active' : ''}`} onClick={() => { setGroupIndex(i); setChannelKey('') }}>
              {g.name}
            </div>
          ))}
          {loading && !groups.length ? <div className="tb-live-loading"><span className="tb-loading-ring" aria-hidden="true" />加载分组…</div> : null}
        </div>
        <div className="tb-live-channels">
          <input className="pk-input tb-live-search" placeholder="过滤频道名…" value={filter} onChange={e => setFilter(e.target.value)} />
          {channels.map((c, i) => {
            const key = `${groupIndex}:${c.name}`
            return (
              <div key={`${c.name}-${i}`} className={`tb-live-channel${key === channelKey ? ' is-playing' : ''}`} onClick={() => { setChannelKey(key); setLineIndex(0); setError('') }}>
                <span>{c.name}</span>
                {c.urls.length > 1 ? <span className="tb-muted">{c.urls.length} 线路</span> : null}
              </div>
            )
          })}
          {!loading && !channels.length ? <div className="tb-live-loading">没有频道{filter ? `匹配「${filter}」` : ''}</div> : null}
        </div>
      </div>
    </div>
  )
}
