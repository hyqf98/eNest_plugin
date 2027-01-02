/**
 * 连接页：端口视图按端口聚合占用进程，一键结束；连接视图列出全部网络连接。
 *
 * 端口视图解决「端口被谁占了、怎么马上腾出来」：同一端口可能有多条连接，
 * 聚合后一行一个端口，直接给出占用进程和结束按钮。
 * macOS 不支持断开单条连接，断开按钮置灰并说明原因，结束进程不受影响。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { act, backendMethods, call } from '../backend'
import { RefreshIcon } from '../icons'
import type { ConnectionInfo } from '../../shared/contracts'

interface ConnectionsPageProps {
  search: string
  platform: { canDisconnect: boolean } | null
  /** 返回是否真的结束了：取消授权或失败都算 false，页面据此决定要不要刷新和提示 */
  onKill: (process: { pid: number; name: string }) => Promise<boolean>
}

type ViewMode = 'ports' | 'connections'

/** 端口聚合行：同一端口上所有连接的进程去重后列出 */
interface PortRow {
  port: number
  protocol: 'TCP' | 'UDP'
  /** 该端口上的进程，按 PID 去重；同一进程多条连接只出现一次 */
  processes: { pid: number; name: string }[]
  /** 该端口上的连接总数，含同一进程的多条 */
  count: number
}

