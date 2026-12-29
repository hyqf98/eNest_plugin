import { useCallback, useEffect, useMemo, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { call, removeSource } from '../js/api.js'
import { notifyError, notifyOk } from '../js/notify.js'
import { ErrorBox, Loading, RefreshButton } from './widgets.jsx'

/** 书源页：源仓库（内置+在线合并单列表，tag 区分，已装置顶）+ 手动导入 */
export function SourcesPage({ sources, onChanged, onRefresh }) {
  const [adding, setAdding] = useState(false)

  return (
    <div className="nh-sources">
      <div hidden={adding}><RepoSection onAdd={() => setAdding(true)} sources={sources} onChanged={onChanged} onRefresh={onRefresh} /></div>
      <ImportSection open={adding} onClose={() => setAdding(false)} onChanged={onChanged} />
    </div>
  )
}

/* ---------------- 源仓库（合并列表） ---------------- */
function RepoSection({ onAdd, sources, onChanged, onRefresh }) {
  const [builtin, setBuiltin] = useState([])
  const [remote, setRemote] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyName, setBusyName] = useState('')

  const reload = useCallback(async (includeInstalled = false) => {
    setLoading(true); setError('')
    try {
      const [bl, rm] = await Promise.all([
        call('sources.builtinList').then(l => l ?? [], () => []),
        call('sources.repos').then(async repoList => {
          const results = await Promise.allSettled(repoList.map(r =>
            call('sources.repoIndex', [r.url]).then(entries => entries.map(e => ({ ...e, origin: r.name })))
          ))
          return results.flatMap(r => r.status === 'fulfilled' ? r.value : [])
        }),
        // 首屏由应用读取已装书源，手动刷新时等待仓库和本地列表都完成。
        includeInstalled && onRefresh(),
      ])
      setBuiltin(bl)
      setRemote(rm)
    } catch (e) {
      notifyError(e)
      setError('在线仓库拉取失败')
    } finally {
      setLoading(false)
    }
  }, [onRefresh])

  useEffect(() => {
    void reload()
  }, [reload])

  // 合并条目：内置在前；按显示名去重，内置优先；已装置顶
  const entries = useMemo(() => {
    const byName = new Map()
    for (const b of builtin) {
      if (!b.name) continue
      byName.set(b.name, {
        name: b.name, version: b.version || '', description: b.group || '', url: '',
        builtinKey: b.key, origin: '内置',
      })
    }
    for (const e of remote) {
      if (!e.name || byName.has(e.name)) continue
      byName.set(e.name, { ...e, origin: e.origin || '在线' })
    }
    const list = [...byName.values()]
    const installedNames = new Set(sources.map(s => s.name))
    const installedKeys = new Set(sources.map(s => s.key))
    return list.sort((a, b) => {
      const aOn = installedNames.has(a.name) || (a.builtinKey && installedKeys.has(a.builtinKey)) ? 0 : 1
      const bOn = installedNames.has(b.name) || (b.builtinKey && installedKeys.has(b.builtinKey)) ? 0 : 1
      return aOn - bOn
    })
  }, [builtin, remote, sources])

  const uninstall = async (key) => {
    setBusyName(key); setError('')
    try {
      await removeSource(key)
      await onChanged()
    } catch (e) {
      notifyError(e)
    } finally { setBusyName('') }
  }

  const install = async (entry) => {
    setBusyName(entry.name); setError('')
    try {
      if (entry.builtinKey) {
        await call('sources.installBuiltinOne', [entry.builtinKey])
        notifyOk('已安装 ' + entry.name)
      }
      else {
        // 在线仓库条目：整仓批量导入（按 bookSourceUrl 去重幂等）
        const result = await call('sources.installFromUrl', [entry.url])
        reportImport(result)
      }
      await onChanged()
    } catch (e) {
      notifyError(e)
    } finally { setBusyName('') }
  }

  const installedCount = sources.length

  return (
    <section className="nh-src-card">
      <h3 className="nh-repo-title">书源仓库{installedCount ? <span className="pk-muted nh-src-count">已装 {installedCount}</span> : null}
        <button type="button" className="pk-btn pk-btn-sm" onClick={onAdd} disabled={!!busyName}>手动导入</button>
        <RefreshButton label="刷新书源仓库" disabled={loading || !!busyName} onClick={() => void reload(true)} />
      </h3>
      <p className="pk-muted nh-note">兼容 Legado（阅读3.0）书源格式：仓库导入为整仓批量，自动按源地址去重。</p>
      {loading && <Loading compact label="正在加载书源…" />}
      {error && <ErrorBox message={error} onRetry={() => void reload()} />}
      {!loading && !error && (
        <ul className="nh-repo-list">
          {entries.map(e => {
            const installed = sources.find(s => s.name === e.name || (e.builtinKey && s.key === e.builtinKey))
            return (
              <li className="nh-repo-row" key={e.builtinKey || e.url + e.originUrl}>
                <div className="nh-src-info">
                  <span className="nh-src-name">
                    {e.name}
                    <span className="pk-badge nh-origin-tag">{e.origin}</span>
                  </span>
                  <span className="nh-src-meta pk-muted">
                    {installed ? `已装 · ${installed.group || '无分组'}` : (e.description || '')}
                  </span>
                </div>
                <div className="nh-src-actions">
                  {!installed && (
                    <button className="pk-btn pk-btn-sm" disabled={!!busyName} onClick={() => void install(e)}>
                      {busyName === e.name ? <><span className="enest-runner" aria-hidden="true" />处理中…</> : e.builtinKey ? '安装' : '导入整仓'}
                    </button>
                  )}
                  {installed && (
                    <button type="button" className="pk-iconbtn pk-iconbtn--sm"
                      aria-label={`${installed.name}的更多操作`}
                      title="更多操作" aria-haspopup="menu"
                      disabled={!!busyName}
                      onClick={event => window.PluginKit.openMenu(event.currentTarget, [
                        { key: 'update', label: e.builtinKey ? '重装' : '导入整仓', onSelect: () => void install(e) },
                        { key: 'uninstall', label: '卸载', danger: true, onSelect: () => {
                          if (confirm(`卸载书源「${installed.name}」？\n\n将同时清除该书源的书架记录、阅读历史、进度和离线缓存。`)) void uninstall(installed.key)
                        } },
                      ], null, { align: 'end', ariaLabel: `${installed.name}的更多操作` })}
                      dangerouslySetInnerHTML={{ __html: pkIcon('more') }}
                    />
                  )}
                </div>
              </li>
            )
          })}
          {!entries.length && <li className="pk-empty-state is-compact"><span>仓库为空</span></li>}
        </ul>
      )}
    </section>
  )
}

