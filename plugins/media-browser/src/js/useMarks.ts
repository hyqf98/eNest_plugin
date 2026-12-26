/** 人工标记分片保存，串行原子提交。异步保存失败保留上一次可靠状态。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { MediaItem } from '../shared/contracts'
import { getApi, toast } from './api'
import { members, type Mark, type Marks, type Album } from './library'

const bucketKey = (prefix: string) => 'photos.marks.' + prefix
const listKey = 'photos.markBuckets'
const albumsKey = 'photos.albums'

export function useMarks() {
  const [marks, setMarks] = useState<Marks>({})
  const [albums, setAlbums] = useState<Album[]>([])
  const [ready, setReady] = useState(false)
  const buckets = useRef(new Map<string, Marks>())
  const queue = useRef(Promise.resolve())
  useEffect(() => {
    let current = true
    const storage = getApi().storage
    async function load() {
      const [index, saved] = await Promise.all([storage.get(listKey), storage.get(albumsKey)])
      const groups = Array.isArray(index) ? index.filter(id => typeof id === 'string' && /^[0-9a-f]{2}$/.test(id)) : []
      const all: Marks = {}
      for (const id of new Set(groups)) {
        const map = (await storage.get(bucketKey(id)) ?? {}) as Marks
        if (!current) return
        buckets.current.set(id, map)
        Object.assign(all, map)
      }
      if (!current) return
      setMarks(all)
      setAlbums(Array.isArray(saved) ? saved : [])
      setReady(true)
    }
    void load().catch(() => toast('无法读取选片记录，请重新打开插件', 'error'))
    return () => { current = false }
  }, [])

  const change = useCallback((items: MediaItem[], update: Partial<Mark> | ((old: Mark) => Mark)) => {
    if (!ready) return Promise.resolve(false)
    const work = queue.current.then(async () => {
      const next = new Map(buckets.current)
      const dirty = new Set<string>()
      for (const item of items.flatMap(members)) {
        const key = item.libraryId ?? item.entryId
        const id = key.slice(0, 2)
        if (!dirty.has(id)) next.set(id, { ...next.get(id) })
        const map = next.get(id)!
        const old = map[key] ?? {}
        map[key] = { ...old, ...(typeof update === 'function' ? update(old) : update) }
        dirty.add(id)
      }
      // 单次提交至多 100 个键。分批成功后立即更新对应状态，重试时复用已经保存的结果。
      const ids = [...dirty]
      for (let i = 0; i < ids.length; i += 32) {
        const part = ids.slice(i, i + 32)
        const keys = new Set([...buckets.current.keys(), ...part])
        await getApi().storage.commit([
          { op: 'set', key: listKey, value: [...keys] },
          ...part.map(id => ({ op: 'set' as const, key: bucketKey(id), value: next.get(id) })),
        ])
        const saved: Marks = {}
        for (const id of part) {
          buckets.current.set(id, next.get(id)!)
          Object.assign(saved, next.get(id))
        }
        setMarks(old => ({ ...old, ...saved }))
      }
    })
    queue.current = work.catch(() => undefined)
    return work.then(() => true, () => { void toast('部分标记保存失败，请重试', 'error'); return false })
  }, [ready])

  const saveAlbums = useCallback(async (next: Album[]) => {
    if (!ready) return false
    try {
      await getApi().storage.commit([{ op: 'set', key: albumsKey, value: next }])
      setAlbums(next)
      return true
    } catch { void toast('相册保存失败，请重新操作', 'error'); return false }
  }, [ready])
  return { marks, albums, ready, change, saveAlbums }
}
