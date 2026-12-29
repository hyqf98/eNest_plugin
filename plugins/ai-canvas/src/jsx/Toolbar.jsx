/** 画布上方的草稿与运行工具。两个浮层之间留给画布接收指针。 */
import { useLayoutEffect, useRef } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuCheckboxItem, DropdownMenuSeparator, Tooltip
} from '../ui/index.jsx'

function Icon({ name }) {
  return <span className="ac-tool-icon" aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon(name) }} />
}

// 提示挂到页面外层，避开玻璃工具栏、可滚动的侧栏与画布的裁剪。
export function ToolButton({ icon, label, title, className = '', side = 'left', children, ...props }) {
  return (
    <Tooltip content={title ?? label} side={side} delayDuration={180}>
      <button type="button" className={`${children ? 'ac-tool-text' : 'pk-iconbtn'} ${className}`} aria-label={label} {...props}>
        {icon && <Icon name={icon} />}
        {children}
      </button>
    </Tooltip>
  )
}

function DraftTabs({ drafts, activeId, onSelectDraft, onNewDraft, onRenameDraft, onDeleteDraft, locked }) {
  const tabs = useRef(null)
  useLayoutEffect(() => {
    const list = tabs.current
    const showActive = () => list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    showActive()
    const observer = new ResizeObserver(showActive)
    observer.observe(list)
    return () => observer.disconnect()
  }, [activeId])

  const navigate = event => {
    if (event.key === 'F2') {
      event.preventDefault()
      onRenameDraft(activeId)
      return
    }
    const index = drafts.findIndex(draft => draft.id === activeId)
    const next = {
      ArrowLeft: (index + drafts.length - 1) % drafts.length,
      ArrowRight: (index + 1) % drafts.length,
      Home: 0,
      End: drafts.length - 1
    }[event.key]
    if (next == null) return
    event.preventDefault()
    tabs.current.children[next].focus()
    onSelectDraft(drafts[next].id)
  }

  return (
    <div className="ac-float ac-drafts">
      <div className="ac-draft-tabs" ref={tabs} role="tablist" aria-label="画布" onKeyDown={navigate}
        onWheel={event => { if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY }}>
        {drafts.map(draft => (
          <button type="button" key={draft.id} className="ac-draft-tab" role="tab"
            aria-selected={draft.id === activeId} tabIndex={draft.id === activeId ? 0 : -1}
            disabled={locked} onClick={() => onSelectDraft(draft.id)} onDoubleClick={() => onRenameDraft(draft.id)}
            title={draft.name + ' · 双击重命名'}>
            <Icon name="grid" />
            <span className="ac-draft-name">{draft.name}</span>
          </button>
        ))}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger disabled={locked} className="pk-iconbtn ac-draft-options" aria-label="画布菜单" title="画布菜单">
          <Icon name="chevronDown" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="ac-draft-menu" align="start">
          <DropdownMenuItem onSelect={() => onRenameDraft(activeId)}><Icon name="edit" />重命名画布</DropdownMenuItem>
          {drafts.length > 1 && (
            <>
              <DropdownMenuItem danger onSelect={() => onDeleteDraft(activeId)}><Icon name="trash" />删除当前画布</DropdownMenuItem>
              <DropdownMenuSeparator />
              {drafts.map(draft => (
                <DropdownMenuCheckboxItem key={draft.id} checked={draft.id === activeId} textValue={draft.name}
                  onSelect={() => onSelectDraft(draft.id)}>{draft.name}</DropdownMenuCheckboxItem>
              ))}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="ac-tool-divider" />
      <ToolButton label="新建画布" side="bottom" disabled={locked} onClick={onNewDraft}>新建画布</ToolButton>
    </div>
  )
}

export function Toolbar({ onExport, onImport, workflowRunning, onRunAll, onStop, empty, ...draftProps }) {
  return (
    <div className="ac-toolbar">
      <DraftTabs {...draftProps} locked={workflowRunning} />
      <div className="ac-float ac-toolbar-actions" role="group" aria-label="画布文件与运行">
        <ToolButton icon="download" label="导出" side="bottom" title="导出画布文件" onClick={onExport} />
        <ToolButton icon="upload" label="导入" side="bottom" title="导入画布文件" disabled={workflowRunning} onClick={onImport} />
        <span className="ac-tool-divider" />
        <span className="ac-run-state" role="status" data-running={workflowRunning}>{workflowRunning ? <><span className="enest-runner" aria-hidden="true" />运行中</> : '就绪'}</span>
        <ToolButton className="ac-run-toggle" icon={workflowRunning ? 'stop' : 'play'} side="bottom"
          label={workflowRunning ? '停止' : '运行'} title={workflowRunning ? '停止运行' : '运行全部节点'}
          data-running={workflowRunning} disabled={empty && !workflowRunning} onClick={workflowRunning ? onStop : onRunAll} />
      </div>
    </div>
  )
}
