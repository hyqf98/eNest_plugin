import { showLoading } from '@db/loading.js'
/**
 * connection-form.js — 新建/编辑连接对话框：驱动字段按描述符动态渲染、SQLite 文件句柄、高级选项 KV 行、凭据写入宿主密钥库、保存前关闭该连接的控制台。
 * 跨文件的 UI 回调经 rt.ui 注入（由 app/boot.js 启动时填充）。
 */

import { rt } from '@db/runtime.js'
import { state, getConnection, saveConnection, createConnectionGroup, uid } from '@db/store.js'
import { DbHost, Vault, toast, toConnectionInput } from '@db/api.js'
import { createDialog } from '@enest/plugin-kit/workbench'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { driverDescriptor } from '@db/driverDirectory.js'
import { connectionIcon } from '@db/icons.js'
import { pickIconDataUrl } from '@db/iconUpload.js'
import { closeConsole } from '@db/services/console-session.js'
import { invalidateConnectionCompletion } from '@db/services/completion-context.js'
import { connectionFormMarkup, connectionOptionsMarkup, connectionDriverFieldMarkup } from '@db/app/templates/connection-form.js'

export function mountConnectionForm(host, existing, seed, { embedded = false, onClose, onSaved } = {}) {
  const dialects = state.runtime.dialects
  let current = null
  const proxy = { close: () => current ? current.close() : onClose?.(), beforeClose: () => current?.beforeClose(), dispose: () => current?.dispose(), root: host }
  const driver = existing?.driver || seed?.driver || dialects[0]?.id
  if (!driverDescriptor(driver)) {
    host.innerHTML = '<div class="db-task-empty pk-empty-state"><strong>所需数据库驱动尚未启用</strong><p>请先在驱动市场安装、启用并授权驱动，再返回连接配置。</p><button type="button" class="btn primary" data-open-market>打开驱动市场</button><button type="button" class="btn" data-close-task>返回</button></div>'
    host.querySelector('[data-open-market]').onclick = () => void rt.ui.offerDriverMarket(driver, async () => {
      if (!(driver ? driverDescriptor(driver) : state.runtime.dialects.length)) return
      if (!existing || getConnection(existing.id) === existing) current = mountInto(host, existing, seed, { embedded, onClose, onSaved })
    })
    host.querySelector('[data-close-task]').onclick = () => onClose?.()
    return proxy
  }
  current = mountInto(host, existing, seed, { embedded, onClose, onSaved })
  return proxy
}

