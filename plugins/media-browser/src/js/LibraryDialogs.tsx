/** 用户确认具体文件后才交给宿主；相册及选片操作只修改私有记录。 */
import { useState, type ReactNode } from 'react'
import { Button, Checkbox, Dialog, DialogContent, DialogTitle, DialogOverlay, Input, Switch } from '../ui/index'
import type { FolderNode, MediaItem } from '../shared/contracts'
import { formatSize, members, type Album, type Filters } from './library'
import type { AnalysisType } from './useAnalysis'

export function Panel({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return <Dialog open onOpenChange={open => { if (!open) close() }}>
    <DialogOverlay className="pk-dialog-overlay" />
    <DialogContent className="mb-dialog" aria-describedby={undefined}>
      <DialogTitle>{title}</DialogTitle>{children}
    </DialogContent>
  </Dialog>
}

export function TrashDialog({ targets, busy, remove, close }: {
  targets: (MediaItem | FolderNode)[]; busy: boolean
  remove: (ids: string[], permanent: boolean) => void; close: () => void
}) {
  const files = targets.flatMap<MediaItem | FolderNode>(item => 'kind' in item ? members(item) : [item])
  // 同名视频只算候选，始终让用户单独勾选。多选时也可逐项核对。
  const [selected, setSelected] = useState(() => new Set(targets.map(i => i.entryId)))
  const [permanent, setPermanent] = useState(false)
  const label = permanent ? '永久删除' : '移到废纸篓'
  return <Panel title={label + ' · ' + selected.size + ' 项'} close={() => { if (!busy) close() }}>
    {files.length !== targets.length && <p>已找到配对文件。请勾选要一起处理的原片、成片或视频。</p>}
    {files.length > 1 && <Button size="sm" variant="ghost" onClick={() => setSelected(new Set(selected.size === files.length ? [] : files.map(f => f.entryId)))}>
      {selected.size === files.length ? '取消全选' : '全选'}
    </Button>}
    <div className="mb-files-list">{files.map(file => <label key={file.entryId}>
      <Checkbox checked={selected.has(file.entryId)} onCheckedChange={checked => {
        const next = new Set(selected)
        if (checked) next.add(file.entryId)
        else next.delete(file.entryId)
        setSelected(next)
      }} />
      <span>{'folder' in file && file.folder ? file.folder + '/' : ''}{file.name}</span>
      <small>{'size' in file ? formatSize(file.size) : '含全部子项'}</small>
    </label>)}</div>
    <label className="mb-choice"><Checkbox checked={permanent} onCheckedChange={setPermanent} />永久删除，无法撤销</label>
    {selected.size > 500 && <p>一次最多处理 500 项，请减少选择。</p>}
    <div className="mb-footer"><Button disabled={busy} onClick={close}>取消</Button>
      <Button variant="danger" disabled={busy || !selected.size || selected.size > 500} onClick={() => remove([...selected], permanent)}>{label}</Button></div>
  </Panel>
}

export function AlbumDialog({ albums, rules, count, save, close }: {
  albums: Album[]; rules?: Filters; count: number; save: (album: Album) => void; close: () => void
}) {
  const [name, setName] = useState('')
  const used = albums.some(album => album.name === name.trim())
  return <Panel title={rules ? '保存当前筛选条件' : '新建相册'} close={close}>
    <Input autoFocus placeholder="相册名称" value={name} maxLength={64} onChange={event => setName(event.target.value)} />
    {used && <span>已有同名相册，请换一个名称。</span>}
    {!rules && count > 0 && <span>同时加入选中的 {count} 项</span>}
    <div className="mb-footer"><Button onClick={close}>取消</Button>
      <Button variant="primary" disabled={!name.trim() || used} onClick={() => save({ id: crypto.randomUUID(), name: name.trim(), rules })}>保存</Button></div>
  </Panel>
}

export function AnalyzeDialog({ count, slow, setSlow, start, close }: {
  count: number; slow: boolean; setSlow: (value: boolean) => void; start: (kind: AnalysisType, query?: string) => void; close: () => void
}) {
  const [query, setQuery] = useState('')
  return <Panel title="本地智能整理" close={close}>
    <p>处理当前范围内的 {count} 张照片。首次使用会下载所选模型，照片和分析结果保存在本机。</p>
    <Input placeholder="用中文描述画面，例如海边的日落" maxLength={120} value={query} onChange={event => setQuery(event.target.value)} />
    <Button variant="primary" disabled={!count} onClick={() => start('topics', query.trim())}>
      {query.trim() ? '按画面搜索' : '生成自动标签'} · 中文模型 191 MB</Button>
    <Button disabled={!count} onClick={() => start('faces')}>按人物分组 · 人脸模型 39 MB</Button>
    <Button disabled={!count} onClick={() => start('similar')}>查找相似照片</Button>
    <label className="mb-choice"><Switch checked={slow} onCheckedChange={setSlow} />降低后台负载</label>
    <div className="mb-footer"><Button onClick={close}>关闭</Button></div>
  </Panel>
}
