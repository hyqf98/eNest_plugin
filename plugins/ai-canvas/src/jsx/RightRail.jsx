/**
 * RightRail — 画布右侧浮动轨道（与左轨同手绘描边样式）。
 * 运行/停止为主按钮（顶部大钮），下方次要动作：撤销/重做/适配视图/变量检视。
 * 顶栏只保留草稿区，其余工具集中到这里，避免右上角堆叠。
 */
import { modLabel } from '@enest/plugin-kit/workbench'
import { ToolButton } from './Toolbar.jsx'

export function RightRail({ workflowRunning, onRunAll, onStop, canUndo, canRedo, onUndo, onRedo,
  onFit, logOpen, onToggleLog, inspectorOpen, onToggleInspector }) {
  return (
    <div className="ac-rrail" role="toolbar" aria-label="画布运行与视图工具">
      <ToolButton className={`ac-rrail-run pk-iconbtn--lg ${workflowRunning ? 'ac-rrail-stop' : ''}`}
        icon={workflowRunning ? 'stop' : 'play'} label={workflowRunning ? '停止' : '运行'}
        title={workflowRunning ? '停止运行' : '运行全部（拓扑序）'}
        onClick={workflowRunning ? onStop : onRunAll} />
      <div className="ac-rrail-sep" />
      <ToolButton className="ac-rrail-btn" icon="list" label="执行日志" title="执行日志" aria-pressed={logOpen} onClick={onToggleLog} />
      <ToolButton className="ac-rrail-btn" icon="code" label="变量检视" title="变量检视面板" aria-pressed={inspectorOpen} onClick={onToggleInspector} />
      <ToolButton className="ac-rrail-btn" icon="expand" label="适配视图" title={`适配视图 (${modLabel()}1)`} onClick={onFit} />
      <div className="ac-rrail-sep" />
      <ToolButton className="ac-rrail-btn" icon="undo" label="撤销" title={`撤销 (${modLabel()}Z)`} disabled={!canUndo} onClick={onUndo} />
      <ToolButton className="ac-rrail-btn" icon="redo" label="重做" title={`重做 (⇧${modLabel()}Z)`} disabled={!canRedo} onClick={onRedo} />
    </div>
  )
}
