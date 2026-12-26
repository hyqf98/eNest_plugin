/** 胶片、信息栏和对比窗共用收藏、选片与星级。文字输入离开字段时才保存。 */
import { useState } from 'react'
import { Check, Heart, Star, X, ArrowCounterClockwise } from '@phosphor-icons/react'
import { Button, Input } from '../ui/index'
import type { MediaItem } from '../shared/contracts'
import { formatSize, members, type Album, type Mark } from './library'

export function MarkBar({ mark = {}, update }: { mark?: Mark; update: (value: Partial<Mark>) => void }) {
  return <div className="mb-marks" role="group" aria-label="快速选片">
    <Button variant="ghost" title="收藏（F）" aria-label="收藏" pressed={!!mark.favorite} onClick={() => update({ favorite: !mark.favorite })}>
      <Heart size={17} weight={mark.favorite ? 'fill' : 'regular'} />
    </Button>
    <Button variant="ghost" title="保留（P）" aria-label="保留" pressed={mark.flag === 'pick'} onClick={() => update({ flag: 'pick' })}><Check size={17} /></Button>
    <Button variant="ghost" title="排除（X）" aria-label="排除" pressed={mark.flag === 'reject'} onClick={() => update({ flag: 'reject' })}><X size={17} /></Button>
    <Button variant="ghost" title="恢复待筛选（U）" aria-label="待筛选" onClick={() => update({ flag: 'pending' })}><ArrowCounterClockwise size={16} /></Button>
    <span className="mb-stars">{[1, 2, 3, 4, 5].map(n => <Button key={n} variant="ghost" aria-label={n + ' 星'} title={n + ' 星，按 0 清除'}
      pressed={(mark.rating ?? 0) >= n} onClick={() => update({ rating: mark.rating === n ? 0 : n })}>
      <Star size={16} weight={(mark.rating ?? 0) >= n ? 'fill' : 'regular'} />
    </Button>)}</span>
  </div>
}

export function Inspector({ item, mark = {}, albums, rootName, update, close, preview }: {
  item: MediaItem; mark?: Mark; albums: Album[]; rootName: string; update: (value: Partial<Mark>) => void
  close: () => void; preview: (source: MediaItem) => void
}) {
  const info = item.capture ?? {}
  const [tags, setTags] = useState(mark.tags?.join('、') ?? '')
  const [note, setNote] = useState(mark.note ?? '')
  const fields = [
    ['文件夹', [rootName, item.folder].filter(Boolean).join('/')],
    ['尺寸', info.width && info.height ? info.width + ' × ' + info.height : ''],
    ['文件大小', formatSize(item.size)], ['修改时间', item.mtime ? new Date(item.mtime).toLocaleString() : ''],
    ['拍摄时间', info.date], ['相机', info.camera], ['镜头', info.lens],
    ['光圈', info.aperture && 'f/' + info.aperture],
    ['曝光时间', info.exposure && (info.exposure < 1 ? '1/' + Math.round(1 / info.exposure) : info.exposure) + ' 秒'],
    ['焦距', info.focal && info.focal + ' 毫米'], ['感光度', info.iso], ['曝光补偿', info.bias],
    ['经纬度', info.lat != null && info.lon != null ? info.lat.toFixed(5) + ', ' + info.lon.toFixed(5) : ''],
    ['自动标签', item.analysis?.labels?.join('、')], ['人物分组', item.analysis?.people?.join('、')],
  ]
  return <aside className="mb-info" aria-label="文件信息">
    <div className="mb-section-head"><strong>文件信息</strong><Button variant="ghost" aria-label="收起信息" onClick={close}><X /></Button></div>
    <strong className="mb-info-name">{item.name}</strong>
    <MarkBar mark={mark} update={update} />
    {members(item).length > 1 && <div className="mb-wrap">{members(item).map(member => <Button size="sm" key={member.entryId} onClick={() => preview(member)}>{member.ext.toUpperCase()}</Button>)}</div>}
    <dl>{fields.map(([label, value]) => value !== null && value !== undefined && value !== '' && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <label>标签<Input value={tags} maxLength={320} placeholder="用逗号分隔" onChange={event => setTags(event.target.value)}
      onBlur={() => update({ tags: [...new Set(tags.split(/[、,，]/).map(v => v.trim()).filter(Boolean))] })} /></label>
    <label>备注<Input value={note} maxLength={600} placeholder="添加备注" onChange={event => setNote(event.target.value)} onBlur={() => update({ note: note.trim() })} /></label>
    {albums.some(album => !album.rules) && <div className="mb-wrap">{albums.filter(album => !album.rules).map(album => {
      const ids = mark.albums ?? []
      const active = ids.includes(album.id)
      return <Button key={album.id} size="sm" pressed={active} onClick={() => update({ albums: active ? ids.filter(id => id !== album.id) : [...ids, album.id] })}>{album.name}</Button>
    })}</div>}
  </aside>
}
