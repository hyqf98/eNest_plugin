/**
 * 全局状态：图床配置、上传任务、服务状态、当前栏目。
 *
 * 原则：后端是状态的唯一来源。启动时拉一次快照，之后订阅后端事件，不轮询。
 */

import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createTransferActivity } from '@enest/plugin-kit/activity'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import type { AppSettings, BedDefinition, BedDraft, UploadTask } from '../shared/contracts'
import type { PluginServiceStatus } from '@enest/plugin-sdk'
import type { BedView } from './api'
import * as api from './api'

export type NavId = 'upload' | 'gallery' | 'settings'
export const PAGES: ReadonlyArray<{ id: NavId; label: string }> = [
  { id: 'upload', label: '上传' },
  { id: 'gallery', label: '相册' },
]

export interface AppState {
  ready: boolean
  bootError: string
  beds: BedView[]
  settings: AppSettings
  definitions: BedDefinition[]
  /** 上传任务按发起时间倒序 */
  tasks: UploadTask[]
  /** 进行中（排队 / 读取 / 上传中）的任务数 */
  activeCount: number
  service: PluginServiceStatus | null
  nav: NavId
  navigate: (nav: NavId, panel?: string) => void
  beforeNavigate: { current: ((leave: () => void) => void) | null }
  targetBed: BedView | undefined
  setTargetBed: (id: string) => void
  /** 上次进入设置时停留的面板：从子页返回时回到原处 */
  settingsPanel: string
  reloadConfig: () => Promise<void>
  saveConfig: (bed: BedDraft) => Promise<void>
  /** 只改偏好，不碰图床列表 */
  saveSettings: (patch: Partial<AppSettings>) => Promise<void>
  removeBed: (id: string) => Promise<string[]>
  notify: (body: string, level?: 'info' | 'success' | 'warn' | 'error') => void
  defaultBed: BedView | undefined
}

function isActive(task: UploadTask) {
  return task.state === 'queued' || task.state === 'reading' || task.state === 'uploading'
}

const Context = createContext<AppState | null>(null)

