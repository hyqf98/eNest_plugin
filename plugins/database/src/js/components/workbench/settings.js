import { showLoading } from '@db/loading.js'
/**
 * settings.js — 设置页：页面骨架与分区、驱动设置列表、分区高亮/跳转/滚动同步、SQL 补全设置挂载、AI 供应商设置。
 * 所有函数接收 DatabaseWorkbench 实例 wb（原类方法体原样搬出，this → wb）。
 */

import { createDialog } from '@enest/plugin-kit/workbench'
import { createSettingsNotice } from '@enest/plugin-kit/paper-settings'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { rt } from '../../runtime.js'
import { renderDriverSettingsList } from '@enest/workbench-market'
import { StorageKeys, storageSet, saveTextFile } from '../../api.js'
import { state, setUiPref, getConnection } from '../../store.js'
import { settingsMarkup, aiSettingsMarkup, providerFormMarkup, modelOptionsMarkup } from './settings-markup.js'
import { getCompletionCatalog, warmCompletionCatalog, ensureCompletionColumns, previewSqlCompletion, completionContextKey, captureCompletionMetadataRead, validateCompletionMetadataRead } from '../../completion.js'
import { listProviders, saveProvider, removeProvider, setDefaultProvider, fetchModels, normalizeBaseUrl } from '@enest/ai-assistant'

export function renderSettings(wb) {
  wb.unbindSettingsScroll?.()
  wb.pageRoot.classList.add('wb-prefs-canvas', 'db-settings-page')
  wb.pageRoot.innerHTML = settingsMarkup({ ui: state.ui })
  wb.pageRoot.querySelectorAll('[data-pref]').forEach((input) => input.onchange = () => {
    const value = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Math.max(Number(input.min), Math.min(Number(input.max), Number(input.value) || Number(input.min))) : input.value
    if (input.type === 'number') input.value = String(value)
    setUiPref(input.dataset.pref, value)
    if (input.dataset.pref === 'editorFontSize') {
      wb.ctx.editor().fontSize = value
      wb.ctx.editor().instance?.updateOptions({ fontSize: value })
    }
    if (input.dataset.pref === 'statusBarVisible') rt.ui.renderToolbar()
  })
  wb.bindShortcutSettings()
  void wb.bindAiSettings().catch(error => wb.ctx.message(error, 'error', '助手设置加载失败，请重新打开设置页。'))
  void wb.bindCompletionSettings().catch(error => wb.ctx.message(error, 'error', '补全设置加载失败，请重新打开设置页。'))
  const defaults = { leftWidth: 236, rightWidth: 280, bottomHeight: 300, bottomRatio: null, bottomHidden: false, rightOpen: false, sidebarCollapsed: false, statusBarVisible: true }
  const undo = wb.pageRoot.querySelector('[data-undo-layout]')
  const applyLayout = layout => {
    for (const [key, value] of Object.entries(layout)) setUiPref(key, value)
    wb.pageRoot.querySelector('[data-pref="statusBarVisible"]').checked = state.ui.statusBarVisible !== false
    wb.ctx.resetLayout()
    rt.ui.renderToolbar()
  }
  wb.pageRoot.querySelector('[data-reset-layout]').onclick = () => {
    const previous = Object.fromEntries(Object.keys(defaults).map(key => [key, state.ui[key] ?? defaults[key]]))
    applyLayout(defaults)
    undo.disabled = false
    undo.onclick = () => { applyLayout(previous); undo.disabled = true }
    wb.ctx.message('默认布局已恢复', 'success')
  }
  const clear = wb.pageRoot.querySelector('[data-clear-history]')
  const updateCount = () => {
    clear.disabled = !state.queryHistory.length
    wb.pageRoot.querySelector('[data-history-count]').textContent = '查询历史 · ' + state.queryHistory.length + ' 条'
  }
  updateCount()
  clear.onclick = async () => {
    const count = state.queryHistory.length
    if (!await rt.ui.requestDialog({ title: '清空查询历史', message: '将永久删除本插件保存的 ' + count + ' 条查询历史。', confirm: '清空历史' })) {
      clear.focus({ preventScroll: true })
      return
    }
    if (count !== state.queryHistory.length) { updateCount(); wb.ctx.message('查询历史已变化，请重新核对', 'warn'); return }
    try { await storageSet(StorageKeys.queryHistory, []); state.queryHistory = []; updateCount(); wb.ctx.message('查询历史已清空', 'success') }
    catch (error) { wb.ctx.message(error, 'error', '清空查询历史失败，请重试。') }
  }
  wb.pageRoot.querySelector('[data-driver-market]').onclick = () => wb.ctx.openDriverMarket?.()
  wb.renderDriverSettings()
  wb.bindSettingsScroll()
}

