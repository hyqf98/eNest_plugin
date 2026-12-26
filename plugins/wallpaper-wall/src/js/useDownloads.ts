// 下载按后端任务编号汇总。水滴屏只收进度，文件标题及原始错误留在页面内。
import { useCallback, useEffect, useRef, useState } from 'react'
import { createTransferActivity } from '@enest/plugin-kit/activity'
import type { DownloadProgress, WallpaperItem } from '../shared/contracts'
import * as api from './api'

export function useDownloads(refreshLibrary: () => Promise<void>) {
  const [activeDownload, setActiveDownload] = useState<DownloadProgress>()
  const latestRefresh = useRef(refreshLibrary)
  latestRefresh.current = refreshLibrary
  const controller = useRef<ReturnType<typeof trackDownloads> | null>(null)

  useEffect(() => {
    const tracker = trackDownloads(setActiveDownload, () => latestRefresh.current())
    controller.current = tracker
    return () => {
      controller.current = null
      tracker.dispose()
    }
  }, [])

  const download = useCallback((item: WallpaperItem) => {
    if (!controller.current) return Promise.reject(new Error('下载服务未就绪'))
    return controller.current.download(item)
  }, [])
  return { activeDownload, download }
}

function trackDownloads(show: (progress?: DownloadProgress) => void, refreshLibrary: () => Promise<void>) {
  const batch = createTransferActivity('壁纸下载')
  const jobs = new Map<string, DownloadProgress>()
  const waiting = new Map<string, (progress: DownloadProgress) => void>()
  const starting = new Set<Map<string, DownloadProgress>>()
  const inFlight = new Map<string, Promise<string>>()
  let disposed = false
  let off: (() => void) | undefined

  function progressOf(progress: DownloadProgress) {
    const { jobId, phase, percent } = progress
    // 后端可能在 download 返回任务编号之前就送达进度或终态，只缓存启动期间的最后一条。
    if (!waiting.has(jobId)) {
      for (const early of starting) early.set(jobId, progress)
      return
    }
    batch.report(jobId, phase, percent)
    if (phase === 'done' || phase === 'failed' || phase === 'cancelled') {
      jobs.delete(jobId)
      waiting.get(jobId)?.(progress)
      waiting.delete(jobId)
      if (phase === 'done') {
        void api.flushStorage()
        void refreshLibrary()
      }
    } else jobs.set(jobId, progress)
    if (!disposed) show(Array.from(jobs.values()).at(-1))
  }

  function interrupt(message: string) {
    for (const job of jobs.values()) progressOf({ ...job, phase: disposed ? 'cancelled' : 'failed', message })
    starting.clear()
    batch.end()
  }

  try {
    off = api.onBackendEvent(payload => {
      if (payload.event === 'download.progress') progressOf(payload.data as DownloadProgress)
      if (payload.event === 'backend.exit') interrupt('下载服务已退出')
    })
  } catch { /* 页面启动错误由主视图展示。 */ }

  async function start(item: WallpaperItem) {
    if (!off || disposed) throw new Error('下载服务未就绪')
    const early = new Map<string, DownloadProgress>()
    starting.add(early)
    let jobId: string
    try {
      const job = await api.library.download(item)
      if (!starting.has(early)) throw new Error('下载服务已退出')
      jobId = job.jobId
    } finally {
      starting.delete(early)
    }
    return new Promise<string>((resolve, reject) => {
      const queued: DownloadProgress = { jobId, sourceId: item.sourceId, remoteId: item.remoteId, title: item.title, phase: 'queued' }
      const timer = window.setTimeout(() => {
        progressOf({ ...queued, phase: 'failed', message: '下载等待超时' })
      }, 300_000)
      waiting.set(jobId, progress => {
        window.clearTimeout(timer)
        if (progress.phase === 'done' && progress.libraryId) resolve(progress.libraryId)
        else reject(new Error(progress.message || '下载失败'))
      })
      progressOf(early.get(jobId) ?? queued)
    })
  }

  function download(item: WallpaperItem) {
    const key = JSON.stringify([item.sourceId, item.remoteId])
    const pending = inFlight.get(key)
    if (pending) return pending
    const job = start(item).finally(() => inFlight.delete(key))
    inFlight.set(key, job)
    return job
  }

  function dispose() {
    disposed = true
    off?.()
    interrupt('下载已停止')
  }
  return { download, dispose }
}