function mountInto(host, existing, seed, { embedded = false, onClose, onSaved } = {}) {
  let dialects = state.runtime.dialects
  const driver = existing?.driver || seed?.driver || dialects[0]?.id
  const c = existing ? structuredClone(existing) : { id: uid('conn'), name: '', options: {}, ...seed, driver, port: seed?.port ?? driverDescriptor(driver)?.defaultPort }
  let pickedIcon = c.icon || ''
  const getFields = id => {
    const declared = driverDescriptor(id)?.connectionFields
    return Array.isArray(declared) ? declared.filter(field => /^[a-z][a-zA-Z0-9_]{0,63}$/.test(field.key) && !/password|secret|token|api.?key|^env$|^(file|readOnly|requireConfirm)/i.test(field.key) && typeof field.label === 'string') : []
  }
  const fields = getFields(c.driver)
  let selectedDriver = c.driver
  let closed = false
  let clearSecretPending = false
  let submitting = false
  let creatingGroup = false
  let dirty = false
  let requestRevision = 0
  const driverDrafts = new Map()
  // 老连接的生产写入确认随原配置保留，不向高级选项暴露内部控制字段。
  const privateOptions = ['env', 'requireConfirm', 'readOnly']
  const managedOptions = new Set(['file', 'filePath', 'sqlitePath', ...privateOptions, ...fields.map(field => field.key)])
  const kvRows = optionsToKv(Object.fromEntries(Object.entries(c.options || {}).filter(([key]) => !managedOptions.has(key))))
  const lockedDriver = !!existing || !!seed && Object.keys(seed).some(key => key !== 'driver')
  host.innerHTML = connectionFormMarkup(c, dialects, lockedDriver, { embedded, groups: state.connectionGroups })
  const root = host.querySelector('.db-connection-page'), footer = root.querySelector('.wb-connection-footer')
  const get = key => root.querySelector(`[data-k=${key}]`)
  const suggest = root.querySelector('[data-act=suggest-name]')
  function proposedName() {
    const file = driverDescriptor(get('driver').value)?.transport === 'file'
    if (file) return get('fileLabel').value.split(/[\\/]/).at(-1)
    const host = get('host').value.trim()
    const database = get('database').value.trim()
    return [database, /^[a-zA-Z0-9._:-]+$/.test(host) ? host : ''].filter(Boolean).join(' · ')
  }
  function updateSuggestion() {
    suggest.hidden = !!get('name').value.trim() || !proposedName()
  }
  suggest.onclick = () => {
    get('name').value = proposedName()
    get('name').dispatchEvent(new Event('input', { bubbles: true }))
    get('name').focus()
  }
  // 只拆分完整的主机与端口，带协议、凭据或路径的地址不作为主机名解析。
  get('host').addEventListener('paste', event => {
    const input = get('host')
    if (input.selectionEnd - input.selectionStart !== input.value.length) return
    const address = event.clipboardData?.getData('text/plain').trim()
    const pair = /^(?:([a-zA-Z0-9._-]+)|\[([a-fA-F0-9:]+)\]):(\d{1,5})$/.exec(address)
    if (!pair || Number(pair[3]) < 1 || Number(pair[3]) > 65535) return
    event.preventDefault()
    input.value = pair[1] || pair[2]
    get('port').value = pair[3]
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const hint = footer.querySelector('[data-el=form-hint]')
  const setHint = (kind, message = '') => {
    hint.dataset.state = kind
    if (kind === 'busy') showLoading(hint, message)
    else hint.textContent = message
    hint.title = message
  }
  const fail = message => setHint('error', message)
  const markChanged = () => {
    dirty = true
    updateSuggestion()
    requestRevision++
    if (hint.dataset.state === 'success') setHint('idle', '配置已修改，可重新测试')
    else if (!submitting && ['error', 'warning'].includes(hint.dataset.state)) setHint('idle')
    root.querySelectorAll('[aria-invalid=true]').forEach(field => field.removeAttribute('aria-invalid'))
  }
  const renderKv = () => {
    root.querySelector('[data-el=kv]').innerHTML = connectionOptionsMarkup(kvRows)
    root.querySelectorAll('[data-index]').forEach((input) => input.oninput = () => kvRows[input.dataset.index][input.dataset.part] = input.value)
    root.querySelectorAll('[data-remove]').forEach((button) => button.onclick = () => { kvRows.splice(Number(button.dataset.remove), 1); markChanged(); renderKv() })
  }
  const rememberDriverDraft = () => {
    if (!selectedDriver) return
    const options = new Map([...root.querySelectorAll('[data-driver-option]')].map(input => [input.dataset.driverOption, { type: input.type, value: input.type === 'checkbox' ? input.checked : input.value }]))
    driverDrafts.set(selectedDriver, { options, port: get('port').value })
  }
  const sync = (draftFields) => {
    const selected = get('driver').value, descriptor = driverDescriptor(selected), file = descriptor?.transport === 'file'
    const visible = { file, net: !file }
    updateSuggestion()
    root.querySelector('[data-el=driver-symbol]').innerHTML = connectionIcon(selected)
    root.querySelector('[data-el=driver-name]').textContent = descriptor?.label || selected
    root.querySelector('[data-el=driver-port]').textContent = descriptor?.defaultPort ? '默认端口 ' + descriptor.defaultPort : ''
    root.querySelectorAll('[data-f]').forEach((field) => field.hidden = !visible[field.dataset.f])
    root.querySelector('[data-el=driver-field]').classList.toggle('span2', !!file)
    const description = root.querySelector('[data-description]')
    description.textContent = descriptor?.capabilities?.connect?.reason || (!descriptor ? '请选择已启用的数据库驱动。' : '')
    description.hidden = !description.textContent
    const inputs = [], checks = []
    for (const field of getFields(selected)) {
      const previous = draftFields?.get(field.key)
      const type = field.type === 'checkbox' || field.type === 'number' ? field.type : 'text'
      const initial = previous?.type === type ? previous.value : selected === c.driver ? c.options?.[field.key] : undefined
      const target = type === 'checkbox' ? checks : inputs
      target.push(connectionDriverFieldMarkup(field, initial))
    }
    root.querySelector('[data-el=driver-fields]').innerHTML = inputs.join('')
    root.querySelector('[data-el=driver-checks]').innerHTML = checks.join('')
    setHint('idle')
  }
  const read = () => {
    const driver = get('driver').value, file = driverDescriptor(driver)?.transport === 'file', options = kvToOptions(kvRows)
    for (const key of privateOptions) {
      if (Object.hasOwn(c.options || {}, key)) options[key] = c.options[key]
      else delete options[key]
    }
    for (const field of root.querySelectorAll('[data-driver-option]')) {
      if (field.type === 'checkbox') options[field.dataset.driverOption] = field.checked
      else if (field.value.trim()) options[field.dataset.driverOption] = field.type === 'number' ? Number(field.value) : field.value.trim()
    }
    const groupId = get('groupId')?.value || undefined
    return {
      ...c, driver, dialect: driver, icon: pickedIcon || undefined, name: get('name').value.trim(),
      host: file ? '' : get('host').value.trim(), port: file || !get('port').value ? undefined : Number(get('port').value),
      database: file ? '' : get('database').value.trim(), username: file ? '' : get('username').value.trim(),
      fileHandleId: file ? c.fileHandleId : undefined, fileLabel: file ? get('fileLabel').value : undefined,
      groupId, readOnly: get('readOnly').checked, favorite: get('favorite').checked, note: get('note').value.trim(), options,
    }
  }
  const validate = (form) => {
    if (!form.name) return ['name', '请填写连接名称']
    if (form.groupId && !state.connectionGroups.some(group => group.id === form.groupId)) return ['groupId', '分组已删除，请重新选择']
    const descriptor = driverDescriptor(form.driver)
    if (!descriptor) return ['driver', '驱动不可用，请在驱动市场检查安装状态']
    if (descriptor.transport === 'file') { if (!form.fileHandleId && !form.fileLabel && form.database !== ':memory:') return ['fileLabel', '请选择并授权数据库文件'] }
    else if (!form.host && !form.options.uri && !form.options.endpoint && !form.options.connectString) return ['host', '请填写主机或连接 URI']
    if (form.port !== undefined && (!Number.isInteger(form.port) || form.port < 1 || form.port > 65535)) return ['port', '请输入 1 到 65535 之间的整数端口']
    for (const key of ['uri', 'endpoint']) if (form.options[key]) { let parsed; try { parsed = new URL(form.options[key]) } catch { return ['host', `${key === 'uri' ? '连接 URI' : 'HTTP 端点'}格式不正确`] } if (parsed.password || [...parsed.searchParams.keys()].some((name) => /password|token|secret|api.?key/i.test(name))) return ['host', '连接地址中不能包含密码或 Token，请移至凭据字段'] }
    if (Object.keys(form.options).some((key) => /password|token|secret|api.?key|^(file|filePath|sqlitePath)$/i.test(key))) return ['name', '高级选项不能保存密码、Token 或本地文件路径，请使用对应授权字段']
    return null
  }
  const beforeClose = async () => {
    if (closed) return
    if (submitting || creatingGroup) {
      setHint('busy', '请等待当前操作完成')
      return false
    }
    if (dirty && !await rt.ui.requestDialog({ title: '放弃连接配置草稿？', message: '当前填写的内容还没有保存，关闭后不会保留。', confirm: '放弃草稿' })) return false
    return true
  }
  const close = async () => {
    if (await beforeClose() === false) return
    if (closed) return
    dirty = false
    closed = true
    onClose?.()
  }
  root.querySelectorAll('[data-act=close]').forEach((button) => { button.onclick = () => void close() })
  const addGroup = root.querySelector('[data-act=new-group]')
  addGroup.onclick = async () => {
    if (closed || submitting || creatingGroup) return
    creatingGroup = true
    try {
      const result = await rt.ui.requestGroupDialog()
      if (!result || closed) return
      const group = await createConnectionGroup(result.name, result.icon)
      if (closed) return
      const select = get('groupId')
      select.replaceChildren(new Option('未分组', ''), ...state.connectionGroups.map(item => new Option(item.name, item.id)))
      select.value = group.id
      select.dispatchEvent(new Event('change', { bubbles: true }))
      rt.side?.render()
      const trigger = select.parentElement.querySelector('.pk-select-trigger')
      if (document.activeElement === addGroup) (trigger || select).focus()
    } catch (error) {
      if (!closed) fail(pluginErrorMessage(error, '分组创建失败，请重试。'))
    } finally {
      creatingGroup = false
    }
  }
  root.querySelector('[data-act=driver-market]')?.addEventListener('click', () => void rt.ui.showDriverMarket(async () => {
    if (closed || dialects === state.runtime.dialects) return
    const select = get('driver'), selected = select.value
    rememberDriverDraft()
    dialects = state.runtime.dialects
    select.replaceChildren(...dialects.map(driver => new Option(driver.label || driver.id, driver.id)))
    if (!driverDescriptor(selected)) {
      const placeholder = new Option('请选择数据库类型', '')
      placeholder.disabled = true
      select.prepend(placeholder)
      get('port').value = ''
    }
    select.value = driverDescriptor(selected) ? selected : ''
    selectedDriver = select.value
    sync(driverDrafts.get(selectedDriver)?.options)
  }))
  root.querySelector('[data-act=kv-add]').onclick = () => {
    kvRows.push({ key: '', value: '' }); markChanged(); renderKv()
    root.querySelector(`[data-index="${kvRows.length - 1}"][data-part="key"]`)?.focus()
  }
  get('driver').onchange = () => {
    rememberDriverDraft()
    selectedDriver = get('driver').value
    const draft = driverDrafts.get(selectedDriver)
    get('port').value = draft?.port ?? driverDescriptor(selectedDriver)?.defaultPort ?? ''
    sync(draft?.options)
    syncIconPreview()
  }
  // 图标：上传自定义图标或恢复驱动内置图标
  const syncIconPreview = () => {
    const preview = root.querySelector('[data-el=icon-preview]')
    if (preview) preview.innerHTML = connectionIcon(get('driver').value, pickedIcon)
  }
  root.querySelector('[data-act=pick-icon]').onclick = async () => {
    const data = await pickIconDataUrl()
    if (!data || closed) return
    pickedIcon = data
    syncIconPreview()
    dirty = true
  }
  root.querySelector('[data-act=reset-icon]').onclick = () => {
    if (!pickedIcon) return
    pickedIcon = ''
    syncIconPreview()
    dirty = true
  }
  get('readOnly').onchange = () => {
    if (!c.fileHandleId && !get('fileLabel').value) return
    c.fileHandleId = undefined
    c.createIfMissing = false
    get('fileLabel').value = ''
    setHint('warning', '只读状态已变化，请重新选择数据库文件')
  }
  const pickFile = async create => {
    const readOnly = get('readOnly').checked
    try {
      const picked = await DbHost.pickSqliteFile(create ? { createIfMissing: true } : { readOnly })
      if (!picked?.id || closed || get('readOnly').checked !== readOnly) return
      c.fileHandleId = picked.id
      c.createIfMissing = create
      if (create) get('readOnly').checked = false
      get('fileLabel').value = picked.displayPath || picked.name
      markChanged()
    } catch (error) { if (!closed) fail(pluginErrorMessage(error, '无法选择文件，请重试。')) }
  }
  root.querySelector('[data-act=create-sqlite]').onclick = () => pickFile(true)
  root.querySelector('[data-act=pick-sqlite]').onclick = () => pickFile(false)
  root.querySelector('[data-act=clear-secret]')?.addEventListener('click', (event) => {
    const button = event.currentTarget
    clearSecretPending = true
    markChanged()
    button.disabled = true
    button.textContent = '保存后清除'
    const secret = get('secret')
    secret.value = ''
    secret.removeAttribute('placeholder')
    setHint('warning', '保存时将清除原密码，取消可保留')
    secret.focus()
  })
  const submit = async test => {
    if (submitting || creatingGroup || closed) return
    const ticket = requestRevision
    const controls = []
    try {
      const form = read()
      delete form.filePath
      delete form.sqlitePath
      const invalid = validate(form)
      if (invalid) {
        const field = get(invalid[0])
        const trigger = field?.parentElement.querySelector('.pk-select-trigger') || field
        trigger?.setAttribute('aria-invalid', 'true')
        fail(invalid[1])
        trigger?.focus()
        return
      }
      // 测试时允许继续修改，保存时锁住写入快照。原本锁定的驱动和凭据按钮保持各自状态。
      submitting = true
      const scope = test ? footer : root
      controls.push(...scope.querySelectorAll('input:enabled, select:enabled, textarea:enabled, button:enabled'))
      if (test) controls.push(addGroup)
      controls.forEach(control => { control.disabled = true })
      // 切到文件驱动后，网络连接草稿中的密码只保留在输入框内。
      const newSecret = driverDescriptor(form.driver)?.transport === 'file' ? '' : get('secret').value
      if (test) {
        if (clearSecretPending) form.secretRef = ''
        setHint('busy', '正在测试连接…')
        const result = await DbHost.test(toConnectionInput(form, newSecret ? { ephemeralSecret: newSecret } : {}))
        if (ticket !== requestRevision || closed) {
          if (!closed) setHint('idle', '配置已修改，请重新测试')
          return
        }
        if (!result?.ok) throw new Error(result?.message || '连接失败')
        const version = result.version ? ` · ${result.version}` : ''
        setHint('success', `连接成功${version}`)
      } else {
        setHint('busy', '正在保存…')
        if (existing) {
          const sessions = state.sessions.filter(session => session.connectionId === existing.id)
          if (sessions.some(session => session.transactionActive)) throw new Error('此连接仍有事务，请先提交或回滚后再修改配置')
          if (sessions.some(session => state.runtime.activeQuery?.consoleId === session.id || state.runtime.activeQuery?.consoleIds?.includes(session.id))) throw new Error('此连接仍有任务，请先等待完成')
          for (const session of sessions) await closeConsole(session)
        }
        const oldSecretRef = c.secretRef
        if (clearSecretPending && !newSecret) form.secretRef = ''
        if (newSecret) { const result = await Vault.set(`conn:${form.id}:auth`, newSecret); form.secretRef = result?.secretRef || result; if (!form.secretRef) throw new Error('凭据库未返回引用，连接未保存'); c.secretRef = form.secretRef; clearSecretPending = false }
        const saved = await saveConnection(form)
        if (clearSecretPending && !newSecret && oldSecretRef) {
          clearSecretPending = false
          try { await Vault.remove(oldSecretRef) } catch { toast('连接已保存，但旧凭据未能从密钥库移除', 'warn') }
        }
        rt.connectionConfigRevisions.set(saved.id, (rt.connectionConfigRevisions.get(saved.id) || 0) + 1)
        invalidateConnectionCompletion(saved.id, '连接配置已保存', false)
        await rt.side?.invalidateConnection?.(saved.id)
        state.selectedConnectionId = saved.id
        toast('连接已保存', 'success')
        if (!closed) { dirty = false; onSaved?.(saved); closed = true; onClose?.(); rt.ui.renderAll() }
      }
    } catch (error) {
      if (!closed && test && ticket !== requestRevision) setHint('idle', '配置已修改，请重新测试')
      else if (!closed) fail(pluginErrorMessage(error, test ? '连接失败，请检查连接配置后重试。' : '连接保存失败，请重试。'))
    } finally {
      submitting = false
      if (!closed) controls.forEach(control => { control.disabled = false })
    }
  }
  footer.querySelector('[data-act=test]').onclick = () => void submit(true)
  footer.querySelector('[data-act=save]').onclick = () => void submit(false)
  const markDirty = event => {
    if (event.target.matches?.('input, select, textarea')) markChanged()
  }
  root.addEventListener('input', markDirty)
  root.addEventListener('change', markDirty, true)
  root.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.isComposing) {
      event.preventDefault(); footer.querySelector('[data-act=save]')?.click()
    }
  })
  renderKv(); sync(); get('name').focus()
  return { close, beforeClose, dispose: () => { closed = true }, root }
}

