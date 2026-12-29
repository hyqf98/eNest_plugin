import type { LibraryItem, RotationSettings, RotationState } from '@backend/contracts'
import { DEFAULT_ROTATION_SETTINGS, isWallpaperFit } from '@backend/contracts'
import { postEvent, storageGet, storageSet, logMessage } from '@backend/runtime'
import { libraryStore, loadSettings, updateSettings } from '@backend/store'
import { clamp, errorMessage } from '@backend/util'
import { engineManager } from '../engines/manager'
import { staticWallpaperService } from '../wallpaper'

const STATE_KEY = 'rotation.state'

class RotationService {
  private timer: NodeJS.Timeout | null = null
  private state: RotationState = { running: false, appliedCount: 0 }
  private index = 0
  private generation = 0
  private pending: Promise<RotationState> | null = null

  async initialize(): Promise<void> {
    try {
      const raw = await storageGet(STATE_KEY)
      if (raw && typeof raw === 'object') {
        const record = raw as Record<string, unknown>
        this.index = Number.isSafeInteger(record.index) ? Number(record.index) : 0
        this.state.appliedCount = Number.isSafeInteger(record.appliedCount) ? Number(record.appliedCount) : 0
        this.state.nextAt = Number.isFinite(Number(record.nextAt)) ? Number(record.nextAt) : undefined
        this.state.currentLibraryId = typeof record.currentLibraryId === 'string' ? record.currentLibraryId : undefined
      }
    } catch {
      // 状态是可选的。
    }
  }

  async start(): Promise<RotationState> {
    const generation = ++this.generation
    const settings = await loadSettings()
    if (generation !== this.generation) return this.state
    if (!settings.backgroundEnabled || !settings.rotation.enabled) return this.stop()
    const items = await this.candidates(settings.rotation)
    if (generation !== this.generation) return this.state
    if (!items.length) return this.empty(settings.rotation)
    this.state.running = true
    this.state.message = undefined
    this.schedule(settings.rotation)
    this.emit()
    return this.state
  }

  async stop(): Promise<RotationState> {
    this.generation++
    this.state.message = undefined
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.state.running = false
    this.state.nextAt = undefined
    // 已交给系统的设置无法撤回。等引擎完成启动登记后，关闭后台的调用方才能停止它。
    // 本轮若在读取候选时失败，仍需继续关闭引擎，错误由发起轮换的调用方处理。
    await this.pending?.catch(() => {})
    this.emit()
    return this.state
  }

  stateValue(): RotationState {
    return this.state
  }

  async update(patch: Partial<RotationSettings>): Promise<RotationState> {
    const settings = await loadSettings()
    const next = normalizeRotation({ ...settings.rotation, ...patch })
    await updateSettings({ rotation: next })
    this.state.nextAt = undefined
    return this.start()
  }

  private async candidates(rotation: RotationSettings): Promise<LibraryItem[]> {
    await libraryStore.load()
    return libraryStore.list().filter(item => {
      if (rotation.source === 'favorites' && !item.favorite) return false
      return item.mediaType === 'image' || rotation.includeDynamic && (item.mediaType === 'video' || item.mediaType === 'gif')
    })
  }

  private empty(rotation: RotationSettings): RotationState {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.state.running = false
    this.state.nextAt = undefined
    this.state.message = rotation.source === 'favorites' ? '收藏中没有可轮换的壁纸' : '本地库没有可轮换的壁纸'
    this.emit()
    return this.state
  }

  // 手动下一张和定时任务共享同一次应用。关闭后台后到达的旧回执不能再次排期。
  next(manual = false): Promise<RotationState> {
    if (!this.pending) this.pending = this.applyNext(manual, this.generation).finally(() => { this.pending = null })
    return this.pending
  }