export function useApp(): AppState {
  const value = useContext(Context)
  if (!value) throw new Error('useApp 必须在 AppProvider 内使用')
  return value
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [bootError, setBootError] = useState('')
  const [beds, setBeds] = useState<BedView[]>([])
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [definitions, setDefinitions] = useState<BedDefinition[]>([])
  const [tasks, setTasks] = useState<UploadTask[]>([])
  const [service, setService] = useState<PluginServiceStatus | null>(null)
  const [nav, setNav] = useState<NavId>('upload')
  const [settingsPanel, setSettingsPanel] = useState('beds')
  const [targetId, setTargetBed] = useState('')
  const beforeNavigate = useRef<((leave: () => void) => void) | null>(null)
  const navigate = useCallback((page: NavId, panel?: string) => {
    const leave = () => {
      if (panel) setSettingsPanel(panel)
      setNav(page)
    }
    if (beforeNavigate.current) beforeNavigate.current(leave)
    else leave()
  }, [])

  // 进度事件可能很密；内嵌视图里 requestAnimationFrame 不一定派发，用 setTimeout(0) 合并同一轮的更新
  const pending = useRef(new Map<string, UploadTask>())
  const scheduled = useRef<number | null>(null)
  const applyTask = useCallback((task: UploadTask) => {
    pending.current.set(task.id, task)
    if (scheduled.current !== null) return
    scheduled.current = window.setTimeout(() => {
      scheduled.current = null
      const batch = pending.current
      pending.current = new Map()
      setTasks(current => {
        const map = new Map(current.map(item => [item.id, item]))
        for (const [id, value] of batch) map.set(id, value)
        return [...map.values()].sort((a, b) => (a.id < b.id ? 1 : -1))
      })
    }, 0)
  }, [])

  const reloadConfig = useCallback(async () => {
    const config = await api.config.get()
    // 后端返回残缺结构时按空配置处理：beds 不是数组的话，下面 defaultBed 的
    // useMemo 会在 beds.find 上抛错，整棵 React 树卸载成白屏。
    setBeds(Array.isArray(config?.beds) ? config.beds : [])
    setSettings(config?.settings)
    setDefinitions(Array.isArray(config?.definitions) ? config.definitions : [])
  }, [])

  const notify = useCallback(async (body: string, level: 'info' | 'success' | 'warn' | 'error' = 'info') => {
    await api.host.toast(body, level)
  }, [])

  useEffect(() => {
    let disposed = false
    const offs: Array<() => void> = []
    const uploads = createTransferActivity('图片上传')
    const report = (task: UploadTask) => {
      uploads.report(task.id, task.state, task.progress)
      applyTask(task)
    }
    void (async () => {
      try {
        await reloadConfig()
        if (disposed) return
        // 先订阅再读快照，避免快照载入期间收到的完成事件被旧进度覆盖。
        let early: Map<string, UploadTask> | null = new Map()
        let exited = false
        offs.push(api.onUploadProgress(task => {
          if (disposed) return
          if (early) early.set(task.id, task)
          else report(task)
        }))
        offs.push(api.onBackendEvent(payload => {
          if (disposed || payload.event !== 'backend.exit') return
          exited = true
          early?.clear()
          uploads.end('error')
          pending.current.clear()
          setTasks(tasks => tasks.map(task => isActive(task) ? { ...task, state: 'failed', error: '上传服务已退出' } : task))
        }))
        const snapshot = await api.upload.list().catch(() => [])
        if (disposed) return
        if (!exited && Array.isArray(snapshot)) {
          for (const task of snapshot) if (!early.has(task.id)) report(task)
        }
        for (const task of early.values()) report(task)
        early = null
        offs.push(api.host.onServiceChanged(status => { if (!disposed) setService(status) }))
        // 冷启动按入口参数定位：从壳的设置页或 Quick 进来时直接落到对应栏目
        const hostApi = window.enest || window.zapi
        const code = hostApi?.getEnterCode?.()
        if (code === 'settings') setNav('settings')
        offs.push(hostApi?.onEnter?.(event => { if (event.code === 'settings') navigate('settings', 'beds') }) ?? (() => undefined))
        setReady(true)
        void api.host.serviceStatus().then(status => { if (!disposed) setService(status) }).catch(() => undefined)
      } catch (error) {
        if (!disposed) setBootError(pluginErrorMessage(error, '图床加载失败，请重新打开插件。'))
      }
    })()
    return () => {
      disposed = true
      uploads.end()
      if (scheduled.current !== null) window.clearTimeout(scheduled.current)
      scheduled.current = null
      pending.current.clear()
      for (const off of offs) { try { off() } catch { /* 已释放 */ } }
    }
  }, [applyTask, reloadConfig, navigate])

  const activeCount = useMemo(() => tasks.filter(isActive).length, [tasks])
  const defaultBed = useMemo(() => (Array.isArray(beds) ? beds.find(bed => bed.id === settings?.defaultBedId) ?? beds[0] : undefined), [beds, settings])

  const value = useMemo<AppState>(() => ({
    ready, bootError, beds, settings: settings ?? {
      defaultBedId: '', linkFormat: 'markdown', customLinkTemplate: '![$fileName]($url)', autoCopy: true, naming: 'timestamp', deleteRemote: false
    },
    definitions, tasks, activeCount, service,
    nav, navigate, settingsPanel, beforeNavigate,
    targetBed: beds.find(bed => bed.id === targetId) ?? defaultBed, setTargetBed,
    reloadConfig,
    saveConfig: async bed => {
      const result = await api.config.save(bed)
      setBeds(result.beds)
      setSettings(result.settings)
      for (const ref of result.releaseRefs ?? []) await api.host.removeSecret(ref)
    },
    saveSettings: async patch => {
      const result = await api.settingsApi.save(patch)
      setSettings(result.settings)
      if (patch.defaultBedId) setTargetBed('')
    },
    removeBed: async id => {
      const result = await api.config.removeBed(id)
      setBeds(result.beds)
      return result.releaseRefs
    },
    notify,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    defaultBed,
  }), [ready, bootError, beds, settings, definitions, tasks, activeCount, service, nav, settingsPanel, reloadConfig, notify, defaultBed, targetId, navigate])

  return createElement(Context.Provider, { value }, children)
}
