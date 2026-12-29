/** 解码、批量处理按已完成比例显示。尚未拿到总量时只提示任务正在运行。 */
export function TaskProgress({ ratio, label }) {
  const percent = Number.isFinite(ratio) ? Math.round(ratio * 100) : undefined
  return (
    <div className="enest-progress" role="progressbar" aria-label={label}
      aria-valuenow={percent} data-indeterminate={percent === undefined}
      style={{ '--enest-progress': `${percent ?? 0}%` }} />
  )
}
