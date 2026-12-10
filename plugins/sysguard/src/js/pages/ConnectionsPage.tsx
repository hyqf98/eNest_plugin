/**
 * 连接页：列出全部网络连接，按端口、地址、进程搜索，可断开连接。
 * macOS 不支持断开单条连接，按钮置灰并说明原因。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { act, backendMethods, call } from '../backend'
import { RefreshIcon } from '../icons'
import type { ConnectionInfo } from '../../shared/contracts'

interface ConnectionsPageProps {
  search: string
  platform: { canDisconnect: boolean } | null
}

export function ConnectionsPage({ search, platform }: ConnectionsPageProps) {
  const [connections, setConnections] = useState<ConnectionInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const canDisconnect = platform?.canDisconnect === true

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setConnections(await call<ConnectionInfo[]>(backendMethods.connectionsList))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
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

  const disconnect = useCallback(async (token: string) => {
    setBusy(token)
    try {
      const result = await act(backendMethods.connectionDisconnect, [token])
      if (!result.ok && !result.cancelled) setError(result.message ?? '断开失败')
      if (result.ok) await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }, [load])

  return (
    <div className="tm-page" style={{ gridTemplateRows: 'auto minmax(0, 1fr)' }}>
      <div className="tm-toolbar">
        <button type="button" className="tm-icon-btn" onClick={() => void load()} disabled={loading} aria-label="刷新" title="刷新"><RefreshIcon size={16} /></button>
        <span className="tm-card-meta">{filtered.length} 条连接</span>
        {!canDisconnect ? <span className="tm-card-meta">此平台不支持断开单个连接</span> : null}
        {error ? <span className="tm-card-meta" style={{ color: 'var(--danger, #c54f46)' }}>{error}</span> : null}
      </div>
      <div className="tm-card" style={{ minHeight: 0 }}>
        <div className="tm-card-body tm-scroll">
          <table className="tm-table">
            <colgroup>
              <col style={{ width: '18%' }} />
              <col style={{ width: '8%' }} />
              <col style={{ width: '8%' }} />
              <col style={{ width: '24%' }} />
              <col style={{ width: '24%' }} />
              <col style={{ width: '10%' }} />
              <col style={{ width: '8%' }} />
            </colgroup>
            <thead>
              <tr><th>进程</th><th className="num">PID</th><th>协议</th><th>本地地址</th><th>远程地址</th><th>状态</th><th aria-label="操作" /></tr>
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
                  <td>
                    {item.state === 'established' ? (
                      <span className="tm-row-actions">
                        <button
                          type="button"
                          className="tm-btn danger"
                          disabled={!canDisconnect || busy === item.token}
                          title={canDisconnect ? '断开这条连接' : '此平台不支持断开单个连接'}
                          onClick={() => void disconnect(item.token)}
                        >断开</button>
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!filtered.length && !loading ? <div className="tm-empty"><span className="tm-empty-title">没有匹配的连接</span></div> : null}
        </div>
      </div>
    </div>
  )
}

function stateLabel(state: ConnectionInfo['state']): string {
  return state === 'listen' ? '监听' : state === 'established' ? '已连接' : state === 'connecting' ? '正在连接' : state === 'closing' ? '正在关闭' : '其他'
}