export function renderDriverSettings(wb) {
  const root = wb.pageRoot.querySelector('[data-driver-settings-list]')
  if (!root) return
  if (!state.runtime.driverError) {
    renderDriverSettingsList(root, state.runtime.dialects, (driver, viewId) => wb.ctx.openDriverSettings?.(driver.id, viewId))
    return
  }
  const retry = document.createElement('button')
  retry.type = 'button'
  retry.className = 'btn'
  retry.dataset.retryDriverDirectory = ''
  if (wb.retryingDriverDirectory) showLoading(retry, '正在重试…')
  else retry.textContent = '重试'
  retry.setAttribute('aria-disabled', String(!!wb.retryingDriverDirectory))
  retry.onclick = async () => {
    if (wb.retryingDriverDirectory) return
    wb.retryingDriverDirectory = true
    showLoading(retry, '正在重试…')
    retry.setAttribute('aria-disabled', 'true')
    try { await wb.ctx.refreshDriverDirectory() }
    catch (error) { wb.ctx.message(error, 'error', '驱动目录刷新失败，请重试。') }
    finally {
      wb.retryingDriverDirectory = false
      if (wb.page === 'settings') {
        const restoreFocus = document.activeElement?.matches('[data-retry-driver-directory]')
        wb.renderDriverSettings()
        if (restoreFocus) {
          const list = wb.pageRoot.querySelector('[data-driver-settings-list]')
          const next = list?.querySelector('button') || list?.querySelector('[role=status]')
          if (next) {
            if (next.tagName !== 'BUTTON') next.tabIndex = -1
            next.focus({ preventScroll: true })
          }
        }
      }
    }
  }
  root.replaceChildren(createSettingsNotice({ title: '无法读取已安装数据库驱动', detail: state.runtime.driverError, action: retry }))
}

export function showCurrentSettingsSection(wb, id) {
  for (const button of wb.root.querySelectorAll('[data-settings-jump]')) {
    const active = button.dataset.settingsJump === id
    if (button.classList.contains('active') === active) continue
    button.classList.toggle('active', active)
    if (active) {
      button.setAttribute('aria-current', 'location')
      button.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest', behavior: 'instant' })
    } else button.removeAttribute('aria-current')
  }
}

export function jumpToSettingsSection(wb, id, { fromSidebar = false, keyboard = false } = {}) {
  if (wb.page !== 'settings') return
  const section = wb.pageRoot.querySelector('#' + CSS.escape(id))
  if (!section) return
  const drawer = fromSidebar && wb.navigation.isOpen()
  if (drawer) wb.navigation.close(false)
  wb.scrollSettingsTo?.(section)
  if (drawer || keyboard) {
    // 移动工具列关闭后会先把焦点还给展开按钮，下一帧再将其交给目标标题。
    requestAnimationFrame(() => {
      if (!section.isConnected || wb.page !== 'settings') return
      const heading = section.querySelector('h2')
      if (!heading) return
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
    })
  }
}

export function bindSettingsScroll(wb) {
  const page = wb.pageRoot
  const sections = [...page.querySelectorAll('.wb-settings-section[id]')]
  const menu = wb.root.querySelector('.nav-settings-list')
  let frame
  let anchor = null
  let destination = 0
  const top = () => page.getBoundingClientRect().top + parseFloat(getComputedStyle(page).paddingTop)
  wb.scrollSettingsTo = section => {
    anchor = section
    const heading = section.querySelector('h2') || section
    const offset = section === sections[0] ? -page.scrollTop : heading.getBoundingClientRect().top - top()
    if (Math.abs(offset) > 1) page.scrollTop += offset
    destination = page.scrollTop
    wb.showCurrentSettingsSection(section.id)
  }
  const sync = () => {
    frame = undefined
    if (wb.page !== 'settings' || !page.isConnected || !page.clientHeight) return
    // 驱动、供应商和补全区异步填充时，保持用户点中的标题位置；手动滚动后按实际位置更新。
    if (anchor && Math.abs(page.scrollTop - destination) < 1) {
      wb.scrollSettingsTo(anchor)
      return
    }
    anchor = null
    const marker = top() + 3
    const atEnd = page.scrollTop > 0 && page.scrollHeight - page.clientHeight - page.scrollTop < 2
    const active = atEnd ? sections.at(-1) : sections.findLast(section => (section.querySelector('h2') || section).getBoundingClientRect().top <= marker) || sections[0]
    wb.showCurrentSettingsSection(active.id)
  }
  const schedule = () => { if (frame === undefined) frame = requestAnimationFrame(sync) }
  const onKey = event => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || event.isComposing) return
    const items = [...menu.querySelectorAll('[data-settings-jump]')]
    const index = items.indexOf(event.target)
    if (index < 0) return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1)
    items[(next + items.length) % items.length].focus()
  }
  const observer = new ResizeObserver(schedule)
  observer.observe(page)
  sections.forEach(section => observer.observe(section))
  page.addEventListener('scroll', schedule, { passive: true })
  menu?.addEventListener('keydown', onKey)
  sync()
  wb.unbindSettingsScroll = () => {
    observer.disconnect()
    page.removeEventListener('scroll', schedule)
    menu?.removeEventListener('keydown', onKey)
    if (frame !== undefined) cancelAnimationFrame(frame)
    wb.scrollSettingsTo = null
  }
}

