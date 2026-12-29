/**
 * Dialogs.jsx —— 导出、导入、导图切换、确认四个对话框
 * 都用共享控件层的 Dialog（Radix 行为 + 主题样式）。对话框必须带标题，
 * 这是无障碍要求。导入 .mm 文件走宿主的文件选择器：文件句柄只来自
 * 宿主的选择器，插件自己不能凭路径读文件。这些组件不直接改数据。
 */
import { useEffect, useState } from 'react'
import { readPickedFile } from '@enest/plugin-kit/file-inputs'
import { Dialog, DialogOverlay, DialogContent, DialogTitle, DialogDescription, Button, MoreMenu } from '../ui/index.jsx'
import { ImportIcon, PlusIcon } from './icons.jsx'

/* 导入文件的大小上限：大纲文本远远用不到，主要是挡住误选的大文件。 */
const IMPORT_MAX_BYTES = 5 * 1024 * 1024

/* 导出格式。前两种是图片，后三种是文本；分开两组，中间用一条细分隔。 */
const EXPORT_IMAGE = [
  { key: 'png', name: 'PNG 图片', desc: '按内容范围导出位图，适合放进文档和演示' },
  { key: 'svg', name: 'SVG 矢量图', desc: '放大不失真，可以再用设计软件编辑' },
]
const EXPORT_TEXT = [
  { key: 'markdown', name: 'Markdown 大纲', desc: '用标题层级表示，可以直接贴进笔记软件' },
  { key: 'freemind', name: 'FreeMind（.mm）', desc: '通用的思维导图交换格式，其它导图软件能打开' },
  { key: 'text', name: '纯文本大纲', desc: '每层缩进两个空格，最通用的备份形式' },
]