export function ConnectionsPage({ search, platform, onKill }: ConnectionsPageProps) {
  const [connections, setConnections] = useState<ConnectionInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [view, setView] = useState<ViewMode>('ports')
  const canDisconnect = platform?.canDisconnect === true

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setConnections(await call<ConnectionInfo[]>(backendMethods.connectionsList))
    } catch (err) {
      setError(pluginErrorMessage(err, '无法读取网络连接，请刷新列表。'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return connections
    return connections.filter(item =>
      String(item.localPort).includes(query) ||
      (item.pid != null && String(item.pid).includes(query)) ||
      (item.processName ?? '').toLowerCase().includes(query) ||
      item.localAddress.toLowerCase().includes(query),
    )
  }, [connections, search])

  /**
   * 按端口聚合。只收监听中的端口：出站连接的本地端口是系统临时分配的，
   * 查「谁占了端口」时没有意义。搜索词同时匹配端口号和进程名。
   */
  const ports = useMemo(() => {
    const query = search.trim().toLowerCase()
    const byPort = new Map<string, PortRow>()
    for (const item of connections) {
      if (item.state !== 'listen') continue
      const key = `${item.protocol}:${item.localPort}`
      const row = byPort.get(key) ?? { port: item.localPort, protocol: item.protocol, processes: [], count: 0 }
      row.count++
      if (item.pid != null && !row.processes.some(entry => entry.pid === item.pid)) {
        row.processes.push({ pid: item.pid, name: item.processName ?? `PID ${item.pid}` })
      }
      byPort.set(key, row)
    }
    const rows = [...byPort.values()].sort((a, b) => a.port - b.port || a.protocol.localeCompare(b.protocol))
    if (!query) return rows
    return rows.filter(row => String(row.port).includes(query) ||
      row.processes.some(entry => entry.name.toLowerCase().includes(query) || String(entry.pid).includes(query)))
  }, [connections, search])

  const kill = useCallback(async (process: { pid: number; name: string }, scope: 'one' | 'all' = 'one') => {
    const ok = await onKill(process)
    if (ok) await load()
    else if (scope === 'all') setError(`未能结束 ${process.name}`)
    return ok
  }, [load, onKill])

  /** 逐个结束：每个进程都要过宿主原生确认框，并发会连着弹一串。 */
  const killAll = useCallback(async (row: PortRow) => {
    setBusy('kill:all')
    try {
      for (const entry of row.processes) {
        await kill(entry, 'all')
      }
    } finally {
      setBusy(null)
    }
  }, [kill])

  const disconnect = useCallback(async (token: string) => {
    setBusy(token)
    try {
      const result = await act(backendMethods.connectionDisconnect, [token])
      if (!result.ok && !result.cancelled) setError(pluginErrorMessage(result.message, '断开失败，请刷新连接列表后重试。'))
      if (result.ok) await load()
    } catch (err) {
      setError(pluginErrorMessage(err, '断开失败，请刷新连接列表后重试。'))
    } finally {
      setBusy(null)
    }
  }, [load])

  const empty = view === 'ports' ? !ports.length : !filtered.length
  return (
    <div className="tm-page" style={{ gridTemplateRows: 'auto minmax(0, 1fr)' }}>
      <div className="tm-toolbar">
        <div className="tm-segment" role="tablist" aria-label="连接视图">
          <button type="button" role="tab" aria-selected={view === 'ports'} className={view === 'ports' ? 'active' : ''} onClick={() => setView('ports')}>端口</button>
          <button type="button" role="tab" aria-selected={view === 'connections'} className={view === 'connections' ? 'active' : ''} onClick={() => setView('connections')}>连接</button>
        </div>
        <button type="button" className="tm-icon-btn" onClick={() => void load()} disabled={loading} aria-label="刷新" title="刷新"><RefreshIcon size={16} /></button>
        <span className="tm-card-meta">{view === 'ports' ? `${ports.length} 个端口` : `${filtered.length} 条连接`}</span>
        {error ? <span className="tm-card-meta" style={{ color: 'var(--danger, #c54f46)' }}>{error}</span> : null}
      </div>
      <div className="tm-card" style={{ minHeight: 0 }}>
        <div className="tm-card-body tm-scroll">
          {view === 'ports' ? (
            <table className="tm-table tm-ports">
              <colgroup>
                <col style={{ width: '12%' }} />
                <col style={{ width: '8%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '48%' }} />
                <col style={{ width: '22%' }} />
              </colgroup>
              <thead>
                <tr><th>端口</th><th>协议</th><th className="num">连接数</th><th>占用进程</th><th aria-label="操作" /></tr>
              </thead>
              <tbody>
                {ports.map(row => (
                  <tr key={`${row.protocol}:${row.port}`}>
                    <td className="mono">{row.port}</td>
                    <td>{row.protocol}</td>
                    <td className="num">{row.count}</td>
                    <td>
                      <div className="tm-port-processes">
                        {row.processes.map(entry => (
                          <span key={entry.pid} className="tm-port-process">
                            <span className="tm-port-name">{entry.name}</span>
                            <span className="tm-port-pid mono">PID {entry.pid}</span>
                            <button
                              type="button"
                              className="tm-btn danger"
                              disabled={busy !== null}
                              title={`结束 ${entry.name}（PID ${entry.pid}）`}
                              onClick={() => { setBusy(`kill:${entry.pid}`); void kill(entry).finally(() => setBusy(null)) }}
                            >{busy === `kill:${entry.pid}` ? <><span className="enest-runner" aria-hidden="true" />结束中…</> : '结束进程'}</button>
                          </span>
                        ))}
                        {!row.processes.length ? <span className="tm-card-meta">未识别到进程</span> : null}
                      </div>
                    </td>
                    <td>
                      {row.processes.length > 1 ? (
                        <button
                          type="button"
                          className="tm-btn danger"
                          disabled={busy !== null}
                          title="结束这个端口上的全部进程"
                          onClick={() => void killAll(row)}
                        >全部结束</button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
          <table className="tm-table tm-connections">
            <colgroup>
              <col style={{ width: '18%' }} />
              <col style={{ width: '8%' }} />
              <col style={{ width: '8%' }} />
              <col style={{ width: '24%' }} />
              <col style={{ width: '24%' }} />
              <col style={{ width: '10%' }} />
              {canDisconnect && <col style={{ width: '8%' }} />}
            </colgroup>
            <thead>
              <tr><th>进程</th><th className="num">PID</th><th>协议</th><th>本地地址</th><th>远程地址</th><th>状态</th>{canDisconnect && <th aria-label="操作" />}</tr>
            </thead>
            <tbody>
              {filtered.map(item => (
                <tr key={item.token}>
                  <td>{item.processName ?? '—'}</td>
                  <td className="num mono">{item.pid ?? '—'}</td>
                  <td>{item.protocol}{item.family === 6 ? 'v6' : ''}</td>
                  <td className="mono">{item.localAddress}:{item.localPort}</td>
                  <td className="mono">{item.remoteAddress ? `${item.remoteAddress}:${item.remotePort ?? ''}` : '—'}</td>
                  <td>{stateLabel(item.state)}</td>
                  {canDisconnect && <td>
                    {item.state === 'established' ? (
                      <span className="tm-row-actions">
                        <button
                          type="button"
                          className="tm-btn danger"
                          disabled={busy === item.token}
                          title="断开这条连接"
                          onClick={() => void disconnect(item.token)}
                        >断开</button>
                      </span>
                    ) : null}
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
          )}
          {empty && loading && <div className="pk-loading-state" role="status">{view === 'ports' ? '正在读取端口…' : '正在读取连接…'}</div>}
          {empty && !loading && !error ? (
            <div className="pk-empty-state" role="status">
              <span className="tm-empty-title">{view === 'ports' ? '没有匹配的端口' : '没有匹配的连接'}</span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function stateLabel(state: ConnectionInfo['state']): string {
  return state === 'listen' ? '监听' : state === 'established' ? '已连接' : state === 'connecting' ? '正在连接' : state === 'closing' ? '正在关闭' : '其他'
}