export async function bindCompletionSettings(wb) {
  wb.completionSettings?.destroy()
  const root = wb.pageRoot.querySelector('[data-completion-settings]')
  const ticket = wb.completionSettingsTicket = (wb.completionSettingsTicket || 0) + 1
  const [{ mountCompletionSettings }, { normalizeConfig }, { settingsMetadataScope }] = await Promise.all([
    import('@db/sql-intelligence/settings/completionSettings.js'),
    import('@db/sql-intelligence/configuration/index.js'),
    import('@db/sql-intelligence/settings/metadataScope.js')
  ])
  if (ticket !== wb.completionSettingsTicket) return
  const currentScope = () => {
    const scope = wb.ctx.editor().completionScope()
    return { ...scope, dialectId: scope.dialect || wb.ctx.connection()?.driver }
  }
  const metadataScope = (input, explicit = false) => {
    const active = currentScope(), connection = getConnection(input.connectionId || active.connectionId)
    if (!connection) throw new Error('请先选择连接')
    // Choosing another saved connection never borrows the active transaction console.
    return settingsMetadataScope(input, active, connection, wb.mode, explicit)
  }
  wb.completionSettings = mountCompletionSettings(root, {
    getConfig: () => state.ui.completion || normalizeConfig({}, state.ui),
    getConnections: () => state.connections,
    getScope: currentScope,
    getCatalog: scope => getCompletionCatalog(metadataScope(scope)),
    ensureCatalog: async (scope, request) => {
      const target = metadataScope(scope, true)
      await warmCompletionCatalog(target)
      if (request.table) await ensureCompletionColumns(target, [{ name: request.table, schema: request.schema === undefined ? target.schema : request.schema ?? '', database: target.database }])
      return getCompletionCatalog(target)
    },
    getQueryColumnSet: async () => {
      const editor = wb.ctx.editor(), sql = editor.getValue(), position = editor.getCursor()
      const cursor = sql.split('\n').slice(0, position.line).reduce((length, line) => length + line.length + 1, 0) + position.ch
      const scope = currentScope(), key = completionContextKey(scope), documentId = editor.documentId
      const current = () => editor.documentId === documentId && editor.getValue() === sql && key === completionContextKey(currentScope())
      const { queryColumnSet } = await import('@db/sql-intelligence/settings/queryColumnSet.js')
      const metadataTicket = await captureCompletionMetadataRead(scope)
      let catalog = await getCompletionCatalog(scope)
      if (scope.connected && ['unloaded', 'stale'].includes(catalog.status)) {
        await warmCompletionCatalog(scope); catalog = await getCompletionCatalog(scope)
      }
      const request = { ...scope, sql, cursor }
      let selection = queryColumnSet(request, catalog)
      if (selection.requiredTables.length) {
        if (!scope.connected) throw new Error('请先连接来源数据库，再提取查询字段。')
        await ensureCompletionColumns(scope, selection.requiredTables)
        catalog = await getCompletionCatalog(scope)
        selection = queryColumnSet(request, catalog)
      }
      const metadataCurrent = await validateCompletionMetadataRead(scope, metadataTicket)
      if (!current() || !metadataCurrent) throw new Error('来源查询或连接已变化，请重新提取字段。')
      if (!selection.columns.length) throw new Error(selection.reason)
      return selection
    },
    previewCompletion: previewSqlCompletion,
    showMessage: message => wb.ctx.message(message, 'info'),
    exportConfig: text => saveTextFile('enest-sql-completion.json', text),
    clearUsage: async () => {
      await storageSet(StorageKeys.completionUsage, {})
      state.completionUsage = {}
    },
    saveConfig: async config => {
      const updates = { completion: config, autoAliasAfterTable: config.behavior.autoAlias, learnUsage: config.behavior.learnUsage }
      await storageSet(StorageKeys.ui, { ...state.ui, ...updates })
      Object.assign(state.ui, updates)
      wb.ctx.editor().closeCompletion()
      wb.ctx.editor().updateCompletionOptions?.()
      wb.ctx.editor().scheduleDiagnostics?.()
    }
  })
}

