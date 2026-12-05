/** 主视图只协调当代窗口、文件句柄与设置；挂件索引始终由隔离后台串行提交。 */
import { LINE_SETTING, cordColors, fileKind, linePrefs } from './clothesline-model.mjs'

const BASE = 'assets/vendor/clothesline/', lineEntry = `${BASE}line.html`, viewerEntry = `${BASE}viewer.html`
const grant = item => item.fileId || item.blobId ? [{ key: item.id, id: item.fileId || item.blobId, name: item.name, kind: item.fileId ? 'file' : 'backgroundImage' }] : []
export function createClotheslineController(api, update) {
  let line, viewer, library, previewId, epoch = 0, disposed = false, enabled = false, opening, prefs = linePrefs(), folderName = null, error = '', search = { query: '', offset: 0 }
  let refreshing = null, dirty = false, syncTimer, importTail = Promise.resolve(), busy = false, reduced = false, garbage = null
  const waiting = new Map()
  const call = (method, ...args) => api.background.call(`line.${method}`, args, { timeoutMs: 120000 })
  const emit = () => { if (!disposed) update({ enabled, prefs, folderName, error, busy }) }
  const send = (id, data, options) => id ? api.auxiliary.send(id, data, options) : Promise.resolve()
  const say = message => { error = String(message || ''); emit(); void send(line, { type: 'notice', message: error }).catch(() => {}) }
  const report = reason => { if (!disposed) say(reason?.message || String(reason)) }
  const demand = token => { if (disposed || token !== epoch) throw new Error('晾衣绳操作已取消') }
  const lineState = async () => {
    const result = await call('page', { limit: 16 }); prefs = result.prefs
    return { type: 'line', ...result, reduced, items: result.items.slice(0, prefs.visible), cord: cordColors[prefs.color][1] }
  }
  const libraryState = async () => {
    const result = await call('page', { ...search, limit: 24 })
    if (search.offset >= result.total && search.offset > 0) { search.offset = 0; return libraryState() }
    return { type: 'library', ...result, ...search }
  }
  function collect() {
    if (!garbage) garbage = (async () => {
      for (;;) {
        const ids = await call('trash'); if (!ids.length || disposed) return
        for (const id of ids) await api.storage.files.remove(id)
        await call('collected', ...ids)
      }
    })().finally(() => { garbage = null })
    return garbage
  }
  const refresh = () => {
    dirty = true
    if (refreshing) return refreshing
    refreshing = (async () => {
      while (dirty && !disposed && line) {
        dirty = false
        const target = line, state = await lineState()
        if (target !== line || disposed) continue
        await send(target, state, { resources: state.items.flatMap(grant) }); emit()
        if (library) await send(library, await libraryState())
        if (viewer && previewId) {
          const item = await call('item', previewId)
          if (!item) await api.auxiliary.close(viewer)
          else await send(viewer, { type: 'fixed', fixed: item.fixed })
        }
      }
    })().finally(() => { refreshing = null }); return refreshing
  }
  function schedule() { clearTimeout(syncTimer); syncTimer = setTimeout(() => { if (line) void refresh().catch(report) }, 80) }
  async function folder(action) { const result = await api.localFiles.imageInbox(action); folderName = result.name; emit(); return result }
  async function open({ reveal = false, signal } = {}) {
    if (disposed) throw new Error('插件页面已关闭')
    if (opening) await opening
    if (!line) {
      const token = epoch
      opening = (async () => {
        const state = await lineState(); demand(token); signal?.throwIfAborted()
        const existing = (await api.auxiliary.list()).find(value => value.entry === lineEntry); demand(token)
        const opened = existing || await api.auxiliary.open({ entry: lineEntry, placement: 'top-edge', alwaysOnTop: true, transparent: true, focus: false, acceptFileDrop: true,
          title: '剪贴板 · 桌面晾衣绳', resources: state.items.flatMap(grant), data: state })
        try {
          demand(token); signal?.throwIfAborted()
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('晾衣绳界面没有就绪，请更新插件后重试')), 6000)
            waiting.set(opened.windowId, { ok() { clearTimeout(timer); resolve() }, cancel() { clearTimeout(timer); reject(new Error('晾衣绳启动已取消')) } })
            void send(opened.windowId, { ...state, handshake: true }, { resources: state.items.flatMap(grant) }).catch(reason => { clearTimeout(timer); reject(reason) })
          })
          demand(token); signal?.throwIfAborted()
        } catch (reason) { await api.auxiliary.close(opened.windowId); throw reason }
        finally { waiting.delete(opened.windowId) }
        line = opened.windowId; error = ''; emit()
        if (prefs.folder) await folder('start').catch(report)
        void collect().catch(report)
      })().finally(() => { opening = null })
      await opening
    }
    if (reveal) await send(line, { type: 'reveal' }, { visible: true, focus: false })
  }
  async function stop(retiring = false) {
    epoch++; clearTimeout(syncTimer)
    for (const pending of waiting.values()) pending.cancel()
    const windows = [viewer, library, line].filter(Boolean)
    line = viewer = library = previewId = undefined
    await Promise.all(windows.map(id => api.auxiliary.close(id)))
    if (!retiring && (prefs.folder || folderName)) await folder('stop')
  }
  async function toggle(value) {
    if (busy) return
    busy = true; emit()
    try {
      if (value) await open({ reveal: true }); else await stop()
      await api.settings.set(LINE_SETTING, value); enabled = value; error = ''
    } catch (reason) {
      if (value && !enabled) await stop().catch(() => {})
      if (!value && enabled && !line) await open().catch(report)
      report(reason); throw reason
    } finally { busy = false; emit() }
  }
  const enqueue = work => { const result = importTail.then(work); importTail = result.catch(() => {}); return result }
  async function addSnapshot(source, token) {
    try {
      demand(token)
      if (fileKind(source.name) === 'text') source.preview = (await textPage({ fileId: source.id }, 0, 1200)).text.slice(0, 320)
      demand(token); await call('file', source)
    } catch (reason) {
      // 回执丢失不能删除已提交的挂件；后台确认未引用才回收本次副本。
      if (await call('ownsFile', source.id).catch(() => true) === false) await api.storage.files.remove(source.id)
      throw reason
    }
    await collect(); schedule()
  }
  async function addHandles(handles, token = epoch) {
    if (!line) throw new Error('请先开启桌面晾衣绳')
    if (!Array.isArray(handles) || handles.length > 20) throw new Error('每次最多挂 20 个文件')
    const failures = []; let added = 0
    try {
      for (const handle of handles) {
        demand(token)
        try {
          if (handle?.kind !== 'file') throw new Error('暂不支持暂存文件夹')
          await addSnapshot(await api.storage.files.import(handle.id), token); added++
        } catch (reason) { failures.push(`${String(handle?.name || '文件').slice(0, 100)}：${reason.message}`) }
      }
    } finally { await api.localFiles.release(handles.map(handle => handle.id)) }
    if (failures.length) throw new Error(`已处理 ${added} 件。${failures.join('；')}`)
    if (added) await send(line, { type: 'notice', message: `已挂好 ${added} 件` })
  }
  async function hangHistory(item) {
    if (!line) throw new Error('请先在剪贴板设置中开启桌面晾衣绳')
    const token = epoch
    if (item.type === 'files') {
      const paths = (item.files || []).map(file => file.path)
      for (let index = 0; index < paths.length; index += 20) {
        demand(token); const handles = await api.localFiles.confirmPaths(paths.slice(index, index + 20))
        if (!handles.length) return false
        await enqueue(() => addHandles(handles, token))
      }
    } else await call('hang', item.id)
    schedule(); await send(line, { type: 'reveal' }); return true
  }
  async function textPage(item, offset, length = 32768) {
    if (!item.fileId) return call('text', item.id, offset)
    const value = await api.storage.files.get(item.fileId, { offset, length })
    if (!value) throw new Error('私有文件不存在')
    const bytes = new Uint8Array(value.bytes)
    let end = bytes.length
    if (value.nextOffset !== null && end > 4) {
      let last = end - 1
      while (last > end - 4 && (bytes[last] & 192) === 128) last--
      const lead = bytes[last], need = lead >= 240 ? 4 : lead >= 224 ? 3 : lead >= 192 ? 2 : 1
      if (last + need > end) end = last
    }
    return { text: new TextDecoder().decode(bytes.subarray(0, end)), next: value.nextOffset === null ? null : offset + end }
  }
  async function showViewer(id) {
    const token = epoch, item = await call('item', id); demand(token)
    if (!item) throw new Error('挂件已取下')
    const state = { type: 'preview', item, ...(item.kind === 'text' || item.kind === 'link' ? await textPage(item, 0) : {}) }; demand(token)
    if (viewer) await send(viewer, state, { resources: grant(item), visible: true, focus: true })
    else {
      const opened = await api.auxiliary.open({ entry: viewerEntry, title: '挂件预览', bounds: { width: 720, height: 512 }, resizable: true, resources: grant(item), data: state })
      if (epoch !== token || disposed) { await api.auxiliary.close(opened.windowId); return }
      viewer = opened.windowId
    }
    previewId = id
  }
  async function showLibrary() {
    const token = epoch; search = { query: '', offset: 0 }; const state = await libraryState(); demand(token)
    if (library) return send(library, state, { visible: true, focus: true })
    const opened = await api.auxiliary.open({ entry: viewerEntry, title: '绳上所有挂件', bounds: { width: 460, height: 480 }, resizable: true, data: state })
    if (epoch !== token || disposed) { await api.auxiliary.close(opened.windowId); return }; library = opened.windowId
  }
  let viewTail = Promise.resolve()
  function present(openView) {
    const token = epoch, task = viewTail.then(() => { demand(token); return openView() })
    viewTail = task.catch(() => {}); return task
  }
  async function receive({ windowId, data }) {
    if (data?.type === 'line-ready') { waiting.get(windowId)?.ok(); return }
    if (!line || ![line, viewer, library].includes(windowId) || !data || disposed) return
    try {
      if (data.type === 'hide' && windowId === line) await send(line, { type: 'hidden' }, { visible: false })
      if (data.type === 'files' && windowId === line) { const token = epoch; await enqueue(() => addHandles(data.handles, token)) }
      if (data.type === 'text-drop' && windowId === line) { await call('dropText', data.text); schedule() }
      if (data.type === 'preview' && (windowId === line || windowId === library) && typeof data.id === 'string' && data.id) await present(() => showViewer(data.id))
      if (data.type === 'fixed') await call('fixed', data.id)
      if (data.type === 'remove') { await call('remove', data.id); await collect() }
      if (data.type === 'search' && windowId === library) {
        const request = search = { query: String(data.query || '').slice(0, 160), offset: Math.max(0, Math.floor(Number(data.offset) || 0)) }
        const state = await libraryState(); if (search === request) await send(windowId, state)
      }
      if ((data.type === 'text-page' || data.type === 'drag-text') && windowId === viewer && data.id === previewId) {
        const item = await call('item', data.id); if (item && previewId === item.id) await send(windowId, { type: data.type, id: item.id, offset: data.offset, ...await textPage(item, Math.max(0, Math.floor(Number(data.offset) || 0))) })
      }
      if (data.type === 'save' && windowId === viewer && data.id === previewId) {
        const item = await call('item', data.id); if (item?.fileId) await api.storage.files.export(item.fileId, { defaultName: item.name })
      }
    } catch (reason) { report(reason); if (windowId !== line) await send(windowId, { type: 'notice', message: reason.message }).catch(() => {}) }
  }
  function closed({ windowId }) {
    waiting.get(windowId)?.cancel()
    if (windowId === viewer) { viewer = previewId = undefined }
    if (windowId === library) library = undefined
    if (windowId === line) { line = undefined; void stop().then(() => api.settings.set(LINE_SETTING, false)).catch(report) }
  }
  async function configure(patch) {
    if (patch.folder !== undefined) {
      if (patch.folder && !folderName && !(await folder('choose')).name) return
      await folder(patch.folder ? 'start' : 'stop')
    }
    try { prefs = await call('configure', patch); error = ''; emit(); schedule() }
    catch (reason) { if (patch.folder !== undefined) await folder(prefs.folder ? 'start' : 'stop').catch(report); throw reason }
  }
  const background = payload => { if (payload.event === 'clothesline.changed' && line) { schedule(); void collect().catch(report) } if (payload.event === 'clothesline.error' && line) report(payload.data?.message) }
  const inbox = event => {
    if (event.error) { report(event.error); return }
    if (!line || !prefs.folder || !event.token) return
    const token = epoch
    void enqueue(async () => { demand(token); if (prefs.folder) await addSnapshot(await api.localFiles.takeInboxImage(event.token), token) }).catch(report)
  }
  const listeners = { 'background.event': background, 'auxiliary.message': receive, 'auxiliary.closed': closed }
  const offInbox = api.localFiles.onInbox(inbox)
  for (const [event, listener] of Object.entries(listeners)) api.on(event, listener)
  const offSettings = api.settings.onChange(event => { if (event.key === LINE_SETTING) { enabled = event.value === true; emit() } })
  const motion = appearance => { reduced = appearance?.animation?.continuous === false; if (line) schedule() }
  const offMotion = api.theme?.onAppearanceChange?.(motion)
  void api.theme?.getAppearance?.().then(motion).catch(() => {})
  const offClose = api.onBeforeClose(() => stop(true))
  void api.settings.get(LINE_SETTING).then(value => { enabled = value === true; emit() }).catch(report)
  void api.launch.registerHandlers({ prepareView(request) { request.signal.throwIfAborted() }, async command(request) {
    if (request.code !== 'desktop-clothesline') throw new Error('未知的晾衣绳入口')
    request.signal.throwIfAborted()
    const resident = request.reason === 'resident-restore' || request.reason === 'resident-setting'
    if (resident && request.enabled === false) { await stop(); return { type: 'done' } }
    const cancel = request.onCancel(() => { void stop().catch(report) })
    try {
      await open({ reveal: !resident, signal: request.signal }); request.signal.throwIfAborted()
      if (!resident) { await api.settings.set(LINE_SETTING, true); enabled = true; emit() }
      return { type: 'done' }
    } catch (reason) { await stop().catch(report); throw reason } finally { cancel() }
  } }).catch(report)
  return { toggle, hangHistory, configure, reveal: () => open({ reveal: true }), async browse() { await open(); await present(showLibrary) }, async loadSettings() { prefs = await call('prefs'); await folder('status'); emit() },
    async choose() { const result = await folder('choose'); if (result.name) await configure({ folder: true }) },
    async revoke() { await folder('revoke'); await configure({ folder: false }) },
    async dispose() { disposed = true; for (const [event, listener] of Object.entries(listeners)) api.off(event, listener); offClose(); offInbox(); offMotion?.(); offSettings(); await stop() } }
}
