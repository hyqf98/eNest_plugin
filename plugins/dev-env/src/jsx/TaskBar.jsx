/** 底部任务条：进行中/刚结束任务的进度文案 + 最新输出行 + 取消 + 可展开输出区。 */
import { useState } from 'react'
import { Button, Select } from '../ui/index.jsx'

export function TaskBar({ tasks, onCancel }) {
  const [expanded, setExpanded] = useState(false)
  const [selected, setSelected] = useState('')
  if (tasks.length === 0) return null
  const running = tasks.filter(task => task.running)
  const current = tasks.find(task => task.taskId === selected) ?? running.at(-1) ?? tasks.at(-1)
  const output = [...current.lines, current.note].filter(Boolean).join('\n')
  const options = tasks.map(task => ({
    value: task.taskId,
    label: [task.taskId, task.label, task.running ? '运行中' : task.ok ? '完成' : '失败'].join(' · ')
  }))

  return (
    <section className="taskbar" data-running={running.length > 0 ? 'true' : 'false'} aria-live="polite">
      <div className="taskbar-main">
        {current.running ? <span className="enest-runner" aria-hidden="true" /> : <span className="task-dot" aria-hidden="true" />}
        {tasks.length > 1
          ? <Select className="task-picker" ariaLabel="切换任务" options={options} value={current.taskId} onChange={setSelected} />
          : <span className="task-label">{current.label}</span>}
        <span className="task-line mono">{current.running ? (current.lastLine || '启动中…') : (current.ok ? (current.note ?? '完成') : `失败：${current.note ?? ''}`)}</span>
        <div className="taskbar-actions">
          <Button size="sm" onClick={() => setExpanded(prev => !prev)} aria-expanded={expanded}>{expanded ? '收起输出' : '展开输出'}</Button>
          {current.running && (current.cancellable
            ? <Button variant="danger" size="sm" disabled={current.cancelling} onClick={() => void onCancel(current.taskId)}>{current.cancelling ? '等待终止…' : '取消'}</Button>
            : <span className="muted">执行中无法中断</span>)}
        </div>
      </div>
      {expanded && (output ? (
        <pre key={current.taskId} className="task-output">{output}</pre>
      ) : (
        <div className="pk-empty-state is-compact"><span>暂无输出</span></div>
      ))}
    </section>
  )
}
