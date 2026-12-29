/**
 * 后端入口（utilityProcess）。消息循环、初始化与关闭流程在这里；
 * 各业务方法在 dispatch 里按契约的方法名分发。
 *
 * 约定：
 * - 请求默认 30 秒超时且超时会终止整个后端：目录扫描与批量操作都在这个预算内完成。
 * - 关闭只有约 900ms：onShutdown 里只停回环服务。
 * - 路径与句柄不进日志、错误消息与事件。
 */

import { requestHost, beginShutdown, confirmWithUser, currentScope, initializeRuntime, installSignalHandlers, isClosing, onShutdown, parentPort, receiveHostResponse } from './runtime.ts'
import { addRoot, refreshRoots, removeRoot } from './roots.ts'
import { deleteItems, listMedia, listSubfolders, loadTree, moveItems, trashPlan, refreshTrashed } from './fs.ts'
import { forgetIndex, libraryPage, saveAnalysis } from './catalog.ts'
import { startScan, stopScan, scanStatus } from './scan.ts'
import { modelStatus, cancelModels, loadModels } from './models.ts'
import { startMediaServer, stopMediaServer, urlFor } from './mediaServer.ts'
import { hasFfmpeg, hasQuickLook } from './thumbs.ts'
import { METHODS } from '../src/shared/contracts.ts'

const port = parentPort()
let ready: Promise<void> | undefined
let rootChanges = Promise.resolve()

/** 关联、取消关联和历史记录写入按接收顺序完成，避免旧清理请求误删刚重连的索引。 */
function updateRoots<T>(work: () => Promise<T>): Promise<T> {
  const action = rootChanges.then(() => {
    if (isClosing()) throw new Error('媒体库已关闭')
    return work()
  })
  rootChanges = action.then(() => undefined, () => undefined)
  return action
}

port.on('message', ({ data }) => {
  if (!data || typeof data !== 'object') return
  const message = data as Record<string, unknown>
  if (message.type === 'init') {
    try {
      initializeRuntime(message as never)
      ready = Promise.resolve()
    } catch (error) {
      port.postMessage({ id: 0, ok: false, error: errorText(error) })
    }
    return
  }
  if (message.type === 'host.response') {
    receiveHostResponse(message as never)
    return
  }
  if (message.type === 'shutdown') {
    void beginShutdown()
    return
  }
  if (!Number.isSafeInteger(message.id)) return
  if (typeof message.method !== 'string') {
    port.postMessage({ id: message.id, ok: false, error: 'invalid backend method' })
    return
  }
  void handleRequest(message.id as number, message.method, message.args)
})

installSignalHandlers()

onShutdown(async () => {
  // 只停回环服务；缩略图缓存留在磁盘上，下次直接命中
  await stopMediaServer().catch(() => undefined)
})

async function handleRequest(id: number, method: string, rawArgs: unknown): Promise<void> {
  try {
    if (isClosing()) throw new Error('后端正在关闭')
    const scope = currentScope()
    await ready
    const args = Array.isArray(rawArgs) ? rawArgs : []
    const data = await dispatch(method, args)
    if (!scope.isCurrent()) return
    port.postMessage({ id, ok: true, data })
  } catch (error) {
    port.postMessage({ id, ok: false, error: errorText(error) })
  }
}

function text(value: unknown, label: string, max = 512): string {
  if (typeof value !== 'string' || !value) throw new Error(`${label}无效`)
  return value.slice(0, max)
}

function idList(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length) throw new Error('没有选择条目')
  return [...new Set(value.filter((item): item is string => typeof item === 'string'))]
}