/** AI 助手设置：供应商 CRUD（名称/地址/模型/密钥/默认）+ 写操作确认开关 + 面板位置复位 */
export async function bindAiSettings(wb) {
  const root = wb.pageRoot.querySelector('[data-ai-settings]')
  if (!root) return
  const message = (text, type = 'info') => wb.ctx.message(text, type)
  const render = async () => {
    const providers = await listProviders()
    const active = document.activeElement
    const previousProvider = root.contains(active) ? active.closest('[data-ai-provider]') : null
    const restoreFocus = previousProvider || root.contains(active) && active.matches('[data-ai-add]')
    const providerId = previousProvider?.dataset.aiProvider
    root.innerHTML = aiSettingsMarkup({ providers: providers.map(provider => ({ ...provider, displayBaseUrl: normalizeBaseUrl(provider.baseUrl) })), confirmWrites: state.ui.aiConfirmWrites !== false })
    const providerForm = (provider = {}) => {
      const modal = createDialog({
        title: provider.id ? '编辑供应商' : '添加供应商',
        className: 'db-provider-dialog',
        content: providerFormMarkup(provider)
      })
      const body = modal.body
      const hint = body.querySelector('[data-el=ai-hint]')
      const get = (k) => body.querySelector(`[data-k=${k}]`)
      const draft = () => ({
        id: provider.id,
        name: get('name').value.trim(),
        baseUrl: get('baseUrl').value.trim(),
        model: get('model').value.trim(),
        secret: get('secret').value,
        isDefault: get('isDefault').checked
      })
      body.querySelector('[data-act=cancel]').onclick = modal.close
      body.querySelector('[data-act=fetch-models]').onclick = async (event) => {
        const button = event.target
        button.disabled = true; showLoading(hint, '正在拉取模型…')
        try {
          const models = await fetchModels(draft())
          const model = get('model')
          model.setAttribute('list', 'ai-model-options')
          let list = body.querySelector('#ai-model-options')
          if (!list) { list = document.createElement('datalist'); list.id = 'ai-model-options'; body.append(list) }
          list.innerHTML = modelOptionsMarkup(models)
          hint.textContent = models.length ? `拉取到 ${models.length} 个模型，输入框可选择` : '网关未返回模型列表'
        } catch (error) { hint.textContent = pluginErrorMessage(error, '读取模型列表失败，请检查服务地址和密钥。') }
        button.disabled = false
      }
      body.querySelector('[data-act=save]').onclick = async (event) => {
        const button = event.target
        button.disabled = true
        try {
          await saveProvider(draft())
          modal.close(); message('供应商已保存', 'success'); await render()
        } catch (error) { hint.textContent = pluginErrorMessage(error, '保存供应商失败，请重试。'); button.disabled = false }
      }
      get('name').focus()
    }
    root.querySelector('[data-ai-add]').onclick = () => providerForm()
    for (const button of root.querySelectorAll('[data-ai-edit]')) button.onclick = () => providerForm(providers.find((p) => p.id === button.dataset.aiEdit))
    for (const button of root.querySelectorAll('[data-ai-remove]')) button.onclick = async () => {
      const provider = providers.find((item) => item.id === button.dataset.aiRemove)
      if (!await rt.ui.requestDialog({ title: '删除 AI 供应商', message: `将删除供应商“${provider?.name || provider?.model || '未命名'}”及其密钥引用。历史会话和消息不会被删除。`, confirm: '删除' })) return
      await removeProvider(button.dataset.aiRemove)
      await render()
    }
    for (const button of root.querySelectorAll('[data-ai-default]')) button.onclick = async () => { await setDefaultProvider(button.dataset.aiDefault); await render() }
    const confirmBox = root.querySelector('[data-ai-confirm-writes]')
    if (confirmBox) confirmBox.onchange = () => setUiPref('aiConfirmWrites', confirmBox.checked)
    if (restoreFocus) {
      const editButton = providerId && root.querySelector(`[data-ai-edit="${CSS.escape(providerId)}"]`)
      const target = editButton || root.querySelector('[data-ai-add]')
      target.focus({ preventScroll: true })
    }
  }
  await render().catch((error) => wb.ctx.message(error, 'error', '读取供应商设置失败，请重试。'))
}