// 服务端以源地址去重，成功数包含已存在的条目。
function reportImport(result) {
  const message = '成功处理 ' + result.installed + ' 个书源，失败 ' + result.failed + ' 个'
  if (result.failed) notifyError(new Error(message))
  else notifyOk(message)
}

/* ---------------- 手动导入 ---------------- */
function ImportSection({ open, onChanged, onClose }) {
  const [mode, setMode] = useState('url')  // url | text
  const [url, setUrl] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!open) return null

  const submit = async () => {
    setBusy(true); setError('')
    try {
      const r = mode === 'url'
        ? await call('sources.installFromUrl', [url.trim()])
        : await call('sources.installFromText', [text])
      reportImport(r)
      if (!r.failed) {
        if (mode === 'url') setUrl('')
        else setText('')
        onClose()
      }
      await onChanged()
    } catch (e) {
      notifyError(e)
      setError('导入失败')
    } finally { setBusy(false) }
  }

  return (
    <section className="nh-src-card">
      <h3>导入书源</h3>
      {mode === 'url' ? (
        <form className="nh-import-form" onSubmit={e => { e.preventDefault(); void submit() }}>
          <input
            className="pk-input"
            type="url"
            placeholder="书源 JSON 地址（对象或数组）"
            autoFocus disabled={busy}
            value={url}
            onChange={e => setUrl(e.target.value)}
            aria-label="书源地址"
          />
          <button className="pk-btn pk-btn-primary" type="submit" disabled={busy || !url.trim()}>
            {busy ? <><span className="enest-runner" aria-hidden="true" />导入中…</> : '导入'}
          </button>
          <button type="button" className="pk-btn" disabled={busy} onClick={onClose}>取消</button>
          <button type="button" className="pk-btn" disabled={busy} onClick={() => setMode('text')}>粘贴 JSON</button>
        </form>
      ) : (
        <form className="nh-import-form" onSubmit={e => { e.preventDefault(); void submit() }}>
          <textarea
            className="pk-input"
            rows={4}
            placeholder="粘贴 Legado 书源 JSON（单个对象或数组，可批量）"
            autoFocus disabled={busy}
            value={text}
            onChange={e => setText(e.target.value)}
            aria-label="书源 JSON"
          />
          <button className="pk-btn pk-btn-primary" type="submit" disabled={busy || !text.trim()}>
            {busy ? <><span className="enest-runner" aria-hidden="true" />导入中…</> : '导入'}
          </button>
          <button type="button" className="pk-btn" disabled={busy} onClick={onClose}>取消</button>
          <button type="button" className="pk-btn" disabled={busy} onClick={() => setMode('url')}>改用地址</button>
        </form>
      )}
      {error && <ErrorBox message={error} />}
    </section>
  )
}
