/**
 * 服务页：列出系统服务，可启动、停止、重新启动、修改启动类型。
 * 每个写操作都经后端原生确认，需要管理员时弹系统授权框。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { act, backendMethods, call } from '../backend'
import { PowerIcon, RefreshIcon } from '../icons'
import type { ServiceInfo } from '../../shared/contracts'

export function ServicesPage({ search }: { search: string }) {
  const [services, setServices] = useState<ServiceInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [hideSystem, setHideSystem] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setServices(await call<ServiceInfo[]>(backendMethods.servicesList))
    } catch (err) {
      setError(pluginErrorMessage(err, '无法读取系统服务，请刷新列表。'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    return services.filter(item => {
      if (hideSystem && /^com\.apple\.|^org\./.test(item.id)) return false
      if (!query) return true
      return item.id.toLowerCase().includes(query) || item.displayName.toLowerCase().includes(query)
    })
  }, [services, search, hideSystem])

  const run = useCallback(async (id: string, method: string, args: unknown[]) => {
    setBusy(id)
    try {
      const result = await act(method, args)
      if (!result.ok && !result.cancelled) setError(pluginErrorMessage(result.message, '操作失败，请刷新列表核对服务状态。'))
      if (result.ok) await load()
    } catch (err) {
      setError(pluginErrorMessage(err, '操作失败，请刷新列表核对服务状态。'))
    } finally {
      setBusy(null)
    }
  }, [load])

  return (
    <div className="tm-page" style={{ gridTemplateRows: 'auto minmax(0, 1fr)' }}>
      <div className="tm-toolbar">
        <button type="button" className="tm-icon-btn" onClick={() => void load()} disabled={loading} aria-label="刷新" title="刷新">
          <RefreshIcon size={16} />
        </button>
        <label className="tm-toggle">
          <button type="button" className={`tm-switch${hideSystem ? ' on' : ''}`} onClick={() => setHideSystem(value => !value)} aria-pressed={hideSystem} />
          隐藏系统服务
        </label>
        <span className="tm-card-meta">{filtered.length} 项</span>
        {error ? <span className="tm-card-meta" style={{ color: 'var(--danger, #c54f46)' }}>{error}</span> : null}
      </div>
      <div className="tm-card" style={{ minHeight: 0 }}>
        <div className="tm-card-body tm-scroll">
          <table className="tm-table">
            <colgroup>
              <col style={{ width: '34%' }} />
              <col style={{ width: '10%' }} />
              <col style={{ width: '12%' }} />
              <col style={{ width: '14%' }} />
              <col style={{ width: '30%' }} />
            </colgroup>
            <thead>
              <tr>
                <th>服务</th>
                <th className="num">PID</th>
                <th>状态</th>
                <th>启动类型</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {filtered.map(item => (
                <tr key={item.id}>
                  <td title={item.description ?? item.id}>{item.displayName}</td>
                  <td className="num mono">{item.pid ?? '—'}</td>
                  <td>
                    <span className={`tm-state ${item.state === 'running' ? 'running' : item.state === 'stopped' ? 'stopped' : 'other'}`}>
                      <span className="tm-state-dot" />{stateLabel(item.state)}
                    </span>
                  </td>
                  <td>{item.startKindLabel ?? startKindLabel(item.startKind)}</td>
                  <td>
                    <span className="tm-row-actions">
                      {item.state === 'running'
                        ? <button type="button" className="tm-btn" disabled={busy === item.id} onClick={() => void run(item.id, backendMethods.serviceAction, [item.id, 'stop'])}>停止</button>
                        : <button type="button" className="tm-btn" disabled={busy === item.id} onClick={() => void run(item.id, backendMethods.serviceAction, [item.id, 'start'])}>启动</button>}
                      <button type="button" className="tm-btn" disabled={busy === item.id} onClick={() => void run(item.id, backendMethods.serviceAction, [item.id, 'restart'])}>
                        <PowerIcon size={12} />重启
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!filtered.length && loading && <div className="pk-loading-state" role="status">正在读取服务…</div>}
          {!filtered.length && !loading && !error ? <div className="pk-empty-state" role="status"><span className="tm-empty-title">没有匹配的服务</span></div> : null}
        </div>
      </div>
    </div>
  )
}

function stateLabel(state: ServiceInfo['state']): string {
  return state === 'running' ? '正在运行' : state === 'stopped' ? '已停止' : state === 'starting' ? '正在启动' : state === 'stopping' ? '正在停止' : '其他'
}

function startKindLabel(kind: ServiceInfo['startKind']): string {
  return kind === 'auto' ? '自动' : kind === 'manual' ? '手动' : kind === 'disabled' ? '禁用' : '—'
}
