// 首页、网格和本地库共用缩略图队列。离屏后无人等待的排队项直接移除。
import { useCallback, useEffect, useState } from 'react'
import { thumbs, library, media } from './api'
import { ThumbnailCache } from '../shared/thumbnailCache'

interface CacheEntry {
  dataUrl: string | null
  error?: string
}

interface ThumbnailJob {
  key: string
  load: () => Promise<CacheEntry>
  listeners: Set<(result: CacheEntry) => void>
}

const cache = new ThumbnailCache<CacheEntry>(400)
const jobs = new Map<string, ThumbnailJob>()
const queue: ThumbnailJob[] = []
const MAX_ACTIVE = 4
let active = 0

async function run(job: ThumbnailJob) {
  active++
  let result: CacheEntry
  try {
    result = await job.load()
  } catch (error) {
    result = { dataUrl: null, error: error instanceof Error ? error.message : String(error) }
  }
  // 删除或重新导入期间完成的旧请求不再写回缓存。
  if (jobs.get(job.key) === job) {
    jobs.delete(job.key)
    if (result.dataUrl) cache.set(job.key, result)
    job.listeners.forEach(listener => listener(result))
  }
  active--
  pump()
}

function pump() {
  while (active < MAX_ACTIVE) {
    const job = queue.shift()
    if (!job) break
    void run(job)
  }
}

function dropQueued(job: ThumbnailJob) {
  const index = queue.indexOf(job)
  if (index === -1) return
  queue.splice(index, 1)
  jobs.delete(job.key)
}

function useThumb(key: string, load: ThumbnailJob['load'], priority: boolean) {
  const [finished, setFinished] = useState<{ key: string; result: CacheEntry }>()
  const cached = cache.get(key)
  useEffect(() => {
    if (!key || cached) return
    // 从首次渲染到订阅之间，另一张卡片可能已完成相同请求。
    const ready = cache.get(key)
    if (ready) {
      setFinished({ key, result: ready })
      return
    }
    let job = jobs.get(key)
    if (!job) {
      job = { key, load, listeners: new Set() }
      jobs.set(key, job)
      queue.push(job)
    }
    // 网格已经订阅同一张图时只提升排队顺序，保留所有订阅者。
    if (priority) {
      const index = queue.indexOf(job)
      if (index > 0) {
        queue.splice(index, 1)
        queue.unshift(job)
      }
    }
    const onReady = (result: CacheEntry) => setFinished({ key, result })
    job.listeners.add(onReady)
    pump()
    return () => {
      job.listeners.delete(onReady)
      if (!job.listeners.size) dropQueued(job)
    }
  }, [key, load, priority, cached])
  const entry = cached ?? (finished?.key === key ? finished.result : undefined)
  return { dataUrl: entry?.dataUrl ?? null, loading: !!key && !entry, error: entry?.error }
}

export function useThumbnail(url?: string, headers?: Record<string, string>, priority = false) {
  const key = url ? JSON.stringify([url, headers]) : ''
  const load = useCallback(async () => {
    if (!url) return { dataUrl: null }
    const result = await thumbs.get(url, headers)
    return { dataUrl: result.dataUrl, error: result.message }
  }, [url, headers])
  return useThumb(key, load, priority)
}

export function useLibraryThumbnail(id: string, priority = false) {
  const load = useCallback(async () => {
    const result = await library.thumbnail(id)
    return { dataUrl: result.dataUrl, error: result.message }
  }, [id])
  return useThumb(id ? 'library:' + id : '', load, priority)
}

export function invalidateLibraryThumbnail(id: string): void {
  media.invalidateLibraryPreview(id)
  const key = 'library:' + id
  const job = jobs.get(key)
  if (job) dropQueued(job)
  jobs.delete(key)
  cache.delete(key)
}
