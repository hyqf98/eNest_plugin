/**
 * 后端入口（utilityProcess）。消息循环、初始化与关闭流程在这里；
 * 各业务方法在 dispatch 里按契约的方法名分发。
 *
 * 同一入口有两种运行模式，由 init 消息的 context.mode 区分：
 *  - 实例后端（缺省）：服务于一个页面实例，处理页面的 backend.call；
 *  - 常驻服务（'service'）：没有页面，只启动上传服务，并把启动结果上报给宿主。
 *
 * 约定：
 * - 请求默认 30 秒超时且超时会终止整个后端：慢工作（上传）在后台执行并用事件推进度；
 * - 关闭只有约 900ms：onShutdown 里只做保存与中止；
 * - 凭据不进日志、错误消息与事件。
 */

import { beginShutdown, currentScope, initializeRuntime, installSignalHandlers, isClosing, logMessage, onShutdown, parentPort, postEvent, receiveHostResponse, requestHost } from './runtime.ts'
import { getSettings, listBeds, listGallery, newBedId, putBed, removeBed, saveSettings, updateGalleryItem } from './store.ts'
import { cancelUpload, listTasks, registerTask, removalInfo, removeItems, runUpload, sharedObjectIds } from './upload.ts'
import { galleryImage } from './thumb.ts'
import { startUploadService } from './http-service.ts'
import { bedDefinitions, providerOf, secretKeysOf } from './providers/index.ts'
import { hex } from './sign.ts'
import { METHODS, EVENTS } from '../src/shared/contracts.ts'
import type { AppSettings, Bed, GalleryItem, GalleryPage, GalleryQuery, RemovalTarget } from '../src/shared/contracts.ts'

const port = parentPort()
let ready: Promise<void> | undefined

