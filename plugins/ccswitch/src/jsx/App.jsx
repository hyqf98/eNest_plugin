/**
 * com.enest.ccswitch — React 版主控（原 src/js/main.js 命令式逻辑等价迁移）
 * 业务核心复用 src/js/*（api/providers/mcp/sessions/usage/presets，语义未改动）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { MoreMenu, PromptDialog, SettingsGear } from '../ui/index.jsx'
import { CompactNavigation } from './CompactNavigation.jsx'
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
  APPS, APP_MAP, tagsOf, loadProviders, sorted as sortedProviders,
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
import { ProviderFormExtras, ProviderFetchFields } from './ProviderFormExtras.jsx'

const PREFS_KEY = 'ccswitch.prefs.v1'
const PREFS_DEFAULTS = { defaultApp: 'claude-code', diffConfirm: true }
/* 每个应用下面拆分的功能页；预设入口并入新增抽屉 */
const APP_PAGES = [
  ['providers', 'library', '供应商'],
  ['mcp', 'tools', 'MCP'],
  ['sessions', 'terminal', '会话'],
  ['usage', 'grid', '用量'],
]
const COMPACT_PAGES = APP_PAGES.map(([id, , label]) => ({ id, label }))
const COMPACT_NAV_QUERY = '(max-width: 740px)'

function host(hostname) {
  try { return new URL(hostname).host } catch { return hostname || '—' }
}
/** 两个端点是否指向同一地址：忽略末尾斜杠，空值不算相同 */
function sameEndpoint(a, b) {
  return Boolean(a && b) && String(a).replace(/\/+$/, '') === String(b).replace(/\/+$/, '')
}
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

function EmptyState({ title, hint, role, children }) {
  return (
    <div className="pk-empty-state glass-empty-card" role={role}>
      <strong className="pk-empty-title">{title}</strong>
      {hint && <p className="pk-empty-hint">{hint}</p>}
      {children}
    </div>
  )
}

