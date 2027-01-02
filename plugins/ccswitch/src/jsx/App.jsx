/**
 * com.enest.ccswitch — React 版主控（原 src/js/main.js 命令式逻辑等价迁移）
 * 业务核心复用 src/js/*（api/providers/mcp/sessions/usage/presets，语义未改动）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { MoreMenu, PromptDialog, Select } from '../ui/index.jsx'
import { ApplicationGuide, Navigation } from './Navigation.jsx'
import { SettingsDialog } from './SettingsDialog.jsx'
import { SwitchDialog } from './SwitchDialog.jsx'
import {
  toast as AToast, notify as ANotify, errMsg as AErrMsg,
  agentApps, agentRead, agentLive, agentLiveKey,
  sessionsList, sessionsRead,
  vaultSet, vaultRemove,
  saveTextFile, copyText,
  registerQuickProvider, onQuickQuery, respondQuickQuery,
  getThemeTokens, onThemeChange, onEnter, onHotkey,
} from '../js/api.js'
import {
  APPS, APP_MAP, CHANGES_BUILDERS, tagsOf, loadProviders, sorted as sortedProviders,
  upsertProvider, removeProvider, reorder, applyProvider,
  extractCurrent, extractCurrentFromText, buildDiff,
  exportPayload, importPayload, liveToCards,
} from '../js/providers.js'
import {
  TEMPLATES as MCP_TEMPLATES, readAppMcp, writeAppMcp,
} from '../js/mcp.js'
import { listSessions, readSession, removeSessions, resumeCommand, exportMarkdown } from '../js/sessions.js'
import { aggregate as aggregateUsage, drawDaily, drawHeatmap, fmtTokens, testEndpoint } from '../js/usage.js'
import { fetchModels, normalizeModelMeta, normalizeModelFetch, compactModelFetch, normalizeCustomKv, metaFromFetchedEntry, tokenInputValue, parseTokenCount, formatTokenCount, stripOneMMarker } from '../js/models.js'
import { PRESETS, instantiate } from '../js/presets.js'
import { ProviderFormExtras, ProviderFetchFields, ProviderModelPicker } from './ProviderFormExtras.jsx'

const PREFS_KEY = 'ccswitch.prefs.v1'
const PREFS_DEFAULTS = { defaultApp: 'claude-code', diffConfirm: true }
/* 每个应用下面拆分的功能页；预设入口并入新增抽屉 */
const APP_PAGES = [
  { id: 'providers', glyph: 'library', label: '供应商' },
  { id: 'mcp', glyph: 'tools', label: 'MCP' },
  { id: 'sessions', glyph: 'terminal', label: '会话' },
  { id: 'usage', glyph: 'grid', label: '用量' },
]
const COMPACT_NAV_QUERY = '(max-width: 740px)'

function host(hostname) {
  try { return new URL(hostname).host } catch { return hostname || '—' }
}
/** 两个端点是否指向同一地址：忽略末尾斜杠，空值不算相同 */
function sameEndpoint(a, b) {
  return Boolean(a && b) && String(a).replace(/\/+$/, '') === String(b).replace(/\/+$/, '')
}
const endpointKey = value => String(value ?? '').trim().replace(/\/+$/, '')
const endpointScope = (baseUrl, modelFetch) => JSON.stringify([endpointKey(baseUrl), endpointKey(modelFetch?.modelsUrl)])
const NEW_ENDPOINT_CREDENTIAL = '地址已变更。请为新地址填写凭据，或新建独立供应商。'

