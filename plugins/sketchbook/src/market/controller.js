/**
 * 素描本工作区控制器
 *
 * 只消费宿主注入的受限 enestWorkspace 桥：不读 shellApi、不读设置全量。
 * 协议要点（见 docs/site/plugin/home.md）：
 *   1. 先订阅 onAppearance / onCommand，再并发读取首屏数据；
 *   2. 渲染完成并过一帧后才 ready；收到 navigate 后再 ackNavigation；
 *   3. 隐藏预热视图不触发 rAF，所以绘制屏障必须与短定时器竞速；
 *   4. 一切异步返回都校验 generation / revision / 请求序号，过期即丢弃。
 */
import { normalizeWorkspaceRoute, WORKSPACE_ROUTES } from './workspaceRoute.js'

const MAX_README_BYTES = 1024 * 1024
const PAINT_FALLBACK_MS = 60

const actionNames = {
  'open-market': ['打开插件市场', 'Open marketplace'],
  'open-settings': ['打开设置', 'Open settings'],
  'refresh-apps': ['重新扫描应用', 'Refresh apps'],
}

/** 宿主提供整个启动目录和句柄。预先整理匹配字段，后续输入只扫描文本。 */
function searchDirectory(items) {
  return items.filter(item => !item.content).map(item => {
    const names = [item.title, ...(item.aliases ?? []), ...(actionNames[item.action] ?? [])]
      .filter(Boolean).map(name => name.toLowerCase())
    const description = [item.subtitle, item.pluginId, ...(item.tags ?? [])].join(' ').toLowerCase()
    return { item, names, description }
  })
}

function suggestions(directory, query, translate) {
  const term = query.toLowerCase()
  const matches = []
  const commands = new Set()
  for (const { item, names, description } of directory) {
    let rank
    if (names[0] === term) rank = 0
    else if (names.includes(term)) rank = 1
    else if (names.some(name => name.startsWith(term))) rank = 2
    else if (names.some(name => name.includes(term))) rank = 3
    else if (description.includes(term)) rank = 4
    else continue
    if (item.kind === 'plugin' && !item.disabled) commands.add(item.pluginId)
    matches.push({ item, rank })
  }
  return matches.filter(({ item }) => item.kind !== 'market' || !commands.has(item.pluginId))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 6)
    .map(({ item }) => {
      const names = actionNames[item.action]
      return names ? { ...item, title: translate(...names) } : item
    })
}

/** 隐藏视图里 rAF 可能永不触发，用双 rAF 与定时器竞速，避免卡住 ready 握手。 */
function paintBarrier(custom) {
  const fallback = () => new Promise(resolve => {
    const hasRaf = typeof requestAnimationFrame === 'function'
    let frame = 0
    const done = () => { clearTimeout(timer); if (hasRaf) cancelAnimationFrame(frame); resolve() }
    if (hasRaf) frame = requestAnimationFrame(() => { frame = requestAnimationFrame(done) })
    const timer = setTimeout(done, PAINT_FALLBACK_MS)
  })
  return custom ? Promise.race([custom(), fallback()]) : fallback()
}

/** README 只允许目录条目的 readme 槽位，禁止任意 URL 与跨插件读取。 */
async function loadReadme(pluginId, url, signal) {
  const expected = `enest-home://catalog/${encodeURIComponent(pluginId)}/readme`
  if (url !== expected) throw new Error('unsupported readme resource')
  const response = await fetch(url, { method: 'GET', credentials: 'omit', redirect: 'error', signal })
  if (!response.ok) throw new Error('readme unavailable')
  const length = response.headers.get('content-length')
  if (length && Number(length) > MAX_README_BYTES) throw new Error('readme too large')
  const text = await response.text()
  if (text.length > MAX_README_BYTES) throw new Error('readme too large')
  return text.trim()
}