export function App() {
  const [, forceRender] = useState(0)
  const rerender = useCallback(() => forceRender((t) => t + 1), [])
  const kitRef = useRef(null)

  // 渲染状态（原命令式 DOM 写回的等价镜像）
  const [appsReady, setAppsReady] = useState(false)
  const [navApps, setNavApps] = useState(APPS.map((a) => ({ ...a, installed: false, active: false })))
  const [page, setPage] = useState('providers')
  const [quick, setQuick] = useState(() => document.documentElement.dataset.mode === 'quick')
  const [compact, setCompact] = useState(() => window.matchMedia(COMPACT_NAV_QUERY).matches)
  const [providersTitle, setProvidersTitle] = useState('供应商')
  const [providersSub, setProvidersSub] = useState('')
  const [tagChips, setTagChips] = useState([])
  const [providerCards, setProviderCards] = useState(null) // null = 加载中
  const [searchKw, setSearchKw] = useState('')
  const [mcpRows, setMcpRows] = useState(null)
  const [sessionsView, setSessionsView] = useState({ mode: 'list', list: [], sub: '', error: null, detail: null })
  const [sessionSearch, setSessionSearch] = useState('')
  const [sessionSelection, setSessionSelection] = useState(() => new Set())
  const [deletingSessions, setDeletingSessions] = useState(false)
  const [usageView, setUsageView] = useState({ loading: false, sub: 'token / 请求 / 按日趋势 / 热力图', data: null, error: null })
  const [settings, setSettings] = useState({ ...PREFS_DEFAULTS })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [toasts, setToasts] = useState([])
  const plainSecretsRef = useRef(new Map())
  // 抽屉/弹层
  const [drawer, setDrawer] = useState({ open: false, title: '新建供应商' })
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false)
  const modelComboRef = useRef(null)
  const [pf, setPf] = useState({ name: '', tags: '', baseurl: '', apikey: '', keyType: 'password', model: '', modelDisplayName: '', modelMeta: { ...EMPTY_MODEL_META, inputModalities: ['text'] }, modelFetch: normalizeModelFetch(null), customKv: [], contextText: '', outputText: '', reasoningEffort: '', modelOptions: [], modelEntries: [], modelFetching: false, modelFetchMsg: '', appsSel: new Set(['claude-code']), keyHint: '', testResult: '', formHint: '', presetChips: [] })
  const [modalPresets, setModalPresets] = useState({ open: false, grid: [], source: '' })
  const [presetSearch, setPresetSearch] = useState('')
  const [presetTagFilter, setPresetTagFilter] = useState([])
  const [modalMcp, setModalMcp] = useState({ open: false, title: '新建 MCP', tab: 'form', type: 'stdio' })
  const [modalDiff, setModalDiff] = useState(null)
  const [switching, setSwitching] = useState(false)
  const switchLock = useRef(false)
  const dragActiveRef = useRef(false)
  const [modalMcpTpl, setModalMcpTpl] = useState(false)
  const [modalConfirm, setModalConfirm] = useState(null) // { title, text, hint, okText, danger, resolve }
  const drawerRef = useRef(null)
  const navRef = useRef(null)
  const navCollapseRef = useRef(null)
  const navigationRef = useRef(null)
  const [navCollapsed, setNavCollapsed] = useState(false)

  const showToast = useCallback((msg, type) => {
    AToast(msg, type)
    const id = Math.random().toString(36).slice(2)
    setToasts((prev) => [...prev, { id, msg, type: type || '' }])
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
      if (state.page === 'providers') void refreshCurrentApp()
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

  const onNavApp = (meta) => {
    if (!state.installed.has(meta.id)) {
      showToast(meta.name + ' 未安装或未初始化，灰显不可操作', 'info')
      return
    }
    if (state.currentApp === meta.id) return
    state.currentApp = meta.id
    renderNavApps()
    // 每个应用都有自己的一套子页：切换应用时刷新当前子页的数据
    if (state.page === 'providers') void refreshCurrentApp()
    else if (state.page === 'mcp') void renderMcp()
    else if (state.page === 'sessions') { state.sessionsCache = null; state.sessionDetail = null; setSessionSelection(new Set()); void loadSessionsPage() }
    else if (state.page === 'usage') { state.usageData = null; void loadUsagePage() }
  }

  async function ensureSnapshot(app) {
    if (!state.snapshots.has(app)) {
      try {
        state.snapshots.set(app, await agentRead(app))
      } catch (e) {
        state.snapshots.set(app, { files: [], active: false, error: AErrMsg(e) })
      }
    }
    return state.snapshots.get(app)
  }

  /** 读应用配置文件里现有的供应商；配置被改写后由 invalidateConfig 清掉，下次重新读盘 */
  async function ensureLive(app) {
    if (!state.live.has(app)) {
      try {
        state.live.set(app, await agentLive(app))
      } catch (e) {
        state.live.set(app, { app, providers: [], model: null, error: AErrMsg(e) })
      }
    }
    return state.live.get(app)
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
  const refreshCurrentApp = useCallback(async () => {
    renderNavApps()
    const appName = APP_MAP[state.currentApp]?.name || state.currentApp
    setProvidersTitle(appName + ' · 供应商')
    const mode = APP_MAP[state.currentApp]?.mode
    setProvidersSub(mode === 'additive' ? '共存式：点击卡片添加 / 切换' : '切换式：点击卡片启用')
    await renderProviders()
  }, [renderNavApps]) // eslint-disable-line react-hooks/exhaustive-deps

  const renderProviders = useCallback(async () => {
    const app = state.currentApp
    if (!state.installed.has(app)) {
      setTagChips([])
      setProviderCards({ kind: 'guide', text: APP_MAP[app]?.name + ' 尚未安装或未初始化', hint: '首次运行该 CLI 后即可管理供应商。' })
      return
    }
    await Promise.all([loadProviders(), ensureSnapshot(app), ensureLive(app)])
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
      setTagChips([])
      setProviderCards({ kind: 'guide', text: '暂无供应商', hint: '从预设库添加，或新建自定义供应商。', actions: true })
      return
    }
    // 标签过滤 chips：自建供应商按自己的标签统计；现有配置卡片不带标签
    const counts = new Map()
    for (const p of all) {
      const tags = tagsOf(p)
      if (!tags.length) counts.set('未分组', (counts.get('未分组') || 0) + 1)
      for (const t of tags) counts.set(t, (counts.get(t) || 0) + 1)
    }
    const activeTag = tagFilters.get(app) || ''
    const chips = [{ label: '全部', on: !activeTag && !state._kw, tag: '' }]
    for (const [tag, n] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
      chips.push({ label: tag + ' ' + n, on: activeTag === tag, tag })
    }
    setTagChips(chips)
    const kw = (state._kw || '').trim().toLowerCase()
    const matchesKw = (p) => !kw || (p.name + ' ' + p.baseUrl + ' ' + p.model + ' ' + tagsOf(p).join(' ')).toLowerCase().includes(kw)
    const shownLive = liveCards.filter((p) => !activeTag && matchesKw(p))
    const filtered = all.filter((p) => (!activeTag || tagsOf(p).includes(activeTag)) && matchesKw(p))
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
    }, { title: '编辑供应商' })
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

  /* —— 切换流程：diff 预览 → 确认 → write —— */
  async function switchProvider(p) {
    if (switchLock.current || p?.live) return
    const trigger = document.activeElement
    switchLock.current = true
    setSwitching(true)
    const app = state.currentApp
    try {
      const targetApps = p.universal && Array.isArray(p.apps) && p.apps.length > 1 ? p.apps.filter((a) => state.installed.has(a)) : [app]
      const diffs = []
      for (const target of targetApps) {
        const snap = await ensureSnapshot(target)
        const diff = buildDiff(target, p, snap)
        if (!diff) { showToast(APP_MAP[target]?.name + ' 不支持供应商切换，已跳过', 'info'); continue }
        diffs.push({ app: target, provider: p, diff })
      }
      if (diffs.length === 0) return
      if (kitRef.current?.settings?.diffConfirm !== false) {
        const confirmed = await new Promise(resolve => setModalDiff({ diffs, trigger, resolve }))
        if (!confirmed) return
      }
      await applyDiffs(diffs)
    } catch (e) {
      showToast('切换失败：' + AErrMsg(e), 'error')
    } finally {
      setModalDiff(null)
      switchLock.current = false
      setSwitching(false)
    }
  }

  async function applyDiffs(diffs) {
    const failures = []
    const written = []
    for (const { app, provider } of diffs) {
      try {
        await applyProvider(app, provider)
        invalidateConfig(app)
        written.push(app)
      } catch (error) {
        failures.push(`${APP_MAP[app]?.name || app}：${AErrMsg(error)}`)
      }
    }
    const provider = diffs[0].provider
    if (failures.length) {
      const status = written.length ? `已切换 ${written.length} 个应用，其余切换失败` : '切换失败'
      showToast(`${status}：${failures.join('；')}`, 'error')
    } else {
      showToast(`已切换到 ${provider.name}`, 'success')
      ANotify('供应商切换', `已切换到 ${provider.name}`)
    }
    await renderProviders()
  }

  /* ================ 编辑抽屉 ================ */
  function openDrawer() {
    setModelDropdownOpen(false)
    setDrawer((d) => ({ ...d, open: true }))
    requestAnimationFrame(() => drawerRef.current?.classList.add('open'))
    setTimeout(() => document.getElementById('pf-name')?.focus(), 120)
  }
  function closeDrawer() {
    setModelDropdownOpen(false)
    const d = drawerRef.current
    if (!d || !drawer.open) return
    d.classList.remove('open')
    const done = () => setDrawer((prev) => ({ ...prev, open: false }))
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) done()
    else setTimeout(done, 200)
  }

  function fillProviderForm(p) {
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
      modelOptions: [],
      modelEntries: [],
      modelFetching: false,
      modelFetchMsg: '',
      appsSel: selected,
      keyHint: p.secretRef ? '已存密钥（保险库引用），留空则保持不变' : '密钥将存入保险库（vault），配置导出默认脱敏',
      testResult: '',
      formHint: '',
      presetChips: [],
    })
  }

  function openProviderModal(existing, presetInit, options = {}) {
    state.editProviderId = existing?.id || null
    const p = existing || presetInit || {}
    setDrawer({ open: false, title: options.title || (existing ? '编辑供应商' : '新建供应商') })
    fillProviderForm(p)
    // 抽屉顶部「从模板开始」chips
    const app = state.currentApp
    const relevant = PRESETS.filter((x) => x.apps.includes(app))
    const list = (relevant.length >= 4 ? relevant : PRESETS).slice(0, 8)
    const chips = list.map((preset) => ({
      name: preset.name,
      title: preset.baseUrl || '官方默认端点',
      apply: () => {
        const inst = instantiate(preset, { apps: [state.currentApp] })
        fillProviderForm(inst)
        setPf((f) => ({ ...f, formHint: '已套用模板「' + preset.name + '」，补入 API Key 即可保存' }))
      },
    }))
    setPf((f) => ({ ...f, presetChips: chips, formHint: presetInit && !existing ? '已从预设库带入「' + presetInit.name + '」' : f.formHint }))
    openDrawer()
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
    if (pf.modelFetching) return
    const key = pf.apikey.trim() || (state.editProviderId ? plainSecretsRef.current.get(state.editProviderId) || '' : '')
    setPf((f) => ({ ...f, modelFetching: true, modelFetchMsg: '正在拉取模型列表…' }))
    let res
    try {
      res = await fetchModels(url, key, pf.modelFetch)
    } catch (error) {
      res = { models: [], entries: [], url: '', error: AErrMsg(error) }
    }
    if (res.error) {
      setPf((f) => ({ ...f, modelFetching: false, modelOptions: [], modelEntries: [], modelFetchMsg: '拉取失败：' + res.error }))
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
        modelOptions: entries.map((entry) => entry.id),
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

  async function saveProviderModal() {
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
    const old = state.editProviderId ? (await loadProviders()).find((x) => x.id === state.editProviderId) : null
    const item = {
      id: state.editProviderId || '',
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
    if (old?.extraEnv) item.extraEnv = old.extraEnv
    if (old?.tomlExtra) item.tomlExtra = old.tomlExtra
    if (old?.quotaEndpoint) item.quotaEndpoint = old.quotaEndpoint
    const keyInput = pf.apikey.trim()
    if (keyInput) {
      try {
        const res = await vaultSet('ccswitch.' + (item.name || Date.now()), keyInput)
        item.secretRef = res?.secretRef || ''
        item.plainSecret = keyInput
      } catch (e) {
        showToast('密钥保存失败：' + AErrMsg(e), 'error')
      }
    }
    if (old) {
      if (!item.secretRef) item.secretRef = old.secretRef
      item.isDefault = old.isDefault
      item.plainSecret = item.plainSecret || old.plainSecret
    }
    const plain = item.plainSecret
    delete item.plainSecret
    await upsertProvider(item)
    item.plainSecret = plain
    if (plain) plainSecretsRef.current.set(item.id, plain)
    closeDrawer()
    showToast('已保存 ' + item.name, 'success')
    await renderProviders()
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
      setPf((f) => ({ ...f, testResult: '不可达：' + r.error }))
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
    setPresetTagFilter([...new Set(PRESETS.map((p) => p.tag))])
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
    const app = state.currentApp
    const appName = APP_MAP[app]?.name || app
    if (!state.installed.has(app)) {
      setMcpRows({ kind: 'guide', text: `${appName} 尚未安装或未初始化`, hint: '首次运行该应用后即可读取其 MCP 配置。' })
      return
    }
    setMcpRows(null)
    try {
      const entries = await readAppMcp(app)
      if (state.currentApp !== app || state.page !== 'mcp') return
      if (entries.length === 0) {
        setMcpRows({ kind: 'guide', text: '暂无 MCP 服务器', hint: `从模板添加，或新建服务器；将写入 ${appName} 自己的配置文件。` })
        return
      }
      setMcpRows({ kind: 'list', app, entries })
    } catch (e) {
      if (state.currentApp !== app) return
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
  const loadSessionsPage = useCallback(async () => {
    const app = state.currentApp
    setSessionSelection(new Set())
    setSessionsView({ mode: 'list', list: [], sub: '', error: null, loading: true })
    try {
      if (!state.sessionsCache || state.sessionListApp !== app) {
        state.sessionsCache = await listSessions(app)
        state.sessionListApp = app
      }
      renderSessionList()
    } catch (e) {
      setSessionsView({ mode: 'list', list: [], sub: '', error: '会话目录读取失败：' + AErrMsg(e) + '（该应用可能不支持会话浏览）' })
    }
  }, [])

  const renderSessionList = useCallback(() => {
    const kw = (state._sessionKw || '').trim().toLowerCase()
    const list = kw
      ? state.sessionsCache.filter((s) => (s.title + s.project + s.sessionId).toLowerCase().includes(kw))
      : state.sessionsCache
    setSessionsView({ mode: 'list', list: list.slice(0, 200), total: state.sessionsCache.length, sub: `${state.sessionsCache.length} 个会话` })
  }, [])

  const changeSessionSearch = (value) => {
    state._sessionKw = value
    setSessionSearch(value)
    setSessionSelection(new Set())
    if (!state.sessionDetail && state.sessionsCache) renderSessionList()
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

  async function deleteSelectedSessions(files = [...sessionSelection]) {
    if (!files.length || deletingSessions) return
    const ok = await confirmDialog({
      title: '删除会话',
      text: `确定删除选中的 ${files.length} 个会话？`,
      hint: '只删除当前应用白名单会话目录中的选中文件，删除后不可恢复。',
      okText: '删除',
      danger: true,
    })
    if (!ok) return
    setDeletingSessions(true)
    try {
      const res = await removeSessions(state.currentApp, files)
      state.sessionsCache = null
      state.sessionDetail = null
      setSessionSelection(new Set())
      showToast(`已删除 ${res?.deleted?.length ?? files.length} 个会话`, 'success')
      await loadSessionsPage()
    } catch (e) {
      showToast('删除失败：' + AErrMsg(e), 'error')
    } finally {
      setDeletingSessions(false)
    }
  }

  async function openSessionDetail(s) {
    setSessionsView((v) => ({ ...v, mode: 'detail', loading: true }))
    try {
      const detail = await readSession(state.currentApp, s.file)
      state.sessionDetail = { session: s, detail }
      setSessionsView({ mode: 'detail', session: s, detail, sub: `${s.sessionId.slice(0, 8)} · ${detail.turns.length} 轮${detail.truncated ? ' · 文件超 512KB 已截断' : ''}` })
    } catch (e) {
      setSessionsView({ mode: 'list', list: [], error: '读取失败：' + AErrMsg(e) })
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
    setUsageView({ loading: true, sub: 'token / 请求 / 按日趋势 / 热力图', data: null, error: null })
    try {
      const data = await aggregateUsage(app, {
        onProgress: (done, total) => setUsageView((v) => ({ ...v, sub: `解析中 ${done}/${total} …` })),
      })
      state.usageData = data
      setUsageView({ loading: false, sub: `${data.files} 个会话文件 · ${data.records} 条请求记录`, data })
    } catch (e) {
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
    providers: refreshCurrentApp,
    mcp: renderMcp,
    sessions: loadSessionsPage,
    usage: loadUsagePage,
  }

  const navigate = useCallback((next) => {
    state.page = next
    setPage(next)
    const loader = PAGE_LOADERS[next]
    if (loader) Promise.resolve(loader()).catch((e) => console.warn('[ccswitch] page load:', e))
  }, [loadSessionsPage, loadUsagePage, refreshCurrentApp, renderMcp]) // eslint-disable-line react-hooks/exhaustive-deps

  navigationRef.current = { navApps, page, onNavApp, navigate }
  useEffect(() => {
    const query = window.matchMedia(COMPACT_NAV_QUERY)
    const sync = () => setCompact(query.matches)
    query.addEventListener('change', sync)
    sync()
    return () => query.removeEventListener('change', sync)
  }, [])

  useEffect(() => {
    const anchor = navCollapseRef.current
    if (compact || !anchor) return
    const flyout = window.PluginKit.hoverFlyout(anchor, () => {
      const current = navigationRef.current
      return [
        ...current.navApps.map((app) => ({ key: 'app:' + app.id, label: app.name, disabled: !app.installed, checked: app.current })),
        'sep',
        ...APP_PAGES.map(([id, , label]) => ({ key: 'page:' + id, label, checked: current.page === id })),
      ]
    }, {
      enabled: () => (navRef.current?.getBoundingClientRect().width || Infinity) <= 60,
      handleClick: false,
      side: 'right', delay: 120, hideDelay: 300, ariaLabel: '收起导航快捷入口',
      onPick: (key) => {
        const current = navigationRef.current
        if (key.startsWith('page:')) current.navigate(key.slice(5))
        if (key.startsWith('app:')) {
          const app = current.navApps.find((item) => item.id === key.slice(4))
          if (app?.installed) current.onNavApp(app)
        }
      },
    })
    return () => flyout.destroy()
  }, [compact])

  /* ================ Quick provider ================ */
  async function registerQuick() {
    try {
      const r = await registerQuickProvider({ id: 'ccswitch-providers', explain: '供应商切换：cc <名称> 直达切换' })
      if (!r || r.ok !== true) return
      return onQuickQuery(async (event) => {
        try {
          const q = String(event.query || '').trim().toLowerCase()
          if (!q || q.length < 1) return
          const providers = sortedProviders()
          const hits = providers.filter((p) => p.name.toLowerCase().includes(q) || (p.baseUrl || '').toLowerCase().includes(q)).slice(0, 5)
          if (hits.length === 0) return
          await respondQuickQuery(event.reqId, hits.map((p) => ({
            id: p.id,
            title: 'cc 切换 → ' + p.name,
            subtitle: [p.baseUrl ? host(p.baseUrl) : '官方默认', p.model].filter(Boolean).join(' · '),
            explain: '切换到该供应商（默认应用）',
            code: 'quick-switch:' + p.id,
            payload: { providerId: p.id },
          })))
        } catch { /* quick 查询失败静默 */ }
      })
    } catch { /* contribute 能力缺失时静默 */ }
  }

  async function handleQuickSwitch(providerId) {
    const providers = await loadProviders()
    const p = providers.find((x) => x.id === providerId)
    if (!p || switchLock.current) return
    const defaultApp = kitRef.current?.settings?.defaultApp || state.currentApp
    state.currentApp = state.installed.has(defaultApp) ? defaultApp : state.currentApp
    await switchProvider(p)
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
        navigate('providers')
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
      if (!disposed) renderNavApps()
    }
    return () => {
      disposed = true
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
      if (e.key !== 'Escape' || e.isComposing || !drawer.open) return
      e.preventDefault()
      if (modelDropdownOpen) { setModelDropdownOpen(false); return }
      closeDrawer()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [drawer.open, modelDropdownOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  // 点击模型组合框外部时收起下拉
  useEffect(() => {
    if (!modelDropdownOpen) return
    const onDown = (e) => {
      if (!modelComboRef.current?.contains(e.target)) setModelDropdownOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [modelDropdownOpen])

  /* ============ 渲染（DOM 结构 / 类名与原 index.html 一致） ============ */
  const filterProviders = async () => {
    const value = await promptDialog({ title: '筛选供应商', description: '按名称、端点、模型或标签筛选。留空可清除关键词。', defaultValue: searchKw, okText: '应用' })
    if (value !== null) changeProviderSearch(value)
  }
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
  const compactPrimary = {
    providers: { label: '新建供应商', text: '新建', onClick: () => openProviderModal(null) },
    mcp: { label: '新建 MCP', text: '新建', onClick: () => openMcpModal(null) },
  }[page]

  const renderProviderGrid = () => {
    if (!providerCards) return <EmptyState title="正在读取供应商…" role="status" />
    if (providerCards.kind === 'guide') {
      return (
        <EmptyState title={providerCards.text} hint={providerCards.hint}>
          {providerCards.actions && (
            <div className="empty-actions">
              <button className="pk-btn pk-btn-primary" onClick={openPresetLib}>打开预设库</button>
              <button className="pk-btn pk-btn-ghost" onClick={() => openProviderModal(null)}>新建供应商</button>
            </div>
          )}
        </EmptyState>
      )
    }
    if (providerCards.kind === 'empty') return (
      <EmptyState title={providerCards.text}>
        <button className="pk-btn pk-btn-ghost" type="button" onClick={clearProviderFilters}>清除筛选</button>
      </EmptyState>
    )
    return (
      <div className="grid">
        {providerCards.cards.map(({ p, isCurrent }) => (
          <div
            key={p.id}
            className={'card provider-card' + (isCurrent ? ' current' : '') + (p.live ? ' is-live' : '')}
            draggable={!p.live}
            data-id={p.id}
            tabIndex={0}
            role="group"
            aria-label={p.name + (isCurrent ? '（当前使用）' : '')}
            data-row-actions
            onClick={(e) => {
              if (p.live || isCurrent || switching || dragActiveRef.current) return
              if (e.target.closest('button, input, select, textarea, a')) return
              void switchProvider(p)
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
              if (!p.live && !isCurrent && !switching) void switchProvider(p)
            }}
          >
            <div className="card-row">
              {p.live
                ? <span className="drag-handle" title="来自应用配置文件" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('file', 14) }} />
                : <span className="drag-handle" title="拖拽排序" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('list', 14) }} />}
              <span className="name">{p.name}</span>
              {p.isDefault && <span className="tag">默认</span>}
              {p.universal && <span className="tag">通用</span>}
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
            </div>
          </div>
        ))}
      </div>
    )
  }

  const renderMcpBody = () => {
    if (!mcpRows) return <EmptyState title="正在读取 MCP 服务器…" role="status" />
    if (mcpRows.kind === 'guide') return <EmptyState title={mcpRows.text} hint={mcpRows.hint} />
    if (mcpRows.kind === 'error') {
      return (
        <EmptyState title={mcpRows.text} hint={mcpRows.hint} role="alert">
          <button className="pk-btn pk-btn-ghost" type="button" onClick={() => void renderMcp()}>重试</button>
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
    if (sessionsView.loading) return <EmptyState title="正在读取会话…" role="status" />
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
        <button className="pk-btn pk-btn-ghost" type="button" onClick={() => changeSessionSearch('')}>清除筛选</button>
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
              onChange={(e) => toggleAllSessions(list, e.target.checked)}
            />
            <span>全选</span>
          </label>
          {selectedCount > 0 && <span className="session-selected-count">已选 {selectedCount} 项</span>}
          <div className="spacer"></div>
          <button
            className="pk-btn pk-btn-sm pk-btn-danger"
            type="button"
            disabled={!selectedCount || deletingSessions}
            onClick={() => void deleteSelectedSessions()}
          >{deletingSessions ? '删除中…' : '删除所选'}</button>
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
                    checked={checked}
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
    if (usageView.loading) return <EmptyState title="正在统计用量…" role="status" />
    if (!usageView.data?.records) return <EmptyState title="暂无用量记录" hint="当前应用没有可统计的请求记录。" />
    const data = usageView.data
    const maxM = Math.max(1, ...data.models.map((m) => m.tokens))
    return (
      <>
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

  const pickerEntries = pf.modelEntries.length
    ? pf.modelEntries
    : (pf.modelOptions || []).map((id) => ({ id }))

  return (
    <div className="app" id="app">
      {/* 三区之一：左导航 */}
      {!compact && <aside className={'nav' + (navCollapsed ? ' collapsed' : '')} id="nav" ref={navRef}>
        <div className="nav-head">
          <div className="nav-logo" dangerouslySetInnerHTML={{ __html: pkIcon('convert') }} />
          <div className="nav-title">供应商切换</div>
        </div>
        <div className="nav-scroll">
          <div className="nav-group" id="nav-apps" data-label="应用">
            {!appsReady ? <div className="pk-empty-state" role="status">加载中…</div> : navApps.map((meta) => (
              <div className="nav-app-block" key={meta.id}>
                <button
                  className={'nav-item app-item' + (meta.current ? ' active' : '') + (meta.installed ? '' : ' disabled')}
                  data-app={meta.id}
                  title={meta.name + (meta.installed ? '' : '（未安装/未初始化）')}
                  aria-label={meta.name + (meta.installed ? '' : '（未安装或未初始化）')}
                  aria-current={meta.current ? 'true' : undefined}
                  aria-expanded={meta.current ? true : undefined}
                  onClick={() => onNavApp(meta)}
                >
                  <span className={'dot' + (meta.active ? '' : ' off')} aria-hidden="true"></span>
                  <span className="nav-initial" aria-hidden="true">{meta.name.slice(0, 1)}</span>
                  <span className="t">{meta.name}</span>
                  {meta.current && <span className="nav-caret" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('chevronDown', 14) }} />}
                </button>
                {meta.current && meta.installed && (
                  <div className="nav-sub" role="group" aria-label={meta.name + ' 功能'}>
                    {APP_PAGES.map(([pg, glyph, label]) => (
                      <button
                        key={pg}
                        className={'nav-item app-sub-item' + (page === pg ? ' active' : '')}
                        data-page={pg}
                        aria-label={meta.name + ' ' + label}
                        title={label}
                        aria-current={page === pg ? 'page' : undefined}
                        onClick={() => navigate(pg)}
                      >
                        <span className="glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(glyph, 16) }} /><span className="t">{label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
        <div className="nav-foot">
          <SettingsGear className="pk-set-inline" onClick={() => setSettingsOpen(true)} />
          <button className="pk-iconbtn" id="nav-collapse" ref={navCollapseRef}
            title={navCollapsed ? '展开导航（悬停查看快捷入口）' : '收起导航'}
            aria-label={navCollapsed ? '展开导航' : '收起导航'} aria-controls="nav" aria-expanded={!navCollapsed}
            onClick={() => setNavCollapsed((value) => !value)}
            dangerouslySetInnerHTML={{ __html: pkIcon(navCollapsed ? 'chevronRight' : 'chevronLeft') }}
          />
        </div>
      </aside>}

      {/* 三区之二：内容区 */}
      <main className="main">
        {compact && <CompactNavigation appName={APP_MAP[state.currentApp]?.name ?? state.currentApp} page={page} pages={COMPACT_PAGES}
          apps={navApps} appsReady={appsReady} actions={pageActions[page] ?? []} primary={compactPrimary} onApp={onNavApp}
          onPage={navigate} onSettings={() => setSettingsOpen(true)} />}
        {/* 供应商页 */}
        <section className="page" id="page-providers" hidden={page !== 'providers'}>
          <header className="page-head" hidden={compact}>
            <div className="page-titles">
              <div className="page-title" id="providers-title">{providersTitle}</div>
              <div className="page-sub" id="providers-sub">{providersSub}</div>
            </div>
            <div className="spacer"></div>
            <MoreMenu
              ariaLabel="供应商页更多操作"
              items={pageActions.providers}
            />
            <button className="pk-btn pk-btn-primary" id="btn-new-provider" onClick={() => openProviderModal(null)}><span className="btn-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('plus', 14) }} />新建</button>
          </header>
          <div className="toolbar" hidden={quick && !tagChips.length}>
            <input id="provider-search" className="shell-only" type="search" placeholder="搜索名称 / 端点 / 模型" aria-label="搜索供应商" value={searchKw} onChange={(event) => changeProviderSearch(event.target.value)} />
            <div className="chips" id="provider-tags" aria-label="按标签过滤">
              {tagChips.map((c) => (
                <button key={c.label} className={'chip' + (c.on ? ' active' : '')} type="button"
                  onClick={() => {
                    if (!c.tag) { clearProviderFilters(); return }
                    tagFilters.set(state.currentApp, c.on ? '' : c.tag)
                    void renderProviders()
                  }}>{c.label}</button>
              ))}
            </div>
          </div>
          <div className="content" id="providers-body">{renderProviderGrid()}</div>
        </section>

        {/* MCP 页 */}
        <section className="page" id="page-mcp" hidden={page !== 'mcp'}>
          <header className="page-head" hidden={compact}>
            <div className="page-titles">
              <div className="page-title" id="mcp-title">{(APP_MAP[state.currentApp]?.name || state.currentApp) + ' · MCP'}</div>
              <div className="page-sub" id="mcp-sub">读取并写入该应用自己的 MCP 配置</div>
            </div>
            <div className="spacer"></div>
            <MoreMenu
              ariaLabel="MCP 页更多操作"
              items={pageActions.mcp}
            />
            <button className="pk-btn pk-btn-primary" id="btn-mcp-new" onClick={() => openMcpModal(null)}><span className="btn-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('plus', 14) }} />新建</button>
          </header>
          <div className="content" id="mcp-body">{renderMcpBody()}</div>
        </section>

        {/* 会话页 */}
        <section className="page" id="page-sessions" hidden={page !== 'sessions'}>
          <header className="page-head" hidden={compact && !sessionDetail}>
            <button className="pk-iconbtn" id="btn-session-back"
              hidden={sessionsView.mode !== 'detail'}
              aria-label="返回" title="返回"
              onClick={() => { state.sessionDetail = null; setSessionsView((v) => ({ ...v, mode: 'list' })); renderSessionList() }}
              dangerouslySetInnerHTML={{ __html: pkIcon('back') }}
            />
            <div className="page-titles">
              <div className="page-title" id="sessions-title">{(APP_MAP[state.currentApp]?.name || state.currentApp) + ' · 会话'}</div>
              <div className="page-sub" id="sessions-sub">{sessionsView.sub}</div>
            </div>
            <div className="spacer"></div>
            {!compact && <input id="session-search" className="shell-only" type="search" placeholder="搜索会话" aria-label="搜索会话"
              value={sessionSearch} onChange={(event) => changeSessionSearch(event.target.value)} />}
            {!compact && (quick || sessionDetail) && (
              <MoreMenu
                ariaLabel="会话页更多操作"
                items={pageActions.sessions}
              />
            )}
          </header>
          <div className="content" id="sessions-body">{renderSessionsBody()}</div>
        </section>

        {/* 用量页 */}
        <section className="page" id="page-usage" hidden={page !== 'usage'}>
          <header className="page-head" hidden={compact}>
            <div className="page-titles">
              <div className="page-title" id="usage-title">{(APP_MAP[state.currentApp]?.name || state.currentApp) + ' · 用量'}</div>
              <div className="page-sub" id="usage-sub">{usageView.sub}</div>
            </div>
            <div className="spacer"></div>
            <div className="chips" id="usage-range"></div>
          </header>
          <div className="content usage" id="usage-body">{renderUsageBody()}</div>
        </section>
      </main>

      {/* 三区之三：详情编辑抽屉 */}
      <aside className={'drawer' + (drawer.open ? '' : '')} id="drawer-provider" hidden={!drawer.open} aria-hidden={!drawer.open} ref={drawerRef}>
        <div className="drawer-scrim" data-drawer-close onClick={closeDrawer}></div>
        <div className="drawer-panel" role="dialog" aria-modal="true" aria-labelledby="provider-modal-title">
          <header className="drawer-head">
            <div>
              <div className="drawer-title" id="provider-modal-title">{drawer.title}</div>
              <div className="drawer-sub">保存后写入插件存储，切换时才落到应用配置</div>
            </div>
            <button className="icon-btn" data-drawer-close title="关闭（Esc）" onClick={closeDrawer}><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('close', 16) }} /></button>
          </header>
          <div className="drawer-body">
            <div className="preset-quick" id="pf-preset-quick">
              <span className="preset-quick-label">从模板开始</span>
              <div className="chips" id="pf-preset-chips">
                {pf.presetChips.map((c) => (
                  <button key={c.name} className="chip" type="button" title={c.title} onClick={c.apply}>{c.name}</button>
                ))}
                <button className="chip" type="button" onClick={() => { closeDrawer(); openPresetLib() }}>预设库…</button>
              </div>
            </div>
            <label className="field"><span>名称</span><input id="pf-name" type="text" placeholder="如 DeepSeek" value={pf.name} onInput={(e) => setPf((f) => ({ ...f, name: e.target.value }))} /></label>
            <label className="field"><span>分组标签（逗号分隔）</span><input id="pf-tags" type="text" placeholder="如 官方, 常用" value={pf.tags} onInput={(e) => setPf((f) => ({ ...f, tags: e.target.value }))} /></label>
            <label className="field"><span>Base URL</span><input id="pf-baseurl" type="text" className="mono" placeholder="https://api.example.com" value={pf.baseurl} onInput={(e) => setPf((f) => ({ ...f, baseurl: e.target.value }))} /></label>
            <label className="field"><span>API Key</span>
              <div className="key-row">
                <input id="pf-apikey" type={pf.keyType} className="mono" placeholder="sk-…（存入保险库，不落配置导出）" value={pf.apikey} onInput={(e) => setPf((f) => ({ ...f, apikey: e.target.value }))} />
                <button className="pk-btn pk-btn-sm pk-btn-ghost" id="pf-key-view" type="button" onClick={() => setPf((f) => ({ ...f, keyType: f.keyType === 'password' ? 'text' : 'password' }))}>{pf.keyType === 'password' ? '显示' : '隐藏'}</button>
              </div>
              <div className="field-hint" id="pf-key-hint">{pf.keyHint}</div>
            </label>
            <ProviderFetchFields pf={pf} setPf={setPf} />
            <div className="field model-field"><span>模型</span>
              <div className="key-row">
                <div className="model-combo" ref={modelComboRef}>
                  <input
                    id="pf-model"
                    type="text"
                    className="mono"
                    placeholder="如 deepseek-chat / gpt-5，也可从列表选择"
                    autoComplete="off"
                    role="combobox"
                    aria-expanded={modelDropdownOpen}
                    aria-controls="pf-model-options"
                    aria-autocomplete="list"
                    value={pf.model}
                    onInput={(e) => setPf((f) => ({ ...f, model: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown' && pickerEntries.length) { e.preventDefault(); setModelDropdownOpen(true) }
                      else if (e.key === 'Escape' && modelDropdownOpen) { e.preventDefault(); e.stopPropagation(); setModelDropdownOpen(false) }
                    }}
                  />
                  <button
                    type="button"
                    className="model-combo-toggle"
                    aria-label="选择模型"
                    title={pickerEntries.length ? `从 ${pickerEntries.length} 个模型中选择` : '先拉取模型列表'}
                    disabled={!pickerEntries.length}
                    onClick={() => setModelDropdownOpen((open) => !open)}
                  dangerouslySetInnerHTML={{ __html: pkIcon(modelDropdownOpen ? 'chevronUp' : 'chevronDown', 14) }} />
                  {modelDropdownOpen && pickerEntries.length > 0 && (
                    <div className="model-combo-list" id="pf-model-options" role="listbox" aria-label="选择模型">
                      {pickerEntries.map((entry) => {
                        const selected = entry.id === pf.model
                        const details = [
                          entry.displayName && entry.displayName !== entry.id ? entry.displayName : '',
                          entry.contextWindow ? '上下文 ' + formatTokenCount(entry.contextWindow) : '',
                        ].filter(Boolean).join(' · ')
                        return (
                          <button
                            key={entry.id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            className={'model-combo-option' + (selected ? ' selected' : '')}
                            onClick={() => { applyFetchedModel(entry); setModelDropdownOpen(false) }}
                          >
                            <span className="model-combo-id mono">{entry.id}</span>
                            {details && <span className="model-combo-meta">{details}</span>}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
                <button className="pk-btn pk-btn-sm pk-btn-ghost" id="btn-model-fetch" type="button" disabled={pf.modelFetching} onClick={fetchProviderModels}>
                  {pf.modelFetching ? '拉取中…' : '拉取模型'}
                </button>
              </div>
              {pf.modelFetchMsg && <div className="field-hint" id="pf-model-fetch-msg" aria-live="polite">{pf.modelFetchMsg}</div>}
            </div>
            <ProviderFormExtras pf={pf} setPf={setPf} />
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
            <div className="field-actions">
              <button className="pk-btn pk-btn-sm pk-btn-ghost" id="btn-provider-test" type="button" onClick={testFromDrawer}>测试</button>
              <span className="field-hint" id="pf-test-result" aria-live="polite">{pf.testResult}</span>
            </div>
          </div>
          <footer className="drawer-foot">
            <div className="field-hint" id="pf-form-hint">{pf.formHint}</div>
            <div className="spacer"></div>
            <button className="pk-btn pk-btn-ghost" data-drawer-close onClick={closeDrawer}>取消</button>
            <button className="pk-btn pk-btn-primary" id="btn-provider-save" onClick={saveProviderModal}>保存</button>
          </footer>
        </div>
      </aside>

      {/* 弹层：预设库 */}
      <div className="modal" id="modal-presets" hidden={!modalPresets.open} onClick={(e) => { if (e.target === e.currentTarget) setModalPresets((m) => ({ ...m, open: false })) }}>
        <div className="modal-card wide">
          <div className="modal-head">
            <div className="modal-title">预设库</div>
            <input id="preset-search" type="search" placeholder="搜索预设（官方 / DeepSeek / GLM / 中转 …）"
              value={presetSearch}
              onInput={(e) => { setPresetSearch(e.target.value); renderPresetGrid(e.target.value) }}
            />
            <button className="icon-btn modal-close" data-close="modal-presets" onClick={() => setModalPresets((m) => ({ ...m, open: false }))}><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('close', 16) }} /></button>
          </div>
          <div className="modal-body">
            <div className="chips preset-tag-filter" id="preset-tag-filter">
              {presetTagFilter.map((t) => (
                <button
                  key={t}
                  className={'chip' + (state.presetTag === t ? ' active' : '')}
                  onClick={() => {
                    state.presetTag = state.presetTag === t ? '' : t
                    setModalPresets((m) => ({ ...m }))
                    renderPresetGrid(presetSearch)
                  }}
                >{t}</button>
              ))}
            </div>
            <div className="preset-grid" id="preset-grid">
              {modalPresets.grid.length === 0 ? <EmptyState title="没有匹配的预设" /> : modalPresets.grid.map(({ preset }) => (
                <div className="preset-card" key={preset.id}>
                  <div className="card-row">
                    <span className="name">{preset.name}</span>
                    <span className="tag">{preset.tag}</span>
                  </div>
                  <div className="url mono">{preset.baseUrl ? host(preset.baseUrl) : '官方默认端点'}</div>
                  <div className="url mono">{preset.model || ''}</div>
                  <div className="card-actions">
                    <button className="pk-btn pk-btn-sm pk-btn-primary" onClick={() => void onPresetInstantiate(preset)}>实例化</button>
                    <button className="pk-btn pk-btn-sm pk-btn-ghost" onClick={() => { setModalPresets((m) => ({ ...m, open: false })); openProviderModal(null, instantiate(preset)) }}>编辑后添加</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="modal-foot">
            <div className="spacer"></div>
            <button className="pk-btn pk-btn-ghost" data-close="modal-presets" onClick={() => setModalPresets((m) => ({ ...m, open: false }))}>关闭</button>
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
            <button className="pk-btn pk-btn-ghost" data-close="modal-mcp" onClick={() => setModalMcp((m) => ({ ...m, open: false }))}>取消</button>
            <button className="pk-btn pk-btn-primary" id="btn-mcp-save" onClick={saveMcpModal}>保存到当前应用</button>
          </div>
        </div>
      </div>

      {/* 弹层：切换 diff 确认 */}
      {modalDiff && <SwitchDialog diffs={modalDiff.diffs} trigger={modalDiff.trigger} onDecision={modalDiff.resolve} />}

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
            <button className="pk-btn pk-btn-ghost" data-close="modal-confirm" onClick={() => settleConfirm(false)}>取消</button>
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
              <button className="pk-btn pk-btn-ghost" onClick={() => setPromptModal(null)}>取消</button>
              <button className="pk-btn pk-btn-primary" onClick={() => promptModal.onSubmit(promptModal.value, () => setPromptModal(null), promptModal.merge)}>{promptModal.okText}</button>
            </div>
          </div>
        </div>
      )}

      <SettingsDialog
        open={settingsOpen}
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