export function ExportDialog({ open, onOpenChange, onExport }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogOverlay />
      <DialogContent className="mm-dialog">
        <div className="mm-export-head">
          <DialogTitle>导出</DialogTitle>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>关闭</Button>
        </div>
        <DialogDescription>选择一种格式，文件会保存到你指定的位置。</DialogDescription>
        <div className="mm-export-grid">
          {[EXPORT_IMAGE, EXPORT_TEXT].map((group, index) => (
            <div key={index} className="mm-export-group" role="group" aria-label={index === 0 ? '图片' : '文本'}>
              {index === 1 && <div className="mm-export-sep" aria-hidden="true" />}
              {group.map(({ key, name, desc }) => (
                <button key={key} type="button" className="mm-export-option" onClick={() => { onOpenChange(false); onExport(key) }}>
                  <span className="mm-export-option-text">
                    <span className="mm-export-option-name">{name}</span>
                    <span className="mm-export-option-desc">{desc}</span>
                  </span>
                </button>
              ))}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * 把一段文本解析成导图并导入。
 * 两种来源：粘贴的大纲文本，或从 .mm 文件读出的内容。
 */
export function ImportDialog({ open, onOpenChange, onImportOutline, onImportFile, onImportError, localFiles }) {
  const [text, setText] = useState('')
  // 每次打开都从空内容开始。
  useEffect(() => { if (open) setText('') }, [open])

  const pickFile = async () => {
    if (!localFiles?.pick) return
    try {
      const [file] = await localFiles.pick({ kind: 'file', access: 'read' })
      if (!file) return
      const content = await readPickedFile(localFiles, file, { maxBytes: IMPORT_MAX_BYTES, tooLarge: '文件不能超过 5 MB' })
      onImportFile?.(content, file.name)
      onOpenChange(false)
    } catch (error) {
      // 读不到就留在对话框里，由上层提示原因；用户可以改用粘贴的方式。
      onImportError?.(error?.message || '读取文件失败')
    }
  }

  const submit = event => {
    event.preventDefault()
    if (!text.trim()) return
    onImportOutline?.(text)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogOverlay />
      <DialogContent className="mm-dialog">
        <DialogTitle>导入</DialogTitle>
        <DialogDescription>粘贴一段 Markdown 或缩进大纲；也可以打开 FreeMind 的 .mm 文件。</DialogDescription>
        <form onSubmit={submit}>
          <textarea
            className="mm-dialog-area"
            value={text}
            placeholder={'# 中心主题\n## 分支一\n### 子项\n## 分支二'}
            spellCheck={false}
            onChange={event => setText(event.target.value)}
          />
          <div className="pk-prompt-actions">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>取消</Button>
            <Button variant="ghost" onClick={pickFile}><ImportIcon size={14} /> 打开 .mm 文件</Button>
            <Button variant="primary" type="submit" disabled={!text.trim()}>导入为新导图</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/**
 * 导图切换面板：列出全部导图，点一张切换；底部可以新建。
 * 重命名与删除在每行的「更多」里。当前导图高亮，折叠的后代不计入节点数。
 */
export function MapSwitchDialog({ open, onOpenChange, maps, activeId, onSelect, onCreate, onRename, onDelete }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogOverlay />
      <DialogContent className="mm-dialog mm-maps">
        <DialogTitle>我的导图</DialogTitle>
        <DialogDescription>{maps.length} 张导图。点一张打开；导图存在本机，换设备不会同步。</DialogDescription>
        <ul className="mm-maps-list" role="listbox" aria-label="导图列表">
          {maps.map(map => (
            <li
              key={map.id}
              role="option"
              aria-selected={map.id === activeId}
              className={`mm-maps-item${map.id === activeId ? ' is-active' : ''}`}
              onClick={() => { onSelect?.(map.id); onOpenChange(false) }}
            >
              <span className="mm-maps-name" title={map.name}>{map.name}</span>
              <span className="mm-maps-meta">{map.nodeCount} 个主题 · {formatTime(map.updatedAt)}</span>
              <MoreMenu
                ariaLabel={`${map.name} 的更多操作`}
                buttonClassName="mm-maps-more"
                items={[
                  { key: 'rename', label: '重命名', onSelect: () => onRename?.(map.id, map.name) },
                  { key: 'delete', label: '删除', danger: true, disabled: maps.length <= 1, onSelect: () => onDelete?.(map.id, map.name) },
                ]}
              />
            </li>
          ))}
        </ul>
        <div className="mm-maps-foot">
          <Button variant="ghost" onClick={() => { onCreate?.(); onOpenChange(false) }}><PlusIcon size={14} /> 新建导图</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** 更新时间显示成「今天 14:05」「昨天」「12 月 3 日」这类短形式。 */
function formatTime(iso) {
  const time = new Date(iso)
  if (Number.isNaN(time.getTime())) return ''
  const now = new Date()
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  const hm = `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`
  if (sameDay(time, now)) return `今天 ${hm}`
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1)
  if (sameDay(time, yesterday)) return `昨天 ${hm}`
  if (time.getFullYear() === now.getFullYear()) return `${time.getMonth() + 1} 月 ${time.getDate()} 日`
  return `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, '0')}-${String(time.getDate()).padStart(2, '0')}`
}

/**
 * ConfirmDialog —— 危险操作的确认框
 * 不用 window.confirm：在 Electron 里它由主进程接管，行为看宿主实现，和 window.prompt
 * 一样不可靠。这里用共享层的 Dialog 自己拼一个，行为确定，也和其它对话框一个样子。
 * @param request  null 或 { title, message, confirmLabel, action }；关掉后由上层置回 null
 */
export function ConfirmDialog({ request, onClose }) {
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try { await request?.action?.() } finally { setBusy(false); onClose?.() }
  }
  return (
    <Dialog open={Boolean(request)} onOpenChange={open => { if (!open && !busy) onClose?.() }}>
      <DialogOverlay />
      <DialogContent className="mm-dialog mm-confirm" onEscapeKeyDown={event => { if (busy) event.preventDefault() }}>
        <DialogTitle>{request?.title}</DialogTitle>
        {request?.message && <DialogDescription>{request.message}</DialogDescription>}
        <div className="pk-prompt-actions">
          <Button variant="ghost" onClick={onClose} disabled={busy}>取消</Button>
          <Button variant="danger" onClick={run} disabled={busy}>{request?.confirmLabel || '删除'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
