/** 筛选条件同样用于智能相册；日期按照片记录的本地年月日匹配。 */
import { useMemo } from 'react'
import { Button, Select } from '../ui/index'
import type { MediaItem } from '../shared/contracts'
import { clearFilters, photoDate, type Filters, type Marks } from './library'

export function FilterBar({ items, marks, filters, set, save, browse, analyze }: {
  items: MediaItem[]; marks: Marks; filters: Filters; set: (next: Filters) => void; save: () => void
  browse?: 'timeline' | 'people'; analyze: () => void
}) {
  const options = useMemo(() => {
    const unique = (values: (string | undefined)[]) => [...new Set(values.filter((v): v is string => !!v))].sort()
    const dates = unique(items.map(photoDate)).reverse()
    return {
      years: unique(dates.map(d => d.slice(0, 4))).reverse(), dates,
      cameras: unique(items.map(i => i.capture?.camera)), lenses: unique(items.map(i => i.capture?.lens)),
      tags: unique(items.flatMap(i => [...marks[i.libraryId]?.tags ?? [], ...i.analysis?.labels ?? []])),
      people: unique(items.flatMap(i => i.analysis?.people ?? [])),
    }
  }, [items, marks])
  const field = (key: keyof Filters, label: string, choices: string[] | Record<string, string>, current?: string) => {
    const values = Array.isArray(choices) ? choices.map(value => ({ value, label: value })) : Object.entries(choices).map(([value, label]) => ({ label, value }))
    const value = current ?? String(filters[key])
    return <Select ariaLabel={label} value={value ? 'v:' + value : 'any'} options={[{ label, value: 'any' }, ...values.map(v => ({ ...v, value: 'v:' + v.value }))]}
      onChange={choice => {
        const value = choice === 'any' ? '' : choice.slice(2)
        set({ ...filters, [key]: key === 'rating' ? Number(value) : value })
      }} />
  }
  const year = filters.date.slice(0, 4)
  const month = filters.date.slice(0, 7)
  const buckets = useMemo(() => {
    const counts = new Map<string, number>()
    if (!browse) return []
    for (const item of items) {
      const date = photoDate(item)
      const dates = date.startsWith(filters.date) && date ? [date.slice(0, year ? month.length === 7 ? 10 : 7 : 4)] : []
      const keys = browse === 'people' ? item.analysis?.people ?? [] : dates
      for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return [...counts].sort((a, b) => browse === 'timeline' ? b[0].localeCompare(a[0]) : b[1] - a[1])
  }, [items, browse, year, month, filters.date])
  return <>
    {browse && <div className="mb-filters mb-buckets">
      {browse === 'people' ? <Button size="sm" onClick={analyze}>分析人物</Button> : <Button size="sm" onClick={() => set({ ...filters, date: filters.date.length === 4 ? '' : filters.date.slice(0, -3) })}>
        {filters.date ? '‹ ' + filters.date : '按年浏览'}
      </Button>}
      {buckets.map(([key, count]) => <Button size="sm" variant="ghost" key={key} pressed={filters.person === key || filters.date === key}
        onClick={() => set({ ...filters, [browse === 'people' ? 'person' : 'date']: key })}>{key} · {count}</Button>)}
    </div>}
    <div className="mb-filters">
    {field('type', '全部类型', { image: '图片', video: '视频', raw: '相机原片', live: '动态照片' })}
    {field('status', '选片状态', { favorite: '已收藏', pending: '待筛选', pick: '保留', reject: '排除', recent: '近 30 天添加' })}
    {field('rating', '星级', { 1: '1 星以上', 2: '2 星以上', 3: '3 星以上', 4: '4 星以上', 5: '5 星' }, filters.rating ? String(filters.rating) : '')}
    {field('date', '年份', options.years, year)}
    {year && field('date', '月份', [...new Set(options.dates.filter(d => d.startsWith(year)).map(d => d.slice(0, 7)))], month.length === 7 ? month : '')}
    {month.length === 7 && field('date', '日期', options.dates.filter(d => d.startsWith(month)), filters.date.length === 10 ? filters.date : '')}
    {field('camera', '相机', options.cameras)}{field('lens', '镜头', options.lenses)}{field('tag', '标签', options.tags)}
    {!!options.people.length && field('person', '人物', options.people)}
    <Button size="sm" variant="ghost" onClick={() => set(clearFilters)}>重置</Button>
    <Button size="sm" onClick={save}>存为智能相册</Button>
    </div>
  </>
}