async function dispatch(method: string, args: unknown[]): Promise<unknown> {
  switch (method) {
    case METHODS.systemHello:
      return {
        pluginId: currentScope().pluginId,
        platform: process.platform,
        ffmpeg: await hasFfmpeg(),
        quickLook: hasQuickLook(),
      }

    /* ---------------- 根目录 ---------------- */
    case METHODS.rootsList:
      await rootChanges
      return refreshRoots()

    case METHODS.rootsAdd:
      return updateRoots(() => addRoot(text(args[0], '目录句柄')))

    case METHODS.rootsRemove: return updateRoots(async () => {
      stopScan()
      const root = text(args[0], '目录标识')
      const offline = args[1] === true
      const result = await removeRoot(root, offline)
      if (!offline) await forgetIndex(root)
      return result
    })
    case METHODS.libraryScan: return startScan(args[0] === true)
    case METHODS.libraryStatus: return scanStatus()
    case METHODS.libraryCancel: return stopScan()
    case METHODS.mapTile: {
      const [z, x, y] = args as number[]
      if (![z, x, y].every(Number.isInteger) || z < 1 || z > 18 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) throw new Error('地图范围无效')
      const tile = await requestHost<{ status: number; bodyBase64: string }>('network.fetch', {
        url: 'https://tile.openstreetmap.org/' + [z, x, y].join('/') + '.png', maxBytes: 1024 * 1024,
        headers: { 'User-Agent': 'eNest-MediaBrowser/1.0 (desktop photo map)' },
      })
      if (tile.status !== 200) throw new Error('地图服务暂时不可用')
      return 'data:image/png;base64,' + tile.bodyBase64
    }
    case METHODS.modelLoad: return loadModels(args[0] === 'faces' ? 'faces' : 'topics')
    case METHODS.modelStatus: return modelStatus()
    case METHODS.modelCancel: return cancelModels()
    case METHODS.libraryAnalysis: return saveAnalysis(text(args[0], '照片标识'), args[1])
    case METHODS.libraryList: {
      const offset = Number.isSafeInteger(args[0]) ? Number(args[0]) : 0
      const page = await libraryPage(Math.max(0, offset), 200, typeof args[1] === 'string' ? args[1] : undefined)
      return { ...page, items: page.items.map(item => ({ ...item, thumbUrl: urlFor('t', item.entryId) })) }
    }

    /* ---------------- 浏览 ---------------- */
    case METHODS.treeLoad:
      return loadTree()

    case METHODS.folderList: {
      const offset = Number.isSafeInteger(args[1]) ? (args[1] as number) : 0
      const limit = Number.isSafeInteger(args[2]) ? (args[2] as number) : 200
      const result = await listMedia(text(args[0], '文件夹标识'), Math.max(0, offset), Math.min(Math.max(limit, 1), 500))
      return { ...result, items: result.items.map(item => ({ ...item, thumbUrl: urlFor('t', item.entryId) })) }
    }

    case METHODS.folderSubfolders:
      return listSubfolders(text(args[0], '文件夹标识'))

    /* ---------------- 媒体 ---------------- */
    case METHODS.mediaOrigin:
      return { origin: await startMediaServer() }

    /* ---------------- 文件操作 ---------------- */
    case METHODS.trashRefresh: return refreshTrashed(idList(args[0]))
    case METHODS.trashPlan:
      stopScan()
      return trashPlan(idList(args[0]))
    case METHODS.itemsMove:
      stopScan()
      return moveItems(idList(args[0]), text(args[1], '目标文件夹'), args[2])

    case METHODS.itemsDelete: {
      const ids = idList(args[0])
      stopScan()
      const targets = await trashPlan(ids)
      const detail = targets.slice(0, 5).map(target => target.relativePath).join('\n')
      const ok = await confirmWithUser('永久删除', '将永久删除 ' + ids.length + ' 项，此操作无法撤销。', detail)
      if (!ok) return { deleted: 0, failed: [], cancelled: true }
      const current = await trashPlan(ids)
      if (current.some((item, i) => item.identity !== targets[i].identity)) throw new Error('所选文件已更换，请重新选择')
      return deleteItems(ids)
    }

    default:
      throw new Error(`未知后端方法：${method}`)
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