export async function openConnectionForm(existing, seed) {
  const modal = createDialog({ title: existing ? '编辑连接' : '新建连接', className: 'wb-connection-dialog', content: '<div data-connection-host></div>' })
  const controller = mountConnectionForm(modal.body.querySelector('[data-connection-host]'), existing, seed, {
    onClose: () => modal.close(),
  })
  // 标题栏关闭、Esc 和取消都检查未保存草稿，嵌套的分组弹窗有自己的关闭流程。
  const requestClose = event => {
    event.preventDefault()
    event.stopImmediatePropagation()
    void controller.close()
  }
  modal.dialog.addEventListener('cancel', requestClose)
  modal.dialog.querySelector('[data-dialog-close]').addEventListener('click', requestClose, true)
  modal.dialog.addEventListener('close', () => controller.dispose(), { once: true })
  return controller
}

export function optionsToKv(options) {
  const obj = options && typeof options === 'object' && !Array.isArray(options) ? options : {}
  return Object.entries(obj).map(([k, v]) => ({
    key: String(k),
    value: typeof v === 'string' ? v : JSON.stringify(v)
  }))
}

export function kvToOptions(rows) {
  const out = {}
  for (const r of rows || []) {
    const k = String(r.key || '').trim()
    if (!k) continue
    const raw = String(r.value ?? '')
    let val = raw
    if (raw === 'true') val = true
    else if (raw === 'false') val = false
    else if (/^[\[{]/.test(raw.trim())) { try { val = JSON.parse(raw) } catch { val = raw } }
    else if (raw !== '' && !Number.isNaN(Number(raw)) && /^-?\d+(\.\d+)?$/.test(raw)) val = Number(raw)
    out[k] = val
  }
  return out
}