export function createController(bridge, hooks = {}) {
  // 开发预览（本地 mock）没有 enest-home 协议，用注入的只读文本替身；生产路径不经过这里。
  const readme = hooks.loadReadme ?? loadReadme
  let state = {
    appearance: null,
    config: null,
    catalog: null,
    detail: null,
    detailStatus: 'idle',
    readme: null,
    quickResults: null,
    generation: 0,
    route: { page: 'catalog' },
    basePage: 'catalog',
    query: '',
    category: '全部',
    loading: true,
    refreshing: false,
    busy: new Set(),
    launching: new Map(),
    notice: null,
    visible: false,
  }
  const listeners = new Set()
  let disposed = false
  let bootstrapping = true
  const pending = []
  let navigationSeq = 0
  let detailSeq = 0
  let searchSeq = 0
  let directoryRevision
  let directory = []
  let refreshSeq = 0
  let searchTimer
  let readmeAbort
  let offAppearance
  let offCommand
  let offTabs
  let tabs = new Map()
  const opening = new Map()

  // 点击时记录入口，排队后由标签快照接管，直到就绪、失败或关闭。
  function syncLaunches() {
    const launching = new Map()
    for (const [id, status] of tabs) {
      if (status !== 'queued' && status !== 'loading') continue
      const pending = opening.get(id)
      if (pending) pending.awaitingTab = false
      launching.set(id, pending?.source ?? state.launching.get(id) ?? null)
    }
    for (const [id, pending] of opening) {
      if (pending.awaitingTab) launching.set(id, pending.source)
    }
    if (state.launching.size !== launching.size || [...launching].some(([id, source]) => state.launching.get(id) !== source)) {
      patch({ launching })
    }
  }

  function acceptTabs(snapshot) {
    if (disposed || !Array.isArray(snapshot?.tabs)) return
    tabs = new Map()
    for (const tab of snapshot.tabs) {
      if (!tab.lazy && !tab.crashed) tabs.set(tab.id.replace(/^t-/, ''), tab.status)
    }
    syncLaunches()
  }

  // 旧宿主只提供操作回执。读取期间收到的主动推送优先于补读结果。
  async function refreshTabs() {
    if (!bridge.getTabs) return
    const previous = tabs
    const snapshot = await bridge.getTabs().catch(() => undefined)
    if (tabs === previous) acceptTabs(snapshot)
  }

  const patch = next => {
    if (disposed) return
    state = { ...state, ...next }
    listeners.forEach(listener => listener())
  }
  const zh = (cn, en) => state.config?.locale === 'en-US' ? en : cn
  const afterPaint = () => paintBarrier(hooks.afterPaint)

  function acceptAppearance(snapshot) {
    if (disposed || !snapshot?.appearance) return false
    const generation = snapshot.generation ?? state.generation
    const previous = state.appearance
    if (!Number.isSafeInteger(generation) || generation < state.generation ||
      !Number.isFinite(snapshot.appearance.revision) || snapshot.appearance.revision < (previous?.appearance.revision ?? -1)) return false
    const replaced = previous && (generation !== state.generation ||
      snapshot.appearance.theme?.id !== previous.appearance.theme?.id ||
      snapshot.appearance.theme?.source !== previous.appearance.theme?.source)
    if (replaced) {
      navigationSeq++; detailSeq++
      clearTimeout(searchTimer)
      searchSeq++
      directoryRevision = undefined
      directory = []
      cancelReadme()
    }
    patch({ appearance: snapshot, generation, ...(replaced ? {
      route: { page: 'catalog' }, detail: null, detailStatus: 'idle', readme: null, quickResults: null,
    } : {}) })
    hooks.applyAppearance?.(snapshot)
    return true
  }

  function acceptCatalog(catalog) {
    if (disposed || !catalog) return
    if (state.catalog && catalog.revision < state.catalog.revision) return
    patch({ catalog })
  }

  async function runSearch(query) {
    const text = query.trim()
    const seq = ++searchSeq
    if (!text) { patch({ quickResults: null }); return }
    try {
      const result = await bridge.search({ query: text, scope: 'all', phase: 'catalog', knownRevision: directoryRevision })
      if (disposed || seq !== searchSeq) return
      if (!result.unchanged) {
        directory = searchDirectory(result.items)
        directoryRevision = result.directoryRevision
      }
      patch({ quickResults: { items: suggestions(directory, text, zh) } })
    } catch {
      if (!disposed && seq === searchSeq) patch({ quickResults: null })
    }
  }

  function setQuery(query, { composing = false } = {}) {
    clearTimeout(searchTimer)
    searchSeq++
    patch({ query, quickResults: query === state.query && !composing ? state.quickResults : null })
    if (query.trim() && !composing) searchTimer = setTimeout(() => void runSearch(query), 90)
  }

  async function refreshCatalog() {
    const seq = ++refreshSeq
    patch({ refreshing: true, notice: null })
    try {
      const catalog = await bridge.refresh({ reason: 'manual' })
      if (!disposed && seq === refreshSeq) acceptCatalog(catalog)
    } catch {
      if (!disposed && seq === refreshSeq) patch({ notice: zh('刷新失败，本地目录仍然可用。', 'Refresh failed. The local catalog is still available.') })
    } finally {
      if (!disposed && seq === refreshSeq) patch({ refreshing: false })
    }
  }

  async function act(request) {
    const result = await bridge.action(request)
    if (!result?.ok) throw new Error(result?.error || zh('操作失败或已取消。', 'The action failed or was cancelled.'))
  }

  async function navigate(route) {
    try { await act({ type: 'navigate', route: normalizeWorkspaceRoute(route) }) }
    catch (error) { patch({ notice: error.message }) }
  }

  function setBasePage(page) {
    if (disposed || !['catalog', 'installed'].includes(page) || state.basePage === page) return
    // Preserve the host route and any detail return target; only the list filter changes.
    patch({ basePage: page })
  }

  async function launch(pluginId, request, source) {
    if (disposed || opening.has(pluginId)) return
    const previous = tabs
    const pending = { source, awaitingTab: tabs.get(pluginId) !== 'ready' }
    opening.set(pluginId, pending)
    syncLaunches()
    try {
      await act(request)
      if (!disposed && pending.awaitingTab && tabs === previous) await refreshTabs()
    } catch (error) {
      patch({ notice: error.message })
    } finally {
      opening.delete(pluginId)
      syncLaunches()
    }
  }

  function openPlugin(pluginId, featured) {
    return launch(pluginId, { type: 'openPlugin', pluginId }, { featured })
  }

  async function openSettings() {
    try { await act({ type: 'openSettings' }) }
    catch (error) { patch({ notice: error.message }) }
  }

  async function activateSearchHandle(handle) {
    const request = { type: 'activateSearchResult', handle, query: state.query }
    const item = state.quickResults?.items.find(entry => entry.handle === handle)
    if (item?.kind === 'plugin' && item.pluginId) return launch(item.pluginId, request, { handle })
    try { await act(request) }
    catch (error) { patch({ notice: error.message }) }
  }

  async function openFileSearch() {
    if (disposed || state.config?.fileSearchEnabled !== true || typeof bridge.openFileSearch !== 'function') return
    try { if (!await bridge.openFileSearch()) patch({ notice: zh('本地文件检索不可用。', 'Local file search is unavailable.') }) }
    catch { patch({ notice: zh('未能打开本地文件检索。', 'Could not open local file search.') }) }
  }

  function cancelReadme() { readmeAbort?.abort(); readmeAbort = undefined }

  async function loadDetailReadme(detail, seq, generation) {
    if (!detail.readmeUrl) { patch({ readme: { status: 'empty' } }); return }
    const current = () => !disposed && seq === detailSeq && generation === state.generation &&
      state.route.page === 'detail' && state.detail?.pluginId === detail.pluginId
    const controller = new AbortController()
    readmeAbort = controller
    const timer = setTimeout(() => controller.abort(), 12000)
    try {
      const text = await readme(detail.pluginId, detail.readmeUrl, controller.signal)
      if (current()) patch({ readme: text ? { status: 'ok', text } : { status: 'empty' } })
    } catch {
      if (current()) patch({ readme: { status: 'error' } })
    } finally {
      clearTimeout(timer)
      if (readmeAbort === controller) readmeAbort = undefined
    }
  }

  async function showDetail(pluginId) {
    const seq = ++detailSeq
    const generation = state.generation
    const current = () => !disposed && seq === detailSeq && generation === state.generation &&
      state.route.page === 'detail' && state.route.pluginId === pluginId
    cancelReadme()
    patch({ detail: null, detailStatus: 'loading', readme: { status: 'loading' } })
    try {
      const detail = await bridge.getDetail(pluginId)
      if (!current()) return false
      if (!detail || detail.pluginId !== pluginId) throw new Error('detail unavailable')
      patch({ detail, detailStatus: 'ready', readme: { status: detail.readmeUrl ? 'loading' : 'empty' } })
      void loadDetailReadme(detail, seq, generation)
      return true
    } catch {
      if (current()) patch({ detailStatus: 'error', readme: null })
      return false
    }
  }

  async function manage(request, pluginId) {
    if (state.busy.has(pluginId)) return
    patch({ busy: new Set([...state.busy, pluginId]), notice: null })
    try {
      await act(request)
      await refreshCatalogSilently()
      if (!disposed && state.route.page === 'detail' && state.route.pluginId === pluginId) {
        const seq = detailSeq
        const generation = state.generation
        const detail = await bridge.getDetail(pluginId)
        if (!disposed && seq === detailSeq && generation === state.generation &&
          state.route.page === 'detail' && state.route.pluginId === pluginId && detail?.pluginId === pluginId) patch({ detail })
      }
    } catch (error) {
      patch({ notice: error.message })
    } finally {
      patch({ busy: new Set([...state.busy].filter(id => id !== pluginId)) })
    }
  }

  async function refreshCatalogSilently() {
    try {
      const catalog = await bridge.refresh({ reason: 'boot' })
      if (!disposed) acceptCatalog(catalog)
    } catch { /* 本地目录仍是权威，静默失败 */ }
  }

  function routeAccepted(command) {
    if (!Number.isSafeInteger(command.generation) || !Number.isFinite(command.revision)) return false
    if (state.generation && command.generation !== state.generation) return false
    return command.revision >= (state.appearance?.appearance.revision ?? 0)
  }

  async function navigateWorkspace(command) {
    if (!routeAccepted(command)) return
    let route
    try { route = normalizeWorkspaceRoute(command.route) }
    catch {
      await bridge.ackNavigation({ requestId: command.requestId, generation: command.generation, ok: false }).catch(() => undefined)
      return
    }
    const seq = ++navigationSeq
    detailSeq++
    cancelReadme()
    patch({
      route, generation: command.generation, detail: null, detailStatus: route.page === 'detail' ? 'loading' : 'idle', readme: null,
    })
    try {
      // 先渲染 loading；只有详情数据及其 DOM 就绪才成功 ACK，README 可继续异步。
      if (route.page === 'detail' && !await showDetail(route.pluginId)) throw new Error('detail unavailable')
      await afterPaint()
      if (disposed || seq !== navigationSeq) return
      await bridge.ackNavigation({ requestId: command.requestId, generation: command.generation, ok: true })
    } catch {
      if (!disposed && seq === navigationSeq) {
        await bridge.ackNavigation({ requestId: command.requestId, generation: command.generation, ok: false }).catch(() => undefined)
      }
    }
  }

  function handleCommand(command) {
    if (disposed || !command) return
    if (command.type === 'visibility') {
      patch({ visible: command.visible })
      hooks.applyVisibility?.(command.visible)
      return
    }
    if (bootstrapping) { if (pending.length < 32) pending.push(command); return }
    switch (command.type) {
      case 'navigate': void navigateWorkspace(command); break
      case 'openMarket': {
        if (!routeAccepted(command)) return
        navigationSeq++
        detailSeq++
        cancelReadme()
        setQuery('')
        patch({
          route: command.pluginId ? { page: 'detail', pluginId: command.pluginId } : { page: 'catalog' },
          generation: command.generation, detail: null,
          detailStatus: command.pluginId ? 'loading' : 'idle', readme: null,
        })
        if (command.pluginId) void showDetail(command.pluginId)
        break
      }
      case 'refresh':
        if (command.reason === 'manual') void refreshCatalog()
        else void refreshCatalogSilently()
        break
      case 'settingsChanged':
        void bridge.getConfig().then(config => { if (!disposed) patch({ config }) }).catch(() => undefined)
        break
      case 'install': {
        if (command.pluginId) {
          const busy = new Set(state.busy)
          if (command.status === 'queued' || command.status === 'progress') busy.add(command.pluginId)
          else busy.delete(command.pluginId)
          patch({ busy })
        }
        if (command.status === 'done' || command.status === 'error') void refreshCatalogSilently()
        if (command.status === 'error') patch({ notice: zh('安装失败，可在宿主查看详情或重试。', 'Installation failed. Check the host or retry.') })
        break
      }
      default: break
    }
  }

  async function start() {
    offAppearance = bridge.onAppearance(acceptAppearance)
    offCommand = bridge.onCommand(handleCommand)
    offTabs = bridge.onTabs?.(acceptTabs)
    void refreshTabs()
    const [appearance, config, catalog] = await Promise.allSettled([
      bridge.getAppearance(), bridge.getConfig(), bridge.getCatalog(),
    ])
    if (disposed) return
    if (appearance.status === 'fulfilled') acceptAppearance(appearance.value)
    if (config.status === 'fulfilled') patch({ config: config.value })
    if (catalog.status === 'fulfilled') acceptCatalog(catalog.value)
    patch({ loading: false })
    if (!state.appearance) {
      patch({ notice: zh('外观服务暂时不可用，请从宿主重试。', 'Appearance is unavailable. Retry from the host.') })
      return
    }
    bootstrapping = false
    pending.splice(0).forEach(handleCommand)
    await afterPaint()
    if (!disposed) {
      await bridge.ready({
        revision: state.appearance.appearance.revision,
        workspaceVersion: 1,
        routes: [...WORKSPACE_ROUTES],
      })
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    navigationSeq++; detailSeq++; searchSeq++; refreshSeq++
    clearTimeout(searchTimer)
    cancelReadme()
    pending.length = 0
    offAppearance?.(); offCommand?.(); offTabs?.(); listeners.clear()
  }

  return {
    getState: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    start, dispose,
    setQuery, setBasePage, setCategory: category => patch({ category }),
    navigate, openPlugin, openSettings, activateSearchHandle, openFileSearch, manage,
    refreshCatalog, dismissNotice: () => patch({ notice: null }),
  }
}
