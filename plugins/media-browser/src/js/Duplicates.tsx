/** 内容相同与画面相似分别展示，按保留规则勾选后还需逐项确认。 */
import { useMemo, useState } from 'react'
import type { MediaItem, RootEntry } from '../shared/contracts'
import { RAW_EXTENSIONS } from '../shared/contracts'
import { Button, Checkbox, Select } from '../ui/index'
import { formatSize, photoDate } from './library'
import { Photo } from './Photo'

function similar(a: string, b: string) {
  for (let i = 16; i < 22; i += 2) {
    if (Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) > 32) return false
  }
  let bits = BigInt('0x' + a.slice(0, 16)) ^ BigInt('0x' + b.slice(0, 16))
  let count = 0
  while (bits && count < 7) { count++; bits &= bits - 1n }
  return count < 7
}

function group(items: MediaItem[], visual: boolean) {
  const groups = new Map<string, MediaItem[]>()
  const buckets = new Map<string, string[]>()
  for (const item of items) {
    const hash = visual ? item.analysis?.fingerprint : item.digest
    if (!hash || item.offline) continue
    let key = hash
    if (visual) {
      if (!/^[a-f0-9]{22}$/.test(hash)) continue
      // 8 个分片中至少两片完全相同才能达到阈值，避免两两比较全部照片。
      const bands = Array.from({ length: 8 }, (_, i) => i + ':' + hash.slice(2 * i, 2 * i + 2))
      const found = bands.flatMap(band => buckets.get(band) ?? []).find(candidate => similar(candidate, hash))
      if (found) key = found
      else for (const band of bands) {
        const values = buckets.get(band) ?? []
        values.push(hash)
        buckets.set(band, values)
      }
    }
    const photos = groups.get(key) ?? []
    photos.push(item)
    groups.set(key, photos)
  }
  return [...groups.values()].filter(rows => rows.length > 1)
}

export function Duplicates({ items, roots, visual, remove, compare, close }: {
  items: MediaItem[]; roots: RootEntry[]; visual: boolean; remove: (items: MediaItem[]) => void
  compare: (items: MediaItem[]) => void; close: () => void
}) {
  const groups = useMemo(() => group(items, visual), [items, visual])
  const [selected, setSelected] = useState(new Set<string>())
  const [rule, setRule] = useState('resolution')
  const [limit, setLimit] = useState(20)
  const candidates = groups.flat().filter(item => selected.has(item.entryId))
  function recommend() {
    const discard = new Set<string>()
    const weight = (i: MediaItem) => {
      if (rule === 'raw') return Number(RAW_EXTENSIONS.has(i.ext))
      if (rule === 'resolution') return (i.capture?.width ?? 0) * (i.capture?.height ?? 0)
      if (rule === 'earliest') return -i.mtime
      return Number(i.rootId === rule)
    }
    for (const rows of groups) {
      const keep = [...rows].sort((a, b) => weight(b) - weight(a) || b.size - a.size)[0]
      for (const item of rows) if (item !== keep && discard.size < 500) discard.add(item.entryId)
    }
    setSelected(discard)
  }
  return <section className="mb-duplicates">
    <div className="mb-wrap"><strong>{visual ? '相似照片' : '完全重复'} · {groups.length} 组</strong>
      <Select ariaLabel="优先保留" value={rule} options={[
        { label: '保留高分辨率', value: 'resolution' }, { label: '保留相机原片', value: 'raw' }, { label: '保留较早文件', value: 'earliest' },
        ...roots.map(root => ({ label: '保留 ' + root.name, value: root.rootId })),
      ]} onChange={setRule} />
      <Button size="sm" disabled={!groups.length} onClick={recommend}>勾选其余文件</Button>
      <Button size="sm" disabled={!candidates.length} onClick={() => remove(candidates)}>清理 {candidates.length} 项 · {formatSize(candidates.reduce((sum, i) => sum + i.size, 0))}</Button>
      <Button size="sm" onClick={close}>返回</Button></div>
    {!groups.length && <div className="pk-empty-state"><span>{visual ? '没有找到相似照片' : '没有找到重复文件'}</span></div>}
    {groups.slice(0, limit).map(rows => <div className="mb-match" key={rows[0].entryId}>
      {rows.map(item => <label key={item.entryId}>
        <Photo src={item.thumbUrl} alt={item.name} />
        <span><Checkbox checked={selected.has(item.entryId)} disabled={!selected.has(item.entryId) && rows.filter(i => !selected.has(i.entryId)).length === 1}
          onCheckedChange={active => {
            const next = new Set(selected)
            if (active) next.add(item.entryId)
            else next.delete(item.entryId)
            setSelected(next)
          }} /> {item.name}</span>
        <small>{[roots.find(r => r.rootId === item.rootId)?.name, item.folder].filter(Boolean).join('/')}</small>
        <small>{photoDate(item)} · {formatSize(item.size)}</small>
      </label>)}
      {rows.every(i => i.kind === 'image') && <Button size="sm" onClick={() => compare(rows.slice(0, 4))}>对比</Button>}
    </div>)}
    {limit < groups.length && <Button onClick={() => setLimit(limit + 20)}>加载更多</Button>}
  </section>
}
