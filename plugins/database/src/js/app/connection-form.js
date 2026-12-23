/**
 * connection-form.js — 新建/编辑连接对话框：驱动字段按描述符动态渲染、SQLite 文件句柄、高级选项 KV 行、凭据写入宿主密钥库、保存前关闭该连接的控制台。
 * 跨文件的 UI 回调经 rt.ui 注入（由 app/boot.js 启动时填充）。
 */

import { rt } from '@db/runtime.js'
import { state, getConnection, saveConnection, uid } from '@db/store.js'
import { DbHost, Vault, toast, toConnectionInput } from '@db/api.js'
import { createDialog } from '@enest/plugin-kit/workbench'
import { driverDescriptor } from '@db/driverDirectory.js'
import { connectionIcon } from '@db/icons.js'
import { pickIconDataUrl } from '@db/iconUpload.js'
import { closeConsole } from '@db/services/console-session.js'
import { invalidateConnectionCompletion } from '@db/services/completion-context.js'
import { connectionFormMarkup, connectionOptionsMarkup, connectionDriverFieldMarkup } from '@db/app/templates/connection-form.js'

export function mountConnectionForm(host, existing, seed, { embedded = false, onClose, onSaved } = {}) {
  let dialects = state.runtime.dialects
  let current = null
  const proxy = { close: () => current?.close(), beforeClose: () => current?.beforeClose(), dispose: () => current?.dispose(), root: host }
  const driver = existing?.driver || seed?.driver || dialects[0]?.id
  if (!driverDescriptor(driver)) {
    host.innerHTML = '<div class="db-task-empty"><strong>所需数据库驱动尚未启用</strong><p>请先在驱动市场安装、启用并授权驱动，再返回连接配置。</p><button type="button" class="btn primary" data-open-market>打开驱动市场</button><button type="button" class="btn" data-close-task>返回</button></div>'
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
  const c = existing ? structuredClone(existing) : { id: uid('conn'), name: '', env: 'dev', options: {}, ...seed, driver, port: seed?.port ?? driverDescriptor(driver)?.defaultPort }
  let pickedIcon = c.icon || ''
  const getFields = id => {
    const declared = driverDescriptor(id)?.connectionFields
    return Array.isArray(declared) ? declared.filter(field => /^[a-z][a-zA-Z0-9_]{0,63}$/.test(field.key) && !/password|secret|token|api.?key|^(file|readOnly|requireConfirm)/i.test(field.key) && typeof field.label === 'string') : []
  }
  const fields = getFields(c.driver)
  let selectedDriver = c.driver
  let closed = false
  let clearSecretPending = false
  let submitting = false
  let dirty = false
  let requestRevision = 0
  const driverDrafts = new Map()
  let kvRows = optionsToKv(Object.fromEntries(Object.entries(c.options || {}).filter(([key]) => !fields.some(field => field.key === key) && !['file', 'filePath', 'sqlitePath'].includes(key))))
  host.innerHTML = connectionFormMarkup(c, dialects, !!(existing || seed), { embedded, groups: state.connectionGroups })
  const root = host.querySelector('.db-connection-page'), footer = root.querySelector('.wb-connection-footer')
  const get = (key) => root.querySelector(`[data-k=${key}]`), hint = footer.querySelector('[data-el=form-hint]'), testResult = root.querySelector('[data-el=test-result]')
  const setTestResult = (kind, title, detail) => {
    if (!testResult) return
    testResult.dataset.state = kind
    testResult.innerHTML = `<strong>${escapeText(title)}</strong><span>${escapeText(detail || '')}</span>`
  }
  const fail = (message, state = 'error') => { hint.textContent = message; hint.classList.add('hint-error'); setTestResult(state, state === 'error' ? '尚未通过' : '需要检查', message) }
  const clearFieldErrors = () => {
    root.querySelectorAll('[aria-invalid=true]').forEach((field) => field.removeAttribute('aria-invalid'))
    root.querySelectorAll('.db-field-error').forEach((node) => node.remove())
  }
  const fieldError = (key, message) => {
    const field = get(key)
    if (!field) { hint.textContent = message; return get('name') }
    field.setAttribute('aria-invalid', 'true')
    const host = field.closest('label, .form-file, .kv-row') || field.parentElement
    const note = document.createElement('span')
    note.className = 'db-field-error'
    note.setAttribute('role', 'alert')
    note.textContent = message
    host.append(note)
    return field
  }
  const renderKv = () => {
    root.querySelector('[data-el=kv]').innerHTML = connectionOptionsMarkup(kvRows)
    root.querySelectorAll('[data-index]').forEach((input) => input.oninput = () => kvRows[input.dataset.index][input.dataset.part] = input.value)
    root.querySelectorAll('[data-remove]').forEach((button) => button.onclick = () => { kvRows.splice(Number(button.dataset.remove), 1); renderKv() })
  }
  const rememberDriverDraft = () => {
    if (!selectedDriver) return
    const options = new Map([...root.querySelectorAll('[data-driver-option]')].map(input => [input.dataset.driverOption, { type: input.type, value: input.type === 'checkbox' ? input.checked : input.value }]))
    driverDrafts.set(selectedDriver, { options, port: get('port').value })
  }
  const sync = (draftFields) => {
    const selected = get('driver').value, descriptor = driverDescriptor(selected), file = descriptor?.transport === 'file'
    const visible = { file, net: !file }
    root.querySelectorAll('[data-f]').forEach((field) => field.hidden = !visible[field.dataset.f])
    root.querySelector('[data-el=driver-field]').classList.toggle('span2', !!file)
    const description = root.querySelector('[data-description]')
    description.textContent = descriptor?.capabilities?.connect?.reason || (!descriptor ? '请选择已启用的数据库驱动。' : '')
    description.hidden = !description.textContent
    root.querySelector('[data-el=driver-fields]').innerHTML = getFields(selected).map(field => {
      const previous = draftFields?.get(field.key)
      const type = field.type === 'checkbox' || field.type === 'number' ? field.type : 'text'
      const initial = previous?.type === type ? previous.value : selected === c.driver ? c.options?.[field.key] : undefined
      return connectionDriverFieldMarkup(field, initial)
    }).join('')
    hint.textContent = ''; hint.classList.remove('hint-error')
  }
  const read = () => {
    const driver = get('driver').value, file = driverDescriptor(driver)?.transport === 'file', options = kvToOptions(kvRows)
    for (const field of root.querySelectorAll('[data-driver-option]')) {
      if (field.type === 'checkbox') options[field.dataset.driverOption] = field.checked
      else if (field.value.trim()) options[field.dataset.driverOption] = field.type === 'number' ? Number(field.value) : field.value.trim()
    }
    const groupId = get('groupId')?.value || undefined
    return { ...c, driver, dialect: driver, icon: pickedIcon || undefined, name: get('name').value.trim(), host: file ? '' : get('host').value.trim(), port: file ? undefined : Number(get('port').value) || undefined, database: file ? '' : get('database').value.trim(), username: file ? '' : get('username').value.trim(), fileHandleId: file ? c.fileHandleId : undefined, fileLabel: file ? get('fileLabel').value : undefined, env: get('env').value, groupId, readOnly: get('readOnly').checked, favorite: get('favorite').checked, note: get('note').value.trim(), options }
  }
  const validate = (form) => {
    if (!form.name) return ['name', '请填写连接名称']
    const descriptor = driverDescriptor(form.driver)
    if (!descriptor) return ['driver', '驱动不可用，请在驱动市场检查安装状态']
    if (descriptor.transport === 'file') { if (!form.fileHandleId && !form.fileLabel && form.database !== ':memory:') return ['fileLabel', '请选择并授权数据库文件'] }
    else if (!form.host && !form.options.uri && !form.options.endpoint && !form.options.connectString) return ['host', '请填写主机或连接 URI']
    if (form.port && (form.port < 1 || form.port > 65535)) return ['port', '端口范围为 1–65535']
    for (const key of ['uri', 'endpoint']) if (form.options[key]) { let parsed; try { parsed = new URL(form.options[key]) } catch { return ['host', `${key === 'uri' ? '连接 URI' : 'HTTP 端点'}格式不正确`] } if (parsed.password || [...parsed.searchParams.keys()].some((name) => /password|token|secret|api.?key/i.test(name))) return ['host', '连接地址中不能包含密码或 Token，请移至凭据字段'] }
    if (Object.keys(form.options).some((key) => /password|token|secret|api.?key|^(file|filePath|sqlitePath)$/i.test(key))) return ['name', '高级选项不能保存密码、Token 或本地文件路径，请使用对应授权字段']
    return null
  }
  const beforeClose = async () => {
    if (closed) return
    if (submitting) {
      hint.textContent = '正在测试或保存，请等待操作完成'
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
    kvRows.push({ key: '', value: '' }); renderKv()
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
    if (!data) return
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
    setTestResult('warning', '需要重新选择文件', '只读状态已变化，请重新授权数据库文件后再保存。')
    dirty = true; requestRevision++
  }
  root.querySelector('[data-act=create-sqlite]').onclick = async () => { try { const picked = await DbHost.pickSqliteFile({ createIfMissing: true }); if (picked?.id) { c.fileHandleId = picked.id; c.createIfMissing = true; get('readOnly').checked = false; get('fileLabel').value = picked.displayPath || picked.name; dirty = true; requestRevision++ } } catch (error) { fail(error.message) } }
  root.querySelector('[data-act=pick-sqlite]').onclick = async () => { try { const picked = await DbHost.pickSqliteFile({ readOnly: get('readOnly').checked }); if (picked?.id) { c.fileHandleId = picked.id; get('fileLabel').value = picked.displayPath || picked.name; dirty = true; requestRevision++ } } catch (error) { fail(error.message) } }
  root.querySelector('[data-act=clear-secret]')?.addEventListener('click', (event) => {
    const button = event.currentTarget
    clearSecretPending = true
    dirty = true; requestRevision++
    button.disabled = true
    button.textContent = '保存后清除'
    const secret = get('secret')
    secret.value = ''
    secret.removeAttribute('placeholder')
    hint.classList.remove('hint-error')
    hint.textContent = '已标记清除凭据，取消不会改动现有密钥'
    setTestResult('warning', '已标记清除凭据', '保存后才会从宿主密钥库移除；取消不会影响现有连接。')
    secret.focus()
  })
  const submit = async (test, button) => {
    if (submitting) return
    submitting = true
    const ticket = requestRevision
    const fieldControls = !test ? [...root.querySelectorAll('input:not([type=hidden]), select, textarea')] : []
    fieldControls.forEach((control) => { control.disabled = true })
    button.disabled = true; hint.classList.remove('hint-error')
    try {
      clearFieldErrors()
      const form = read(); delete form.filePath; delete form.sqlitePath
      const invalid = validate(form)
      if (invalid) {
        const field = fieldError(invalid[0], invalid[1])
        fail(invalid[1])
        field?.focus?.()
        return
      }
      if (test) {
        if (clearSecretPending) form.secretRef = ''
        hint.textContent = '正在测试连接…'
        setTestResult('testing', '正在测试', `${form.driver} · ${form.host || form.fileLabel || form.database || '默认地址'}`)
        const result = await DbHost.test(toConnectionInput(form, get('secret').value ? { ephemeralSecret: get('secret').value } : {}))
        if (ticket !== requestRevision || closed) {
          if (!closed) { setTestResult('warning', '输入已变化', '旧测试结果已失效，请重新测试。'); hint.textContent = '输入已变化，请重新测试' }
          return
        }
        if (!result?.ok) throw new Error(result?.message || '连接失败')
        const version = result.version ? ` · ${result.version}` : ''
        hint.textContent = `连接成功${version}`
        setTestResult('success', '连接成功', `${form.name || form.driver}${version}`)
      } else {
        hint.textContent = '正在保存…'
        if (existing) {
          const sessions = state.sessions.filter(session => session.connectionId === existing.id)
          if (sessions.some(session => session.transactionActive)) throw new Error('此连接仍有事务，请先提交或回滚后再修改配置')
          if (sessions.some(session => state.runtime.activeQuery?.consoleId === session.id || state.runtime.activeQuery?.consoleIds?.includes(session.id))) throw new Error('此连接仍有任务，请先等待完成')
          for (const session of sessions) await closeConsole(session)
        }
        const oldSecretRef = c.secretRef
        const newSecret = get('secret').value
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
    } catch (error) { if (!closed) fail(error.message || String(error)) } finally { submitting = false; button.disabled = false; if (!closed) fieldControls.forEach((control) => { control.disabled = false }) }
  }
  footer.querySelector('[data-act=test]').onclick = (event) => void submit(true, event.currentTarget)
  footer.querySelector('[data-act=save]').onclick = (event) => void submit(false, event.currentTarget)
  const markDirty = (event) => {
    if (event.target.matches?.('input, select, textarea')) {
      dirty = true; requestRevision++
      if (testResult?.dataset.state === 'success') setTestResult('idle', '输入已变化', '请重新测试当前配置。')
      clearFieldErrors()
    }
  }
  root.addEventListener('input', markDirty)
  root.addEventListener('change', markDirty)
  root.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.isComposing) {
      event.preventDefault(); footer.querySelector('[data-act=save]')?.click()
    }
  })
  renderKv(); sync(); get('name').focus()
  return { close, beforeClose, dispose: () => { closed = true }, root }
}

function escapeText(value) {
  return String(value ?? '').replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]))
}

export async function openConnectionForm(existing, seed) {
  const modal = createDialog({ title: existing ? '编辑连接' : '新建连接', className: 'wb-connection-dialog', content: '<div data-connection-host></div>' })
  const controller = mountConnectionForm(modal.body.querySelector('[data-connection-host]'), existing, seed, {
    onClose: () => modal.close(),
    onSaved: () => modal.close()
  })
  modal.dialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    void controller.beforeClose?.().then((allowed) => { if (allowed !== false) modal.close() })
  })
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
