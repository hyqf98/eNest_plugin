/** 画布底部悬浮工具。只有比例读数订阅缩放，平移时不重复渲染工具。 */
import { useReactFlow, useStore } from '@xyflow/react'
import { modLabel } from '@enest/plugin-kit/workbench'
import { ToolButton } from './Toolbar.jsx'

function ZoomTools({ onFit }) {
  const zoom = useStore(state => state.transform[2])
  const min = useStore(state => state.minZoom)
  const max = useStore(state => state.maxZoom)
  const { zoomOut, zoomTo, zoomIn } = useReactFlow()
  const mod = modLabel()
  return (
    <div className="ac-float ac-zoom" role="group" aria-label="画布缩放">
      <ToolButton side="top" icon="minus" label="缩小" title={'缩小 (' + mod + '−)'} disabled={zoom <= min} onClick={() => zoomOut()} />
      <ToolButton side="top" className="ac-zoom-level" label="恢复原始比例" title="恢复到 100%" onClick={() => zoomTo(1)}>
        {Math.round(zoom * 100)}%
      </ToolButton>
      <ToolButton side="top" icon="plus" label="放大" title={'放大 (' + mod + '+)'} disabled={zoom >= max} onClick={() => zoomIn()} />
      <span className="ac-tool-divider" />
      <ToolButton side="top" icon="expand" label="适配视图" title={'适配视图 (' + mod + '1)'} onClick={onFit} />
    </div>
  )
}

export function ViewTools({ mode, onModeChange, onFit, onArrange, showArrange, workflowRunning }) {
  return (
    <div className="ac-status">
      <ZoomTools onFit={onFit} />
      <div className="ac-modes ac-float" role="group" aria-label="画布操作方式">
        <ToolButton side="top" label="选择" title="选择节点 (V)" aria-keyshortcuts="V" aria-pressed={mode === 'pointer'}
          onClick={() => onModeChange('pointer')}>
          <svg aria-hidden viewBox="0 0 24 24"><path d="m4 3 16 8-7 2-2 7Z" /></svg>
          <span>选择</span>
        </ToolButton>
        <ToolButton side="top" label="平移" title="平移画布 (H)" aria-keyshortcuts="H" aria-pressed={mode === 'hand'}
          onClick={() => onModeChange('hand')}>
          <svg aria-hidden viewBox="0 0 24 24">
            <path d="M7 12V6a1.75 1.75 0 0 1 3.5 0v4m0-4V4a1.75 1.75 0 0 1 3.5 0v6m0-4a1.75 1.75 0 0 1 3.5 0v5m0-2a1.75 1.75 0 0 1 3.5 0v5a8 8 0 0 1-8 8c-3 0-5-1-7-4l-3.5-5.5c-1.2-2 1-3.8 2.7-2.2L7 12" />
          </svg>
          <span>平移</span>
        </ToolButton>
        {showArrange && (
          <>
            <span className="ac-tool-divider" />
            <ToolButton side="top" icon="columns" label="整理节点" title={'整理节点 (' + modLabel() + 'O)'}
              onClick={onArrange} disabled={workflowRunning} />
          </>
        )}
      </div>
    </div>
  )
}
