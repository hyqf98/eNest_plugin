/**
 * 前后端桥接：backend.call 封装加宿主能力（选文件、选保存位置、提示、存储）。
 * 视图不直接碰 window.enest。
 */

import { METHODS } from '../shared/contracts'
import type {
  ExportCancelled, ExportJob, ExportProgress, ExportResult, MediaInfo, OpenedMedia, SourceFile, SystemStatus, ThumbSource,
} from '../shared/contracts'
import type { EnestPluginApi, LocalFileHandle } from '@enest/plugin-sdk'

/** 宿主接口；不在宿主里运行时返回 null。订阅事件、读写存储这类不依赖后台的能力用它 */
function hostApi(): EnestPluginApi | null {
  return window.enest || window.zapi || null
}

/** 需要调后台时用它；后台能力缺失时抛错，由调用方决定怎么提示 */
export function getApi(): EnestPluginApi {
  const enest = hostApi()
  if (!enest?.backend?.call) throw new Error('视频剪辑需要 eNest 宿主后端支持（backend.node）')
  return enest
}

async function call<T>(method: string, args: unknown[] = [], timeoutMs = 30_000): Promise<T> {
  return getApi().backend.call<T>(method, args, { timeoutMs })
}

/**
 * 后台异常退出（崩溃、请求超时被宿主终止）时宿主会推 backend.exit。
 * 收到后必须让用户知道预览和导出已经不可用；返回取消订阅函数。
 */
export function onBackendExit(listener: () => void): () => void {
  const api = hostApi()
  if (typeof api?.on !== 'function') return () => undefined
  const handler = (payload: unknown) => {
    if ((payload as { event?: string } | null)?.event === 'backend.exit') listener()
  }
  api.on('backend.event', handler)
  return () => api.off('backend.event', handler)
}

/** 订阅导出进度；返回取消订阅函数 */
export function onExportProgress(listener: (ratio: number, stage?: ExportProgress['stage']) => void): () => void {
  const api = hostApi()
  if (typeof api?.on !== 'function') return () => undefined
  const handler = (payload: unknown) => {
    const event = payload as { event?: string; data?: Partial<ExportProgress> } | null
    if (event?.event === 'export.progress' && typeof event.data?.ratio === 'number') listener(event.data.ratio, event.data.stage)
  }
  api.on('backend.event', handler)
  return () => api.off('backend.event', handler)
}

export const backend = {
  hello: () => call<SystemStatus>(METHODS.systemHello),
  /** 把页面选到的文件句柄交给后端，换回素材编号、预览地址和元信息 */
  open: async (handleId: string) => call<OpenedMedia>(METHODS.mediaOpen, [handleId], 60_000),
  info: async (mediaId: string) => call<MediaInfo>(METHODS.mediaInfo, [mediaId], 60_000),
  thumbs: async (mediaId: string) => call<ThumbSource>(METHODS.mediaThumbs, [mediaId]),
  waveform: async (mediaId: string) => call<{ url: string | null }>(METHODS.mediaWaveform, [mediaId], 60_000),
  close: () => call<null>(METHODS.mediaClose),
  /** ffmpeg 路径的导出；可能跑很久，超时放到 24 小时 */
  exportStart: (job: ExportJob) => call<ExportResult | ExportCancelled>(METHODS.exportStart, [job], 86_400_000),
  exportCancel: () => call<null>(METHODS.exportCancel),
  /** 页面路径的落盘：打开、按偏移写、收尾、放弃 */
  exportOpen: (saveHandleId: string) => call<null>(METHODS.exportOpen, [saveHandleId], 60_000),
  exportWrite: async (position: number, bytes: Uint8Array) => {
    // 结构化克隆能传 ArrayBuffer，比 base64 省一半多
    await call<null>(METHODS.exportWrite, [position, bytes], 60_000)
  },
  exportFinish: () => call<number>(METHODS.exportFinish, [], 60_000),
  exportAbort: () => call<null>(METHODS.exportAbort, [], 60_000),
}

/** 宿主签发的本地文件句柄，只留页面要用的字段 */
const toSource = (handle: LocalFileHandle): SourceFile => ({
  handleId: handle.id, name: handle.name, size: handle.size, displayPath: handle.displayPath,
})

/** 宿主接口的「必有」版本：不在宿主里时给出和场景相符的提示 */
function requireHost(): EnestPluginApi {
  const api = hostApi()
  if (!api) throw new Error('这个操作需要在 eNest 里使用')
  return api
}

export const host = {
  /** 弹系统文件选择框；取消返回 null */
  pickVideo: async (): Promise<SourceFile | null> => {
    const handle = (await requireHost().localFiles.pick({ kind: 'file', multiple: false }))?.[0]
    return handle ? toSource(handle) : null
  },
  /** 把拖进来的文件换成句柄；宿主会弹原生确认，取消返回空数组 */
  fromDrop: async (files: File[]): Promise<SourceFile | null> => {
    const handle = (await requireHost().localFiles.fromDrop(files))?.[0]
    return handle ? toSource(handle) : null
  },
  /** 弹系统保存框选位置；取消返回 null */
  pickSave: async (defaultName: string): Promise<{ handleId: string } | null> => {
    const handle = await requireHost().localFiles.pickSave({ defaultName })
    return handle ? { handleId: handle.id } : null
  },
  /** 重开时恢复工程：让用户确认一次读取原视频 */
  confirmPath: async (path: string): Promise<SourceFile | null> => {
    const handle = (await requireHost().localFiles.confirmPaths([path]))?.[0]
    return handle ? toSource(handle) : null
  },
  toast: async (body: string, level: 'info' | 'success' | 'warn' | 'error' = 'info'): Promise<void> => {
    try {
      await requireHost().ui.toast({ body, level })
    } catch {
      // 提示失败不影响业务
    }
  },
  beforeClose: (save: () => Promise<void>) => requireHost().onBeforeClose(save),
  storage: {
    get: async <T>(key: string): Promise<T | null> => {
      const value = await requireHost().storage.get(key)
      return (value ?? null) as T | null
    },
    commit: (key: string, value: unknown) => requireHost().storage.commit([{ op: 'set', key, value }]),
  },
}