const EMPTY_MODEL_META = { inputModalities: ['text'], contextWindow: 0, maxOutputTokens: 0 }
const MODALITY_LABELS = { text: '文本', image: '图像', audio: '音频', video: '视频', pdf: 'PDF' }
function metaCardText(p) {
  if (!p?.modelMeta) return ''
  const meta = normalizeModelMeta(p.modelMeta)
  const parts = []
  if (meta.contextWindow > 0) parts.push('上下文 ' + formatTokenCount(meta.contextWindow))
  if (meta.maxOutputTokens > 0) parts.push('输出 ' + formatTokenCount(meta.maxOutputTokens))
  const modalities = meta.inputModalities.filter((item) => item !== 'text').map((item) => MODALITY_LABELS[item] || item)
  if (modalities.length) parts.push('支持 ' + modalities.join('/'))
  if (Array.isArray(p.customKv) && p.customKv.length) parts.push('KV ' + p.customKv.length + ' 项')
  return parts.join(' · ')
}
function matchProvider(providers, current) {
  const matches = providers.filter(provider => sameEndpoint(provider.baseUrl, current.baseUrl))
  const target = stripOneMMarker(current.model || '')
  return matches.find(provider => target && stripOneMMarker(provider.model || '') === target) || matches[0] || null
}
function fmtBytes(n) {
  if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB'
  if (n >= 1024) return (n / 1024).toFixed(1) + ' KB'
  return n + ' B'
}
function fmtDate(ms) {
  if (!ms) return '—'
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
/* —— 全局可变状态（latest-ref；渲染状态单独走 useState） —— */
const state = {
  apps: [],
  installed: new Set(),
  active: new Set(),
  currentApp: 'claude-code',
  page: 'providers',
  snapshots: new Map(),
  currentProvider: new Map(),
  live: new Map(),
  sessionsCache: null,
  sessionDetail: null,
  sessionListApp: null,
  usageData: null,
  editProviderId: null,
  editMcpId: null,
  presetTag: '',
}
const tagFilters = new Map() // app → tag
const presetGroups = [...new Set(PRESETS.map(preset => preset.tag).filter(Boolean))].map(tag => ({ value: 'tag:' + tag, label: tag }))

// 标签值与“全部”使用不同前缀，允许自定义标签取名为 all。
function TagPicker({ options, tag, onChange }) {
  return <Select className="cc-group" ariaLabel="按标签过滤" value={tag ? 'tag:' + tag : 'all'}
    options={[{ value: 'all', label: '全部分组' }, ...options]}
    onChange={value => onChange(value === 'all' ? '' : value.slice(4))} />
}

function EmptyState({ title, hint, role, children }) {
  return (
    <div className="pk-empty-state" role={role}>
      <strong className="pk-empty-title">{title}</strong>
      {hint && <p className="pk-empty-hint">{role === 'alert' ? pluginErrorMessage(hint, '请检查应用配置后重试。') : hint}</p>}
      {children}
    </div>
  )
}

export function App() {
  const [, forceRender] = useState(0)
  const rerender = useCallback(() => forceRender((t) => t + 1), [])
  const kitRef = useRef(null)
  const initialized = useRef(false)
  const pageReads = useRef({})

  // 切走后又回来时应用和页名可能都相同，只有本页最近一次读取能更新内容。
  function beginRead(pageId) {
    const request = Symbol()
    pageReads.current[pageId] = request
    return () => state.page === pageId && pageReads.current[pageId] === request
  }

  // 渲染状态（原命令式 DOM 写回的等价镜像）
  const [appsReady, setAppsReady] = useState(false)
  const [navApps, setNavApps] = useState(APPS.map((a) => ({ ...a, installed: false, active: false })))
  const [page, setPage] = useState('providers')
  const [quick, setQuick] = useState(() => document.documentElement.dataset.mode === 'quick')
  const [compact, setCompact] = useState(() => window.matchMedia(COMPACT_NAV_QUERY).matches)
  const [tagOptions, setTagOptions] = useState([])
  const [providerCards, setProviderCards] = useState(null) // null = 加载中
  const [selectedProvider, setSelectedProvider] = useState(null)
  const [quickProvider, setQuickProvider] = useState(null)
  const [searchKw, setSearchKw] = useState('')
  const [mcpRows, setMcpRows] = useState(null)
  const [sessionsView, setSessionsView] = useState({ mode: 'list', loading: true })
  const [sessionSearch, setSessionSearch] = useState('')
  const [sessionSelection, setSessionSelection] = useState(() => new Set())
  const [deletingSessions, setDeletingSessions] = useState(false)
  const sessionSelectionRef = useRef(sessionSelection)
  sessionSelectionRef.current = sessionSelection
  const sessionRowsRef = useRef(sessionsView)
  sessionRowsRef.current = sessionsView
  const sessionAction = useRef(false)
  const appDetection = useRef(null)
  const [usageView, setUsageView] = useState({ loading: true })
  const [settings, setSettings] = useState({ ...PREFS_DEFAULTS })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [toasts, setToasts] = useState([])
  const plainSecretsRef = useRef(new Map())
  const formCredentialScope = useRef(null)
  const saveInProgress = useRef(false)
  const [savingProvider, setSavingProvider] = useState(false)
  // 抽屉/弹层
  const [drawer, setDrawer] = useState({ open: false, title: '新建供应商' })
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false)
  const drawerCloseTimer = useRef()
  const modelRequest = useRef(0)
  const [pf, setPf] = useState({ name: '', tags: '', baseurl: '', apikey: '', keyType: 'password', model: '', modelDisplayName: '', modelMeta: { ...EMPTY_MODEL_META, inputModalities: ['text'] }, modelFetch: normalizeModelFetch(null), customKv: [], contextText: '', outputText: '', reasoningEffort: '', modelEntries: [], modelFetching: false, modelFetchMsg: '', appsSel: new Set(['claude-code']), keyHint: '', testResult: '', formHint: '' })
  const [modalPresets, setModalPresets] = useState({ open: false, grid: [], source: '' })
  const [presetSearch, setPresetSearch] = useState('')
  const [modalMcp, setModalMcp] = useState({ open: false, title: '新建 MCP', tab: 'form', type: 'stdio' })
  const [modalDiff, setModalDiff] = useState(null)
  const [switching, setSwitching] = useState(false)
  const switchLock = useRef(false)
  const dragActiveRef = useRef(false)
  const [modalMcpTpl, setModalMcpTpl] = useState(false)
  const [modalConfirm, setModalConfirm] = useState(null) // { title, text, hint, okText, danger, resolve }
  const drawerRef = useRef(null)

  const showToast = useCallback((msg, type) => {
    AToast(msg, type)
    const id = Math.random().toString(36).slice(2)
    setToasts((prev) => [...prev, { id, msg: type === 'error' ? pluginErrorMessage(msg) : msg, type: type || '' }])
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 2600)
  }, [])

  const confirmDialog = useCallback(({ title, text, hint, okText = '确认', danger = false }) => {
    return new Promise((resolve) => {
      setModalConfirm({ title, text, hint, okText, danger, resolve })
    })
  }, [])
  const settleConfirm = (val) => {
    setModalConfirm((cur) => { cur?.resolve?.(val); return null })
  }
  // 单行文本输入（取名等）。window.prompt 在 Electron 渲染进程里恒返回 null，不能用。
  const [modalPrompt, setModalPrompt] = useState(null) // { title, defaultValue, resolve }
  const promptDialog = useCallback(({ title, description, defaultValue = '', okText }) => {
    return new Promise((resolve) => {
      setModalPrompt({ title, description, defaultValue, okText, resolve })
    })
  }, [])
  const settlePrompt = (val) => {
    setModalPrompt((cur) => { cur?.resolve?.(val); return null })
  }

  // 撤销删除 toast
  const undoToast = useCallback((name, snapshotItem) => {
    const id = Math.random().toString(36).slice(2)
    setToasts((prev) => [...prev, { id, msg: '已删除「' + name + '」', type: 'undoable', undo: snapshotItem }])
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 8000)
  }, [])
  const undoDelete = async (t) => {
    try {
      await upsertProvider(t.undo)
      setToasts((prev) => prev.filter((x) => x.id !== t.id))
      showToast('已恢复「' + t.undo.name + '」', 'success')
      if (state.page === 'providers') void renderProviders()
    } catch (e) { showToast('恢复失败：' + AErrMsg(e), 'error') }
  }

  /* ================ 应用侧栏 ================ */
  const renderNavApps = useCallback(() => {
    setNavApps(APPS.map((meta) => ({
      ...meta,
      installed: state.installed.has(meta.id),
      active: state.active.has(meta.id),
      current: state.currentApp === meta.id,
    })))
    setAppsReady(true)
  }, [])

  const onNavApp = async (meta) => {
    if (!state.installed.has(meta.id)) {
      showToast(meta.name + ' 未安装或未初始化，灰显不可操作', 'info')
      return
    }
    if (state.currentApp === meta.id) return
    if (state.page === 'sessions' && !await acceptSelectionReset()) return
    setSelectedProvider(null)
    setQuickProvider(null)
    // 标题和正文同帧切换，隐藏页也要清掉旧应用的内容。刷新和搜索沿用当前结果。
    state.currentApp = meta.id
    pageReads.current = {}
    setProviderCards(null)
    setTagOptions([])
    setMcpRows(null)
    state.sessionsCache = null
    state.sessionDetail = null
    setSessionSelection(new Set())
    setSessionsView({ mode: 'list', loading: true })
    state.usageData = null
    setUsageView({ loading: true })
    renderNavApps()
    navigate(state.page)
  }

  async function ensureSnapshot(app, isCurrent) {
    if (state.snapshots.has(app)) return state.snapshots.get(app)
    const snapshot = await agentRead(app).catch(e => ({ files: [], active: false, error: AErrMsg(e) }))
    if (!isCurrent || isCurrent()) state.snapshots.set(app, snapshot)
    return snapshot
  }

  /** 读应用配置文件里现有的供应商；配置被改写后由 invalidateConfig 清掉，下次重新读盘 */
  async function ensureLive(app, isCurrent) {
    if (state.live.has(app)) return
    const live = await agentLive(app).catch(e => ({ app, providers: [], model: null, error: AErrMsg(e) }))
    if (isCurrent()) state.live.set(app, live)
  }

  /** 应用配置文件被改写后调用：丢掉该应用的快照和现有供应商缓存，下次读取时重新读盘 */
  function invalidateConfig(app) {
    state.snapshots.delete(app)
    state.live.delete(app)
  }

  function detectCurrentProviderSync(app, providers) {
    const snap = state.snapshots.get(app)
    if (!snap) return null
    const cur = extractCurrent(app, snap) || extractCurrentFromText(app, snap.files?.[0]?.content)
    if (!cur) return null
    return matchProvider(providers, cur) || providers.find(provider =>
      provider.baseUrl && cur.baseUrl && host(provider.baseUrl) === host(cur.baseUrl)
    ) || null
  }

  /* ================ 供应商页 ================ */
  const renderProviders = useCallback(async () => {
    if (!initialized.current || state.page !== 'providers') return
    const app = state.currentApp
    if (!state.installed.has(app)) {
      setTagOptions([])
      setProviderCards({ kind: 'guide', app })
      return
    }
    const isCurrent = beginRead('providers')
    try {
      await Promise.all([loadProviders(), ensureSnapshot(app, isCurrent), ensureLive(app, isCurrent)])
    } catch (e) {
      if (isCurrent()) setProviderCards({ kind: 'error', hint: AErrMsg(e) })
      return
    }
    if (!isCurrent()) return
    const all = sortedProviders().filter((p) => !p.apps || p.apps.length === 0 || p.apps.includes(app))
    // 应用配置文件里已经配好的供应商（不属于插件供应商库）
    const liveAll = liveToCards(app, state.live.get(app))
    // 当前生效：配置文件里被选中的那个端点。自建供应商里端点与它相同的就是当前使用
    const liveCurrent = liveAll.find((p) => p.current) || null
    const current = (liveCurrent?.baseUrl
      ? matchProvider(all, liveCurrent)
      : detectCurrentProviderSync(app, all)) || null
    state.currentProvider.set(app, current?.id || null)
    // 和某个自建供应商端点相同的不重复列：那张自建卡片已经代表它，且带完整操作
    const liveCards = liveAll
      .filter((liveCard) => !liveCard.baseUrl || !all.some((p) => sameEndpoint(p.baseUrl, liveCard.baseUrl)))

    if (all.length === 0 && liveCards.length === 0) {
      setTagOptions([])
      setProviderCards({ kind: 'guide', text: '暂无供应商', hint: '从预设库添加，或新建自定义供应商。' })
      return
    }
    // 分组数量只统计自建供应商，应用配置文件里的记录没有分组。
    const counts = new Map()
    for (const p of all) {
      const tags = tagsOf(p)
      if (!tags.length) counts.set('未分组', (counts.get('未分组') || 0) + 1)
      for (const t of tags) counts.set(t, (counts.get(t) || 0) + 1)
    }
    if (!counts.has(tagFilters.get(app))) tagFilters.delete(app)
    const activeTag = tagFilters.get(app) || ''
    setTagOptions([...counts].sort((a, b) => b[1] - a[1]).map(([tag, n]) => ({ value: 'tag:' + tag, label: tag + ' · ' + n })))
    const kw = (state._kw || '').trim().toLowerCase()
    const matchesKw = (p) => !kw || (p.name + ' ' + p.baseUrl + ' ' + p.model + ' ' + tagsOf(p).join(' ')).toLowerCase().includes(kw)
    const shownLive = liveCards.filter((p) => !activeTag && matchesKw(p))
    const filtered = all.filter((p) => {
      const tags = tagsOf(p)
      const matchesTag = !activeTag || tags.includes(activeTag) || (activeTag === '未分组' && !tags.length)
      return matchesTag && matchesKw(p)
    })
    if (filtered.length === 0 && shownLive.length === 0) {
      setProviderCards({ kind: 'empty', text: '没有匹配的供应商' })
      return
    }
    const mode = APP_MAP[app]?.mode
    // 现有配置在前、自建在后；自建的里面当前使用的排最前
    const ordered = [...filtered].sort((a, b) => (current && current.id === b.id ? 1 : 0) - (current && current.id === a.id ? 1 : 0))
    setProviderCards({
      kind: 'grid',
      app,
      cards: [
        ...shownLive.map((p) => ({ p, isCurrent: p.current, mode })),
        ...ordered.map((p) => ({ p, isCurrent: current && current.id === p.id, mode })),
      ],
    })
  }, [])

  const changeProviderSearch = (value) => {
    state._kw = value
    setSearchKw(value)
    if (state.page === 'providers') void renderProviders()
  }

  function clearProviderFilters() {
    tagFilters.delete(state.currentApp)
    changeProviderSearch('')
  }

  async function confirmDeleteProvider(p) {
    const app = state.currentApp
    const isCurrent = state.currentProvider.get(app) === p.id
    if (p.isDefault) { showToast('默认供应商不可删除', 'error'); return }
    if (isCurrent) { showToast('该供应商正在使用中，先切换到其它供应商再删除', 'error'); return }
    const snapshotItem = JSON.parse(JSON.stringify(p))
    const ok = await confirmDialog({
      title: '删除供应商',
      text: `确定删除「${p.name}」？此操作只移除插件内配置，不改动已写入的应用配置文件。`,
      hint: '删除后可通过提示条内的「撤销」一键恢复。',
      okText: '删除',
      danger: true,
    })
    if (!ok) return
    try {
      await removeProvider(p.id)
      if (p.secretRef) await vaultRemove(p.secretRef)
      showToast('已删除 ' + p.name, 'success')
      await renderProviders()
      undoToast(p.name, snapshotItem)
    } catch (e) { showToast(AErrMsg(e), 'error') }
  }

  /** 编辑应用配置文件里的现有配置：带入名称、端点、模型，并按应用类型回读当前密钥 */
  async function editLiveProvider(p) {
    const app = state.currentApp
    let apiKey = ''
    let readFailed = false
    try {
      const res = await agentLiveKey(app, p.source || '')
      apiKey = String(res?.apiKey || '')
    } catch (e) {
      readFailed = true
    }
    if (state.currentApp !== app) return
    openProviderModal(null, {
      name: p.name,
      baseUrl: p.baseUrl,
      model: p.modelUnknown ? '' : p.model,
      apps: [app],
      apiKey,
    }, { title: '编辑供应商', importedLive: true })
    const keyHint = apiKey
      ? '已回显应用配置里的当前密钥；保存后转存到保险库'
      : readFailed
        ? '读取应用配置里的密钥失败，请手动填写'
        : p.hasKey
          ? '应用配置里的密钥是引用或来自环境变量，未能回读；请手动填写'
          : '已带入「' + p.name + '」的端点和模型，配置里没有密钥'
    const formHint = apiKey
      ? '已带入「' + p.name + '」的端点、模型和密钥，确认无误后保存。'
      : p.hasKey
        ? '已带入「' + p.name + '」的端点和模型；密钥未回读，填入后才能保存。'
        : '已带入「' + p.name + '」的端点和模型，确认无误后保存。'
    setPf((f) => ({ ...f, apikey: apiKey, keyHint, formHint }))
  }

  function providerMenuItems(p, isCurrent) {
    if (p.live) {
      return [
        { key: 'edit', label: '编辑', onSelect: () => void editLiveProvider(p) },
        { key: 'test', label: '测试', onSelect: () => testProviderLatency(p) },
      ]
    }
    return [
      { key: 'edit', label: '编辑', onSelect: () => openProviderModal(p) },
      { key: 'test', label: '测试', onSelect: () => testProviderLatency(p) },
      { sep: true },
      { key: 'delete', label: '删除', danger: true, disabled: p.isDefault || isCurrent, onSelect: () => confirmDeleteProvider(p) },
    ]
  }

  // 右键菜单与卡片按钮共用闭包，菜单打开后不会跟随另一张卡片。
  function providerCardMenu(event, p, isCurrent) {
    event.preventDefault()
    const items = providerMenuItems(p, isCurrent)
    window.PluginKit.openMenu(event, items, (key) => {
      const action = items.find((item) => item.key === key)
      if (action && !action.disabled) void action.onSelect?.()
    }, { align: 'end' })
  }

  function providerTargets(provider, fallback = state.currentApp) {
    const apps = Array.isArray(provider.apps) ? provider.apps : []
    const candidates = provider.universal && apps.length > 1 ? apps : [apps.includes(fallback) || !apps.length ? fallback : apps[0]]
    return [...new Set(candidates)].map(app => ({ app, reason: provider.needsCredential ? '待填写凭据' : !state.installed.has(app) ? '尚未初始化'
      : !CHANGES_BUILDERS[app] ? '不支持切换' : '' }))
  }

  /* 切换只从明确的按钮进入，预览读盘后按应用列出实际目标。 */
  async function switchProvider(provider) {
    if (switchLock.current || !provider || provider.live) return
    if (provider.needsCredential) { showToast('请先编辑供应商，填写新地址的凭据。', 'error'); return }
    const trigger = document.activeElement
    switchLock.current = true
    setSwitching(true)
    try {
      const diffs = []
      const skipped = []
      for (const target of providerTargets(provider)) {
        if (target.reason) { skipped.push(target); continue }
        const snap = await agentRead(target.app).catch(error => ({ error: AErrMsg(error) }))
        const diff = !snap.error && buildDiff(target.app, provider, snap)
        if (!diff || !Object.keys(diff.changes).length) {
          skipped.push({ ...target, reason: snap.error ? '无法读取当前配置' : '没有可写入的配置' })
          continue
        }
        diffs.push({ app: target.app, provider, diff })
      }
      if (!diffs.length) {
        setModalDiff({ diffs, skipped, trigger, result: [] })
        return
      }
      if (kitRef.current?.settings?.diffConfirm !== false) {
        const confirmed = await new Promise(resolve => setModalDiff({ diffs, skipped, trigger, resolve }))
        if (!confirmed) { setModalDiff(null); return }
      }
      const result = await applyDiffs(diffs)
      if (skipped.length || result.some(item => item.error)) setModalDiff({ diffs, skipped, trigger, result })
      else setModalDiff(null)
      setQuickProvider(null)
    } catch (error) {
      setModalDiff(null)
      showToast('切换失败：' + AErrMsg(error), 'error')
    } finally {
      switchLock.current = false
      setSwitching(false)
    }
  }

  async function applyDiffs(diffs) {
    const result = []
    for (const { app, provider } of diffs) {
      try {
        await applyProvider(app, provider)
        result.push({ app })
      } catch (error) {
        result.push({ app, error: AErrMsg(error) })
      } finally { invalidateConfig(app) }
    }
    if (result.every(item => !item.error)) {
      const provider = diffs[0].provider
      showToast('已切换到 ' + provider.name, 'success')
      ANotify('供应商切换', '已切换到 ' + provider.name)
    }
    await renderProviders()
    return result
  }

  /* ================ 编辑抽屉 ================ */
  // 打开时从表单顶端开始，重开与卸载都会取消上一次关闭的延时。
  useEffect(() => {
    if (!drawer.open) return
    const frame = requestAnimationFrame(() => {
      const panel = drawerRef.current
      if (!panel) return
      panel.classList.add('open')
      panel.querySelector('.drawer-body').scrollTop = 0
      panel.querySelector('#pf-name').focus({ preventScroll: true })
    })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(drawerCloseTimer.current)
    }
  }, [drawer.open])

  function closeDrawer() {
    if (saveInProgress.current) return
    modelRequest.current++
    setModelDropdownOpen(false)
    const d = drawerRef.current
    if (!d || !drawer.open) return
    clearTimeout(drawerCloseTimer.current)
    d.classList.remove('open')
    const done = () => setDrawer((prev) => ({ ...prev, open: false }))
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) done()
    else drawerCloseTimer.current = setTimeout(done, 200)
  }

  function fillProviderForm(p) {
    // 重新打开或套用模板后不接收上一个端点的模型结果。
    modelRequest.current++
    const selected = new Set(p.apps && p.apps.length ? p.apps : [state.currentApp])
    const hasMeta = Boolean(p.modelMeta)
    const meta = hasMeta ? normalizeModelMeta(p.modelMeta) : { ...EMPTY_MODEL_META, inputModalities: ['text'] }
    setPf({
      name: p.name || '',
      tags: tagsOf(p).join(', '),
      baseurl: p.baseUrl || '',
      apikey: p.apiKey || '',
      keyType: 'password',
      model: p.model || '',
      modelDisplayName: p.modelDisplayName || '',
      modelMeta: meta,
      modelFetch: normalizeModelFetch(p.modelFetch),
      customKv: normalizeCustomKv(p.customKv),
      contextText: hasMeta ? tokenInputValue(meta.contextWindow) : '',
      outputText: hasMeta ? tokenInputValue(meta.maxOutputTokens) : '',
      reasoningEffort: p.reasoningEffort || '',
      modelEntries: [],
      modelFetching: false,
      modelFetchMsg: '',
      appsSel: selected,
      keyHint: p.secretRef ? '已存密钥（保险库引用），留空则保持不变' : '密钥将存入保险库（vault），配置导出默认脱敏',
      testResult: '',
      formHint: '',
    })
  }

  function openProviderModal(existing, presetInit, options = {}) {
    if (saveInProgress.current) return
    state.editProviderId = existing?.id || null
    const p = existing || presetInit || {}
    // 应用配置带入的凭据，也只属于带入时的地址。
    formCredentialScope.current = existing || options.importedLive
      ? endpointScope(p.baseUrl, p.modelFetch) : null
    clearTimeout(drawerCloseTimer.current)
    setModelDropdownOpen(false)
    setDrawer({ open: true, title: options.title || (existing ? '编辑供应商' : '新建供应商') })
    if (drawer.open) drawerRef.current?.classList.add('open')
    fillProviderForm(p)
    if (presetInit && !existing) setPf(f => ({ ...f, formHint: '已从预设库带入「' + presetInit.name + '」' }))
  }

  function changeDraftEndpoint(patch) {
    if (saveInProgress.current) return
    const baseurl = patch.baseurl ?? pf.baseurl
    const modelFetch = { ...pf.modelFetch, ...patch.modelFetch }
    const baseChanged = endpointKey(baseurl) !== endpointKey(pf.baseurl)
    if (baseChanged) modelFetch.modelsUrl = ''
    const changed = endpointScope(baseurl, modelFetch) !== endpointScope(pf.baseurl, pf.modelFetch)
    if (changed) {
      modelRequest.current++
      setModelDropdownOpen(false)
    }
    setPf(previous => ({ ...previous, baseurl, modelFetch: changed ? { ...modelFetch, headers: '' } : modelFetch,
      ...(changed ? { apikey: '', modelEntries: [], modelFetching: false, modelFetchMsg: '', testResult: '',
        ...(baseChanged ? { customKv: [], formHint: '地址变更后，请重新核对模型列表地址、请求头和自定义键值。' } : {}) } : {}),
    }))
  }

  async function applyPresetToDraft(preset) {
    if (saveInProgress.current) return
    const current = [...pf.appsSel]
    const targets = current.filter(app => preset.apps.includes(app))
    const next = targets.length ? targets : preset.apps
    const replacement = instantiate(preset, { apps: next })
    const original = formCredentialScope.current
    const addressChanged = original !== null && endpointScope(replacement.baseUrl, replacement.modelFetch) !== original
    const ok = await confirmDialog({
      title: '套用「' + preset.name + '」？',
      text: '目标应用 · ' + next.map(app => APP_MAP[app]?.name || app).join('、'),
      hint: '将替换草稿中的名称、分组、地址、模型和高级选项，并清空草稿里填写的密钥。'
        + (addressChanged ? NEW_ENDPOINT_CREDENTIAL : ''),
      okText: '套用',
    })
    if (!ok || saveInProgress.current || formCredentialScope.current !== original) return
    setModalPresets(value => ({ ...value, open: false }))
    fillProviderForm(replacement)
    setPf(value => ({ ...value, formHint: '已套用模板「' + preset.name + '」' }))
    const body = drawerRef.current?.querySelector('.drawer-body')
    if (body) body.scrollTop = 0
  }

  function presetItems() {
    const relevant = PRESETS.filter(preset => preset.apps.includes(state.currentApp))
    const choices = (relevant.length >= 4 ? relevant : PRESETS).slice(0, 8)
    return [
      { key: 'library', label: '浏览全部预设', onSelect: openPresetLib },
      ...choices.map(preset => ({ key: preset.name, label: preset.name, onSelect: () => void applyPresetToDraft(preset) })),
    ]
  }

  function applyFetchedModel(entry) {
    if (!entry) return
    const picked = metaFromFetchedEntry(entry, entry.id)
    setPf((f) => ({
      ...f,
      model: entry.id,
      modelDisplayName: picked.displayName || f.modelDisplayName,
      modelMeta: picked.modelMeta,
      contextText: tokenInputValue(picked.modelMeta.contextWindow),
      outputText: tokenInputValue(picked.modelMeta.maxOutputTokens),
    }))
  }

  async function fetchProviderModels() {
    const url = pf.baseurl.trim()
    const customUrl = String(pf.modelFetch?.modelsUrl || '').trim()
    if (!url && !customUrl) { showToast('先填写 Base URL 或模型列表 URL', 'info'); return }
    if (pf.modelFetching || saveInProgress.current) return
    const request = ++modelRequest.current
    setModelDropdownOpen(false)
    const currentScope = endpointScope(url, pf.modelFetch)
    const cached = plainSecretsRef.current.get(state.editProviderId)
    const reusable = !draftEndpointChanged && cached?.scope === currentScope ? cached.key : ''
    const key = pf.apikey.trim() || reusable
    if (draftEndpointChanged && !key) { showToast(NEW_ENDPOINT_CREDENTIAL, 'error'); return }
    setPf((f) => ({ ...f, modelFetching: true, modelFetchMsg: '正在拉取模型列表…' }))
    let res
    try {
      res = await fetchModels(url, key, pf.modelFetch)
    } catch (error) {
      res = { models: [], entries: [], url: '', error: AErrMsg(error) }
    }
    if (modelRequest.current !== request) return
    if (res.error) {
      setPf((f) => ({ ...f, modelFetching: false, modelEntries: [], modelFetchMsg: pluginErrorMessage(res.error, '无法获取模型列表，请检查服务地址和密钥。') }))
      return
    }
    const entries = Array.isArray(res.entries) && res.entries.length
      ? res.entries
      : (Array.isArray(res.models) ? res.models : []).map((id) => ({ id }))
    setPf((f) => {
      const next = {
        ...f,
        modelFetching: false,
        modelEntries: entries,
        modelFetchMsg: entries.length
          ? `从 ${host(res.url || url)} 获取 ${entries.length} 个模型${key ? '' : '（未填 API Key）'}`
          : '接口返回了空模型列表',
      }
      if (!f.model && entries[0]) {
        const picked = metaFromFetchedEntry(entries[0], entries[0].id)
        return {
          ...next,
          model: entries[0].id,
          modelDisplayName: picked.displayName || f.modelDisplayName,
          modelMeta: picked.modelMeta,
          contextText: tokenInputValue(picked.modelMeta.contextWindow),
          outputText: tokenInputValue(picked.modelMeta.maxOutputTokens),
        }
      }
      return next
    })
  }

  async function saveProviderModal(asNew = false) {
    if (saveInProgress.current) return
    const providerId = asNew ? null : state.editProviderId
    const keyInput = pf.apikey.trim()
    if (!asNew && draftEndpointChanged && !keyInput) {
      showToast(NEW_ENDPOINT_CREDENTIAL, 'error')
      drawerRef.current?.querySelector('#pf-apikey')?.focus()
      return
    }
    const base = {
      name: pf.name.trim(),
      tags: pf.tags.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
      baseUrl: pf.baseurl.trim(),
      model: pf.model.trim(),
      reasoningEffort: pf.reasoningEffort || '',
    }
    if (!base.name) { showToast('名称必填', 'error'); return }
    const contextParsed = parseTokenCount(pf.contextText ?? '')
    const outputParsed = parseTokenCount(pf.outputText ?? '')
    if (contextParsed === null) { showToast('上下文窗口格式无效：支持 1M / 256K / 原始数字', 'error'); return }
    if (outputParsed === null) { showToast('最大输出格式无效：支持 128K / 356K / 原始数字', 'error'); return }
    const meta = normalizeModelMeta({
      ...(pf.modelMeta || EMPTY_MODEL_META),
      contextWindow: contextParsed,
      maxOutputTokens: outputParsed,
    })
    const apps = [...pf.appsSel]
    if (!apps.length) apps.push(state.currentApp)
    saveInProgress.current = true
    setSavingProvider(true)
    try {
      const providers = providerId || asNew ? await loadProviders() : []
      const old = providers.find(provider => provider.id === providerId)
      if (providerId && !old) throw new Error('原供应商已变化，请重新打开编辑。')
      if (asNew && providers.some(provider => provider.name === base.name)) {
        drawerRef.current?.querySelector('#pf-name')?.focus()
        throw new Error('请为独立供应商使用不同的名称。')
      }
      const scope = endpointScope(base.baseUrl, pf.modelFetch)
      const endpointChanged = old && scope !== endpointScope(old.baseUrl, old.modelFetch)
      const baseChanged = old && endpointKey(base.baseUrl) !== endpointKey(old.baseUrl)
      if (endpointChanged && !keyInput) throw new Error(NEW_ENDPOINT_CREDENTIAL)
      const item = {
        id: providerId || '',
        name: base.name,
        tag: base.tags[0] || '',
        tags: base.tags,
        baseUrl: base.baseUrl,
        model: base.model,
        modelDisplayName: String(pf.modelDisplayName || '').trim(),
        modelMeta: meta,
        reasoningEffort: base.reasoningEffort,
        apps,
        universal: Boolean(old?.universal),
      }
      const fetchCfg = compactModelFetch(pf.modelFetch)
      if (fetchCfg) item.modelFetch = fetchCfg
      const customKv = normalizeCustomKv(pf.customKv)
      if (customKv.length) item.customKv = customKv
      if (old && !baseChanged) {
        if (old.extraEnv) item.extraEnv = old.extraEnv
        if (old.tomlExtra) item.tomlExtra = old.tomlExtra
        if (old.quotaEndpoint) item.quotaEndpoint = old.quotaEndpoint
      }
      if (keyInput) {
        // 新凭据使用独立引用。即使名称相同，原记录也继续引用原来的凭据。
        const saved = await vaultSet('ccswitch.' + crypto.randomUUID(), keyInput)
        if (!saved?.secretRef) throw new Error('保存密钥失败，请重试。')
        item.secretRef = saved.secretRef
      } else if (old && !endpointChanged) {
        item.secretRef = old.secretRef
      }
      if (!keyInput && (old?.needsCredential || (asNew && draftEndpointChanged))) item.needsCredential = true
      if (old) item.isDefault = old.isDefault
      await upsertProvider(item)
      if (keyInput) plainSecretsRef.current.set(item.id, { scope, key: keyInput })
      else if (old?.plainSecret && !old.secretRef && !endpointChanged) item.plainSecret = old.plainSecret
      saveInProgress.current = false
      closeDrawer()
      showToast('已保存 ' + item.name, 'success')
      await renderProviders()
    } catch (error) { showToast('保存失败：' + AErrMsg(error), 'error') }
    finally { saveInProgress.current = false; setSavingProvider(false) }
  }

  /* ================ 测试 ================ */
  async function testFromDrawer() {
    const url = pf.baseurl.trim()
    if (!url) { showToast('先填写 Base URL', 'info'); return }
    setPf((f) => ({ ...f, testResult: '测试中…' }))
    const r = await testEndpoint(url)
    if (r.ok) {
      setPf((f) => ({ ...f, testResult: `可达 · ${r.latency}ms · HTTP ${r.status}` }))
      showToast(`可达 · ${r.latency}ms · HTTP ${r.status}`, 'success')
    } else {
      setPf((f) => ({ ...f, testResult: '不可达：' + pluginErrorMessage(r.error, '请检查服务地址和密钥。') }))
      showToast('不可达：' + r.error, 'error')
    }
  }

  /** 卡片「测试」：对供应商 Base URL 探测一次 */
  async function testProviderLatency(p) {
    const url = (p.baseUrl || '').trim()
    if (!url) { showToast('该供应商使用官方默认端点，无需测试', 'info'); return }
    showToast('测试中…', 'info')
    const r = await testEndpoint(url)
    if (r.ok) {
      showToast(`${p.name} 可达 · ${r.latency}ms · HTTP ${r.status}`, 'success')
    } else {
      showToast(`${p.name} 不可达：${r.error}`, 'error')
    }
  }

  /* ================ 预设库 ================ */
  const renderPresetGrid = useCallback((q) => {
    let list = PRESETS.filter((p) => {
      const kw = String(q || '').trim().toLowerCase()
      if (!kw) return true
      return (p.name + ' ' + p.tag + ' ' + p.baseUrl + ' ' + p.model).toLowerCase().includes(kw)
    })
    if (state.presetTag) list = list.filter((p) => p.tag === state.presetTag)
    setModalPresets((m) => ({
      ...m,
      grid: list.map((preset) => ({ preset })),
      source: `共 ${PRESETS.length} 个预设 · 内置（移植自 cc-switch Apache-2.0 社区清单） · v1`,
    }))
  }, [])

  function openPresetLib() {
    state.presetTag = ''
    setPresetSearch('')
    setModalPresets((m) => ({ ...m, open: true }))
    renderPresetGrid('')
  }

  async function onPresetInstantiate(preset) {
    const installedApps = preset.apps.filter((a) => state.installed.has(a))
    const inst = instantiate(preset, { apps: installedApps.length ? installedApps : preset.apps })
    await upsertProvider(inst)
    showToast(`已从预设创建「${preset.name}」，可点击编辑补入密钥`, 'success')
    setModalPresets((m) => ({ ...m, open: false }))
    if (state.page === 'providers') await renderProviders()
  }

  /* ================ 导入导出 ================ */
  async function exportProviders() {
    const payload = exportPayload(false)
    try {
      const r = await saveTextFile({
        defaultName: 'ccswitch-providers.json',
        filename: 'ccswitch-providers.json',
        content: JSON.stringify(payload, null, 2),
      })
      if (r) showToast('已导出（密钥已脱敏）', 'success')
    } catch (e) { showToast('导出失败：' + AErrMsg(e), 'error') }
  }

  function importProvidersModal() {
    openTextPromptModal({
      title: '导入供应商',
      placeholder: '粘贴导出的 JSON（或 cc-switch 兼容格式）',
      okText: '导入',
      onSubmit: async (data, close) => {
        try {
          const parsed = JSON.parse(data)
          const res = await importPayload(parsed)
          close()
          showToast(`导入完成：新增 ${res.added}，跳过 ${res.skipped}`, 'success')
          await renderProviders()
        } catch (e) { showToast('导入失败：' + AErrMsg(e), 'error') }
      },
    })
  }

  // 动态文本导入弹层（原 h() 动态构建的 modal，等价 React 态）
  const [promptModal, setPromptModal] = useState(null)
  function openTextPromptModal({ title, placeholder, okText, onSubmit, mergeCheck }) {
    setPromptModal({ title, placeholder, okText, onSubmit, mergeCheck, value: '', merge: false })
  }

  /* ================ MCP 页（读取当前应用自己的 MCP 配置） ================ */
  const renderMcp = useCallback(async () => {
    if (!initialized.current || state.page !== 'mcp') return
    const app = state.currentApp
    const appName = APP_MAP[app]?.name || app
    if (!state.installed.has(app)) {
      setMcpRows({ kind: 'guide', text: `${appName} 尚未安装或未初始化`, hint: '首次运行该应用后即可读取其 MCP 配置。' })
      return
    }
    const isCurrent = beginRead('mcp')
    try {
      const entries = await readAppMcp(app)
      if (!isCurrent()) return
      if (entries.length === 0) {
        setMcpRows({ kind: 'guide', text: '暂无 MCP 服务器', hint: `从模板添加，或新建服务器；将写入 ${appName} 自己的配置文件。` })
        return
      }
      setMcpRows({ kind: 'list', app, entries })
    } catch (e) {
      if (!isCurrent()) return
      setMcpRows({ kind: 'error', text: '无法读取 MCP 配置', hint: AErrMsg(e) })
    }
  }, [])

  function openMcpModal(existing, tplInit) {
    state.editMcpId = existing?.id || null
    const spec = existing?.spec || tplInit?.spec || { type: 'stdio' }
    setModalMcp({
      open: true,
      title: existing ? '编辑 MCP' : tplInit ? `添加模板：${tplInit.name}` : '新建 MCP',
      tab: 'form',
      type: spec.type === 'http' || spec.type === 'sse' ? 'http' : 'stdio',
      id: existing?.id || tplInit?.id || '',
      command: spec.command || '',
      args: Array.isArray(spec.args) ? spec.args.join(' ') : '',
      url: spec.url || '',
      headers: spec.headers ? JSON.stringify(spec.headers) : '',
      env: spec.env ? JSON.stringify(spec.env) : '',
      json: JSON.stringify(spec, null, 2),
      hasSecret: Boolean(existing?.hasSecret),
    })
  }

  async function deleteMcpEntry(entry) {
    const app = state.currentApp
    const appName = APP_MAP[app]?.name || app
    const ok = await confirmDialog({
      title: '删除 MCP',
      text: `从 ${appName} 删除 MCP「${entry.id}」？`,
      hint: '只修改该应用自己的 MCP 配置，其他条目和其他应用不受影响。',
      okText: '删除',
      danger: true,
    })
    if (!ok) return
    try {
      await writeAppMcp(app, { remove: [entry.id] })
      showToast(`已从 ${appName} 删除 ${entry.id}`, 'success')
    } catch (e) {
      showToast('删除失败：' + AErrMsg(e), 'error')
    }
    await renderMcp()
  }

  /** MCP 卡片右键：编辑 / 删除（danger） */
  function mcpCardMenu(event, entry) {
    event.preventDefault()
    window.PluginKit.openMenu(
      event,
      [
        ['edit', '编辑'],
        'sep',
        ['delete', '删除', { danger: true }],
      ],
      (key) => {
        if (key === 'edit') openMcpModal(entry)
        if (key === 'delete') void deleteMcpEntry(entry)
      },
      { align: 'end' },
    )
  }

  async function saveMcpModal() {
    const app = state.currentApp
    const appName = APP_MAP[app]?.name || app
    const isJson = modalMcp.tab === 'json'
    const id = modalMcp.id.trim()
    if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) {
      showToast('名称/ID 必填（字母数字-_）', 'error')
      return
    }
    let spec
    if (isJson) {
      try { spec = JSON.parse(modalMcp.json) } catch (e) {
        showToast('JSON 解析失败：' + AErrMsg(e), 'error'); return
      }
    } else {
      const type = modalMcp.type
      spec = { type }
      if (type === 'http') {
        spec.url = modalMcp.url.trim()
        if (modalMcp.headers.trim()) {
          try { spec.headers = JSON.parse(modalMcp.headers) } catch { showToast('headers JSON 解析失败', 'error'); return }
        }
      } else {
        spec.command = modalMcp.command.trim()
        const args = modalMcp.args.trim()
        if (args) spec.args = args.split(/\s+/)
        if (modalMcp.env.trim()) {
          try { spec.env = JSON.parse(modalMcp.env) } catch { showToast('env JSON 解析失败', 'error'); return }
        }
      }
    }
    try {
      const remove = state.editMcpId && state.editMcpId !== id ? [state.editMcpId] : []
      await writeAppMcp(app, { put: { [id]: spec }, remove })
      setModalMcp((m) => ({ ...m, open: false }))
      showToast(`已写入 ${appName} 的 MCP 配置：${id}`, 'success')
      await renderMcp()
    } catch (e) {
      showToast('保存失败：' + AErrMsg(e), 'error')
    }
  }

  /* ================ 会话页 ================ */
  const loadSessionsPage = useCallback(async (retain = null) => {
    const app = state.currentApp
    const isCurrent = beginRead('sessions')
    if (!retain) setSessionSelection(new Set())
    state.sessionDetail = null
    try {
      if (!state.sessionsCache || state.sessionListApp !== app) {
        setSessionsView({ mode: 'list', loading: true })
        const list = await listSessions(app)
        if (!isCurrent()) return
        state.sessionsCache = list
        state.sessionListApp = app
      }
      renderSessionList(retain)
    } catch (e) {
      if (!isCurrent()) return
      setSessionsView({ mode: 'list', list: [], sub: '', error: '会话目录读取失败：' + AErrMsg(e) + '（该应用可能不支持会话浏览）' })
    }
  }, [])

  const renderSessionList = useCallback((retain = null) => {
    const kw = (state._sessionKw || '').trim().toLowerCase()
    const list = kw
      ? state.sessionsCache.filter((s) => (s.title + s.project + s.sessionId).toLowerCase().includes(kw))
      : state.sessionsCache
    const visible = list.slice(0, 200)
    if (retain) setSessionSelection(new Set(visible.filter(session => retain.has(session.file)).map(session => session.file)))
    const total = state.sessionsCache.length
    setSessionsView({ mode: 'list', list: visible, total,
      sub: '已载入 ' + visible.length + ' · 命中 ' + list.length + ' · 全部 ' + total })
  }, [])

  async function acceptSelectionReset() {
    if (sessionAction.current) return false
    if (!sessionSelectionRef.current.size) return true
    sessionAction.current = true
    try {
      return await confirmDialog({ title: '清除选中的会话？', text: '更换筛选或应用会清除当前选择。', okText: '清除选择' })
    } finally { sessionAction.current = false }
  }

  const changeSessionSearch = async value => {
    if (value === state._sessionKw || !await acceptSelectionReset()) return
    state._sessionKw = value
    setSessionSearch(value)
    setSessionSelection(new Set())
    if (sessionRowsRef.current.mode === 'list' && state.sessionsCache) renderSessionList()
  }

  function toggleSessionSelection(s, checked) {
    setSessionSelection((prev) => {
      const next = new Set(prev)
      if (checked) next.add(s.file)
      else next.delete(s.file)
      return next
    })
  }

  function toggleAllSessions(list, checked) {
    setSessionSelection((prev) => {
      const next = new Set(prev)
      for (const s of list) {
        if (checked) next.add(s.file)
        else next.delete(s.file)
      }
      return next
    })
  }

  async function deleteSelectedSessions() {
    if (sessionAction.current || deletingSessions) return
    const app = state.currentApp
    const selection = sessionSelectionRef.current
    const view = sessionRowsRef.current
    const files = (view.list ?? []).filter(session => selection.has(session.file)).map(session => session.file)
    if (!files.length) return
    sessionAction.current = true
    try {
      const ok = await confirmDialog({ title: '删除会话', text: '删除当前列表中选中的 ' + files.length + ' 个会话？',
        hint: '删除后无法恢复。', okText: '删除', danger: true })
      if (!ok || state.currentApp !== app || state.page !== 'sessions' || sessionRowsRef.current !== view || sessionSelectionRef.current !== selection) return
      setDeletingSessions(true)
      let remaining = new Set(files)
      let message = ''
      try {
        const response = await removeSessions(app, files)
        const deleted = new Set(response?.deleted ?? [])
        remaining = new Set(files.filter(file => !deleted.has(file)))
        message = '已删除 ' + (files.length - remaining.size) + ' 项' + (remaining.size ? '，仍有 ' + remaining.size + ' 项待核对' : '')
      } catch (error) { message = '删除未全部完成：' + AErrMsg(error) }
      if (state.currentApp === app && state.page === 'sessions') {
        state.sessionsCache = null
        await loadSessionsPage(remaining)
      }
      showToast(message, remaining.size ? 'error' : 'success')
    } finally { sessionAction.current = false; setDeletingSessions(false) }
  }

  async function openSessionDetail(s) {
    const isCurrent = beginRead('sessions')
    setSessionsView({ mode: 'detail', loading: true })
    try {
      const detail = await readSession(state.currentApp, s.file)
      if (!isCurrent()) return
      state.sessionDetail = { session: s, detail }
      setSessionsView({ mode: 'detail', session: s, detail, sub: `${s.sessionId.slice(0, 8)} · ${detail.turns.length} 轮${detail.truncated ? ' · 文件超 512KB 已截断' : ''}` })
    } catch (e) {
      if (isCurrent()) setSessionsView({ mode: 'list', list: [], error: '读取失败：' + AErrMsg(e) })
    }
  }

  async function exportSessionMd() {
    if (!state.sessionDetail) return
    try {
      const r = await exportMarkdown(
        { ...state.sessionDetail.session, app: state.currentApp },
        state.sessionDetail.detail,
      )
      if (r) showToast('已导出 Markdown', 'success')
    } catch (e) { showToast('导出失败：' + AErrMsg(e), 'error') }
  }

  /* ================ 用量页 ================ */
  const loadUsagePage = useCallback(async () => {
    const app = state.currentApp
    const isCurrent = beginRead('usage')
    if (!state.usageData) setUsageView({ loading: true })
    try {
      const data = await aggregateUsage(app, {
        onProgress: (done, total) => {
          if (isCurrent() && !state.usageData) {
            const percent = total > 0 ? done / total * 100 : undefined
            setUsageView({ loading: true, percent, sub: `解析中 ${done}/${total} …` })
          }
        },
      })
      if (!isCurrent()) return
      state.usageData = data
      setUsageView({ loading: false, sub: `${data.files} 个会话文件 · ${data.records} 条请求记录`, data })
    } catch (e) {
      if (!isCurrent()) return
      state.usageData = null
      setUsageView({ loading: false, sub: '', data: null, error: '用量统计失败：' + AErrMsg(e) })
    }
  }, [])

  // 图表绘制（canvas 复用 usage.js；hidden 页 clientWidth=0，用 ResizeObserver 兜可见重绘）
  useEffect(() => {
    if (page !== 'usage' || !usageView.data) return
    const draw = () => {
      const c1 = document.getElementById('chart-daily')
      const c2 = document.getElementById('chart-heat')
      if (c1) drawDaily(c1, usageView.data.days)
      if (c2) drawHeatmap(c2, usageView.data.days)
    }
    const raf = requestAnimationFrame(draw)
    const c1 = document.getElementById('chart-daily')
    const ro = c1 ? new ResizeObserver(draw) : null
    if (c1 && ro) ro.observe(c1)
    return () => { cancelAnimationFrame(raf); ro?.disconnect() }
  }, [page, usageView.data])

  /* ================ 页面路由 ================ */
  const PAGE_LOADERS = {
    providers: renderProviders,
    mcp: renderMcp,
    sessions: loadSessionsPage,
    usage: loadUsagePage,
  }

  const navigate = useCallback((next) => {
    state.page = next
    setPage(next)
    // 首次进入可能早于应用检测和偏好读取，待默认应用确定后加载用户选定的页面。
    if (!initialized.current) return
    const loader = PAGE_LOADERS[next]
    if (loader) Promise.resolve(loader()).catch((e) => console.warn('[ccswitch] page load:', e))
  }, [loadSessionsPage, loadUsagePage, renderProviders, renderMcp]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const query = window.matchMedia(COMPACT_NAV_QUERY)
    const sync = () => setCompact(query.matches)
    query.addEventListener('change', sync)
    sync()
    return () => query.removeEventListener('change', sync)
  }, [])

  /* ================ Quick provider ================ */
  async function registerQuick() {
    try {
      const r = await registerQuickProvider({ id: 'ccswitch-providers', explain: '供应商切换：cc <名称> 预览目标' })
      if (!r || r.ok !== true) return
      return onQuickQuery(async (event) => {
        try {
          const q = String(event.query || '').trim().toLowerCase()
          if (!q || q.length < 1) return
          const providers = sortedProviders()
          const hits = providers.filter((p) => p.name.toLowerCase().includes(q) || (p.baseUrl || '').toLowerCase().includes(q)).slice(0, 5)
          if (hits.length === 0) return
          await respondQuickQuery(event.reqId, hits.map(provider => {
            const app = kitRef.current?.settings.defaultApp || state.currentApp
            const targets = providerTargets(provider, app).filter(target => !target.reason)
            const scope = targets.length ? targets.map(target => APP_MAP[target.app]?.name || target.app).join('、') : '没有可切换的应用'
            return { id: provider.id, title: provider.name, subtitle: scope,
              explain: '预览 ' + targets.length + ' 个目标应用', code: 'quick-switch:' + provider.id, payload: { providerId: provider.id } }
          }))
        } catch { /* quick 查询失败静默 */ }
      })
    } catch { /* contribute 能力缺失时静默 */ }
  }

  async function handleQuickSwitch(providerId) {
    const providers = await loadProviders()
    const p = providers.find((x) => x.id === providerId)
    if (!p || switchLock.current) return
    const fallback = kitRef.current?.settings?.defaultApp || state.currentApp
    const targets = providerTargets(p, fallback)
    const target = targets.find(item => !item.reason)
    if (target && target.app !== state.currentApp) await onNavApp(APP_MAP[target.app])
    navigate('providers')
    setQuickProvider(p)
    setSelectedProvider(p.id)
  }

  /* ================ 主题 ================ */
  function applyTokens() {
    getThemeTokens().then((res) => {
      if (!res?.tokens) return
      for (const [k, v] of Object.entries(res.tokens)) {
        if (k.startsWith('--')) document.documentElement.style.setProperty(k, v)
      }
    }).catch(() => {})
  }

  /* ================ 启动 ================ */
  useEffect(() => {
    let disposed = false
    let offQuickQuery
    const kit = window.PluginKit.create({
      title: '供应商切换',
      prefs: true,
      prefsKey: PREFS_KEY,
      defaults: { ...PREFS_DEFAULTS },
    })
    kitRef.current = kit
    const offKitSettings = kit.onSettings(() => {
      setSettings({ ...kit.settings })
    })
    void (async () => {
      try {
        await loadApps()
        if (disposed) return
        await kit.ready
        if (disposed) return
        setSettings({ ...kit.settings })
        const defaultApp = kit.settings.defaultApp
        if (state.installed.has(defaultApp)) state.currentApp = defaultApp
        initialized.current = true
        renderNavApps()
        navigate(state.page)
        const off = await registerQuick()
        if (disposed) off?.()
        else offQuickQuery = off
      } catch (e) { console.warn('[ccswitch] boot:', e) }
    })()

    setQuick(kit.mode === 'quick')
    const offMode = kit.onMode((mode) => setQuick(mode === 'quick'))
    const offEnter = onEnter(async (event) => {
      const code = event?.code || ''
      if (code === 'mcp') navigate('mcp')
      else if (code === 'sessions') navigate('sessions')
      else if (code === 'settings') setSettingsOpen(true)
      else if (code === 'main') navigate('providers')
      if (typeof event?.payload?.providerId === 'string') await handleQuickSwitch(event.payload.providerId)
    })

    applyTokens()
    const offTheme = onThemeChange(() => {
      applyTokens()
      if (state.page === 'usage' && state.usageData) void loadUsagePage()
    })
    const offHotkey = onHotkey(() => { navigate('providers') })

    async function loadApps() {
      try {
        const list = await agentApps()
        if (disposed) return
        const byId = new Map((list || []).map((a) => [a.app, a]))
        state.apps = APPS.map((meta) => {
          const hit = byId.get(meta.id)
          return { app: meta.id, id: meta.id, name: meta.name, mode: meta.mode, color: meta.color, configPaths: hit?.configPaths || [], installed: Boolean(hit?.installed), active: Boolean(hit?.active) }
        })
      } catch (e) {
        if (disposed) return
        state.apps = APPS.map((a) => ({ app: a.id, id: a.id, name: a.name, mode: a.mode, color: a.color, installed: false, active: false, configPaths: [] }))
        console.warn('[ccswitch] agentApps failed:', e)
      }
      state.installed = new Set(state.apps.filter((a) => a.installed).map((a) => a.app))
      state.active = new Set(state.apps.filter((a) => a.active).map((a) => a.app))
    }
    appDetection.current = async () => {
      await loadApps()
      renderNavApps()
      void renderProviders()
    }
    return () => {
      appDetection.current = null
      disposed = true
      initialized.current = false
      pageReads.current = {}
      offEnter?.()
      offMode?.()
      offTheme?.()
      offHotkey?.()
      offQuickQuery?.()
      offKitSettings?.()
      kit.destroy()
      if (kitRef.current === kit) kitRef.current = null
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Esc 先关模型下拉，再关抽屉
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || !drawer.open || modalPresets.open || modalConfirm) return
      e.preventDefault()
      if (modelDropdownOpen) { setModelDropdownOpen(false); return }
      closeDrawer()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [drawer.open, modelDropdownOpen, modalPresets.open, modalConfirm]) // eslint-disable-line react-hooks/exhaustive-deps

  /* ============ 渲染（DOM 结构 / 类名与原 index.html 一致） ============ */
  const filterProviders = async () => {
    const value = await promptDialog({ title: '筛选供应商', description: '按名称、端点、模型或标签筛选。留空可清除关键词。', defaultValue: searchKw, okText: '应用' })
    if (value !== null) changeProviderSearch(value)
  }
  const draftEndpointChanged = formCredentialScope.current !== null
    && endpointScope(pf.baseurl, pf.modelFetch) !== formCredentialScope.current
  const sessionDetail = sessionsView.mode === 'detail'
  const filterSessions = async () => {
    const value = await promptDialog({
      title: sessionDetail ? '在会话内查找' : '筛选会话',
      description: sessionDetail ? '输入关键词，展开命中的对话。' : '按标题、项目或会话 ID 筛选。留空可清除关键词。',
      defaultValue: sessionSearch, okText: '应用',
    })
    if (value !== null) changeSessionSearch(value)
  }
  const pageActions = {
    providers: [
      { key: 'detect', label: '重新检测', onSelect: () => void appDetection.current?.() },
      ...((quick || compact) ? [{ key: 'filter', label: '筛选供应商…', onSelect: filterProviders }] : []),
      ...((quick || compact) && (searchKw || tagFilters.get(state.currentApp)) ? [{ key: 'clear', label: '清除筛选', onSelect: clearProviderFilters }] : []),
      { key: 'presets', label: '打开预设库', onSelect: openPresetLib },
      { key: 'import', label: '导入供应商', onSelect: importProvidersModal },
      { key: 'export', label: '导出供应商', onSelect: exportProviders },
    ],
    mcp: [
      { key: 'refresh', label: '刷新该应用的 MCP', onSelect: () => void renderMcp() },
      { key: 'template', label: '从模板添加', onSelect: () => setModalMcpTpl(true) },
    ],
    sessions: [
      ...((quick || compact) ? [{ key: 'filter', label: sessionDetail ? '在会话内查找…' : '筛选会话…', onSelect: filterSessions }] : []),
      ...((quick || compact) && sessionSearch ? [{ key: 'clear', label: '清除关键词', onSelect: () => changeSessionSearch('') }] : []),
      ...(sessionDetail ? [{ key: 'export', label: '导出 Markdown', onSelect: exportSessionMd }] : []),
    ],
  }
  const actions = pageActions[page] ?? []
  const pageLabel = APP_PAGES.find(item => item.id === page)?.label ?? '供应商'
  const pagePrimary = {
    providers: { id: 'btn-new-provider', label: '新建供应商', text: '新建', onClick: () => openProviderModal(null) },
    mcp: { id: 'btn-mcp-new', label: '新建 MCP', text: '新建', onClick: () => openMcpModal(null) },
  }[page]

  const renderProviderGrid = () => {
    if (!providerCards) return <div className="pk-loading-state" role="status">正在读取供应商…</div>
    if (providerCards.kind === 'error') return (
      <EmptyState title="无法读取供应商" hint={providerCards.hint} role="alert">
        <button className="pk-btn" type="button" onClick={() => void renderProviders()}>重试</button>
      </EmptyState>
    )
    if (providerCards.kind === 'guide') {
      if (providerCards.app) return <ApplicationGuide app={APP_MAP[providerCards.app]} apps={navApps} onApp={onNavApp} onRefresh={() => void appDetection.current?.()} />
      return (
        <EmptyState title={providerCards.text} hint={providerCards.hint}>
          <div className="empty-actions">
            <button className="pk-btn pk-btn-primary" onClick={openPresetLib}>打开预设库</button>
            <button className="pk-btn" onClick={() => openProviderModal(null)}>新建供应商</button>
          </div>
        </EmptyState>
      )
    }
    if (providerCards.kind === 'empty') return (
      <EmptyState title={providerCards.text}>
        <button className="pk-btn" type="button" onClick={clearProviderFilters}>清除筛选</button>
      </EmptyState>
    )
    return (
      <div className="grid">
        {providerCards.cards.map(({ p, isCurrent }) => (
          <div
            key={p.id}
            className={'card provider-card' + (selectedProvider === p.id ? ' is-selected' : '') + (isCurrent ? ' current' : '') + (p.live ? ' is-live' : '')}
            title={p.live ? undefined : '选择供应商'}
            draggable={!p.live}
            data-id={p.id}
            tabIndex={0}
            role="group"
            aria-label={p.name + (isCurrent ? '（当前使用）' : '')}
            data-row-actions
            onClick={(e) => {
              if (p.live || switching || dragActiveRef.current) return
              if (e.target.closest('button, input, select, textarea, a')) return
              setSelectedProvider(p.id)
            }}
            onContextMenu={(e) => providerCardMenu(e, p, isCurrent)}
            onDragStart={p.live ? undefined : (e) => {
              dragActiveRef.current = true
              e.currentTarget.classList.add('dragging')
              e.dataTransfer.setData('text/plain', 'reorder:' + p.id)
            }}
            onDragEnd={p.live ? undefined : (e) => {
              e.currentTarget.classList.remove('dragging')
              setTimeout(() => { dragActiveRef.current = false }, 0)
            }}
            onDragOver={p.live ? undefined : (e) => { e.preventDefault(); e.currentTarget.classList.add('drop-before') }}
            onDragLeave={p.live ? undefined : (e) => e.currentTarget.classList.remove('drop-before')}
            onDrop={p.live ? undefined : async (e) => {
              e.preventDefault()
              e.currentTarget.classList.remove('drop-before')
              const data = e.dataTransfer.getData('text/plain')
              if (data.startsWith('reorder:')) {
                await reorder(data.slice(8), p.id)
                await renderProviders()
              }
            }}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget || e.isComposing || e.key !== 'Enter') return
              e.preventDefault()
              if (!p.live && !switching) setSelectedProvider(p.id)
            }}
          >
            <div className="card-row">
              {p.live
                ? <span className="drag-handle" title="来自应用配置文件" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('file', 14) }} />
                : <span className="drag-handle" title="拖拽排序" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('list', 14) }} />}
              <span className="name">{p.name}</span>
              {p.isDefault && <span className="tag">默认</span>}
              {p.universal && <span className="tag">通用</span>}
              {p.needsCredential && <span className="tag">待填写凭据</span>}
              {isCurrent && <span className="badge">当前使用</span>}
            </div>
            <div className="card-row">
              <span className="k">端点</span>
              <span className="v" title={p.baseUrl || '官方默认'}>{p.baseUrl ? host(p.baseUrl) : '官方默认'}</span>
            </div>
            <div className="card-row">
              <span className="k">模型</span>
              <span className="v" title={(p.model || '默认') + (p.modelDisplayName ? ' · ' + p.modelDisplayName : '')}>
                {p.model || (p.modelUnknown ? '未单独设置' : '默认')}
                {p.modelDisplayName && p.modelDisplayName !== p.model ? <span className="model-display-name">{' · ' + p.modelDisplayName}</span> : null}
              </span>
            </div>
            {metaCardText(p) && (
              <div className="card-row">
                <span className="k">参数</span>
                <span className="v" title={metaCardText(p)}>{metaCardText(p)}</span>
              </div>
            )}
            {p.reasoningEffort && (
              <div className="card-row">
                <span className="k">思考</span>
                <span className="v" title={p.reasoningEffort}>{p.reasoningEffort}</span>
              </div>
            )}
            {tagsOf(p).length > 0 && (
              <div className="card-row tag-row">
                {tagsOf(p).map((t) => <span className="tag" key={t}>{t}</span>)}
              </div>
            )}
            <div className="card-actions">
              <button
                className="pk-btn pk-btn-sm"
                type="button"
                onClick={(e) => { e.stopPropagation(); void testProviderLatency(p) }}
              >测试</button>
              <button
                className="pk-btn pk-btn-sm"
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  if (p.live) void editLiveProvider(p)
                  else openProviderModal(p)
                }}
              >编辑</button>
              {!p.live && (!isCurrent || p.universal) && <button type="button"
                className={'pk-btn pk-btn-sm' + (selectedProvider === p.id ? ' pk-btn-primary' : '')} disabled={switching}
                onClick={event => { event.stopPropagation(); setSelectedProvider(p.id); void switchProvider(p) }}>切换</button>}
            </div>
          </div>
        ))}
      </div>
    )
  }

  const renderMcpBody = () => {
    if (!mcpRows) return <div className="pk-loading-state" role="status">正在读取 MCP 服务器…</div>
    if (mcpRows.kind === 'guide') return <EmptyState title={mcpRows.text} hint={mcpRows.hint} />
    if (mcpRows.kind === 'error') {
      return (
        <EmptyState title={mcpRows.text} hint={mcpRows.hint} role="alert">
          <button className="pk-btn" type="button" onClick={() => void renderMcp()}>重试</button>
        </EmptyState>
      )
    }
    if (!mcpRows.entries?.length) return <EmptyState title="暂无 MCP 服务器" />
    return (
      <>
        {mcpRows.entries.map((entry) => (
          <div
            className="card mcp-card"
            data-row-actions
            key={entry.id}
            onContextMenu={(e) => mcpCardMenu(e, entry)}
          >
            <div className="card-row">
              <span className="name">{entry.id}</span>
              <span className="tag">{entry.spec?.type || 'stdio'}</span>
              {entry.hasSecret && <span className="tag" title="密钥字段已隐藏，编辑留空会保留原值">含密钥</span>}
              <div className="spacer"></div>
              <span className="pk-row-actions">
                <button className="pk-iconbtn pk-iconbtn--sm" aria-label="编辑" title="编辑"
                  onClick={() => openMcpModal(entry)}
                  dangerouslySetInnerHTML={{ __html: pkIcon('edit') }} />
                <button className="pk-iconbtn pk-iconbtn--sm" data-tone="danger" aria-label="删除" title="删除"
                  onClick={() => deleteMcpEntry(entry)}
                  dangerouslySetInnerHTML={{ __html: pkIcon('trash') }} />
              </span>
            </div>
            <div className="card-row">
              <span className="k">{entry.spec?.type === 'http' || entry.spec?.type === 'sse' ? '地址' : '命令'}</span>
              <span className="v mono">{(entry.spec?.type === 'http' || entry.spec?.type === 'sse' ? entry.spec?.url : entry.spec?.command) || '—'}</span>
            </div>
            {entry.spec?.type === 'stdio' && Array.isArray(entry.spec?.args) && entry.spec.args.length > 0 && (
              <div className="card-row">
                <span className="k">参数</span>
                <span className="v mono" title={entry.spec.args.join(' ')}>{entry.spec.args.join(' ')}</span>
              </div>
            )}
          </div>
        ))}
      </>
    )
  }

  const renderTurn = (turn) => {
    const search = sessionSearch.trim().toLowerCase()
    const hit = search ? (turn.text || '').toLowerCase().includes(search) : false
    return <TurnView key={turn.__i} turn={turn} hit={hit} sessionSearch={search} />
  }

  const renderSessionsBody = () => {
    if (sessionsView.error) return <EmptyState title="无法读取会话" hint={sessionsView.error} role="alert" />
    if (sessionsView.loading) return <div className="pk-loading-state" role="status">正在读取会话…</div>
    if (sessionDetail) {
      const { detail } = sessionsView
      if (!detail.turns.length) return <EmptyState title="暂无对话" hint="未从会话文件中读到对话内容。" />
      return (
        <div className="session-detail">
          {detail.turns.map((turn, i) => renderTurn({ ...turn, __i: i }))}
        </div>
      )
    }
    if (!sessionsView.list?.length) return sessionsView.total && sessionSearch.trim() ? (
      <EmptyState title="没有匹配的会话">
        <button className="pk-btn" type="button" onClick={() => changeSessionSearch('')}>清除筛选</button>
      </EmptyState>
    ) : <EmptyState title="暂无会话" hint="当前应用没有可读取的会话记录。" />
    const list = sessionsView.list
    const selectedCount = list.filter((s) => sessionSelection.has(s.file)).length
    const allSelected = list.length > 0 && selectedCount === list.length
    return (
      <>
        <div className="session-toolbar">
          <label className="session-select-all">
            <input
              type="checkbox"
              checked={allSelected}
              ref={(el) => { if (el) el.indeterminate = selectedCount > 0 && !allSelected }}
              disabled={deletingSessions}
              onChange={(e) => toggleAllSessions(list, e.target.checked)}
            />
            <span>选中当前 {list.length} 项</span>
          </label>
          {selectedCount > 0 && <span className="session-selected-count">已选 {selectedCount} 项</span>}
          <div className="spacer"></div>
          <button
            className="pk-btn pk-btn-sm pk-btn-danger"
            type="button"
            disabled={!selectedCount || deletingSessions}
            onClick={() => void deleteSelectedSessions()}
          >{deletingSessions ? <><span className="enest-runner" aria-hidden="true" />删除中…</> : '删除所选'}</button>
        </div>
        <div className="session-list">
          {list.map((s) => {
            const checked = sessionSelection.has(s.file)
            return (
              <div
                className={'session-item' + (checked ? ' selected' : '')}
                data-row-actions
                key={s.sessionId + s.file}
                tabIndex={0}
                role="group"
                aria-label={s.title || s.sessionId}
                onClick={() => void openSessionDetail(s)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget || e.isComposing || !['Enter', ' '].includes(e.key)) return
                  e.preventDefault(); void openSessionDetail(s)
                }}
                onContextMenu={(e) => sessionRowMenu(e, s)}
              >
                <div className="row1">
                  <input
                    type="checkbox"
                    className="session-check"
                    checked={checked} disabled={deletingSessions}
                    aria-label={'选择会话：' + (s.title || s.sessionId)}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => toggleSessionSelection(s, e.target.checked)}
                  />
                  <span className="title">{s.title || s.sessionId}</span>
                  <span className="pk-row-actions">
                    <button
                      className="pk-iconbtn pk-iconbtn--sm"
                      aria-label="复制 resume"
                      title="复制 resume"
                      onClick={async (e) => {
                        e.stopPropagation()
                        await copyResume(s)
                      }}
                      dangerouslySetInnerHTML={{ __html: pkIcon('copy') }}
                    />
                  </span>
                </div>
                <div className="meta">
                  <span>{s.project ? s.project.split('/').pop() : ''}</span>
                  <span>{fmtDate(s.lastActiveAt)}</span>
                  <span>{s.messageCount + ' 条消息'}</span>
                  <span>{fmtBytes(s.bytes)}</span>
                </div>
              </div>
            )
          })}
        </div>
      </>
    )
  }

  async function copyResume(s) {
    try {
      await copyText(resumeCommand(state.currentApp, s.sessionId))
      showToast('已复制：' + resumeCommand(state.currentApp, s.sessionId), 'success')
    } catch (err) { showToast(AErrMsg(err), 'error') }
  }

  /** 会话行右键：打开 / 复制 resume */
  function sessionRowMenu(event, s) {
    event.preventDefault()
    window.PluginKit.openMenu(
      event,
      [
        ['open', '打开会话'],
        ['copy', '复制 resume 命令'],
      ],
      (key) => {
        if (key === 'open') void openSessionDetail(s)
        if (key === 'copy') void copyResume(s)
      },
      { align: 'end' },
    )
  }

  const renderUsageBody = () => {
    if (usageView.error) return <EmptyState title="无法读取用量" hint={usageView.error} role="alert" />
    if (usageView.loading) return (
      <div className="pk-loading-state" role="status" data-determinate={usageView.percent != null}
        style={usageView.percent == null ? undefined : { '--enest-progress': usageView.percent + '%' }}>
        {usageView.sub || '正在统计用量…'}
      </div>
    )
    if (!usageView.data?.records) return <EmptyState title="暂无用量记录" hint="当前应用没有可统计的请求记录。" />
    const data = usageView.data
    const maxM = Math.max(1, ...data.models.map((m) => m.tokens))
    return (
      <>
        {!compact && <div className="page-sub" id="usage-sub">{usageView.sub}</div>}
        <div className="usage-cards">
          {[['总 Token', fmtTokens(data.totals.input + data.totals.output + data.totals.cacheRead)], ['输入', fmtTokens(data.totals.input)], ['输出', fmtTokens(data.totals.output)], ['缓存读', fmtTokens(data.totals.cacheRead)], ['请求数', fmtTokens(data.totals.requests)]].map(([lbl, num]) => (
            <div className="usage-card" key={lbl}>
              <div className="num">{num}</div>
              <div className="lbl">{lbl}</div>
            </div>
          ))}
        </div>
        <div className="chart-box">
          <h3>按日趋势（近 30 天）</h3>
          <canvas id="chart-daily"></canvas>
        </div>
        <div className="chart-box">
          <h3>年度热力图</h3>
          <canvas id="chart-heat"></canvas>
        </div>
        <div className="chart-box">
          <h3>模型分布</h3>
          <div className="model-bars">
            {data.models.slice(0, 12).map((m) => (
              <div className="model-bar" key={m.model}>
                <span className="mono" title={m.model}>{m.model}</span>
                <progress className="bar" max={maxM} value={m.tokens} aria-label={m.model}></progress>
                <span className="n">{fmtTokens(m.tokens)}</span>
              </div>
            ))}
          </div>
        </div>
      </>
    )
  }

  return (
    <div className="app" id="app">
      <Navigation
        compact={compact} app={APP_MAP[state.currentApp]} apps={navApps} appsReady={appsReady}
        pages={APP_PAGES} page={page} pageLabel={pageLabel} actions={actions} primary={pagePrimary}
        onApp={onNavApp} onPage={navigate} onSettings={() => setSettingsOpen(true)}
      />
      <main className="main" aria-label={pageLabel}>
        {/* 供应商页 */}
        <section className="page" id="page-providers" hidden={page !== 'providers'}>
          <div className="toolbar" hidden={!providerCards || providerCards.kind === 'guide' || (quick && !tagOptions.length)}>
            <input id="provider-search" className="shell-only" type="search" placeholder="搜索名称 / 端点 / 模型" aria-label="搜索供应商" value={searchKw} onChange={(event) => changeProviderSearch(event.target.value)} />
            {tagOptions.length > 0 && <TagPicker options={tagOptions} tag={tagFilters.get(state.currentApp)}
              onChange={tag => {
                if (!tag) { clearProviderFilters(); return }
                tagFilters.set(state.currentApp, tag)
                void renderProviders()
              }} />}
          </div>
          <div className="content" id="providers-body">
            {quickProvider && <div className="cc-quick-preview">
              <div><strong>{quickProvider.name}</strong><span>{providerTargets(quickProvider).filter(item => !item.reason)
                .map(item => APP_MAP[item.app]?.name || item.app).join('、') || '没有可切换的应用'}</span></div>
              <button type="button" className="pk-btn" onClick={() => setQuickProvider(null)}>关闭</button>
              <button type="button" className="pk-btn pk-btn-primary" disabled={switching || !providerTargets(quickProvider).some(item => !item.reason)}
                onClick={() => void switchProvider(quickProvider)}>切换</button>
            </div>}
            {renderProviderGrid()}
          </div>
        </section>

        {/* MCP 页 */}
        <section className="page" id="page-mcp" hidden={page !== 'mcp'}>
          <div className="content" id="mcp-body">{renderMcpBody()}</div>
        </section>

        {/* 会话页 */}
        <section className="page" id="page-sessions" hidden={page !== 'sessions'}>
          <header className="page-head" hidden={!sessionDetail && (compact || !sessionsView.total)}>
            <button className="pk-iconbtn" id="btn-session-back"
              hidden={!sessionDetail}
              aria-label="返回" title="返回"
              onClick={() => void loadSessionsPage()}
              dangerouslySetInnerHTML={{ __html: pkIcon('back') }}
            />
            <div className="page-sub" id="sessions-sub">{sessionsView.sub}</div>
            <div className="spacer"></div>
            {!compact && (sessionDetail || sessionsView.total > 0) && <input id="session-search" className="shell-only" type="search" placeholder="搜索会话" aria-label="搜索会话"
              value={sessionSearch} onChange={(event) => changeSessionSearch(event.target.value)} />}
          </header>
          <div className="content" id="sessions-body">{renderSessionsBody()}</div>
        </section>

        {/* 用量页 */}
        <section className="page" id="page-usage" hidden={page !== 'usage'}>
          <div className="content usage" id="usage-body">{renderUsageBody()}</div>
        </section>
      </main>

      {/* 三区之三：详情编辑抽屉 */}
      <aside className="drawer" id="drawer-provider" hidden={!drawer.open} aria-hidden={!drawer.open} ref={drawerRef}>
        <div className="drawer-scrim" data-drawer-close onClick={closeDrawer}></div>
        <div className="drawer-panel" role="dialog" aria-modal="true" aria-labelledby="provider-modal-title">
          <header className="drawer-head">
            <div className="drawer-title" id="provider-modal-title">{drawer.title}</div>
            {drawer.open && <MoreMenu label="从模板开始" ariaLabel="从模板开始" disabled={savingProvider} buttonClassName="pk-btn-sm" items={presetItems()} />}
            <button type="button" className="icon-btn" data-drawer-close aria-label="关闭" title="关闭（Esc）" onClick={closeDrawer}><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('close', 16) }} /></button>
            <div className="drawer-sub">保存到插件后，切换供应商时才写入应用配置</div>
          </header>
          <div className="drawer-body">
            <label className="field"><span>名称</span><input id="pf-name" type="text" placeholder="如 DeepSeek" value={pf.name} onInput={(e) => setPf((f) => ({ ...f, name: e.target.value }))} /></label>
            <div className="field"><span>目标应用</span><div className="chips" id="pf-apps">
              {APPS.map((meta) => (
                <button
                  key={meta.id}
                  className={'chip' + (pf.appsSel.has(meta.id) ? ' on' : '')}
                  type="button"
                  data-app={meta.id}
                  onClick={() => setPf((f) => {
                    const next = new Set(f.appsSel)
                    next.has(meta.id) ? next.delete(meta.id) : next.add(meta.id)
                    return { ...f, appsSel: next }
                  })}
                >{meta.name}</button>
              ))}
            </div></div>
            <label className="field"><span>分组标签（逗号分隔）</span><input id="pf-tags" type="text" placeholder="如 官方, 常用" value={pf.tags} onInput={(e) => setPf((f) => ({ ...f, tags: e.target.value }))} /></label>
            <label className="field"><span>Base URL</span><input id="pf-baseurl" type="text" className="mono" placeholder="https://api.example.com" value={pf.baseurl} disabled={savingProvider} onInput={event => changeDraftEndpoint({ baseurl: event.target.value })} /></label>
            <label className="field"><span>API Key</span>
              <div className="key-row">
                <input id="pf-apikey" type={pf.keyType} className="mono" placeholder="sk-…（存入保险库，不落配置导出）" value={pf.apikey} disabled={savingProvider} aria-describedby="pf-key-hint" onInput={(e) => setPf((f) => ({ ...f, apikey: e.target.value }))} />
                <button className="pk-btn pk-btn-sm" id="pf-key-view" type="button" onClick={() => setPf((f) => ({ ...f, keyType: f.keyType === 'password' ? 'text' : 'password' }))}>{pf.keyType === 'password' ? '显示' : '隐藏'}</button>
              </div>
              <div className="field-hint" id="pf-key-hint">{draftEndpointChanged ? NEW_ENDPOINT_CREDENTIAL : pf.keyHint}</div>
            </label>
            <details className="cc-fetch-details"><summary>模型拉取设置</summary>
              <ProviderFetchFields pf={pf} setPf={setPf} onModelsUrlChange={value => changeDraftEndpoint({ modelFetch: { modelsUrl: value } })} />
            </details>
            <div className="field model-field"><span>模型</span>
              <div className="key-row">
                <ProviderModelPicker value={pf.model} entries={pf.modelEntries} onSelect={applyFetchedModel}
                  open={modelDropdownOpen} onOpenChange={setModelDropdownOpen}
                  onChange={model => setPf(f => ({ ...f, model }))} />
                <button className="pk-btn pk-btn-sm" id="btn-model-fetch" type="button" disabled={pf.modelFetching || savingProvider} onClick={fetchProviderModels}>
                  {pf.modelFetching ? <><span className="enest-runner" aria-hidden="true" />拉取中…</> : '拉取模型'}
                </button>
              </div>
              {pf.modelFetchMsg && <div className="field-hint" id="pf-model-fetch-msg" aria-live="polite">{pf.modelFetchMsg}</div>}
            </div>
            <ProviderFormExtras pf={pf} setPf={setPf} />
            <div className="field-actions">
              <button className="pk-btn pk-btn-sm" id="btn-provider-test" type="button" onClick={testFromDrawer}>测试</button>
              <span className="field-hint" id="pf-test-result" aria-live="polite">{pf.testResult === '测试中…' && <span className="enest-runner" aria-hidden="true" />}{pf.testResult}</span>
            </div>
          </div>
          <footer className="drawer-foot">
            <div className="field-hint" id="pf-form-hint">{pf.formHint}</div>
            <div className="spacer"></div>
            <button className="pk-btn" data-drawer-close onClick={closeDrawer} disabled={savingProvider}>取消</button>
            {draftEndpointChanged && <button type="button" className="pk-btn" disabled={savingProvider} onClick={() => void saveProviderModal(true)}>新建独立供应商</button>}
            <button className="pk-btn pk-btn-primary" id="btn-provider-save" disabled={savingProvider} onClick={() => void saveProviderModal()}>{savingProvider ? '保存中…' : '保存'}</button>
          </footer>
        </div>
      </aside>

      {/* 弹层：预设库 */}
      <div className="modal" id="modal-presets" hidden={!modalPresets.open} onClick={(e) => { if (e.target === e.currentTarget) setModalPresets((m) => ({ ...m, open: false })) }}>
        <div className="modal-card wide">
          <div className="modal-head">
            <div className="modal-title">预设库</div>
            <TagPicker options={presetGroups} tag={state.presetTag} onChange={tag => {
              state.presetTag = tag
              renderPresetGrid(presetSearch)
            }} />
            <input id="preset-search" type="search" placeholder="搜索预设" aria-label="搜索预设"
              value={presetSearch}
              onInput={(e) => { setPresetSearch(e.target.value); renderPresetGrid(e.target.value) }}
            />
            <button className="icon-btn modal-close" data-close="modal-presets" onClick={() => setModalPresets((m) => ({ ...m, open: false }))}><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('close', 16) }} /></button>
          </div>
          <div className="modal-body">
            <div className="preset-grid" id="preset-grid">
              {modalPresets.grid.length === 0 ? <div className="pk-empty-state is-compact"><span>没有匹配的预设</span></div> : modalPresets.grid.map(({ preset }) => (
                <div className="preset-card" key={preset.id}>
                  <div className="card-row">
                    <span className="name">{preset.name}</span>
                    <span className="tag">{preset.tag}</span>
                  </div>
                  <div className="url mono">{preset.baseUrl ? host(preset.baseUrl) : '官方默认端点'}</div>
                  <div className="url mono">{preset.model || ''}</div>
                  <div className="card-actions">
                    {drawer.open ? <button className="pk-btn pk-btn-sm pk-btn-primary" onClick={() => void applyPresetToDraft(preset)}>套用模板</button> : <>
                    <button className="pk-btn pk-btn-sm pk-btn-primary" onClick={() => void onPresetInstantiate(preset)}>添加预设</button>
                    <button className="pk-btn pk-btn-sm" onClick={() => { setModalPresets((m) => ({ ...m, open: false })); openProviderModal(null, instantiate(preset)) }}>编辑后添加</button></>}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="modal-foot">
            <div className="spacer"></div>
            <button className="pk-btn" data-close="modal-presets" onClick={() => setModalPresets((m) => ({ ...m, open: false }))}>关闭</button>
          </div>
        </div>
      </div>

      {/* 弹层：MCP 编辑 */}
      <div className="modal" id="modal-mcp" hidden={!modalMcp.open} onClick={(e) => { if (e.target === e.currentTarget) setModalMcp((m) => ({ ...m, open: false })) }}>
        <div className="modal-card">
          <div className="modal-head">
            <div className="modal-title" id="mcp-modal-title">{modalMcp.title}</div>
            <button className="icon-btn modal-close" data-close="modal-mcp" onClick={() => setModalMcp((m) => ({ ...m, open: false }))}><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('close', 16) }} /></button>
          </div>
          <div className="modal-body">
            <div className="field-hint" id="mcp-target-hint">
              写入 {(APP_MAP[state.currentApp]?.name || state.currentApp)} 自己的 MCP 配置；其他条目和其他应用不受影响。
              {modalMcp.hasSecret ? ' 含密钥字段已隐藏，留空保存会保留原值。' : ''}
            </div>
            <label className="field"><span>名称 / ID</span><input id="mf-name" type="text" placeholder="如 github" value={modalMcp.id || ''} onInput={(e) => setModalMcp((m) => ({ ...m, id: e.target.value }))} /></label>
            <div className="form-tabs" id="mcp-form-tabs">
              <button className={modalMcp.tab === 'form' ? 'active' : ''} data-tab="form" onClick={() => setModalMcp((m) => ({ ...m, tab: 'form' }))}>表单</button>
              <button className={modalMcp.tab === 'json' ? 'active' : ''} data-tab="json" onClick={() => setModalMcp((m) => ({ ...m, tab: 'json' }))}>JSON</button>
            </div>
            <div className="form-pane" id="mcp-form-pane" hidden={modalMcp.tab !== 'form'}>
              <div className="seg" id="mf-type">
                {['stdio', 'http'].map((v) => (
                  <button key={v} className={modalMcp.type === v ? 'active' : ''} data-v={v}
                    onClick={() => setModalMcp((m) => ({ ...m, type: v }))}>{v}</button>
                ))}
              </div>
              <label className="field stdio-only" hidden={modalMcp.type !== 'stdio'}><span>command</span><input id="mf-command" type="text" className="mono" placeholder="npx / uvx / node" value={modalMcp.command || ''} onInput={(e) => setModalMcp((m) => ({ ...m, command: e.target.value }))} /></label>
              <label className="field stdio-only" hidden={modalMcp.type !== 'stdio'}><span>args</span><input id="mf-args" type="text" className="mono" placeholder="-y @example/mcp-server" value={modalMcp.args || ''} onInput={(e) => setModalMcp((m) => ({ ...m, args: e.target.value }))} /></label>
              <label className="field http-only" hidden={modalMcp.type !== 'http'}><span>url</span><input id="mf-url" type="text" className="mono" placeholder="https://mcp.example.com/mcp" value={modalMcp.url || ''} onInput={(e) => setModalMcp((m) => ({ ...m, url: e.target.value }))} /></label>
              <label className="field http-only" hidden={modalMcp.type !== 'http'}><span>headers（JSON）</span><input id="mf-headers" type="text" className="mono" placeholder='{"Authorization":"Bearer …"}' value={modalMcp.headers || ''} onInput={(e) => setModalMcp((m) => ({ ...m, headers: e.target.value }))} /></label>
              <label className="field stdio-only" hidden={modalMcp.type !== 'stdio'}><span>env（JSON）</span><input id="mf-env" type="text" className="mono" placeholder='{"TOKEN":"…"}' value={modalMcp.env || ''} onInput={(e) => setModalMcp((m) => ({ ...m, env: e.target.value }))} /></label>
            </div>
            <div className="form-pane" id="mcp-json-pane" hidden={modalMcp.tab !== 'json'}>
              <textarea id="mf-json" className="mono" rows="10" spellCheck="false" placeholder='{"command":"npx","args":["-y","…"]}' value={modalMcp.json || ''} onInput={(e) => setModalMcp((m) => ({ ...m, json: e.target.value }))}></textarea>
            </div>
          </div>
          <div className="modal-foot">
            <div className="spacer"></div>
            <button className="pk-btn" data-close="modal-mcp" onClick={() => setModalMcp((m) => ({ ...m, open: false }))}>取消</button>
            <button className="pk-btn pk-btn-primary" id="btn-mcp-save" onClick={saveMcpModal}>保存到当前应用</button>
          </div>
        </div>
      </div>

      {/* 弹层：切换 diff 确认 */}
      {modalDiff && <SwitchDialog key={modalDiff.result ? 'result' : 'review'} {...modalDiff} onDecision={modalDiff.resolve || (() => setModalDiff(null))} />}

      {/* 弹层：MCP 模板 */}
      <div className="modal" id="modal-mcp-templates" hidden={!modalMcpTpl} onClick={(e) => { if (e.target === e.currentTarget) setModalMcpTpl(false) }}>
        <div className="modal-card">
          <div className="modal-head">
            <div className="modal-title">MCP 模板</div>
            <button className="icon-btn modal-close" data-close="modal-mcp-templates" onClick={() => setModalMcpTpl(false)}><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('close', 16) }} /></button>
          </div>
          <div className="modal-body">
            <div className="tpl-grid" id="tpl-grid">
              {MCP_TEMPLATES.map((tpl) => (
                <div className="preset-card" key={tpl.id}>
                  <div className="card-row"><span className="name">{tpl.name}</span><span className="tag">{tpl.spec.type}</span></div>
                  <div className="url mono">{tpl.spec.command ? tpl.spec.command + ' ' + (tpl.spec.args || []).join(' ') : tpl.spec.url}</div>
                  {tpl.envHint && <div className="field-hint">需要环境变量：{tpl.envHint}</div>}
                  <button className="pk-btn pk-btn-sm pk-btn-primary" onClick={() => { setModalMcpTpl(false); openMcpModal(null, tpl) }}>添加</button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 通用确认弹层 */}
      <div className="modal" id="modal-confirm" hidden={!modalConfirm} onClick={(e) => { if (e.target === e.currentTarget) settleConfirm(false) }}>
        <div className="modal-card sm">
          <div className="modal-head">
            <div className="modal-title" id="confirm-title">{modalConfirm?.title || '确认'}</div>
            <button className="icon-btn modal-close" data-close="modal-confirm" onClick={() => settleConfirm(false)}><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('close', 16) }} /></button>
          </div>
          <div className="modal-body">
            <div id="confirm-text">{modalConfirm?.text}</div>
            <div className="field-hint" id="confirm-hint">{modalConfirm?.hint}</div>
          </div>
          <div className="modal-foot">
            <div className="spacer"></div>
            <button className="pk-btn" data-close="modal-confirm" onClick={() => settleConfirm(false)}>取消</button>
            <button
              className={'pk-btn ' + (modalConfirm?.danger ? 'pk-btn-danger' : 'pk-btn-primary')}
              id="btn-confirm-ok"
              hidden={!modalConfirm?.okText}
              onClick={() => settleConfirm(true)}
            >{modalConfirm?.okText || '确认'}</button>
          </div>
        </div>
      </div>

      {modalPrompt && (
        <PromptDialog
          title={modalPrompt.title}
          description={modalPrompt.description}
          defaultValue={modalPrompt.defaultValue}
          okText={modalPrompt.okText}
          onCancel={() => settlePrompt(null)}
          onSubmit={settlePrompt}
        />
      )}

      {/* 动态导入弹层（导入供应商 / 从 JSON 恢复） */}
      {promptModal && (
        <div className="modal" onClick={(e) => { if (e.target === e.currentTarget) setPromptModal(null) }}>
          <div className="modal-card">
            <div className="modal-head"><div className="modal-title">{promptModal.title}</div></div>
            <div className="modal-body">
              <textarea className="mono" rows="12" placeholder={promptModal.placeholder}
                value={promptModal.value}
                onInput={(e) => setPromptModal((m) => ({ ...m, value: e.target.value }))}
              ></textarea>
              {promptModal.mergeCheck && (
                <label className="field-row field-row-inline field-row-spaced">
                  <input type="checkbox" checked={promptModal.merge} onChange={(e) => setPromptModal((m) => ({ ...m, merge: e.target.checked }))} />
                  <span>合并导入（保留现有数据，按名称/ID 去重）；不勾选则覆盖</span>
                </label>
              )}
            </div>
            <div className="modal-foot">
              <div className="spacer"></div>
              <button className="pk-btn" onClick={() => setPromptModal(null)}>取消</button>
              <button className="pk-btn pk-btn-primary" onClick={() => promptModal.onSubmit(promptModal.value, () => setPromptModal(null), promptModal.merge)}>{promptModal.okText}</button>
            </div>
          </div>
        </div>
      )}

      <SettingsDialog
        open={settingsOpen}
        apps={navApps}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChange={(key, value) => {
          setSettings((prev) => ({ ...prev, [key]: value }))
          kitRef.current?.setPref(key, value)
        }}
      />

      {/* toast 容器 */}
      <div className="toasts" id="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={'toast ' + (t.type || '')}>
            <span>{t.msg}</span>
            {t.type === 'undoable' && (
              <button className="pk-btn pk-btn-sm pk-btn-primary undo-btn" onClick={() => undoDelete(t)}>撤销</button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

/** 会话轮次视图（折叠 / 展开 / 命中高亮，等价原 renderTurn 的 DOM 类切换） */
function TurnView({ turn, hit, sessionSearch }) {
  const [collapsed, setCollapsed] = useState(!hit)
  const [expanded, setExpanded] = useState(hit)
  useEffect(() => {
    if (hit) { setCollapsed(false); setExpanded(true) }
  }, [hit, sessionSearch])
  const text = turn.text || ''
  return (
    <div className={'turn' + (collapsed ? ' collapsed' : '') + (hit ? ' hit' : '') + (expanded ? ' expanded' : '')} data-role={turn.role}>
      <div className="turn-head" onClick={() => setCollapsed((c) => !c)}>
        <span className="role">{turn.role === 'user' ? '用户' : turn.role === 'assistant' ? '助手' : '工具'}</span>
        <span className="turn-title">{(turn.title || '') + (turn.isError ? ' · 出错' : '')}</span>
        {turn.usage && <span className="token-chip mono">{`${fmtTokens(turn.usage.input + turn.usage.output)} tok`}</span>}
        <span className="token-chip">{turn.ts ? fmtDate(turn.ts) : ''}</span>
      </div>
      <div className="turn-body">
        <div className="text">{text}</div>
        {text.length > 600 && (
          <div
            className="expand-toggle"
            onClick={(e) => { e.stopPropagation(); setExpanded((x) => !x) }}
          >{expanded ? '收起' : '展开全部'}</div>
        )}
      </div>
    </div>
  )
}
