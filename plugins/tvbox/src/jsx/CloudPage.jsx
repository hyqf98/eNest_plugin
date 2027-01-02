import { useCallback, useEffect, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { call } from '../js/api.js'
import { Empty, ErrorBox, useKit } from './widgets.jsx'

/**
 * 网盘源页（OpenList/AList）：
 * - 添加站点（URL 探测 → 打开登录页 → 粘贴 token 回填校验）
 * - 账号记录持久化；401 过期标红提示重新授权
 * - 目录浏览（文件夹下钻 + 视频文件直接播放）
 */
export function CloudPage() {
  const [accounts, setAccounts] = useState(null)
  const [states, setStates] = useState({})
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [loginPrompt, setLoginPrompt] = useState(null)   // {id, loginUrl} 需要授权的账号
  const [browse, setBrowse] = useState(null)             // {account, path, items}
  const kit = useKit()

  const refresh = useCallback(async () => {
    setError('')
    try {
      const list = await call('openlist.accounts')
      if (!Array.isArray(list)) throw new Error('网盘列表加载失败，请重试')
      setAccounts(list)
      const checks = {}
      await Promise.all(list.map(async a => {
        try { checks[a.id] = await call('openlist.check', [a.id]) } catch { checks[a.id] = { state: 'error' } }
      }))
      setStates(checks)
    } catch (e) {
      setError(e?.message || String(e))
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const add = async () => {
    if (!url.trim() || busy) return
    setBusy(true); setError('')
    try {
      const account = await call('openlist.add', [url.trim(), token.trim(), name.trim()], { timeoutMs: 30_000 })
      setUrl(''); setName(''); setToken(''); setAdding(false)
      if (account.needLogin) setLoginPrompt(account)
      await refresh()
    } catch (e) {
      setError(e?.message || String(e))
    } finally {
      setBusy(false)
    }
  }

  const openFolder = async (account, path) => {
    setError('')
    try {
      const result = await call('openlist.list', [account.id, path, 1], { timeoutMs: 30_000 })
      setBrowse({ account, path, items: result.items ?? [] })
    } catch (e) {
      if (String(e?.message).includes('401')) {
        setStates(prev => ({ ...prev, [account.id]: { state: 'expired' } }))
        setLoginPrompt({ id: account.id })
      } else setError(e?.message || String(e))
    }
  }

  const playFile = async (account, path) => {
    try {
      const play = await call('openlist.play', [account.id, path], { timeoutMs: 30_000 })
      window.open(play.url, '_blank') // 简化：交给系统播放器/浏览器
    } catch (e) {
      if (String(e?.message).includes('401')) {
        setStates(prev => ({ ...prev, [account.id]: { state: 'expired' } }))
        setLoginPrompt({ id: account.id })
      } else kit?.toast(`播放失败：${e?.message || e}`, 'error')
    }
  }

  const submitToken = async () => {
    if (!loginPrompt || !token.trim()) return
    setBusy(true)
    try {
      await call('openlist.updateToken', [loginPrompt.id, token.trim()], { timeoutMs: 30_000 })
      setToken(''); setLoginPrompt(null)
      kit?.toast('授权成功')
      await refresh()
    } catch (e) {
      setError(e?.message || String(e))
    } finally {
      setBusy(false)
    }
  }

  const stateBadge = (id) => {
    const s = states[id]?.state
    if (s === 'ok') return <span className="tb-state is-ok">已授权</span>
    if (s === 'expired') return <span className="tb-state is-error">已过期（401），请重新授权</span>
    if (s === 'need-login') return <span className="tb-state">未授权（公开模式）</span>
    return null
  }

  return (
    <div className="tb-empty-page">
      <div className="tb-page-head">
        <div>
          <h2 className="tb-page-title">网盘源</h2>
          <p className="tb-muted">支持 OpenList 和 AList 站点</p>
        </div>
        <button className="pk-btn pk-btn-sm" onClick={() => setAdding(!adding)}>
          <span className="tb-btn-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(adding ? 'close' : 'plus') }} />
          {adding ? '取消' : '添加网盘'}
        </button>
      </div>
      <ErrorBox error={error} onRetry={refresh} />

      {adding ? (
        <div className="tb-cloud-form">
          <label className="tb-field">
            <span className="tb-field-label">站点地址</span>
            <input className="pk-input tb-flat-input" placeholder="https://pan.example.com" value={url} onChange={e => setUrl(e.target.value)} />
          </label>
          <label className="tb-field">
            <span className="tb-field-label">名称</span>
            <input className="pk-input tb-flat-input" placeholder="可选，默认取站点名" value={name} onChange={e => setName(e.target.value)} />
          </label>
          <label className="tb-field">
            <span className="tb-field-label">令牌</span>
            <input className="pk-input tb-flat-input" placeholder="可选，公开站点可留空" value={token} onChange={e => setToken(e.target.value)} />
          </label>
          <button className="pk-btn pk-btn-primary tb-cloud-form-submit" disabled={busy || !url.trim()} onClick={add}>{busy ? <><span className="enest-runner" aria-hidden="true" />验证中…</> : '添加'}</button>
        </div>
      ) : null}

      {!accounts && !error && <div className="pk-loading-state" role="status">正在读取网盘源…</div>}
      <div className="tb-config-list">
        {accounts?.map(a => (
          <div key={a.id} className="tb-config-item">
            <div className="tb-config-copy">
              <div className="name">{a.name}</div>
              <div className="url">{a.url}</div>
            </div>
            {stateBadge(a.id)}
            <div className="tb-config-item-actions">
              {states[a.id]?.state !== 'ok' && a.token ? (
                <button className="pk-btn pk-btn-sm" onClick={() => setLoginPrompt({ id: a.id })}>重新授权</button>
              ) : null}
              {!a.token ? (
                <button className="pk-btn pk-btn-sm" onClick={() => setLoginPrompt({ id: a.id })}>去授权</button>
              ) : null}
              <button className="pk-btn pk-btn-sm" onClick={() => openFolder(a, '/')}>浏览</button>
              <button className="pk-iconbtn pk-iconbtn--sm" data-tone="danger" title="删除网盘" aria-label="删除" onClick={async () => {
                if (!window.confirm(`删除网盘「${a.name}」？`)) return
                try { await call('openlist.remove', [a.id]); await refresh() } catch (e) { setError(e?.message || String(e)) }
              }} dangerouslySetInnerHTML={{ __html: pkIcon('trash') }} />
            </div>
          </div>
        ))}
        {accounts && !accounts.length && !error && !adding ? <Empty title="暂无网盘源" hint="添加网盘后，可在搜索中查看网盘内容。" /> : null}
      </div>

      {/* 登录/授权弹窗：打开登录页 + 粘贴 token */}
      {loginPrompt ? (
        <>
          <div className="tb-dialog-overlay" onClick={() => setLoginPrompt(null)} />
          <div className="tb-dialog glass-popover" role="dialog" aria-modal="true" aria-label="网盘授权">
            <div className="tb-dialog-head">
              <h3 className="tb-dialog-title">网盘授权</h3>
              <button className="pk-iconbtn pk-iconbtn--sm" title="关闭" aria-label="关闭" onClick={() => setLoginPrompt(null)} dangerouslySetInnerHTML={{ __html: pkIcon('close') }} />
            </div>
            <ol className="tb-dialog-steps">
              <li>点「打开登录页」，在浏览器登录你的网盘站点</li>
              <li>登录后进入 设置 → 其他 → 复制「令牌」</li>
              <li>粘贴到下方完成授权</li>
            </ol>
            <div className="tb-dialog-actions">
              <button className="pk-btn pk-btn-sm" onClick={async () => {
                try { const u = await call('openlist.loginUrl', [loginPrompt.id]); window.open(u, '_blank') } catch (e) { setError(e?.message || String(e)) }
              }}>打开登录页</button>
              <input className="pk-input tb-flat-input tb-dialog-input" autoFocus aria-label="访问令牌" placeholder="粘贴令牌" value={token} onChange={e => setToken(e.target.value)} />
              <button className="pk-btn pk-btn-primary" disabled={busy || !token.trim()} onClick={submitToken}>{busy ? <><span className="enest-runner" aria-hidden="true" />校验中…</> : '完成授权'}</button>
            </div>
          </div>
        </>
      ) : null}

      {/* 目录浏览弹层 */}
      {browse ? (
        <>
          <div className="tb-dialog-overlay" onClick={() => setBrowse(null)} />
          <div className="tb-dialog tb-dialog--wide glass-popover" role="dialog" aria-modal="true" aria-label="浏览网盘目录">
            <div className="tb-dialog-head">
              <h3 className="tb-dialog-title">{browse.account.name}</h3>
              <span className="tb-dialog-path">{browse.path}</span>
              <button className="pk-iconbtn pk-iconbtn--sm" title="关闭" aria-label="关闭" onClick={() => setBrowse(null)} dangerouslySetInnerHTML={{ __html: pkIcon('close') }} />
            </div>
            <div className="tb-dialog-body">
              {browse.items.map((f, i) => (
                <button type="button" key={`${f.name}-${i}`} className="tb-live-channel" onClick={() => {
                  const next = browse.path === '/' ? `/${f.name}` : `${browse.path}/${f.name}`
                  if (f.isDir) void openFolder(browse.account, next)
                  else void playFile(browse.account, next)
                }}>
                  <span className="tb-live-channel-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(f.isDir ? 'folder' : 'film') }} />
                  <span className="tb-live-channel-name">{f.name}</span>
                  {!f.isDir ? <span className="tb-muted">{f.sizeText}</span> : null}
                </button>
              ))}
              {!browse.items.length ? <div className="pk-empty-state is-compact"><span>空目录</span></div> : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}
