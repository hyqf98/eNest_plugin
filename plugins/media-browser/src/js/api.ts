/**
 * 前后端桥接：backend.call 封装 + 宿主能力（选目录、提示）。
 * 视图不直接碰 window.enest.backend。
 */

import type { DeleteResult, FolderNode, MediaItem, MoveResult, RootEntry, ScanStatus, TrashTarget, Analysis } from '../shared/contracts'
import { METHODS } from '../shared/contracts'

export function getApi() {
  const enest = window.enest || window.zapi
  if (!enest?.backend?.call) throw new Error('媒体浏览需要 eNest 宿主后端支持（backend.node）')
  return enest
}

export async function call<T>(method: string, args: unknown[] = [], timeoutMs = 30_000): Promise<T> {
  return getApi().backend.call<T>(method, args, { timeoutMs })
}

/**
 * 列表类接口的形状保险：后端异常、版本不匹配或宿主夹具返回非数组时，
 * 按空列表处理而不是让渲染层崩溃。宁可显示「没有内容」，也不白屏。
 */
function asArray<T>(value: T): T {
  return Array.isArray(value) ? value : ([] as unknown as T)
}

/**
 * 后端异常退出（崩溃、请求超时被宿主终止）时宿主会推 backend.exit。
 * 收到后必须让用户知道界面上的内容已经过期；返回取消订阅函数。
 */
export function onBackendExit(listener: () => void): () => void {
  const api = getApi()
  if (typeof api.on !== 'function') return () => undefined
  const handler = (payload: unknown) => {
    if ((payload as { event?: string } | null)?.event === 'backend.exit') listener()
  }
  api.on('backend.event', handler)
  return () => api.off('backend.event', handler)
}

export const roots = {
  list: async () => asArray(await call<RootEntry[]>(METHODS.rootsList)),
  async restore() {
    const files = getApi().localFiles
    if (typeof files.directoryGrants === 'function') {
      const saved = await files.directoryGrants()
      const previous = await roots.list()
      for (const root of previous) {
        if (root.grantKey && !saved.some(item => item.key === root.grantKey && item.active && item.path === root.displayPath)) {
          await call(METHODS.rootsRemove, [root.rootId, true])
        }
      }
      for (const grant of saved) {
        if (grant.active && grant.writable && grant.key) await call(METHODS.rootsAdd, ['directory-grant:' + grant.key])
      }
    }
    return roots.list()
  },
  async add(remember = false, hint?: RootEntry): Promise<{ entry: RootEntry; added: boolean } | null> {
    const files = getApi().localFiles
    let id: string
    if (remember && typeof files.directoryGrants === 'function') {
      const key = hint?.grantKey ?? crypto.randomUUID()
      const result = await files.grantDirectory({ key, access: 'write', path: hint?.displayPath, purpose: '在媒体库中浏览、移动及整理照片和视频' })
      if (!result.active || result.key !== key) throw new Error('目录授权未生效，请重新选择')
      id = 'directory-grant:' + key
    } else {
      const [handle] = await files.pick({ kind: 'directory', access: 'write' })
      if (!handle) return null
      id = handle.id
    }
    return call(METHODS.rootsAdd, [id])
  },
  async remove(root: RootEntry) {
    if (root.grantKey && typeof getApi().localFiles.directoryGrants === 'function') await getApi().localFiles.revokeDirectory(root.grantKey)
    return asArray(await call<RootEntry[]>(METHODS.rootsRemove, [root.rootId]))
  },
}

export interface TreeRoot {
  node: FolderNode
  children: FolderNode[]
}

export const browser = {
  library: (offset: number, root?: string) => call<{ items: MediaItem[]; total: number }>(METHODS.libraryList, [offset, root]),
  scan: (hash: boolean) => call<ScanStatus>(METHODS.libraryScan, [hash]),
  status: () => call<ScanStatus>(METHODS.libraryStatus),
  cancel: () => call<void>(METHODS.libraryCancel),
  analysis: (item: MediaItem, data: Analysis) => call<void>(METHODS.libraryAnalysis, [item.entryId, data]),
  trash: async (ids: string[]) => {
    const files = getApi().localFiles
    if (typeof files.trashChildren !== 'function') throw new Error('当前宿主缺少批量回收能力，请升级 eNest')
    const targets = await call<TrashTarget[]>(METHODS.trashPlan, [ids])
    const done = await files.trashChildren(targets)
    if (done.length) {
      await call(METHODS.trashRefresh, [done.map(index => ids[index])]).catch(() => toast('文件已移到废纸篓，请刷新媒体库', 'warn'))
    }
    return done
  },
  tree: async () => asArray(await call<TreeRoot[]>(METHODS.treeLoad, [], 60_000)).map(root => ({ ...root, children: asArray(root?.children) })),
  subfolders: async (entryId: string) => asArray(await call<FolderNode[]>(METHODS.folderSubfolders, [entryId])),
  folder: async (entryId: string, offset = 0, limit = 200) => {
    const page = await call<{ items: MediaItem[]; total: number }>(METHODS.folderList, [entryId, offset, limit], 60_000)
    return { items: asArray(page?.items), total: Number.isFinite(page?.total) ? page.total : 0 }
  },
  move: (entryIds: string[], targetFolderId: string, pairs: string[][]) => call<MoveResult>(METHODS.itemsMove, [entryIds, targetFolderId, pairs], 120_000),
  remove: (entryIds: string[]) => call<DeleteResult>(METHODS.itemsDelete, [entryIds], 120_000),
  origin: () => call<{ origin: string }>(METHODS.mediaOrigin),
}

export async function toast(body: string, level: 'info' | 'success' | 'warn' | 'error' = 'info'): Promise<void> {
  try {
    await getApi().ui.toast({ body, level })
  } catch {
    // 提示失败不影响业务
  }
}
