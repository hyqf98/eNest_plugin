/**
 * runtime.js — 实例级宿主桥接、通知、设置和持久化；create 的计时器、写队列及退役清理共享同一闭包。
 */
import { pluginErrorMessage } from './plugin-error-message.js'

export const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
export const launchMode = value => {
  const mode = value && typeof value === 'object' ? value.mode : value
  return mode === 'quick' || mode === 'shell' ? mode : null
}

const LEGACY_PREF_BATCH_SIZE = 4

/** 已保存的偏好优先。首次读取旧设置时，某个键读取失败仍展示其余值，整批留待重试。 */
async function readPreferences(api, prefsKey, defaults) {
  const stored = await api?.storage?.get?.(prefsKey)
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) return { values: stored }
  const values = Object.create(null)
  if (!api?.settings?.get) return { values }
  const keys = Object.keys(defaults)
  let failure
  for (let start = 0; start < keys.length; start += LEGACY_PREF_BATCH_SIZE) {
    const batch = keys.slice(start, start + LEGACY_PREF_BATCH_SIZE)
    const results = await Promise.allSettled(batch.map(async key => api.settings.get(key)))
    for (const [index, result] of results.entries()) {
      if (result.status === 'rejected') {
        failure ??= result.reason instanceof Error ? result.reason : new Error('读取旧设置失败')
      } else if (result.value !== undefined && result.value !== null) values[batch[index]] = result.value
    }
  }
  // 空对象表示所有旧键均已查完。只存实际取到的值，新版本仍能补充或更新未设置项的默认值。
  const migrate = !failure && stored == null && keys.length > 0 && api.storage?.get && api.storage.set
    && api.launch?.getContext?.() !== 'index-sync'
  return { values, migrate, failure }
}

