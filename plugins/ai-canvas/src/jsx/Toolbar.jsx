/**
 * Toolbar — 顶部工具栏：草稿 Tab 条 + 画布 JSON 导入/导出。
 * 运行按钮在画布右侧悬浮轨；缩放/撤销/模式等由快捷键承担（⌘Z/⌘1/⌘=/⌘-/V/H）。
 */
import { pkIcon } from '@enest/plugin-kit/icons'
import { Tooltip } from '../ui/index.jsx'

// 提示挂到页面外层，避开玻璃工具栏、可滚动的侧栏与画布的裁剪。快捷键也在同一处显示。
export function ToolButton({ icon, label, title, className, side = 'left', ...props }) {
  return (
    <Tooltip content={title ?? label} side={side} align={side === 'bottom' ? 'end' : 'center'} delayDuration={0}>
      <button type="button" className={`pk-iconbtn ${className}`} aria-label={label} {...props}>
        <span aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon(icon) }} />
      </button>
    </Tooltip>
  )
}

export function Toolbar({ drafts, activeId, onSelectDraft, onNewDraft, onRenameDraft, onDeleteDraft, onExport, onImport }) {
  return (
    <div className="ac-toolbar">
      <div className="ac-draft-tabs" role="tablist" aria-label="画布草稿">
        {drafts.map(draft => (
          <div key={draft.id}
            className={`ac-draft-tab ${draft.id === activeId ? 'ac-draft-active' : ''}`}
            role="tab" aria-selected={draft.id === activeId}
            onClick={() => onSelectDraft(draft.id)}
            onDoubleClick={() => onRenameDraft(draft.id)}
            title="双击重命名">
            <span className="ac-draft-name" title={`${draft.name} · 双击重命名`}>{draft.name}</span>
            {drafts.length > 1 && (
              <button type="button" className="ac-draft-close pk-iconbtn pk-iconbtn--sm" title="删除草稿" aria-label="删除草稿"
                onClick={event => { event.stopPropagation(); onDeleteDraft(draft.id) }}
                dangerouslySetInnerHTML={{ __html: pkIcon('close') }} />
            )}
          </div>
        ))}
      </div>
      <button type="button" className="ac-draft-add pk-iconbtn" title="新建画布" aria-label="新建画布" onClick={onNewDraft}
        dangerouslySetInnerHTML={{ __html: pkIcon('plus') }} />
      <div className="ac-toolbar-actions pk-float-tools" role="group" aria-label="画布文件操作">
        <ToolButton className="ac-rail-btn" icon="download" label="导出" side="bottom" title="导出画布 JSON" onClick={onExport} />
        <ToolButton className="ac-rail-btn" icon="upload" label="导入" side="bottom" title="导入画布 JSON" onClick={onImport} />
      </div>
    </div>
  )
}
