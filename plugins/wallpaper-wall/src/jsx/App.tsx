import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { logDebug } from '@enest/plugin-kit/log'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import type {
  AppSettings,
  DiagnosticsReport,
  EngineSettings,
  LibraryFolderResult,
  LibraryListResult,
  RotationSettings,
  RotationState,
  SourceFacets,
  SourceFilterValue,
  SourceListEntry,
  SourceScriptInfo,
  WallpaperCapabilities,
  WallpaperFit,
} from '../shared/contracts'
import {
  DEFAULT_ROTATION_SETTINGS,
  formatBytes,
  parseWallpaperError,
} from '../shared/contracts'
import * as api from '../js/api'
import { useI18n } from '../i18n'
import { Button, Dialog, DialogContent, DialogDescription, DialogOverlay, DialogTitle, Input, MoreMenu, Select, Switch, TooltipProvider } from '../ui'
import {
  ConfirmDialog,
  EmptyState,
  ErrorBox,
  Icon,
  ProgressBar,
  Loading,
} from './common'
import { defaultFilters, FacetBar } from './FacetBar'
import { DetailSheet } from './DetailSheet'
import { EnginesView, engineStatusMessage } from './EnginesView'
import { SettingsView } from './SettingsView'
import { useDiscovery } from '../js/useDiscovery'
import { useDownloads } from '../js/useDownloads'
import { invalidateLibraryThumbnail } from '../js/useThumbnail'
import { useWallpaperPages } from '../js/useWallpaperPages'
import { Sidebar, type Nav } from './Sidebar'
import { Spotlight } from './Spotlight'
import { WallpaperGrid } from './WallpaperGrid'
import type { GridItem } from './WallpaperCard'

type ConfirmState =
  | { kind: 'remove'; entry: GridItem; deleteFile: boolean }
  | { kind: 'script'; script: SourceScriptInfo }
  | null

