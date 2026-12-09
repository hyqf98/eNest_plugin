/**
 * 文件占用页：把文件或文件夹拖进窗口，列出占用它的进程。
 * 路径只作为查询参数交给后端，不读取文件内容。
 */
import { useCallback, useState } from 'react'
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
      setError(err instanceof Error ? err.message : String(err))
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
      style={{ gridTemplateRows: 'auto minmax(0, 1fr)' }}
      onDragOver={event => { event.preventDefault(); setDragging(true) }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <div className="tm-toolbar">
        <span className="tm-card-meta">{path ? `已选：${path}` : '把文件或文件夹拖进窗口'}</span>
        {error ? <span className="tm-card-meta" style={{ color: 'var(--danger, #c54f46)' }}>{error}</span> : null}
      </div>
      <div className="tm-card" style={{ minHeight: 0 }}>
        <div className="tm-card-body tm-scroll">
          {loading ? <div className="tm-empty"><span className="tm-empty-title">正在查询占用…</span></div> : null}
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
            <div className="tm-empty">
              <FolderIcon size={28} />
              <span className="tm-empty-title">{path ? '没有进程占用这个文件' : '拖入文件查看占用'}</span>
              <span className="tm-empty-hint">把文件或文件夹从访达拖到窗口里，会列出正在使用它的进程</span>
            </div>
          ) : null}
        </div>
      </div>
      {dragging ? <div className="tm-drop">松开即可查询</div> : null}
    </div>
  )
}
