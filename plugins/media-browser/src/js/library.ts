/** 纯视图模型：文件配对、相册条件和选择顺序均以当前可见结果为准。 */
import { RAW_EXTENSIONS, type MediaItem } from '../shared/contracts'

export interface Mark {
  favorite?: boolean
  flag?: 'pick' | 'reject' | 'pending'
  rating?: number
  tags?: string[]
  note?: string
  albums?: string[]
}
export type Marks = Record<string, Mark>
export interface Filters {
  query: string
  type: string
  status: string
  rating: number
  date: string
  camera: string
  lens: string
  tag: string
  person: string
  sort: string
  album: string
}
export interface Album { id: string; name: string; rules?: Filters }
export const clearFilters: Filters = {
  query: '', type: '', status: '', rating: 0, date: '', camera: '', lens: '', tag: '', person: '', sort: 'name', album: '',
}

export function photoDate(item: MediaItem): string {
  if (item.capture?.date) return item.capture.date.slice(0, 10)
  if (!item.mtime) return ''
  const date = new Date(item.mtime)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(num => String(num).padStart(2, '0')).join('-')
}

export function formatSize(bytes: number) {
  if (bytes >= 1024 ** 3) return (bytes / 1024 ** 3).toFixed(2) + ' GB'
  if (bytes >= 1024 ** 2) return (bytes / 1024 ** 2).toFixed(1) + ' MB'
  return Math.ceil(bytes / 1024) + ' KB'
}

export function members(item: MediaItem): MediaItem[] {
  return [item, item.pair, item.motion].filter((entry): entry is MediaItem => !!entry)
}

/** 仅合并同目录中唯一同名的原片和成片。动态视频保留单独操作入口。 */
export function groupMedia(items: MediaItem[], enabled: boolean) {
  if (!enabled) return items
  const groups = new Map<string, MediaItem[]>()
  for (const item of items) {
    const key = JSON.stringify([item.rootId, item.folder, item.name.slice(0, -(item.ext.length + 1))])
    const group = groups.get(key) ?? []
    group.push(item)
    groups.set(key, group)
  }
  const rows: MediaItem[] = []
  for (const group of groups.values()) {
    if (group.length === 1) { rows.push(group[0]); continue }
    const raw = group.filter(item => RAW_EXTENSIONS.has(item.ext))
    const images = group.filter(item => ['jpg', 'jpeg', 'heic', 'heif'].includes(item.ext))
    const movies = group.filter(item => item.ext === 'mov')
    if (images.length !== 1 || raw.length > 1 || movies.length > 1) { rows.push(...group); continue }
    const [primary] = images
    const motion = movies[0]
    rows.push({ ...primary, pair: raw[0], motion })
    rows.push(...group.filter(item => item !== primary && item !== raw[0] && item !== motion))
  }
  return rows
}

const names = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })
export function filtered(items: MediaItem[], marks: Marks, filters: Filters) {
  const f = filters
  const query = f.query.trim().toLowerCase()
  const recent = Date.now() - 30 * 86400000
  const result = items.filter(item => {
    const mark = marks[item.libraryId] ?? {}
    const info = item.capture ?? {}
    if (f.status === 'favorite' && !mark.favorite) return false
    if (f.status === 'recent' && item.added < recent) return false
    if (['pick', 'reject', 'pending'].includes(f.status) && (mark.flag ?? 'pending') !== f.status) return false
    if (f.rating > (mark.rating ?? 0) || (f.album && !mark.albums?.includes(f.album))) return false
    if (f.type === 'raw' && !item.pair && !RAW_EXTENSIONS.has(item.ext)) return false
    if (f.type === 'live' && !item.motion) return false
    if (f.type === 'image' && item.kind !== 'image') return false
    if (f.type === 'video' && item.kind !== 'video' && !item.motion) return false
    if (f.date && !photoDate(item).startsWith(f.date)) return false
    if (f.camera && info.camera !== f.camera) return false
    if (f.lens && info.lens !== f.lens) return false
    if (f.tag && !mark.tags?.includes(f.tag) && !item.analysis?.labels?.includes(f.tag)) return false
    if (f.person && !item.analysis?.people?.includes(f.person)) return false
    return !query || [item.name, item.pair?.name, item.motion?.name, item.folder, info.camera, info.lens, mark.note,
      mark.tags?.join(' '), item.analysis?.labels?.join(' ')].join(' ').toLowerCase().includes(query)
  })
  if (f.sort === 'date') return result.sort((a, b) => (b.capture?.date || photoDate(b)).localeCompare(a.capture?.date || photoDate(a)))
  if (f.sort === 'rating') return result.sort((a, b) => (marks[b.libraryId]?.rating ?? 0) - (marks[a.libraryId]?.rating ?? 0))
  if (f.sort === 'size') return result.sort((a, b) => b.size - a.size)
  if (f.sort === 'added') return result.sort((a, b) => b.added - a.added)
  return result.sort((a, b) => names.compare(a.name, b.name))
}

export function shortcut(event: KeyboardEvent, mark: Mark): Partial<Mark> | undefined {
  const key = event.key.toLowerCase()
  const digit = /^Digit([0-5])$/.exec(event.code)?.[1] ?? key
  if (/^[0-5]$/.test(digit)) return { rating: Number(digit) }
  if (key === 'p') return { flag: 'pick' }
  if (key === 'x') return { flag: 'reject' }
  if (key === 'u') return { flag: 'pending' }
  if (key === 'f') return { favorite: !mark.favorite }
}