export function App() {
  const { t } = useI18n()
  const [nav, setNav] = useState<Nav>('discover')
  const [bootError, setBootError] = useState('')
  const [booting, setBooting] = useState(true)
  const [sources, setSources] = useState<SourceListEntry[]>([])
  const [activeSourceId, setActiveSourceId] = useState('')
  const [facets, setFacets] = useState<SourceFacets>({ items: [] })
  const [filters, setFilters] = useState<Record<string, SourceFilterValue>>({})
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [settingsState, setSettingsState] = useState<AppSettings | null>(null)
  const [libraryData, setLibraryData] = useState<LibraryListResult | null>(null)
  const [loadingLibrary, setLoadingLibrary] = useState(true)
  const [capabilities, setCapabilities] = useState<WallpaperCapabilities | null>(null)
  const [rotationState, setRotationState] = useState<RotationState>()
  const [rotationSettings, setRotationSettings] = useState<RotationSettings>(DEFAULT_ROTATION_SETTINGS)
  const [scripts, setScripts] = useState<SourceScriptInfo[]>([])
  const [diagnostics, setDiagnostics] = useState<DiagnosticsReport | null>(null)
  const [engineDiagnostics, setEngineDiagnostics] = useState<{ engineId: string; lines: string[] } | null>(null)
  const [detail, setDetail] = useState<GridItem | null>(null)
  const [busyKey, setBusyKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmState>(null)
  const [importUrlOpen, setImportUrlOpen] = useState(false)
  const [importUrl, setImportUrl] = useState('')
  const { pages, featured, browsed, searchField, browse, onScroll } = useWallpaperPages(nav, booting)
  const libraryRequest = useRef(0)
  const capabilitiesRequest = useRef(0)
  const folderPicker = useRef<Promise<boolean> | null>(null)

  const notify = useCallback(async (body: string, level: 'info' | 'success' | 'error' = 'info') => {
    try { await api.host.toast(body, level) } catch { /* 提示失败不影响业务 */ }
  }, [])

  const humanError = useCallback((error: unknown) => {
    const parsed = parseWallpaperError(error)
    if (parsed.code === 'SOURCE_KEY_REQUIRED') return t('error.sourceKeyRequired')
    if (parsed.code === 'LIBRARY_NOT_CONFIGURED') return t('error.libraryNotConfigured')
    return pluginErrorMessage(parsed.message, t('error.unknown'))
  }, [t])

  const applySource = useCallback((source: SourceListEntry) => {
    setActiveSourceId(source.id)
    const sourceFacets = source.facets ?? { items: [] }
    setFacets(sourceFacets)
    setFilters(defaultFilters(sourceFacets))
    setQuery('')
  }, [])

  const loadInitial = useCallback(async () => {
    setBooting(true)
    setBootError('')
    try {
      // 后端在接收请求前统一等待初始化，各项首读可以并行。
      const [sourceList, settingsValue, libraryValue, caps, rotationValue, scriptList] = await Promise.all([
        api.sources.list(),
        api.settings.get(),
        api.library.list().catch(error => { void logDebug('boot', `媒体库列表加载失败：${parseWallpaperError(error).message}`); return null }),
        api.wallpaper.capabilities().catch(error => { void logDebug('boot', `引擎能力查询失败：${parseWallpaperError(error).message}`); return null }),
        api.rotation.get().catch(error => { void logDebug('boot', `轮换设置读取失败：${parseWallpaperError(error).message}`); return null }),
        api.scripts.list().catch(error => { void logDebug('boot', `源脚本列表加载失败：${parseWallpaperError(error).message}`); return [] }),
      ])
      setSources(sourceList)
      setLibraryData(libraryValue)
      setCapabilities(caps)
      if (rotationValue) {
        setRotationSettings(rotationValue.settings)
        setRotationState(rotationValue.state)
      }
      setScripts(scriptList)
      let effective = settingsValue
      const pluginSettings = (window.enest || window.zapi)?.settings
      if (pluginSettings?.get) {
        try {
          effective = await api.settings.migrateDefaultFit(await pluginSettings.get('defaultFit'))
          await api.flushStorage()
        } catch {
          // 旧偏好只从当前插件的宿主设置读取；读取或迁移失败时保留现有私有值。
        }
      }
      try {
        const hostEnabled = await pluginSettings?.get('backgroundEnabled')
        if (typeof hostEnabled === 'boolean' && hostEnabled !== effective.backgroundEnabled) {
          effective = await api.settings.update({ backgroundEnabled: hostEnabled })
        }
      } catch {
        // 宿主设置不可用时沿用后端设置。
      }
      setSettingsState(effective)
      if (effective.backgroundEnabled) {
        await api.background.start().catch(() => null)
      }
      const first = sourceList.find(source => source.enabled && (!source.requiresKey || source.hasKey)) ?? sourceList.find(source => source.enabled) ?? sourceList[0]
      if (first) applySource(first)
    } catch (error) {
      setBootError(humanError(error))
    } finally {
      setBooting(false)
    }
  }, [applySource, humanError])

  useEffect(() => { void loadInitial() }, [loadInitial])

  const refreshLibrary = useCallback(async () => {
    const request = ++libraryRequest.current
    setLoadingLibrary(true)
    try {
      const data = await api.library.list()
      if (request === libraryRequest.current) setLibraryData(data)
    } catch (error) {
      if (request === libraryRequest.current) void notify(humanError(error), 'error')
    } finally {
      if (request === libraryRequest.current) setLoadingLibrary(false)
    }
  }, [humanError, notify])

  const refreshSources = useCallback(async () => {
    try { setSources(await api.sources.list()) } catch (error) { void notify(humanError(error), 'error') }
  }, [humanError, notify])

  const refreshCapabilities = useCallback(async () => {
    // 手动刷新可能和设壁纸后的自动刷新重叠，只采用最近一次枚举的屏幕。
    const request = ++capabilitiesRequest.current
    try {
      const next = await api.wallpaper.capabilities()
      if (request === capabilitiesRequest.current) setCapabilities(next)
    } catch (error) {
      if (request === capabilitiesRequest.current) void notify(humanError(error), 'error')
    }
  }, [humanError, notify])

  const refreshBackground = useCallback(async () => {
    try {
      const background = await api.background.status()
      setSettingsState(background.settings)
      setRotationState(background.rotation)
      setRotationSettings(background.settings.rotation)
    } catch { /* 后端未就绪时保持现有状态 */ }
  }, [])

  const refreshScripts = useCallback(async () => {
    try { setScripts(await api.scripts.list()) } catch (error) { void notify(humanError(error), 'error') }
  }, [humanError, notify])

  const refreshDiagnostics = useCallback(async () => {
    try { setDiagnostics(await api.background.diagnostics()) } catch (error) { void notify(humanError(error), 'error') }
  }, [humanError, notify])

  const enabledSources = sources.filter(source => source.enabled)
  const activeSource = enabledSources.find(source => source.id === activeSourceId)
  const canSearch = activeSource && (!activeSource.requiresKey || activeSource.hasKey)
  const discovery = useDiscovery(browsed && !featured && nav === 'discover', canSearch ? activeSourceId : '', query.trim(), filters, setFacets)
  const fallbackSource = enabledSources.find(source => source !== activeSource && source.id === 'bing-daily' && source.available !== false)
    ?? enabledSources.find(source => source !== activeSource && source.builtin && source.available !== false && (!source.requiresKey || source.hasKey))

  // 卸载或禁用当前来源后，原选择可能已失效。保留仍有效的选择和搜索条件。
  useEffect(() => {
    if (activeSource) return
    const first = sources.find(source => source.enabled)
    if (first) applySource(first)
  }, [activeSource, sources, applySource])

  function refreshAll() {
    if (nav === 'discover') void discovery.refresh()
    void refreshSources()
    if (nav === 'library' || nav === 'favorites') void refreshLibrary()
    if (nav === 'engines' || !capabilities || capabilities.static.multiMonitor) void refreshCapabilities()
    if (nav === 'settings') {
      void api.settings.get().then(setSettingsState).catch(() => {})
      void refreshBackground()
      void refreshScripts()
      void refreshDiagnostics()
    }
  }

  useEffect(() => {
    if (nav === 'library' || nav === 'favorites') void refreshLibrary()
    if (nav === 'engines') void refreshCapabilities()
    if (nav === 'settings') {
      void api.settings.get().then(setSettingsState).catch(() => {})
      void refreshBackground()
      void refreshScripts()
      void refreshDiagnostics()
    }
  }, [nav, refreshBackground, refreshCapabilities, refreshDiagnostics, refreshLibrary, refreshScripts])

  useEffect(() => {
    let off: (() => void) | undefined
    try {
      off = api.onBackendEvent(payload => {
        if (payload.event === 'rotation.state') setRotationState(payload.data as RotationState)
        if (payload.event === 'engine.status') {
          void refreshCapabilities()
          void refreshBackground()
        }
      })
    } catch {
      // 后端不可用时由 bootError 呈现。
    }
    return () => off?.()
  }, [refreshBackground, refreshCapabilities])

  useEffect(() => {
    const apiObject = window.enest || window.zapi
    if (!apiObject?.launch) return
    void apiObject.launch.registerHandlers({
      command: async request => {
        if (request.code !== 'resident') throw new Error('unknown wallpaper-wall feature')
        const resident = request.reason === 'resident-restore' || request.reason === 'resident-setting'
        if (resident && request.enabled === false) {
          await api.background.stop()
          void refreshBackground()
          return { type: 'done' }
        }
        await api.background.start()
        void refreshBackground()
        return { type: 'done' }
      },
    }).catch(error => {
      console.error('[wallpaper-wall] resident handler registration failed', error)
    })
  }, [refreshBackground])

  useEffect(() => {
    const apiObject = window.enest || window.zapi
    if (!apiObject) return
    if (apiObject.getEnterCode() === 'settings') setNav('settings')
    return apiObject.onEnter(event => {
      if (event.code === 'settings') setNav('settings')
    })
  }, [])

  const folder: LibraryFolderResult | null = libraryData?.folder ?? (settingsState?.libraryPath ? { path: settingsState.libraryPath, exists: true, writable: true } : null)

  // 首次下载和设置页共用目录选择。只在主动操作时调用，取消后停在当前图片。
  const chooseFolder = useCallback((useDefault = false) => {
    if (folderPicker.current) return folderPicker.current
    setBusy(true)
    const pick = async () => {
      const handle = useDefault ? null : await api.host.pickDirectory()
      if (!handle && !useDefault) return false
      const selected = handle ? await api.library.setFolder(handle) : await api.library.useDefaultFolder()
      await api.flushStorage()
      setSettingsState(current => current && { ...current, libraryPath: selected.path })
      await refreshLibrary()
      if (!selected.writable) throw new Error(selected.message || t('error.libraryNotWritable'))
      return true
    }
    folderPicker.current = pick().catch(error => {
      void notify(humanError(error), 'error')
      return false
    }).finally(() => {
      folderPicker.current = null
      setBusy(false)
    })
    return folderPicker.current
  }, [humanError, notify, refreshLibrary, t])

  const handlePickFolder = useCallback(async () => {
    if (await chooseFolder()) void notify(t('message.folderSet'), 'success')
  }, [chooseFolder, notify, t])

  const handleUseDefaultFolder = useCallback(async () => {
    if (await chooseFolder(true)) void notify(t('message.folderSet'), 'success')
  }, [chooseFolder, notify, t])

  const { activeDownload, download } = useDownloads(refreshLibrary)
  const applying = useRef(false)
  const ensureDownloaded = useCallback(async (entry: GridItem): Promise<string | null> => {
    if (entry.library) return entry.library.id
    const saved = libraryData?.items.find(({ item }) => item.sourceId === entry.item.sourceId &&
      item.remoteId === entry.item.remoteId && item.fullUrl === entry.item.fullUrl)
    if (saved) return saved.id
    if (!folder?.writable && !await chooseFolder()) return null
    const id = await download(entry.item)
    void notify(t('message.downloadDone'), 'success')
    return id
  }, [chooseFolder, download, folder?.writable, libraryData, notify, t])

  const handleSetStatic = useCallback(async (entry: GridItem, fit: WallpaperFit, displayIds: string[]) => {
    if (!displayIds.length || applying.current) return
    applying.current = true
    setBusyKey(entry.key)
    let libraryId: string | null = null
    try {
      libraryId = await ensureDownloaded(entry)
      if (!libraryId) return
      // 下载和目录选择期间可能拔插屏幕。重新枚举，变动后保留原图等待用户重新指定范围。
      const current = await api.wallpaper.capabilities()
      const ids = current.displays.map(display => display.id)
      const before = capabilities?.displays.map(display => display.id) ?? []
      if (current.static.multiMonitor !== capabilities?.static.multiMonitor || ids.length !== before.length ||
        before.some(id => !ids.includes(id)) || displayIds.some(id => id !== 'all' && !ids.includes(id))) {
        setCapabilities(current)
        setDetail(entry)
        throw new Error(t('error.displayMissing'))
      }
      const result = await api.wallpaper.setStatic(libraryId, fit, displayIds, current.static.multiMonitor ? before : undefined)
      if (!result.ok) throw new Error(result.message || t('message.wallpaperFailed'))
      const scope = result.applied.length ? result.applied.length + ' ' + t('label.screens') : t('hint.verify')
      void notify([t('message.wallpaperApplied'), scope, result.message].filter(Boolean).join(' · '), 'success')
      void refreshBackground()
      void refreshCapabilities()
    } catch (error) {
      if (libraryId) void refreshCapabilities()
      const phase = libraryId ? 'message.wallpaperFailed' : 'message.downloadFailed'
      void notify(t(phase) + ' · ' + humanError(error), 'error')
    } finally {
      applying.current = false
      setBusyKey(current => current === entry.key ? '' : current)
    }
  }, [capabilities, ensureDownloaded, humanError, notify, refreshBackground, refreshCapabilities, t])

  const handleSetDynamic = useCallback(async (entry: GridItem) => {
    setBusyKey(entry.key)
    try {
      const libraryId = await ensureDownloaded(entry)
      if (!libraryId) return
      const status = await api.engines.start(libraryId)
      void notify(engineStatusMessage(status, t) || t('message.dynamicStarted'), status.message ? 'info' : 'success')
      void refreshBackground()
      void refreshCapabilities()
    } catch (error) {
      void notify(`${t('message.wallpaperFailed')}: ${humanError(error)}`, 'error')
    } finally {
      setBusyKey(current => current === entry.key ? '' : current)
    }
  }, [ensureDownloaded, humanError, notify, refreshBackground, refreshCapabilities, t])

  const handleDownload = useCallback(async (entry: GridItem) => {
    setBusyKey(entry.key)
    try {
      await ensureDownloaded(entry)
    } catch (error) {
      void notify(`${t('message.downloadFailed')}: ${humanError(error)}`, 'error')
    } finally {
      setBusyKey(current => current === entry.key ? '' : current)
    }
  }, [ensureDownloaded, humanError, notify, t])

  const handleFavorite = useCallback(async (entry: GridItem, favorite: boolean) => {
    if (!entry.library) return
    try {
      await api.library.favorite(entry.library.id, favorite)
      await api.flushStorage()
      await refreshLibrary()
      setDetail(current => {
        if (!current?.library || current.library.id !== entry.library?.id) return current
        return { ...current, library: { ...current.library, favorite } }
      })
    } catch (error) {
      void notify(humanError(error), 'error')
    }
  }, [humanError, notify, refreshLibrary])

  const confirmRemove = useCallback(async (entry: GridItem) => {
    setConfirm({ kind: 'remove', entry, deleteFile: true })
  }, [])

  const handleConfirm = useCallback(async () => {
    if (!confirm) return
    setBusy(true)
    try {
      if (confirm.kind === 'remove') {
        const id = confirm.entry.library?.id
        if (!id) return
        const removed = await api.library.remove(id, confirm.deleteFile)
        invalidateLibraryThumbnail(id)
        await api.flushStorage()
        await refreshLibrary()
        setDetail(null)
        if (removed.ok) void notify(t('message.removed'), 'success')
      } else if (confirm.kind === 'script') {
        const { unusedKey } = await api.scripts.uninstall(confirm.script.id)
        await api.flushStorage()
        setSettingsState(await api.settings.get())
        await refreshScripts()
        await refreshSources()
        if (unusedKey) await api.host.removeKey(unusedKey)
        void notify(t('message.removed'), 'success')
      }
      setConfirm(null)
    } catch (error) {
      void notify(humanError(error), 'error')
    } finally {
      setBusy(false)
    }
  }, [confirm, humanError, notify, refreshCapabilities, refreshLibrary, refreshScripts, refreshSources, t])

  const handleOpenExternal = useCallback(async (url: string) => {
    try { await api.host.openExternal(url) } catch (error) { void notify(humanError(error), 'error') }
  }, [humanError, notify])

  const handleImportLocal = useCallback(async () => {
    setBusy(true)
    try {
      const file = await api.host.pickFile(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.mp4', '.webm'])
      if (!file) return
      await api.library.importLocal(file.handleId, file.name.replace(/\.[^.]+$/, ''))
      await api.flushStorage()
      await refreshLibrary()
      void notify(t('message.imported'), 'success')
    } catch (error) {
      void notify(humanError(error), 'error')
    } finally { setBusy(false) }
  }, [humanError, notify, refreshLibrary, t])

  const handleImportUrl = useCallback(async () => {
    if (!importUrl.trim()) return
    setBusy(true)
    try {
      await api.library.importUrl(importUrl.trim())
      await api.flushStorage()
      await refreshLibrary()
      setImportUrlOpen(false)
      setImportUrl('')
      void notify(t('message.imported'), 'success')
    } catch (error) {
      void notify(humanError(error), 'error')
    } finally { setBusy(false) }
  }, [humanError, importUrl, notify, refreshLibrary, t])

  const handleSaveKey = useCallback(async (sourceId: string, value: string) => {
    if (!value.trim()) return
    setBusy(true)
    try {
      // 键名前缀沿用插件改名前的名字：保险库里按它存着已保存的数据源 Key，改了就找不回
      const ref = await api.host.saveKey(`wallpaper-house.${sourceId}`, value.trim())
      const current = await api.settings.get()
      const sourceKeyRefs = { ...current.sourceKeyRefs, [sourceId]: ref }
      setSettingsState(await api.settings.update({ sourceKeyRefs }))
      await api.flushStorage()
      await refreshSources()
      void notify(t('message.sourceKeySaved'), 'success')
    } catch (error) {
      void notify(humanError(error), 'error')
    } finally { setBusy(false) }
  }, [humanError, notify, refreshSources, t])

  const handleRemoveKey = useCallback(async (sourceId: string) => {
    setBusy(true)
    try {
      const current = await api.settings.get()
      const ref = current.sourceKeyRefs[sourceId]
      const sourceKeyRefs = { ...current.sourceKeyRefs }
      delete sourceKeyRefs[sourceId]
      setSettingsState(await api.settings.update({ sourceKeyRefs }))
      await api.flushStorage()
      if (ref && !Object.values(sourceKeyRefs).includes(ref)) await api.host.removeKey(ref)
      await refreshSources()
      void notify(t('message.sourceKeyRemoved'), 'success')
    } catch (error) {
      void notify(humanError(error), 'error')
    } finally { setBusy(false) }
  }, [humanError, notify, refreshSources, t])

  const handleToggleSource = useCallback(async (sourceId: string, enabled: boolean) => {
    setBusy(true)
    try {
      setSources(await api.sources.setEnabled(sourceId, enabled))
    } catch (error) {
      void notify(humanError(error), 'error')
    } finally { setBusy(false) }
  }, [humanError, notify])

  const handleToggleBackground = useCallback(async (enabled: boolean) => {
    setBusy(true)
    try {
      if (enabled) {
        await api.call('system.hello')
        setSettingsState(await api.settings.update({ backgroundEnabled: true }))
        await api.host.setResidentSetting(true)
        await api.background.start()
        void notify(t('message.residentEnabled'), 'success')
      } else {
        await api.background.stop()
        setSettingsState(await api.settings.update({ backgroundEnabled: false }))
        await api.host.setResidentSetting(false)
        void notify(t('message.residentDisabled'), 'info')
      }
    } catch (error) {
      const parsed = parseWallpaperError(error)
      void notify(parsed.code === 'PERMISSION_REQUIRED' || /permission|consent/i.test(parsed.message) ? t('message.permissionNeeded') : humanError(error), 'error')
      if (enabled) {
        await api.settings.update({ backgroundEnabled: false }).catch(() => {})
        await api.host.setResidentSetting(false).catch(() => {})
      }
      await refreshBackground()
    } finally { setBusy(false) }
  }, [humanError, notify, refreshBackground, t])

  const handleUpdateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    try {
      const next = await api.settings.update(patch)
      await api.flushStorage()
      setSettingsState(next)
      if (patch.engineSettings) await api.engines.applySettings(patch.engineSettings).catch(() => {})
    } catch (error) {
      void notify(humanError(error), 'error')
    }
  }, [humanError, notify])

  const handleUpdateRotation = useCallback(async (patch: Partial<RotationSettings>) => {
    try {
      const result = await api.rotation.update(patch)
      await api.flushStorage()
      setRotationSettings(result.settings)
      setRotationState(result.state)
      void notify(t('message.rotationUpdated'), 'success')
    } catch (error) {
      void notify(humanError(error), 'error')
    }
  }, [humanError, notify, t])

  const handleNextRotation = useCallback(async () => {
    setBusy(true)
    try {
      const result = await api.rotation.next()
      setRotationState(result)
      void notify(result.message || t('message.wallpaperApplied'), result.message ? 'error' : 'success')
    } catch (error) {
      void notify(humanError(error), 'error')
    } finally { setBusy(false) }
  }, [humanError, notify, t])

  const handleStopEngine = useCallback(async () => {
    setBusy(true)
    try {
      await api.engines.stop()
      await refreshCapabilities()
      void notify(t('message.engineStopped'), 'success')
    } catch (error) {
      void notify(humanError(error), 'error')
    } finally { setBusy(false) }
  }, [humanError, notify, refreshCapabilities, t])

  const handleApplyEngineSettings = useCallback(async (patch: Partial<EngineSettings>) => {
    try {
      await api.engines.applySettings(patch)
      const current = settingsState ?? await api.settings.get()
      const next = await api.settings.update({ engineSettings: { ...current.engineSettings, ...patch } })
      setSettingsState(next)
    } catch (error) {
      void notify(humanError(error), 'error')
    }
  }, [humanError, notify, settingsState])

  const handleEngineDiagnostics = useCallback(async (engineId: string) => {
    try {
      const result = await api.engines.diagnostics(engineId)
      setEngineDiagnostics({ engineId, lines: result.lines })
    } catch (error) {
      void notify(humanError(error), 'error')
    }
  }, [humanError, notify])

  const handleInstallScriptFile = useCallback(async () => {
    setBusy(true)
    try {
      const file = await api.host.pickFile(['.js', '.mjs', '.cjs'])
      if (!file) return
      await api.scripts.installFromFile(file.handleId)
      await refreshScripts()
      await refreshSources()
      void notify(t('message.imported'), 'success')
    } catch (error) {
      void notify(humanError(error), 'error')
    } finally { setBusy(false) }
  }, [humanError, notify, refreshScripts, refreshSources, t])

  const handleInstallScriptUrl = useCallback(async (url: string) => {
    if (!url) return
    setBusy(true)
    try {
      await api.scripts.installFromUrl(url)
      await refreshScripts()
      await refreshSources()
      void notify(t('message.imported'), 'success')
    } catch (error) {
      void notify(humanError(error), 'error')
    } finally { setBusy(false) }
  }, [humanError, notify, refreshScripts, refreshSources, t])

  const handleToggleScript = useCallback(async (id: string, enabled: boolean) => {
    setBusy(true)
    try {
      await api.scripts.setEnabled(id, enabled)
      await refreshScripts()
      await refreshSources()
    } catch (error) {
      void notify(humanError(error), 'error')
    } finally { setBusy(false) }
  }, [humanError, notify, refreshScripts, refreshSources])

  const libraryGrid = useMemo(() => (libraryData?.items ?? []).map(item => ({ key: `library:${item.id}`, item: item.item, library: item })), [libraryData])
  const favoriteGrid = useMemo(() => libraryGrid.filter(entry => entry.library?.favorite), [libraryGrid])
  const sourceNames = useMemo(() => Object.fromEntries(sources.map(source => [source.id, source.name])), [sources])
  const settingsWithEngine = settingsState ? { ...settingsState, engineSettings: settingsState.engineSettings } : null
  const fits = capabilities?.static.fits ?? (['fill', 'fit', 'stretch', 'center', 'tile', 'span'] as WallpaperFit[])
  const canSetStatic = Boolean(capabilities?.static.supported)
  const engine = capabilities?.engines.find(item => item.descriptor.id === capabilities.activeEngineId) ?? capabilities?.engines[0]
  const canSetDynamic = Boolean(engine?.detection.supported && engine.detection.installed)
  const defaultFit = fits.find(fit => fit === settingsState?.defaultFit) ?? fits[0] ?? 'fill'
  const quickSet = useCallback((entry: GridItem) => {
    if (entry.item.mediaType !== 'image') return void handleSetDynamic(entry)
    if (!capabilities?.static.multiMonitor || capabilities.displays.length !== 1) {
      setDetail(entry)
      if (!capabilities?.displays.length) void refreshCapabilities()
      return
    }
    void handleSetStatic(entry, defaultFit, [capabilities.displays[0]!.id])
  }, [capabilities, defaultFit, handleSetDynamic, handleSetStatic, refreshCapabilities])

  const inLibrary = nav === 'library' || nav === 'favorites'
  const refreshing = (nav === 'discover' && discovery.loading && discovery.items.length > 0)
    || (inLibrary && loadingLibrary && Boolean(libraryData))
  if (booting) {
    return <div className="wh-boot"><Loading label={t('state.loading')} /></div>
  }

  if (bootError) {
    return (
      <div className="wh-boot">
        <EmptyState error title={t('state.error')} body={bootError} action={<Button variant="primary" onClick={loadInitial}>{t('action.retry')}</Button>} />
      </div>
    )
  }

  const libraryActions = [
    { key: 'folder', label: t('action.chooseFolder'), onSelect: handlePickFolder },
    { key: 'url', label: t('action.importUrl'), onSelect: () => setImportUrlOpen(true) },
  ]

  return (
    <TooltipProvider>
    <div className="wh-pages" ref={pages} onScroll={onScroll}>
    <Spotlight
      active={featured}
      providers={sources}
      library={libraryGrid}
      busyKey={busyKey}
      download={activeDownload}
      canSet={canSetStatic}
      target={capabilities?.static.multiMonitor ? capabilities.displays.length === 1 ? capabilities.displays[0]!.name : t('label.selectDisplay') : t('label.allDisplays')}
      t={t}
      onBrowse={() => {
        if (!activeSource?.supportsSearch || !canSearch) {
          const source = enabledSources.find(item => item.supportsSearch && (!item.requiresKey || item.hasKey))
          if (source) applySource(source)
        }
        setNav('discover')
        requestAnimationFrame(browse)
      }}
      onSettings={() => { setNav('settings'); pages.current?.scrollTo({ top: pages.current.clientHeight }) }}
      onLibrary={() => { setNav('library'); pages.current?.scrollTo({ top: pages.current.clientHeight }) }}
      onOpen={setDetail}
      onSet={quickSet}
      onDownload={handleDownload}
    />
    <div className="wh-app">
      <Sidebar nav={nav} t={t} hasEngine={Boolean(engine?.detection.supported)} onNavigate={setNav}
        onHome={() => pages.current?.scrollTo({ top: 0 })} />

      <div className="wh-main">
        <header className="wh-topbar">
          <h1 className="wh-page-title">{t(`${nav}.title`)}</h1>
          <div className="wh-topbar-actions">
            {nav === 'discover' && activeSource && (
              <Select className="wh-source-picker" ariaLabel={t('label.sources')} value={activeSource.id}
                options={enabledSources.map(source => ({
                  value: source.id,
                  label: source.requiresKey && !source.hasKey ? source.name + ' · ' + t('hint.keyNeeded') : source.name,
                }))}
                onChange={id => {
                  const next = enabledSources.find(source => source.id === id)
                  if (next && next !== activeSource) applySource(next)
                }} />
            )}
            {nav === 'discover' && canSearch && activeSource?.supportsSearch ? (
              <div className="wh-search">
                <Icon name="search" size={14} />
                <input ref={searchField} value={query} onChange={event => setQuery(event.target.value)} placeholder={t('placeholder.search')} aria-label={t('action.search')} />
                {query ? <button type="button" className="wh-search-clear" onClick={() => { setQuery(''); searchField.current?.focus() }} aria-label={t('action.clearSearch')}><Icon name="close" size={12} /></button> : null}
              </div>
            ) : null}
            {nav === 'discover' && canSearch && facets.items.length > 0 && (
              <Button size="sm" className="wh-filter-toggle" aria-label={t('label.filters')} title={t('label.filters')} pressed={filtersOpen} aria-expanded={filtersOpen} onClick={() => setFiltersOpen(open => !open)}>
                <span>{t('label.filters')}</span>
              </Button>
            )}
            {nav === 'library' && folder?.writable ? (
              <>
                <Button size="sm" variant="ghost" onClick={handleImportLocal} disabled={busy}>{t('action.importFile')}</Button>
                <MoreMenu label={t('action.more')} ariaLabel={t('action.libraryMore')} items={libraryActions} disabled={busy} />
              </>
            ) : null}
            <Button className="wh-refresh" variant="ghost" onClick={refreshAll} disabled={(nav === 'discover' && discovery.loading) || (inLibrary && loadingLibrary)} aria-busy={refreshing} title={t('action.refresh')} aria-label={t('action.refresh')}>
              {t('action.refresh')}
            </Button>
          </div>
          {activeDownload && (
            <div className="wh-download-pill" title={activeDownload.title}>
              <ProgressBar percent={activeDownload.percent} label={t('action.downloading') + ' ' + activeDownload.title} />
              <span>{activeDownload.title}</span>
              {activeDownload.percent != null && <b>{Math.round(activeDownload.percent)}%</b>}
            </div>
          )}
        </header>

        <main className="wh-main-content">
        {browsed ? (
          <div className="wh-view wh-discover" hidden={nav !== 'discover'} data-filters-open={filtersOpen}>
            {!enabledSources.length ? (
              <EmptyState title={t('discover.noSources')} body={t('discover.enableSource')} action={<Button variant="primary" onClick={() => setNav('settings')}>{t('settings.sources')}</Button>} />
            ) : activeSource?.requiresKey && !activeSource.hasKey ? (
              <EmptyState title={t('hint.keyNeeded')} body={t('error.sourceKeyRequired')} action={<Button variant="primary" onClick={() => setNav('settings')}>{t('settings.sources')}</Button>} />
            ) : (
              <>
                <FacetBar facets={facets} values={filters} t={t} onChange={(key, value) => setFilters(current => ({ ...current, [key]: value }))} onReset={() => setFilters(defaultFilters(facets))} />
                {activeSource?.notices?.length ? <div className="wh-notices">{activeSource.notices.map(notice => <p key={notice}><Icon name="info" size={13} />{notice}</p>)}</div> : null}
                {discovery.error && discovery.items.length > 0 && (
                  <ErrorBox message={t(discovery.error)} onRetry={discovery.retry} retryLabel={t('action.retry')} />
                )}
                <WallpaperGrid
                  key={discovery.key}
                  items={discovery.items}
                  sourceNames={sourceNames}
                  t={t}
                  loading={discovery.loading}
                  hasMore={discovery.hasMore}
                  onLoadMore={discovery.loadMore}
                  onOpen={setDetail}
                  onSet={quickSet}
                  canSetStatic={canSetStatic}
                  canSetDynamic={canSetDynamic}
                  busyKey={busyKey}
                  onDownload={handleDownload}
                  emptyTitle={t('discover.noMatches')}
                  emptyBody={t(activeSource?.supportsSearch || facets.items.length ? 'discover.trySearch' : 'discover.trySource')}
                  failure={discovery.error && (
                    <div className="pk-empty-state wh-source-error" role="alert">
                      <Icon name={discovery.error === 'discover.network' ? 'offline' : 'alert'} size={34} />
                      <strong className="pk-empty-title">{t('discover.unavailable', { source: activeSource?.name ?? activeSourceId })}</strong>
                      <p className="pk-empty-hint">{t(discovery.error)}</p>
                      <div className="wh-source-actions">
                        <Button variant="primary" onClick={discovery.retry}>{t('action.retry')}</Button>
                        {fallbackSource && <Button onClick={() => applySource(fallbackSource)}>
                          <span>{t('discover.switchTo', { source: fallbackSource.name })}</span>
                        </Button>}
                      </div>
                    </div>
                  )}
                />
              </>
            )}
          </div>
        ) : null}

        {inLibrary && !libraryData && (
          <div className="wh-view">
            {loadingLibrary ? <Loading label={t('state.loading')} /> : (
              <EmptyState error title={t('state.error')} action={<Button variant="primary" onClick={refreshLibrary}>{t('action.retry')}</Button>} />
            )}
          </div>
        )}

        {nav === 'library' && libraryData ? (
          <div className="wh-view">
            {folder?.path && <div className="wh-library-head">
              <div>
                <p>{libraryData?.items.length ?? 0} {t('unit.items')} · {formatBytes(libraryData?.totalBytes ?? 0)}</p>
                <code className="wh-path">{folder.path}</code>
              </div>
            </div>}
            {!folder?.writable && libraryGrid.length > 0 ? <ErrorBox message={folder?.message || t('error.libraryNotWritable')} onRetry={handlePickFolder} retryLabel={t('action.chooseFolder')} /> : null}
            <WallpaperGrid
              items={libraryGrid}
              sourceNames={sourceNames}
              t={t}
              loading={false}
              hasMore={false}
              onLoadMore={() => {}}
              onOpen={setDetail}
              onSet={quickSet}
              canSetStatic={canSetStatic}
              canSetDynamic={canSetDynamic}
              busyKey={busyKey}
              onFavorite={handleFavorite}
              onRemove={confirmRemove}
              emptyTitle={t('library.empty')}
              emptyBody={!folder?.path ? t('library.chooseFolderHint') : folder.writable ? t('library.emptyHint') : folder.message || t('error.libraryNotWritable')}
              emptyAction={!folder?.writable
                ? <Button variant="primary" onClick={handlePickFolder} disabled={busy}><Icon name="folder" />{t('action.chooseFolder')}</Button>
                : <Button variant="primary" onClick={() => setNav('discover')}><Icon name="search" />{t('nav.discover')}</Button>}
            />
          </div>
        ) : null}

        {nav === 'favorites' && libraryData ? (
          <div className="wh-view">
            <WallpaperGrid
              items={favoriteGrid}
              sourceNames={sourceNames}
              t={t}
              loading={false}
              hasMore={false}
              onLoadMore={() => {}}
              onOpen={setDetail}
              onSet={quickSet}
              canSetStatic={canSetStatic}
              canSetDynamic={canSetDynamic}
              busyKey={busyKey}
              onFavorite={handleFavorite}
              onRemove={confirmRemove}
              emptyTitle={t('favorites.empty')}
              emptyBody={t('favorites.emptyHint')}
              emptyAction={<Button variant="primary" onClick={() => setNav('library')}><Icon name="folder" />{t('nav.library')}</Button>}
            />
          </div>
        ) : null}

        {nav === 'engines' ? (
          <EnginesView
            capabilities={capabilities}
            settings={settingsWithEngine?.engineSettings ?? null}
            diagnostics={engineDiagnostics}
            t={t}
            onStop={handleStopEngine}
            onDiagnostics={handleEngineDiagnostics}
            onCloseDiagnostics={() => setEngineDiagnostics(null)}
            onApplySettings={handleApplyEngineSettings}
          />
        ) : null}

        {nav === 'settings' ? (
          <SettingsView
            settings={settingsState}
            folder={folder}
            sources={sources}
            rotation={rotationSettings}
            rotationState={rotationState}
            capabilities={capabilities}
            scripts={scripts}
            diagnostics={diagnostics}
            busy={busy}
            t={t}
            onUpdate={handleUpdateSettings}
            onPickFolder={handlePickFolder}
            onUseDefaultFolder={handleUseDefaultFolder}
            onSaveKey={handleSaveKey}
            onRemoveKey={handleRemoveKey}
            onToggleSource={handleToggleSource}
            onToggleBackground={handleToggleBackground}
            onUpdateRotation={handleUpdateRotation}
            onNextRotation={handleNextRotation}
            onInstallScriptFile={handleInstallScriptFile}
            onInstallScriptUrl={handleInstallScriptUrl}
            onToggleScript={handleToggleScript}
            onRemoveScript={id => {
              const script = scripts.find(entry => entry.id === id)
              if (script) setConfirm({ kind: 'script', script })
            }}
            onRefreshDiagnostics={refreshDiagnostics}
            onOpenExternal={handleOpenExternal}
          />
        ) : null}
        </main>
      </div>

      <DetailSheet
        entry={detail}
        sourceName={detail ? sourceNames[detail.item.sourceId] : undefined}
        t={t}
        multiMonitor={Boolean(capabilities?.static.multiMonitor)}
        globalFit={capabilities?.platform === 'win32'}
        displays={capabilities?.static.multiMonitor ? capabilities.displays : []}
        fits={fits}
        defaultFit={defaultFit}
        busy={Boolean(detail && busyKey === detail.key)}
        onClose={() => setDetail(null)}
        onSetStatic={canSetStatic ? handleSetStatic : undefined}
        onSetDynamic={canSetDynamic ? handleSetDynamic : undefined}
        onDownload={handleDownload}
        onFavorite={handleFavorite}
        onRemove={confirmRemove}
        onOpenSource={handleOpenExternal}
      />

      <ConfirmDialog
        open={Boolean(confirm)}
        title={t(confirm?.kind === 'script' ? 'dialog.removeScript' : 'dialog.deleteTitle')}
        body={t(confirm?.kind === 'script' ? 'dialog.removeScriptBody' : 'dialog.deleteBody')}
        confirmLabel={t('action.remove')}
        cancelLabel={t('action.cancel')}
        danger
        busy={busy}
        onConfirm={() => { void handleConfirm() }}
        onClose={() => setConfirm(null)}
      >
        {confirm?.kind === 'remove' ? (
          <>
            <p className="wh-hint">{confirm.entry.library?.displayPath || confirm.entry.item.title}</p>
            <label className="wh-switch-row">
              {t('action.deleteFile')}
              <Switch checked={confirm.deleteFile} disabled={busy} onCheckedChange={deleteFile => setConfirm({ ...confirm, deleteFile })} />
            </label>
          </>
        ) : null}
        {confirm?.kind === 'script' ? <p className="wh-hint">{confirm.script.name}</p> : null}
      </ConfirmDialog>

      <Dialog open={importUrlOpen} onOpenChange={setImportUrlOpen}>
        <DialogOverlay />
        <DialogContent className="wh-dialog">
          <DialogTitle>{t('action.importUrl')}</DialogTitle>
          <DialogDescription>{t('label.source')}</DialogDescription>
          <Input value={importUrl} onChange={event => setImportUrl(event.target.value)} placeholder="https://…" aria-label={t('action.importUrl')} />
          <div className="wh-dialog-actions">
            <Button onClick={() => setImportUrlOpen(false)}>{t('action.cancel')}</Button>
            <Button variant="primary" onClick={() => { void handleImportUrl() }} disabled={busy || !importUrl.trim()}>{t('action.confirm')}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
    </div>
    </TooltipProvider>
  )
}
