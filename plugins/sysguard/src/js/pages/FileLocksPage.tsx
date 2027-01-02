/**
 * 文件占用页：把文件或文件夹拖进窗口，列出占用它的进程。
 * 路径只作为查询参数交给后端，不读取文件内容。
 */
import { useCallback, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { backendMethods, call } from '../backend'
import { FolderIcon } from '../icons'

export function FileLocksPage() {
  const [path, setPath] = useState<string | null>(null)
  const [locks, setLocks] = useState<{ pid: number; name: string }[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)

  const query = useCallback(async (target: string) => {
    setPath(target)
    setLoading(true)
    setError(null)
    setLocks([])
    try {
      const result = await call<{ pid: number; name: string }[]>(backendMethods.fileLocks, [target])
      setLocks(result)
    } catch (err) {
      setError(pluginErrorMessage(err, '查询占用失败，请重新拖入文件或文件夹。'))
    } finally {
      setLoading(false)
    }
  }, [])

  const onDrop = useCallback((event: React.DragEvent) => {
    event.preventDefault()
    setDragging(false)
    // 拖进来的文件路径由宿主提供，取第一个
    const files = Array.from(event.dataTransfer.files)
    const first = files[0] as (File & { path?: string }) | undefined
    const dropped = first?.path
    if (dropped) void query(dropped)
    else setError('没有取到文件路径，试试拖入单个文件或文件夹')
  }, [query])

  return (
    <div
      className="tm-page"
      style={{ gridTemplateRows: path || error ? 'auto minmax(0, 1fr)' : undefined }}
      onDragOver={event => { event.preventDefault(); setDragging(true) }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      {(path || error) && <div className="tm-toolbar">
        {path && <span className="tm-card-meta">已选：{path}</span>}
        {error && <span className="tm-card-meta" role="alert" style={{ color: 'var(--danger, #c54f46)' }}>{error}</span>}
      </div>}
      <div className="tm-card" style={{ minHeight: 0 }}>
        <div className="tm-card-body tm-scroll">
          {loading ? <div className="pk-loading-state" role="status">正在查询占用…</div> : null}
          {!loading && locks.length ? (
            <table className="tm-table">
              <colgroup><col style={{ width: '70%' }} /><col style={{ width: '30%' }} /></colgroup>
              <thead><tr><th>进程</th><th className="num">PID</th></tr></thead>
              <tbody>
                {locks.map(item => <tr key={item.pid}><td>{item.name}</td><td className="num mono">{item.pid}</td></tr>)}
              </tbody>
            </table>
          ) : null}
          {!loading && !locks.length ? (
            <div className="pk-empty-state" role="status">
              <FolderIcon size={28} />
              <span className="tm-empty-title">{path && !error ? '没有进程占用这个项目' : '拖入文件或文件夹，查看哪些进程正在使用它'}</span>
            </div>
          ) : null}
        </div>
      </div>
      {dragging ? <div className="tm-drop">松开即可查询</div> : null}
    </div>
  )
}
