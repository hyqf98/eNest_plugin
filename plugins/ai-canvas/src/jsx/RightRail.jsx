/** 画布右侧的运行记录与编辑历史。 */
import { modLabel } from '@enest/plugin-kit/workbench'
import { ToolButton } from './Toolbar.jsx'

export function RightRail({ canUndo, canRedo, onUndo, onRedo, logOpen, onToggleLog, inspectorOpen, onToggleInspector }) {
  return (
    <div className="ac-rrail ac-float" role="group" aria-label="画布记录与编辑">
      <ToolButton icon="list" label="执行日志" aria-pressed={logOpen} onClick={onToggleLog} />
      <ToolButton icon="code" label="变量检视" aria-pressed={inspectorOpen} onClick={onToggleInspector} />
      <span className="ac-tool-divider" />
      <ToolButton icon="undo" label="撤销" title={'撤销 (' + modLabel() + 'Z)'} disabled={!canUndo} onClick={onUndo} />
      <ToolButton icon="redo" label="重做" title={'重做 (⇧' + modLabel() + 'Z)'} disabled={!canRedo} onClick={onRedo} />
    </div>
  )
}
