/**
 * com.github.eNest.ccswitch — 宿主 API 安全封装
 * 全部调用 try/catch；能力缺失时抛「功能未就绪」供 UI 行内展示。
 * 命名空间挂 window.CCS.api。
 */
/** 每次调用即时解析宿主 API（模块顶层只求值一次，宿主注入时机不依赖加载顺序） */
function host() { return window.enest || window.zapi || null }
const api = new Proxy({}, { get: (_t, prop) => host()?.[prop] })

function missing(name) {
  return new Error('功能未就绪：' + name)
}
function has(fn) {
  return typeof fn === 'function'
}
function errMsg(e) {
  return String((e && e.message) || e || '未知错误')
}

/* —— 通知 —— */
function toast(message, type) {
  try {
    const t = api?.ui?.toast || api?.toast
    if (t) {
      const r = t.call(api.ui || api, { message: String(message), type: type || 'info' })
      if (r && typeof r.catch === 'function') r.catch(() => {})
    }
  } catch (_) { /* optional */ }
}
function notify(title, body) {
  try { api?.notify?.({ title, body }) } catch (_) { /* optional */ }
}

/* —— 插件私有 Node 后端 —— */
async function backendCall(method, input) {
  if (!has(api?.backend?.call)) throw missing('请使用 eNest 0.0.1 或更新版本并授权本机 Node 后端')
  return api.backend.call(method, input === undefined ? [] : [input])
}
async function agentApps() {
  return backendCall('apps')
}
async function agentRead(app) {
  return backendCall('read', { app: String(app) })
}
/** 应用配置文件里现有的供应商（列表不带密钥，只回传名称、端点、模型） */
async function agentLive(app) {
  return backendCall('live', { app: String(app) })
}
/** 编辑现有配置时按需回显该供应商的密钥 */
async function agentLiveKey(app, id) {
  return backendCall('live.key', { app: String(app), id: String(id || '') })
}
async function agentWrite(input) {
  return backendCall('write', input)
}
/** 读取某应用自己配置文件里的 MCP 条目（密钥已脱敏） */
async function agentMcpList(app) {
  return backendCall('mcp.list', { app: String(app) })
}
/** 写入/删除某应用自己配置文件里的 MCP 条目（只改指定 id，其余保留） */
async function agentMcpWrite(input) {
  return backendCall('mcp.write', input)
}
async function sessionsList(app) {
  return backendCall('sessions.list', { app: String(app) })
}
async function sessionsRead(app, file, maxBytes, options = {}) {
  return backendCall('sessions.read', { app: String(app), file: String(file), maxBytes, ...options })
}
async function sessionsDelete(app, files) {
  return backendCall('sessions.delete', { app: String(app), files: files.map(String) })
}

/* —— net.fetch 连接测试 —— */
async function netFetch(req) {
  if (!has(api?.net?.fetch)) throw missing('net.fetch')
  return api.net.fetch(req)
}

/* —— vault —— */
async function vaultSet(key, secret) {
  if (!has(api?.vault?.set)) throw missing('vault.set')
  const res = await api.vault.set(String(key), String(secret ?? ''))
  if (res && typeof res === 'object' && res.secretRef) return res
  if (typeof res === 'string') return { secretRef: res }
  return res || {}
}
async function vaultHas(keyOrRef) {
  if (!has(api?.vault?.has) || !keyOrRef) return false
  try { return Boolean(await api.vault.has(keyOrRef)) } catch { return false }
}
async function vaultRemove(keyOrRef) {
  if (!has(api?.vault?.remove) || !keyOrRef) return false
  try { return Boolean(await api.vault.remove(keyOrRef)) } catch { return false }
}

/* —— storage —— */
async function storageGet(key, fallback) {
  if (!has(api?.storage?.get)) return fallback
  try {
    const v = await api.storage.get(key)
    return v === undefined || v === null ? fallback : v
  } catch (e) {
    throw new Error('storage.get: ' + errMsg(e))
  }
}
async function storageSet(key, value) {
  if (!has(api?.storage?.set)) throw missing('storage.set')
  return api.storage.set(key, value)
}

/* —— shell / clipboard / contribute —— */
async function saveTextFile(payload) {
  if (!has(api?.shell?.saveTextFile)) throw missing('shell.saveTextFile')
  return api.shell.saveTextFile(payload)
}
async function copyText(text) {
  if (!has(api?.clipboard?.writeText)) throw missing('clipboard.writeText')
  return api.clipboard.writeText(String(text))
}
async function registerQuickProvider(meta) {
  if (!has(api?.contribute?.registerQuickProvider)) throw missing('contribute.registerQuickProvider')
  return api.contribute.registerQuickProvider(meta)
}
function onQuickQuery(cb) {
  try {
    return (api?.contribute?.onQuickQuery || api?.on)?.call(api.contribute || api, cb)
  } catch { return () => {} }
}
function respondQuickQuery(reqId, items) {
  try { return api?.contribute?.respondQuickQuery?.(reqId, items) } catch { return Promise.resolve(false) }
}

/* —— 主题 / 生命周期 —— */
async function getThemeTokens() {
  try {
    return await (api?.ui?.getThemeTokens?.() || api?.theme?.getTokens?.())
  } catch { return null }
}
function onThemeChange(cb) {
  try { return api?.ui?.onThemeChange?.(cb) } catch { return () => {} }
}
function onEnter(cb) { try { return api?.onEnter?.(cb) } catch { return () => {} } }
function getLaunchMode() {
  try { return api?.getLaunchMode?.() || 'shell' } catch { return 'shell' }
}
function onModeChange(cb) { try { return api?.onModeChange?.(cb) } catch { return () => {} } }

/* —— hotkey —— */
async function hotkeyRegister(accelerator, label) {
  if (!has(api?.hotkey?.register)) throw missing('hotkey.register')
  return api.hotkey.register(accelerator, { label })
}
function onHotkey(cb) { try { return api?.hotkey?.onHotkey?.(cb) } catch { return () => {} } }

/* —— settings（仅读旧值迁移；写入走插件自有 kit prefs） —— */
async function settingsGet(key, fallback) {
  try {
    const v = await api?.settings?.get?.(key)
    return v === undefined || v === null ? fallback : v
  } catch { return fallback }
}

export {
  api as rawApi,
  toast, notify, errMsg,
  agentApps, agentRead, agentLive, agentLiveKey, agentWrite, agentMcpList, agentMcpWrite,
  sessionsList, sessionsRead, sessionsDelete,
  netFetch, vaultSet, vaultHas, vaultRemove,
  storageGet, storageSet,
  saveTextFile, copyText,
  registerQuickProvider, onQuickQuery, respondQuickQuery,
  getThemeTokens, onThemeChange, onEnter, getLaunchMode, onModeChange,
  hotkeyRegister, onHotkey,
  settingsGet
}
