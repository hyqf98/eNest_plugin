/**
 * com.github.eNest.ssh — 状态与 KV 持久化（Spec 2.0 / SSH-H）
 * 键：ssh.profiles | ssh.groups | ssh.history | ssh.snippets | ssh.ui
 */
import { sshLaunchIndex } from './launch-index.js'
import { destination, serverHistory } from './services/server-history.js'
import { normalizePanes, paneIds } from '@enest/plugin-kit/split-panes'

;(function (global) {
  const KEYS = {
    profiles: 'ssh.profiles',
    groups: 'ssh.groups',
    history: 'ssh.history',
    snippets: 'ssh.snippets',
    ui: 'ssh.ui',
  }

  const HISTORY_MAX = 2000
  let profilesLoaded = false

  function uid(prefix) {
    return (prefix || 'id') + '_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
  }

  function clone(v) {
    return v == null ? v : JSON.parse(JSON.stringify(v))
  }

  function sanitizeProfile(profile) {
    const copy = { ...profile }
    delete copy.password; delete copy.passphrase; delete copy.ephemeralSecret
    if (!copy.privateKeyHint && copy.privateKeyPath) copy.privateKeyHint = copy.privateKeyPath
    delete copy.privateKeyPath; delete copy.agentPath
    if (copy.jump) copy.jump = sanitizeProfile(copy.jump)
    if (Array.isArray(copy.jumps)) copy.jumps = copy.jumps.map(sanitizeProfile)
    if (copy.proxy) copy.proxy = sanitizeProfile(copy.proxy)
    return copy
  }

  // 旧版左右分屏每行放两列，上下分屏每行一个。把各行等高拼回去。
  function legacyPanes(raw, seen, active) {
    if (!['horizontal', 'vertical'].includes(raw?.layout)) return active
    const ids = [...new Set(Array.isArray(raw.splitTabs) ? raw.splitTabs : [])].filter(id => seen.has(id))
    if (active && !ids.includes(active)) ids.push(active)
    const rows = []
    const step = raw.layout === 'horizontal' ? 2 : 1
    for (let i = 0; i < ids.length; i += step) {
      rows.push(step === 2 && ids[i + 1]
        ? { axis: 'horizontal', ratio: 0.5, first: ids[i], second: ids[i + 1] }
        : ids[i])
    }
    return rows.reduce((first, second, index) => first
      ? { axis: 'vertical', ratio: index / (index + 1), first, second }
      : second, null)
  }

  function normalizeWorkspace(raw, profiles) {
    const ids = new Set(profiles.map(p => p.id)), seen = new Set()
    const tabs = (Array.isArray(raw?.tabs) ? raw.tabs : []).flatMap(tab => {
      if (!tab || !ids.has(tab.profileId) || typeof tab.tabId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(tab.tabId) || seen.has(tab.tabId)) return []
      seen.add(tab.tabId)
      return [{ tabId: tab.tabId, profileId: tab.profileId, title: typeof tab.title === 'string' ? tab.title.slice(0, 120) : '', pinned: tab.pinned === true }]
    }).sort((a, b) => Number(b.pinned) - Number(a.pinned))
    const preferred = seen.has(raw?.activeTabId) ? raw.activeTabId : tabs[0]?.tabId || null
    // 只写入仍有连接配置的标签。布局持久化仅含标签标识、方向和比例。
    const tree = normalizePanes(raw?.tree ?? legacyPanes(raw, seen, preferred), seen) || preferred
    const visible = paneIds(tree)
    const activeTabId = visible.includes(preferred) ? preferred : visible[0] || null
    return { version: 2, tabs, activeTabId, tree }
  }

  const defaultUi = () => ({
    collapsedGroups: {},
    fontSize: 13,
    paper: 'glass', // glass（苹果玻璃拟态） | paper | cream | dark | board（纸感手绘主题）
    selectCopy: true,
    openLocalOnStart: false,
    recordHistory: true,
    search: '',
    filterEnv: '',
    filterTag: '',
    filterFavorite: false,
    filterRecent: false,
    viewMode: 'tree',
    sortBy: 'name',
    selectedGroupId: '',
    selectedProfileId: '',
    openProfileIds: [],
    workspace: null,
    rightTab: 'history',
    centerTab: 'term',
    historyScope: 'current',
    historyQuery: '',
    historyRegex: false,
    monitorOn: false,
    monitorIntervalMs: 5000,
    warnThreshold: 85,
    dangerThreshold: 95,
    autoReconnect: false,
    dangerExempt: {},
    /* 首页上被用户关掉实时性能的连接：profileId → true。只增不减地记「关掉的」，新连接默认开着 */
    monitorOff: {},
    maskHistory: true,
    openFileCommands: false,
    /* UI chrome */
    sidebarCollapsed: false,
    sidebarWidth: 236,
    drawerOpen: false,
    rightOpen: false,
  })

  const state = {
    profiles: [],
    groups: [],
    history: [],
    snippets: [],
    ui: defaultUi(),
    _dirty: {},
    _timers: {},
  }

  function mergeUi(raw) {
    const next = { ...defaultUi(), ...(raw && typeof raw === 'object' ? raw : {}) }
    // 按连接存的开关表必须是纯对象：存回来一个数组或 null 时整个总览的对账都会读错
    for (const key of ['dangerExempt', 'monitorOff']) {
      const value = next[key]
      next[key] = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
    }
    return next
  }

  async function loadAll() {
    profilesLoaded = false
    const api = global.SshApi
    const [profiles, groups, history, snippets, ui] = await Promise.all([
      sshLaunchIndex.readRecords(),
      api.storageGet(KEYS.groups, []),
      api.storageGet(KEYS.history, []),
      api.storageGet(KEYS.snippets, []),
      api.storageGet(KEYS.ui, null),
    ])
    if (!Array.isArray(profiles)) throw new Error('已保存连接格式异常，请重新加载')
    state.profiles = profiles.map(sanitizeProfile)
    profilesLoaded = true
    state.groups = Array.isArray(groups) ? groups : []
    state.history = Array.isArray(history) ? history : []
    state.snippets = Array.isArray(snippets) ? snippets : []
    state.ui = mergeUi(ui)
    const legacy = { tabs: (Array.isArray(state.ui.openProfileIds) ? state.ui.openProfileIds : []).map((profileId, i) => ({ profileId, tabId: 'restored_' + i })) }
    state.ui.workspace = normalizeWorkspace(state.ui.workspace || legacy, state.profiles)

    if (!state.snippets.length && global.SshDict?.DEFAULT_SNIPPETS) {
      state.snippets = clone(global.SshDict.DEFAULT_SNIPPETS)
      queueSave('snippets')
    }
    return state
  }

  function payloadFor(key) {
    switch (key) {
      case 'profiles': return state.profiles
      case 'groups': return state.groups
      case 'history': return state.history
      case 'snippets': return state.snippets
      case 'ui': return state.ui
      default: return null
    }
  }

  async function saveValue(key, value) {
    if (key === 'profiles') {
      if (!profilesLoaded) throw new Error('连接尚未成功加载，不能覆盖已保存连接')
      return sshLaunchIndex.commit(value)
    }
    return global.SshApi.storageSet(KEYS[key], value)
  }

  function queueSave(key, immediate) {
    state._dirty[key] = true
    const run = async () => {
      if (!state._dirty[key]) return
      state._dirty[key] = false
      try {
        await saveValue(key, clone(payloadFor(key)))
        return true
      } catch (e) {
        state._dirty[key] = true
        global.SshApi.toast('持久化失败 ' + KEYS[key] + '：' + global.SshApi.errMessage(e), 'error')
        return false
      }
    }
    if (state._timers[key]) clearTimeout(state._timers[key])
    if (immediate) {
      return run()
    }
    state._timers[key] = setTimeout(() => {
      state._timers[key] = null
      void run()
    }, 300)
  }

  async function flushAll() {
    let failure
    for (const key of Object.keys(KEYS)) {
      if (state._timers[key]) {
        clearTimeout(state._timers[key])
        state._timers[key] = null
      }
      state._dirty[key] = true
      try {
        await saveValue(key, clone(payloadFor(key)))
        state._dirty[key] = false
      } catch (e) {
        failure = e
        global.SshApi.toast('保存失败：' + global.SshApi.errMessage(e), 'error')
      }
    }
    if (failure) throw failure
    await global.SshApi.raw.storage.flush()
  }

  function findProfile(id) {
    return state.profiles.find((p) => p.id === id) || null
  }

  function findGroup(id) {
    return state.groups.find((g) => g.id === id) || null
  }

  function childrenOf(parentId) {
    return state.groups
      .filter((g) => (g.parentId || '') === (parentId || ''))
      .sort((a, b) => (a.sort || 0) - (b.sort || 0) || String(a.name).localeCompare(String(b.name)))
  }

  function profilesInGroup(groupId) {
    return state.profiles
      .filter((p) => (p.groupId || '') === (groupId || ''))
      .sort(sortProfiles)
  }

  function sortProfiles(a, b) {
    const mode = state.ui.sortBy
    if (mode === 'lastConnected') {
      return (b.lastConnectedAt || 0) - (a.lastConnectedAt || 0)
    }
    return String(a.name || '').localeCompare(String(b.name || ''), 'zh')
  }

  function allTags() {
    const set = new Set()
    for (const p of state.profiles) {
      for (const t of p.tags || []) set.add(t)
    }
    return Array.from(set).sort()
  }

  function matchesFilters(profile, { search = state.ui.search } = {}) {
    const query = (search || '').trim().toLowerCase()
    if (query) {
      const group = profile.groupId ? findGroup(profile.groupId) : null
      const hay = [profile.name, profile.host, profile.username, group?.name, profile.note, profile.env, ...(profile.tags || [])]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!hay.includes(query)) return false
    }
    // 只剩搜索词与「最近连接」两种筛选。按环境 / 收藏 / 标签筛选的按钮已移除，
    // 而 ui 状态是持久化的：旧的 filterEnv 等值会留在 ssh.ui 里再也关不掉，列表被悄悄过滤。
    // 所以这里不再读它们。注意搜索只匹配 env 的原始代码（prod / staging / dev），不匹配中文环境名。
    if (state.ui.filterRecent) {
      const cutoff = Date.now() - 7 * 24 * 3600 * 1000
      if (!(profile.lastConnectedAt && profile.lastConnectedAt >= cutoff)) return false
    }
    return true
  }

  function pushHistory(entry) {
    if (!state.ui.recordHistory) return
    let cmd = entry.command || ''
    if (state.ui.maskHistory) cmd = maskCommand(cmd)
    const item = {
      id: uid('hist'),
      profileId: entry.profileId || '',
      command: cmd,
      exitCode: entry.exitCode,
      durationMs: entry.durationMs,
      ts: entry.ts || Date.now(),
      tags: entry.tags || [],
      pinned: false,
    }
    state.history.unshift(item)
    // LRU：优先淘汰非 pinned
    if (state.history.length > HISTORY_MAX) {
      const pinned = state.history.filter((h) => h.pinned)
      const rest = state.history.filter((h) => !h.pinned)
      state.history = pinned.concat(rest.slice(0, HISTORY_MAX - pinned.length))
    }
    queueSave('history')
  }

  function maskCommand(cmd) {
    return String(cmd)
      .replace(/(password|passwd|pwd|token|secret|authorization)\s*[=:]\s*\S+/gi, '$1=***')
      .replace(/(-p|--password[= ])\S+/gi, '$1***')
      .replace(/\b[A-Za-z0-9_-]{20,}\b/g, (m) => (/^[A-Za-z0-9_-]+$/.test(m) && m.length >= 28 ? '***' : m))
  }

  // 连接树和标签通过档案标识找到主机。已有会话时，同一标识不可指向另一台主机。
  function profileEditIssue(profile) {
    const sessions = global.SshWorkbenchBridge?.sessions
    if (!sessions || !profile.id) return ''
    for (const session of sessions.values()) {
      if (session.profileId !== profile.id || (session.status !== 'connecting' && session.status !== 'connected')) continue
      const target = session.destination || destination(findProfile(profile.id))
      if (target !== destination(profile)) return '此连接正在使用。请先断开它的全部会话再修改主机、端口、用户名或连接路径，也可以新建连接。'
    }
    return ''
  }

  function retainServerHistory(excludeId) {
    if (!profilesLoaded) return
    serverHistory.retain(state.profiles.filter(item => item.id !== excludeId).map(item => item.id))
  }

  async function upsertProfile(profile) {
    profile = sanitizeProfile(profile)
    const issue = profileEditIssue(profile)
    if (issue) {
      global.SshApi.toast(issue, 'warn')
      return false
    }
    const before = state.profiles
    const next = [...before]
    const idx = state.profiles.findIndex((p) => p.id === profile.id)
    const changedTarget = idx >= 0 && destination(before[idx]) !== destination(profile)
    if (changedTarget) delete profile.lastConnectedAt
    if (idx >= 0) next[idx] = profile
    else next.push(profile)
    state.profiles = next
    const saved = await queueSave('profiles', true)
    if (!saved && state.profiles === next) state.profiles = before
    if (saved && changedTarget) retainServerHistory(profile.id)
    return saved
  }

  async function removeProfile(id) {
    const before = state.profiles
    const next = before.filter((p) => p.id !== id)
    state.profiles = next
    const saved = await queueSave('profiles', true)
    if (!saved && state.profiles === next) state.profiles = before
    return saved
  }

  function upsertGroup(group) {
    const idx = state.groups.findIndex((g) => g.id === group.id)
    if (idx >= 0) state.groups[idx] = group
    else state.groups.push(group)
    queueSave('groups', true)
  }

  function removeGroup(id, mode) {
    // mode: orphan | cascade
    const ids = new Set([id])
    let changed = true
    while (changed) {
      changed = false
      for (const g of state.groups) {
        if (g.parentId && ids.has(g.parentId) && !ids.has(g.id)) {
          ids.add(g.id)
          changed = true
        }
      }
    }
    if (mode === 'cascade') {
      state.profiles = state.profiles.filter((p) => !ids.has(p.groupId || ''))
    } else {
      state.profiles = state.profiles.map((p) =>
        ids.has(p.groupId || '') ? { ...p, groupId: '' } : p
      )
    }
    state.groups = state.groups.filter((g) => !ids.has(g.id))
    return Promise.all([queueSave('profiles', true), queueSave('groups', true)]).then(results => results.every(Boolean))
  }

  function upsertSnippet(snip) {
    const idx = state.snippets.findIndex((s) => s.id === snip.id)
    if (idx >= 0) state.snippets[idx] = snip
    else state.snippets.push(snip)
    queueSave('snippets', true)
  }

  function removeSnippet(id) {
    state.snippets = state.snippets.filter((s) => s.id !== id)
    queueSave('snippets', true)
  }

  function setUi(patch, immediate) {
    Object.assign(state.ui, patch)
    return queueSave('ui', immediate)
  }

  global.SshStore = {
    KEYS,
    state,
    uid,
    clone,
    loadAll,
    queueSave,
    flushAll,
    findProfile,
    findGroup,
    childrenOf,
    profilesInGroup,
    allTags,
    matchesFilters,
    sortProfiles,
    pushHistory,
    maskCommand,
    profileEditIssue,
    retainServerHistory,
    upsertProfile,
    removeProfile,
    upsertGroup,
    removeGroup,
    upsertSnippet,
    removeSnippet,
    setUi,
    normalizeWorkspace,
  }
})(window)
