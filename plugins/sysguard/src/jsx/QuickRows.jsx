/** Quick 结果行只负责展示和输入事件，业务操作由 App 提供。 */
export function QuickRows({ rows, onOpenMenu, onKillProcess, onKillPort }) {
  const onRowContextMenu = (event, row) => {
    const anchor = event.currentTarget.querySelector('.sg-quick-row-actions')
    if (!anchor) return
    event.preventDefault()
    event.stopPropagation()
    onOpenMenu(anchor, row)
  }

  const renderRowActions = (row) => (
    <button type="button" className="pk-btn pk-btn-ghost pk-btn-sm sg-quick-row-actions"
      aria-label={`${row.kind === 'port' ? '端口占用进程' : '进程'} ${row.pid} 更多操作`}
      aria-haspopup="menu" aria-expanded="false" title="更多操作"
      onClick={event => onOpenMenu(event.currentTarget, row)}
      onKeyDown={event => {
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
        event.preventDefault()
        event.stopPropagation()
        onOpenMenu(event.currentTarget, row)
      }}>⋯</button>
  )

  return rows.map((row) => {
    if (row.kind === 'empty-text') return <div className="pk-empty-state" key={row.kind}>{row.text}</div>
    if (row.kind === 'process-head') return (
      <div className="sg-row36 sg-process-columns sg-row-head sg-process-head" key={row.kind}>
        <span>PID</span><span>进程</span><span>CPU</span><span>内存</span><span>操作</span>
      </div>
    )
    if (row.kind === 'head') return <div className="sg-row36 sg-row-head" key={row.kind}>{row.text}</div>
    if (row.kind === 'kill-all') {
      return (
        <div className="sg-row36 sg-kill-cmd" key={row.kind}>
          <span className="pk-muted mono">kill</span>
          <span className="mono">{`:${row.port}`}</span>
          <span className="name">{`结束占用端口的 ${row.count} 个进程`}</span>
          <button className="pk-btn pk-btn-danger pk-btn-sm" type="button"
            onClick={() => { void onKillPort(row.port, row.procs) }}>全部结束</button>
        </div>
      )
    }
    if (row.kind === 'port') {
      return (
        <div className="sg-row36 sg-port-row" key={`port-${row.pid}-${row.protocol}-${row.address}-${row.proc.command}-${row.proc.user}`}
          onContextMenu={event => onRowContextMenu(event, row)}>
          <span className="pk-muted mono">{row.protocol}</span>
          <span className="mono">{row.address}</span>
          <span className="name">{row.name}</span>
          <span className="num">{`#${row.pid}`}</span>
          {row.killCommand
            ? <button className="pk-btn pk-btn-danger pk-btn-sm" type="button" onClick={() => onKillProcess(row.proc)}>结束</button>
            : renderRowActions(row)}
        </div>
      )
    }
    return (
      <div className="sg-row36 sg-process-columns sg-process-row" key={`proc-${row.pid}-${row.proc.command}-${row.proc.user}`}
        onContextMenu={event => onRowContextMenu(event, row)}>
        <span className="num pk-muted">{`#${row.pid}`}</span>
        <span className="name" title={row.proc.command}>{row.name}</span>
        <span className="num">{row.cpu}</span>
        <span className="num">{row.mem}</span>
        {renderRowActions(row)}
      </div>
    )
  })
}