port.on('message', ({ data }) => {
  if (!data || typeof data !== 'object') return
  const message = data as Record<string, unknown>
  if (message.type === 'init') {
    try {
      initializeRuntime(message as never)
      ready = initializeServices()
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

async function initializeServices(): Promise<void> {
  if (currentScope().isService) {
    // 常驻服务模式：启动失败不抛出（抛出会让进程被宿主判为异常退出并反复重启），而是上报原因
    try { await startUploadService() } catch { /* 已由 startUploadService 上报具体原因 */ }
    return
  }
  await logMessage('info', 'boot', `backend ready on ${process.platform}`)
}

onShutdown(async () => {
  // 只做保存与中止；不要在这里等待网络
})

async function handleRequest(id: number, method: string, rawArgs: unknown): Promise<void> {
  try {
    if (isClosing()) throw new Error('后端正在关闭')
    if (!ready) throw new Error('后端尚未初始化')
    await ready
    const args = Array.isArray(rawArgs) ? rawArgs : []
    const data = await dispatch(method, args)
    if (!isClosing()) port.postMessage({ id, ok: true, data })
  } catch (error) {
    if (!isClosing()) port.postMessage({ id, ok: false, error: errorText(error) })
  }
}

function errorText(error: unknown): string {
  return String(error instanceof Error ? error.message : error).slice(0, 4096)
}

function requireString(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value || value.length > max) throw new Error(`${label}无效`)
  return value
}

async function dispatch(method: string, args: unknown[]): Promise<unknown> {
  switch (method) {
    case METHODS.systemHello:
      return { pluginId: currentScope().pluginId, mode: currentScope().isService ? 'service' : 'page', platform: process.platform }

    /* ---------------- 图床与设置 ---------------- */
    case METHODS.configGet: {
      const [beds, settings] = await Promise.all([listBeds(), getSettings()])
      return { beds: beds.map(publicBed), settings, definitions: bedDefinitions() }
    }
    case METHODS.configSave: {
      // 保存一个图床（新建或编辑）。页面提交的 secrets 只包含这次新填的凭据；
      // 没重新填的沿用已有的引用——凭据引用不回传页面，所以由后端在这里合并。
      const input = (args[0] ?? {}) as Partial<Bed> & { secrets?: Record<string, string> }
      const existing = typeof input.id === 'string' ? (await listBeds()).find(bed => bed.id === input.id) : undefined
      if (existing && input.kind !== existing.kind) throw new Error('已有图床无法切换服务类型，请新建图床')
      const secrets: Record<string, string> = { ...(existing?.secrets ?? {}) }
      for (const [key, ref] of Object.entries(input.secrets ?? {})) {
        if (ref) secrets[key] = ref
        else delete secrets[key]
      }
      const bed = normalizeBed({ ...(input as Bed), id: existing?.id ?? input.id ?? '', secrets })
      // 按适配器的声明校验：缺必填项直接拒绝，不把半截配置存起来
      const problem = providerOf(bed.kind)?.validate(bed.config, Object.keys(secrets))
      if (problem) throw new Error(problem)
      const before = await listBeds()
      const beds = await putBed(bed)
      // 第一个图床自动成为默认：用户添加完就能直接上传，不用再去找「设为默认」
      const settings = !before.length ? await saveSettings({ defaultBedId: bed.id }) : await getSettings()
      const retained = new Set(beds.flatMap(item => Object.values(item.secrets)))
      const releaseRefs = Object.values(existing?.secrets ?? {}).filter(ref => !retained.has(ref))
      return { beds: beds.map(publicBed), settings, releaseRefs }
    }
    case METHODS.settingsSave: {
      // 只改偏好；图床列表原样返回，方便页面一次刷新
      const patch = (args[0] ?? {}) as Partial<AppSettings>
      const settings = await saveSettings(patch)
      const beds = await listBeds()
      return { beds: beds.map(publicBed), settings }
    }
    case METHODS.configRemoveBed: {
      // 删除图床：相册里属于它的记录一并删除（只删记录，不动云端文件）；
      // 它不再被引用的凭据引用交给页面，由页面从保险库移除（后端删不了保险库）
      const id = requireString(args[0], '图床', 64)
      const target = (await listBeds()).find(bed => bed.id === id)
      if (!target) throw new Error('图床不存在')
      // 破坏性操作走宿主的原生确认框（不是页面的 window.confirm）
      const confirmed = await requestHost<boolean>('dialog.confirm', {
        title: '删除图床', message: '删除图床「' + target.name + '」？',
        detail: '相册里属于它的记录会一并移除，已保存的凭据会被清除；云端文件不受影响。'
      }, 120_000)
      if (!confirmed) return { cancelled: true, beds: (await listBeds()).map(publicBed), releaseRefs: [] }
      const outcome = await removeBed(id)
      const orphaned = (await listGallery()).filter(item => item.bedId === id)
      await removeItems(orphaned.map(item => item.id), false)
      const stillUsed = new Set<string>()
      for (const bed of outcome.beds) for (const ref of Object.values(bed.secrets)) stillUsed.add(ref)
      const releaseRefs = Object.values(outcome.removed?.secrets ?? {}).filter(ref => !stillUsed.has(ref))
      return { beds: outcome.beds.map(publicBed), releaseRefs }
    }
    case METHODS.bedTest: {
      const bedId = requireString(args[0], '图床', 64)
      const bed = (await listBeds()).find(item => item.id === bedId)
      if (!bed) throw new Error('图床不存在')
      // 用 1×1 透明 PNG 做连通性测试
      const probe = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))
      const item = await runUpload({ bedId, bytesBase64: Buffer.from(probe).toString('base64'), fileName: 'enest-connectivity-test.png', mime: 'image/png' })
      // 测试图片不留在相册里
      await removeItems([item.id], false)
      return { ok: true, url: item.url }
    }

    /* ---------------- 上传 ---------------- */
    case METHODS.uploadHandle: {
      const input = (args[0] ?? {}) as { handleId: string; fileName: string; mime: string; bedId: string }
      // 句柄模式：整份字节先经宿主分块读入内存（上传管线需要先算摘要），请求本身立即返回任务 id
      const handleId = requireString(input.handleId, '文件句柄', 512)
      return runWithTask(input.bedId, input.fileName, taskId => runUpload({ taskId, bedId: input.bedId, handleId, fileName: input.fileName, mime: input.mime }))
    }
    case METHODS.uploadBytes: {
      const input = (args[0] ?? {}) as { bytesBase64: string; fileName: string; mime: string; bedId: string }
      const bytesBase64 = requireString(input.bytesBase64, '图片数据', 96 * 1024 * 1024)
      return runWithTask(input.bedId, input.fileName, taskId => runUpload({ taskId, bedId: input.bedId, bytesBase64, fileName: input.fileName, mime: input.mime }))
    }
    case METHODS.uploadCancel:
      return { ok: cancelUpload(requireString(args[0], '任务', 64)) }
    case METHODS.tasksList:
      return listTasks()
    /* ---------------- 相册 ---------------- */
    case METHODS.galleryList: {
      const query = (args[0] ?? {}) as GalleryQuery
      const [gallery, beds] = await Promise.all([listGallery(), listBeds()])
      const page = pageOf(gallery, query)
      const shared = sharedObjectIds(gallery, beds)
      return { ...page, items: page.items.map(item => ({ ...item, removal: removalInfo(item, beds.find(bed => bed.id === item.bedId), shared.has(item.id)) })) }
    }
    case METHODS.galleryUpdate: {
      const updated = await updateGalleryItem(requireString(args[0], '记录', 64), (args[1] ?? {}) as { url?: string; fileName?: string })
      if (!updated) throw new Error('记录不存在')
      postEvent(EVENTS.galleryChanged, { updated })
      return updated
    }
    case METHODS.galleryRemove: {
      const targets = args[0] as RemovalTarget[]
      if (!Array.isArray(targets) || !targets.length || targets.length > 200 || targets.some(target => !target || typeof target.remote !== 'boolean' || typeof target.revision !== 'string')) {
        throw new Error('请刷新相册后重新确认删除对象')
      }
      const ids = targets.map(target => requireString(target.id, '记录', 64))
      const outcome = await removeItems(ids, targets)
      return { ...outcome, removed: outcome.removed.map(item => item.id) }
    }
    case METHODS.galleryImage: {
      const item = (await listGallery()).find(candidate => candidate.id === requireString(args[0], '记录', 64))
      if (!item) throw new Error('记录不存在')
      return galleryImage(item)
    }
    default:
      throw new Error(`未知后端方法：${method}`)
  }
}

/** 图床的对外形状：凭据只给出「是否已配置」，引用不回传页面 */
function publicBed(bed: Bed): Omit<Bed, 'secrets'> & { secretSet: string[] } {
  const { secrets, ...rest } = bed
  return { ...rest, secretSet: Object.keys(secrets).filter(key => secrets[key]) }
}

function normalizeBed(input: Bed): Bed {
  if (!input || typeof input !== 'object' || typeof input.kind !== 'string' || typeof input.name !== 'string') throw new Error('图床数据无效')
  const id = typeof input.id === 'string' && input.id ? input.id : newBedId()
  const config: Record<string, string> = {}
  for (const [key, value] of Object.entries(input.config ?? {})) if (typeof value === 'string') config[key] = value
  const secrets: Record<string, string> = {}
  for (const key of secretKeysOf(input.kind)) if (typeof input.secrets?.[key] === 'string' && input.secrets[key]) secrets[key] = input.secrets[key]
  return { id, kind: input.kind, name: input.name.trim() || '未命名图床', config, secrets, createdAt: input.createdAt || Date.now() }
}

/**
 * 上传类请求立即返回任务 id，真正的上传在后台执行并用事件推进度。
 * （backend.call 默认 30 秒超时且超时会杀掉整个后端，所以不能让请求等到上传结束。）
 * 任务 id 必须在调用 runUpload 之前定下来并登记，页面才能把后续进度事件对上号。
 */
async function runWithTask(bedId: string, fileName: string, start: (taskId: string) => Promise<GalleryItem>): Promise<{ taskId: string }> {
  const taskId = hex('sha256', String(Math.random()) + Date.now()).slice(0, 16)
  const bed = (await listBeds()).find(item => item.id === bedId)
  registerTask({ id: taskId, fileName, bedName: bed?.name ?? '', state: 'queued', progress: 0, url: '', error: '', itemId: '' })
  postEvent(EVENTS.uploadProgress, { id: taskId, fileName, bedName: bed?.name ?? '', state: 'queued', progress: 0, url: '', error: '', itemId: '' })
  void start(taskId).catch(() => undefined)
  return { taskId }
}

function pageOf(items: GalleryItem[], query: GalleryQuery): GalleryPage {
  const keyword = (query.keyword ?? '').trim().toLowerCase()
  const bedId = query.bedId ?? ''
  const filtered = items.filter(item => (!bedId || item.bedId === bedId) && (!keyword || item.fileName.toLowerCase().includes(keyword) || item.url.toLowerCase().includes(keyword)))
  const offset = Math.max(0, query.offset ?? 0)
  const limit = Math.min(200, Math.max(1, query.limit ?? 60))
  return { items: filtered.slice(offset, offset + limit), total: filtered.length }
}
