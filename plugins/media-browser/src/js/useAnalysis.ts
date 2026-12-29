/** 按用户操作启动模型，单张处理并提交。暂停后再次运行时只补未完成的照片。 */
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { METHODS, type MediaItem, type Analysis } from '../shared/contracts'
import { browser, call, getApi, toast } from './api'

export type AnalysisType = 'topics' | 'faces' | 'similar'
interface Result extends Analysis { additions?: string[]; query?: Float32Array; skipped?: boolean; error?: string }
interface Progress { running: boolean; received: number; total: number; error: string; tokens: string[] }

function ask(worker: Worker, signal: AbortSignal, payload: object) {
  return new Promise<Result>((resolve, reject) => {
    signal.throwIfAborted()
    const stop = () => reject(new Error('已暂停'))
    signal.addEventListener('abort', stop, { once: true })
    worker.onmessage = ({ data }: MessageEvent<Result>) => {
      signal.removeEventListener('abort', stop)
      if (data.error) reject(new Error(data.error))
      else resolve(data)
    }
    worker.onerror = event => { signal.removeEventListener('abort', stop); reject(new Error(event.message || '模型加载失败')) }
    worker.postMessage(payload)
  })
}

function score(image: string, query: Float32Array) {
  const vector = atob(image)
  let sum = 0, norm = 0
  for (let i = 0; i < query.length; i++) {
    const n = vector.charCodeAt(i) - 128
    sum += n * query[i]
    norm += n * n
  }
  return sum / (Math.sqrt(norm) || 1)
}

export function useAnalysis(setItems: Dispatch<SetStateAction<MediaItem[]>>) {
  const active = useRef<AbortController>()
  const [progress, setProgress] = useState<{ label: string; percent?: number }>()
  const [slow, setSlow] = useState(true)
  const [results, setResults] = useState<string[]>([])
  function pause() {
    if (!active.current) return
    active.current.abort()
    void call(METHODS.modelCancel).catch(() => undefined)
  }
  useEffect(() => () => pause(), [])
  async function start(kind: AnalysisType, items: MediaItem[], phrase = '') {
    if (active.current) return
    const controller = new AbortController()
    const signal = controller.signal
    active.current = controller
    const worker = new Worker(new URL('./vision.worker.ts', import.meta.url), { type: 'module' })
    const pending = new Map<string, Analysis>()
    const flush = () => {
      if (!pending.size) return
      const completed = new Map(pending)
      pending.clear()
      setItems(old => old.map(item => completed.has(item.libraryId) ? { ...item, analysis: completed.get(item.libraryId) } : item))
    }
    setProgress({ label: '准备本地分析…' })
    try {
      const storage = getApi().storage
      const previous = (kind === 'faces' ? await storage.get('photos.people') : []) as string[] | null
      const people = Array.isArray(previous) ? previous : []
      if (kind !== 'similar') {
        signal.throwIfAborted()
        let state = await call<Progress>(METHODS.modelLoad, [kind])
        while (state.running) {
          signal.throwIfAborted()
          const percent = state.total > 0 ? Math.min(100, Math.max(0, 100 * state.received / state.total)) : undefined
          setProgress({ label: percent == null ? '准备模型…' : '准备模型 · ' + Math.round(percent) + '%', percent })
          await new Promise(resolve => window.setTimeout(resolve, 500))
          state = await call<Progress>(METHODS.modelStatus)
        }
        if (state.error) throw new Error(state.error)
        const { origin } = await browser.origin()
        setProgress({ label: '加载模型…' })
        await ask(worker, signal, { urls: state.tokens.map(token => origin + '/model/' + token), previous: people, kind })
      }
      const query = phrase && (await ask(worker, signal, { query: phrase })).query
      const photos = items.filter(i => i.kind === 'image' && i.thumbUrl)
      const matches: { id: string; score: number }[] = []
      const field = kind === 'similar' ? 'fingerprint' : kind === 'faces' ? 'people' : 'embedding'
      let skipped = 0
      for (const [index, item] of photos.entries()) {
        signal.throwIfAborted()
        let analysis = item.analysis ?? {}
        if (!analysis[field]) {
          // 当前张尚未提交，用已处理的张数计算进度。
          setProgress({ label: '本地分析 · ' + (index + 1) + ' / ' + photos.length, percent: index / photos.length * 100 })
          const { additions, skipped: missing, ...result } = await ask(worker, signal, { url: item.thumbUrl })
          if (missing) { skipped++; continue }
          if (additions?.length) {
            people.push(...additions)
            await storage.commit([{ op: 'set', key: 'photos.people', value: people }])
          }
          analysis = { ...analysis, ...result }
          await browser.analysis(item, analysis)
          pending.set(item.libraryId, analysis)
          if (pending.size >= 20) flush()
          if (slow) await new Promise(resolve => window.setTimeout(resolve, 100))
        }
        if (query && analysis.embedding) matches.push({ id: item.libraryId, score: score(analysis.embedding, query) })
      }
      if (query) setResults(matches.sort((a, b) => b.score - a.score).slice(0, 100).map(m => m.id))
      void toast('已分析 ' + (photos.length - skipped) + ' 张照片' + (skipped ? '，跳过 ' + skipped + ' 张无预览照片' : ''), 'info')
    } catch (error) {
      if (!signal.aborted) void toast('分析中断，已保存进度。' + String(error).slice(0, 130), 'error')
    } finally {
      flush()
      worker.terminate()
      active.current = undefined
      setProgress(undefined)
    }
  }
  return { start, pause, progress, slow, setSlow, results, setResults }
}