export function create(options = {}) {
  const api = window.enest || window.zapi
  const disposers = [], modeListeners = new Set(), settingListeners = new Set()
  let query = '', destroyed = false, noticeTimer, copyTimer, remaining = 0, noticeStarted = 0, held = false
  const kit = { mode: launchMode(api?.getLaunchMode?.() || new URLSearchParams(location.search).get('mode')) || 'shell', settings: { ...options.defaults } }
  Object.defineProperty(kit, 'api', { value: api, enumerable: true, writable: false, configurable: false })
  const safely = promise => Promise.resolve(promise).catch(error => kit.toast(error?.message || String(error), 'error'))
  const configure = () => {
    if (kit.mode === 'quick' && options.quickPlaceholder && api?.quickInput) {
      return api.quickInput.configure({ placeholder: options.quickPlaceholder, value: query })
    }
  }
  const applyMode = mode => {
    const next = launchMode(mode)
    if (!next) return
    kit.mode = next
    document.documentElement.dataset.mode = kit.mode
    if (kit.mode === 'quick') {
      if (options.height) safely(api?.ui?.setHeight?.(options.height))
      safely(configure())
    }
    for (const cb of modeListeners) cb(kit.mode)
  }
  kit.onMode = cb => { modeListeners.add(cb); return () => modeListeners.delete(cb) }
  kit.onSettings = cb => { settingListeners.add(cb); return () => settingListeners.delete(cb) }
  kit.setQuery = value => { query = String(value ?? ''); if (kit.mode === 'quick') safely(configure()) }
  kit.toast = (message, type = 'info') => {
    let el = document.getElementById('plugin-notice')
    if (!el) {
      el = document.createElement('div'); el.id = 'plugin-notice'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite')
      // The bar is pointer-events:none, so only the copy button is hoverable; holding it
      // keeps the toast alive while the user copies. pointerover/out bubble; pointerenter does not.
      el.addEventListener('pointerover', pauseNotice)
      el.addEventListener('pointerout', event => { if (!el.contains(event.relatedTarget)) resumeNotice() })
      el.addEventListener('focusin', pauseNotice)
      el.addEventListener('focusout', event => { if (!el.contains(event.relatedTarget)) resumeNotice() })
      document.body.append(el)
    }
    // 通知只显示可读提示。用户主动复制错误时才取原始诊断，两者都只作为纯文本。
    const original = String(message ?? '')
    const label = document.createElement('span')
    label.className = 'plugin-notice-text'
    label.textContent = type === 'error' ? pluginErrorMessage(message) : original
    el.replaceChildren(label)
    if (type === 'error') el.append(errorCopyButton(original))
    el.dataset.type = type; el.hidden = false
    held = false
    remaining = type === 'error' ? 6500 : 2400
    startNoticeTimer(el)
  }
  /** Error toasts offer a copy action; hovering or focusing them holds the auto-dismiss clock. */
  function errorCopyButton(text) {
    const button = document.createElement('button')
    button.type = 'button'; button.className = 'plugin-notice-copy'
    button.title = '复制原始错误详情'; button.setAttribute('aria-label', button.title)
    button.textContent = '复制'
    button.addEventListener('click', event => {
      event.stopPropagation()
      void writeClipboardText(text).then(ok => {
        if (!ok) return
        button.textContent = '已复制'; button.dataset.copied = 'true'
        clearTimeout(copyTimer)
        copyTimer = setTimeout(() => { button.textContent = '复制'; delete button.dataset.copied }, 1200)
      })
    })
    return button
  }
  /** Host bridge first, then the web clipboard, then the deprecated selection copy. */
  async function writeClipboardText(text) {
    try {
      // Copying a diagnostic must not become its own clipboard-history entry.
      if (api?.clipboard?.writeText) { await api.clipboard.writeText(text, { excludeFromHistory: true }); return true }
      await navigator.clipboard.writeText(text); return true
    } catch { /* fall through */ }
    try {
      const area = document.createElement('textarea')
      area.value = text; area.setAttribute('readonly', ''); area.setAttribute('aria-hidden', 'true')
      area.className = 'pk-clipboard-fallback'
      document.body.append(area); area.select()
      const copied = document.execCommand('copy')
      area.remove()
      return copied
    } catch { return false }
  }
  function startNoticeTimer(el) {
    clearTimeout(noticeTimer)
    noticeStarted = Date.now()
    noticeTimer = setTimeout(() => { el.hidden = true }, remaining)
  }
  function pauseNotice() {
    const el = document.getElementById('plugin-notice')
    if (!el || el.hidden || held) return
    held = true
    clearTimeout(noticeTimer)
    // Keep the unspent time so leaving the toast does not restart a full cycle.
    remaining = Math.max(0, remaining - (Date.now() - noticeStarted))
  }
  function resumeNotice() {
    const el = document.getElementById('plugin-notice')
    if (!el || el.hidden || !held) return
    held = false
    startNoticeTimer(el)
  }
  kit.copy = async text => {
    if (!api?.clipboard?.writeText) throw new Error('剪贴板接口不可用')
    await api.clipboard.writeText(String(text)); kit.toast('已复制', 'success'); return true
  }
  kit.saveText = async (name, content) => {
    if (!api?.shell?.saveTextFile) throw new Error('保存接口不可用，请更新 eNest')
    const result = await api.shell.saveTextFile({ defaultName: name, content: String(content) })
    if (result?.ok) kit.toast('已保存', 'success')
    return result
  }
  kit.saveFile = async (name, dataUrl) => {
    if (!api?.shell?.saveFile) throw new Error('文件保存接口不可用，请更新 eNest')
    const result = await api.shell.saveFile({ defaultName: name, dataUrl })
    if (result?.ok) kit.toast('已保存', 'success')
    return result
  }
  kit.load = async (key, fallback) => {
    const value = await api?.storage?.get?.(key)
    return value === undefined || value === null ? structuredClone(fallback) : value
  }
  const writes = new Map()
  const enqueueWrite = (key, write) => {
    if (!api?.storage?.set) return Promise.reject(new Error('插件存储不可用'))
    const next = (writes.get(key) || Promise.resolve()).catch(() => {}).then(write)
    writes.set(key, next)
    return next
  }
  kit.save = (key, value) => {
    const snapshot = structuredClone(value)
    return enqueueWrite(key, () => api.storage.set(key, snapshot))
  }
  kit.flush = async () => {
    if (!api?.storage?.flush) throw new Error('当前宿主不支持持久化提交确认，请升级 eNest')
    await Promise.all([...writes.values()])
    return api.storage.flush()
  }
  // —— 插件内自绘设置（storage 自存；启动时从宿主 settings 旧值单向迁移一次）——
  const prefsKey = options.prefs && (options.prefsKey || 'plugin.prefs.v1')
  if (prefsKey) {
    const defaults = options.defaults && typeof options.defaults === 'object' && !Array.isArray(options.defaults) ? options.defaults : {}
    const edits = Object.create(null)
    let saved, reading
    // 首次读取尚未结束时，用户修改先同步生效。写队列等待旧值完整读出，再覆盖这次改动。
    function loadPrefs() {
      reading ??= readPreferences(api, prefsKey, defaults).then(({ values, migrate, failure }) => {
        if (destroyed) return
        kit.settings = { ...defaults, ...values, ...edits }
        if (failure) throw failure
        saved = values
        // 已排队的用户写入会一并迁移。仅自动迁移可留到下次启动重试，提交时仍须等它结束。
        if (migrate && !Object.keys(edits).length) {
          const migration = kit.save(prefsKey, saved).catch(() => {})
          writes.set(prefsKey, migration)
        }
      }).finally(() => {
        reading = undefined
        // 首次读取失败后，后续编辑会重新读取。界面也要同步未编辑的旧设置。
        for (const cb of settingListeners) cb(kit.settings)
      })
      return reading
    }
    kit.setPref = (key, value) => {
      if (!Object.hasOwn(kit.settings, key) && Object.hasOwn(options.defaults || {}, key)) kit.settings[key] = options.defaults[key]
      if (!Object.hasOwn(kit.settings, key)) return Promise.reject(new Error(`未知设置项：${key}`))
      kit.settings[key] = value
      edits[key] = value
      const changes = structuredClone(edits)
      const write = enqueueWrite(prefsKey, async () => {
        if (!saved) await loadPrefs()
        if (!saved || !api.storage.get) throw new Error('未能读取原设置，请重新打开插件后重试')
        return api.storage.set(prefsKey, { ...saved, ...changes })
      })
      for (const cb of settingListeners) cb(kit.settings, key)
      return write.then(() => { if (api.storage.flush) safely(kit.flush()) }).catch(error => {
        if (!destroyed) kit.toast(`保存设置失败：${error?.message || String(error)}`, 'error')
      })
    }
    kit.ready = loadPrefs().catch(error => {
      if (!destroyed) kit.toast(`读取设置失败：${error?.message || String(error)}`, 'error')
    }).then(() => kit.settings)
  }
  const focus = event => {
    const target = event.target
    const context = target?.closest?.('[data-input-context]')?.dataset.inputContext
    const overlay = target?.closest?.('dialog[open], [role="dialog"]')
    const editor = target?.closest?.('textarea,input,[contenteditable="true"]')
    safely(api?.ui?.setInputContext?.(context || (overlay ? 'overlay' : editor ? 'editor' : 'workbench')))
  }
  const keyboard = event => {
    if (event.isComposing || event.defaultPrevented || event.target?.closest?.('[role="menu"], [data-input-context="overlay"]')) return
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.shiftKey && !event.altKey && kit.mode === 'quick' && !document.querySelector('dialog[open], [role="dialog"]')) {
      event.preventDefault(); safely(api?.ui?.openInShell?.()); return
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && kit.mode === 'quick') {
      event.preventDefault(); safely(api?.ui?.focusSearch?.()); return
    }
    if (event.key === 'Escape' && kit.mode === 'quick' && !document.querySelector('dialog[open], [role="dialog"]')) {
      event.preventDefault(); safely(api?.quickInput?.escape?.())
    }
  }
  document.addEventListener('focusin', focus)
  document.addEventListener('keydown', keyboard)
  disposers.push(() => document.removeEventListener('focusin', focus), () => document.removeEventListener('keydown', keyboard))
  if (api?.onModeChange) disposers.push(api.onModeChange(applyMode))
  if (api?.onEnter) disposers.push(api.onEnter(event => { applyMode(event.mode || kit.mode) }))
  if (api?.quickInput?.onChange) disposers.push(api.quickInput.onChange(value => { query = value; options.onQuery?.(value) }))
  if (api?.quickInput?.onAction) disposers.push(api.quickInput.onAction(action => {
    if (action === 'clear') { query = ''; options.onQuery?.('') }
    options.onAction?.(action)
  }))
  if (!prefsKey && api?.settings?.onChange) disposers.push(api.settings.onChange(({ key, value }) => {
    kit.settings[key] = value
    for (const cb of settingListeners) cb(kit.settings, key)
  }))
  if (!prefsKey) kit.ready = Promise.all(Object.keys(kit.settings).map(async key => {
    const value = await api?.settings?.get?.(key)
    if (value !== undefined && value !== null) kit.settings[key] = value
  })).then(() => { for (const cb of settingListeners) cb(kit.settings); return kit.settings }).catch(error => { kit.toast(`读取设置失败：${error.message}`, 'error'); return kit.settings })
  const flushBeforeRetirement = async () => {
    // Let the other synchronous lifecycle callbacks enqueue their final snapshots first.
    await Promise.resolve()
    await Promise.all([...writes.values()])
    if (api?.storage?.flush) await api.storage.flush()
  }
  if (api?.onBeforeClose) disposers.push(api.onBeforeClose(flushBeforeRetirement))
  if (api?.onBeforeSuspend) disposers.push(api.onBeforeSuspend(flushBeforeRetirement))
  kit.destroy = () => { if (destroyed) return; destroyed = true; clearTimeout(noticeTimer); clearTimeout(copyTimer); disposers.splice(0).forEach(fn => fn?.()); modeListeners.clear(); settingListeners.clear() }
  if (api?.onDestroy) disposers.push(api.onDestroy(kit.destroy))
  document.querySelectorAll('[data-open-settings]').forEach(button => button.addEventListener('click', () => safely(api?.ui?.openSettings?.())))
  if (options.title) safely(api?.ui?.setTitle?.(options.title))
  applyMode(kit.mode)
  return kit
}