  private async applyNext(manual: boolean, generation: number): Promise<RotationState> {
    const settings = await loadSettings()
    if (!manual && (!settings.backgroundEnabled || !settings.rotation.enabled)) return this.state
    const items = await this.candidates(settings.rotation)
    if (generation !== this.generation) return this.state
    if (!items.length) return this.empty(settings.rotation)
    const item = pickNext(items, settings.rotation, this.index, this.state.currentLibraryId)
    try {
      if (settings.rotation.includeDynamic && (item.mediaType === 'video' || item.mediaType === 'gif')) {
        const result = await engineManager.start({ libraryId: item.id, settings: settings.engineSettings })
        if (result.state !== 'running') throw new Error(result.message || '动态壁纸尚未启动')
      } else {
        const result = await staticWallpaperService.setStatic({ libraryId: item.id, fit: settings.rotation.fit })
        if (!result.ok) throw new Error(result.message || '静态壁纸应用失败')
      }
      if (generation !== this.generation) return this.state
      this.index = items.findIndex(entry => entry.id === item.id)
      this.state.currentLibraryId = item.id
      this.state.lastAppliedAt = Date.now()
      this.state.appliedCount += 1
      this.state.message = undefined
    } catch (error) {
      if (generation !== this.generation) return this.state
      this.state.message = '轮换应用失败：' + errorMessage(error)
    }
    if (settings.backgroundEnabled && settings.rotation.enabled) {
      this.state.running = true
      this.state.nextAt = undefined
      this.schedule(settings.rotation)
    }
    this.emit()
    await this.persist()
    return this.state
  }

  async dispose(): Promise<void> {
    await this.stop()
  }

  private schedule(rotation: RotationSettings): void {
    if (this.timer) clearTimeout(this.timer)
    const interval = clamp(rotation.intervalMinutes, 5, 24 * 60) * 60_000
    const now = Date.now()
    const nextAt = this.state.nextAt && this.state.nextAt > now ? this.state.nextAt : now + interval
    this.state.nextAt = nextAt
    this.timer = setTimeout(() => {
      this.timer = null
      // 定时轮换是常驻后台任务：失败时用户只会看到「壁纸不换了」，必须留痕。
      const generation = this.generation
      void this.next().catch(error => {
        if (generation !== this.generation) return
        this.state.running = false
        this.state.nextAt = undefined
        this.state.message = '自动轮换失败：' + errorMessage(error)
        this.emit()
        void logMessage('warn', 'rotation', this.state.message)
      })
    }, Math.max(1_000, nextAt - now))
  }

  private emit(): void {
    postEvent('rotation.state', this.state)
  }

  private async persist(): Promise<void> {
    await storageSet(STATE_KEY, {
      index: this.index,
      appliedCount: this.state.appliedCount,
      nextAt: this.state.nextAt,
      currentLibraryId: this.state.currentLibraryId,
    }).catch(() => {})
  }
}

function normalizeRotation(value: unknown): RotationSettings {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return {
    enabled: typeof record.enabled === 'boolean' ? record.enabled : DEFAULT_ROTATION_SETTINGS.enabled,
    intervalMinutes: Math.round(clamp(Number(record.intervalMinutes) || DEFAULT_ROTATION_SETTINGS.intervalMinutes, 5, 24 * 60)),
    source: record.source === 'favorites' ? 'favorites' : 'library',
    order: record.order === 'random' ? 'random' : 'sequential',
    fit: typeof record.fit === 'string' && isWallpaperFit(record.fit) ? record.fit : 'fill',
    includeDynamic: typeof record.includeDynamic === 'boolean' ? record.includeDynamic : false,
  }
}

function pickNext(items: LibraryItem[], rotation: RotationSettings, index: number, currentId: string | undefined): LibraryItem {
  if (rotation.order === 'random') {
    const candidates = items.length > 1 ? items.filter(item => item.id !== currentId) : items
    return candidates[Math.floor(Math.random() * candidates.length)] ?? items[0] as LibraryItem
  }
  const start = Number.isSafeInteger(index) ? clamp(index + 1, 0, items.length - 1) : 0
  const candidate = items[start]
  if (candidate && candidate.id !== currentId) return candidate
  return items[(start + 1) % items.length] ?? items[0] as LibraryItem
}

export const rotationService = new RotationService()
