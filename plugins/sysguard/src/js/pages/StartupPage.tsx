/**
 * 启动页：列出开机启动项，可启用、禁用、删除。
 * 改动经后端原生确认，需要管理员时弹系统授权框。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { act, backendMethods, call } from '../backend'
import { RefreshIcon } from '../icons'
import type { StartupInfo } from '../../shared/contracts'

export function StartupPage({ search }: { search: string }) {
  const [items, setItems] = useState<StartupInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setItems(await call<StartupInfo[]>(backendMethods.startupList))
    } catch (err) {
      setError(pluginErrorMessage(err, '无法读取启动项，请刷新列表。'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return items
    return items.filter(item => item.name.toLowerCase().includes(query) || (item.command ?? '').toLowerCase().includes(query))
  }, [items, search])

  const run = useCallback(async (id: string, method: string, args: unknown[]) => {
    setBusy(id)
    try {
      const result = await act(method, args)
      if (!result.ok && !result.cancelled) setError(pluginErrorMessage(result.message, '操作失败，请刷新列表核对启动项。'))
      if (result.ok) await load()
    } catch (err) {
      setError(pluginErrorMessage(err, '操作失败，请刷新列表核对启动项。'))
    } finally {
      setBusy(null)
    }
  }, [load])

  return (
    <div className="tm-page" style={{ gridTemplateRows: 'auto minmax(0, 1fr)' }}>
      <div className="tm-toolbar">
        <button type="button" className="tm-icon-btn" onClick={() => void load()} disabled={loading} aria-label="刷新" title="刷新"><RefreshIcon size={16} /></button>
        <span className="tm-card-meta">{filtered.length} 项</span>
        {error ? <span className="tm-card-meta" style={{ color: 'var(--danger, #c54f46)' }}>{error}</span> : null}
      </div>
      <div className="tm-card" style={{ minHeight: 0 }}>
        <div className="tm-card-body tm-scroll">
          <table className="tm-table">
            <colgroup>
              <col style={{ width: '26%' }} />
              <col style={{ width: '20%' }} />
              <col style={{ width: '26%' }} />
              <col style={{ width: '18%' }} />
              <col style={{ width: '10%' }} />
            </colgroup>
            <thead>
              <tr><th>名称</th><th>位置</th><th>命令</th><th>状态</th><th aria-label="操作" /></tr>
            </thead>
            <tbody>
              {filtered.map(item => (
                <tr key={item.id}>
                  <td title={item.name}>{item.name}{item.missing ? <span className="tm-proc-exe">（文件不存在）</span> : null}</td>
                  <td>{item.location}</td>
                  <td title={item.command ?? ''} style={{ color: 'var(--text-3, #82888b)' }}>{item.command ?? '—'}</td>
                  <td>
                    <label className="tm-toggle">
                      <button
                        type="button"
                        className={`tm-switch${item.enabled ? ' on' : ''}`}
                        disabled={busy === item.id}
                        onClick={() => void run(item.id, backendMethods.startupEnable, [item.id, !item.enabled])}
                        aria-pressed={item.enabled}
                      />
                      {item.enabled ? '已启用' : '已禁用'}
                    </label>
                  </td>
                  <td>
                    <span className="tm-row-actions">
                      <button type="button" className="tm-btn danger" disabled={busy === item.id} onClick={() => void run(item.id, backendMethods.startupRemove, [item.id])}>删除</button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!filtered.length && loading && <div className="pk-loading-state" role="status">正在读取启动项…</div>}
          {!filtered.length && !loading && !error ? <div className="pk-empty-state" role="status"><span className="tm-empty-title">没有匹配的启动项</span></div> : null}
        </div>
      </div>
    </div>
  )
}
