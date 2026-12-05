/**
 * connection-form.js — 新建/编辑连接对话框：驱动字段按描述符动态渲染、SQLite 文件句柄、高级选项 KV 行、凭据写入宿主密钥库、保存前关闭该连接的控制台。
 * 跨文件的 UI 回调经 rt.ui 注入（由 app/boot.js 启动时填充）。
 */

import { rt } from '@db/runtime.js'
import { state, getConnection, saveConnection, uid } from '@db/store.js'
import { DbHost, Vault, toast, toConnectionInput } from '@db/api.js'
import { createDialog } from '@enest/plugin-kit/workbench'
import { driverDescriptor } from '@db/driverDirectory.js'
import { closeConsole } from '@db/services/console-session.js'
import { invalidateConnectionCompletion } from '@db/services/completion-context.js'
import { connectionFormMarkup, connectionOptionsMarkup, connectionDriverFieldMarkup } from '@db/app/templates/connection-form.js'

export async function openConnectionForm(existing, seed) {
  let dialects = state.runtime.dialects
  const driver = existing?.driver || seed?.driver || dialects[0]?.id
  if (!driverDescriptor(driver)) {
    return rt.ui.offerDriverMarket(driver, async () => {
      if (!(driver ? driverDescriptor(driver) : state.runtime.dialects.length)) return
      if (!existing || getConnection(existing.id) === existing) await openConnectionForm(existing, seed)
    })
  }
  const c = existing ? structuredClone(existing) : { id: uid('conn'), name: '', env: 'dev', options: {}, ...seed, driver, port: seed?.port ?? driverDescriptor(driver)?.defaultPort }
  const getFields = id => {
    const declared = driverDescriptor(id)?.connectionFields
    return Array.isArray(declared) ? declared.filter(field => /^[a-z][a-zA-Z0-9_]{0,63}$/.test(field.key) && !/password|secret|token|api.?key|^(file|readOnly|requireConfirm)/i.test(field.key) && typeof field.label === 'string') : []
  }
  const fields = getFields(c.driver)
  let selectedDriver = c.driver
  const driverDrafts = new Map()
  let kvRows = optionsToKv(Object.fromEntries(Object.entries(c.options || {}).filter(([key]) => !fields.some(field => field.key === key) && !['file', 'filePath', 'sqlitePath'].includes(key))))
  const modal = createDialog({ title: existing ? '编辑连接' : '新建连接', className: 'wb-connection-dialog', content: connectionFormMarkup(c, dialects, !!(existing || seed)) })
  const root = modal.body, footer = root.querySelector('.wb-connection-footer')
  modal.dialog.append(footer)
  const get = (key) => root.querySelector(`[data-k=${key}]`), hint = footer.querySelector('[data-el=form-hint]')
  const fail = (message) => { hint.textContent = message; hint.classList.add('hint-error') }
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
    return { ...c, driver, dialect: driver, name: get('name').value.trim(), host: file ? '' : get('host').value.trim(), port: file ? undefined : Number(get('port').value) || undefined, database: file ? '' : get('database').value.trim(), username: file ? '' : get('username').value.trim(), fileHandleId: file ? c.fileHandleId : undefined, fileLabel: file ? get('fileLabel').value : undefined, env: get('env').value, readOnly: get('readOnly').checked, favorite: get('favorite').checked, note: get('note').value.trim(), options }
  }
  const validate = (form) => {
    if (!form.name) throw new Error('请填写连接名称')
    const descriptor = driverDescriptor(form.driver)
    if (!descriptor) throw new Error('驱动不可用，请在驱动市场检查安装状态')
    if (descriptor.transport === 'file') { if (!form.fileHandleId && !form.fileLabel && form.database !== ':memory:') throw new Error('请选择并授权数据库文件') }
    else if (!form.host && !form.options.uri && !form.options.endpoint && !form.options.connectString) throw new Error('请填写主机、连接 URI 或 HTTP 端点')
    if (form.port && (form.port < 1 || form.port > 65535)) throw new Error('端口范围为 1–65535')
    for (const key of ['uri', 'endpoint']) if (form.options[key]) { let parsed; try { parsed = new URL(form.options[key]) } catch { throw new Error(`${key === 'uri' ? '连接 URI' : 'HTTP 端点'}格式不正确`) } if (parsed.password || [...parsed.searchParams.keys()].some((name) => /password|token|secret|api.?key/i.test(name))) throw new Error('连接地址中不能包含密码或 Token，请移至凭据字段') }
    if (Object.keys(form.options).some((key) => /password|token|secret|api.?key|^(file|filePath|sqlitePath)$/i.test(key))) throw new Error('高级选项不能保存密码、Token 或本地文件路径，请使用对应授权字段')
  }
  footer.querySelector('[data-act=close]').onclick = modal.close
  root.querySelector('[data-act=driver-market]')?.addEventListener('click', () => void rt.ui.showDriverMarket(async () => {
    if (!modal.dialog.open || dialects === state.runtime.dialects) return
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
  root.querySelector('[data-act=kv-add]').onclick = () => { kvRows.push({ key: '', value: '' }); renderKv() }
  get('driver').onchange = () => {
    rememberDriverDraft()
    selectedDriver = get('driver').value
    const draft = driverDrafts.get(selectedDriver)
    get('port').value = draft?.port ?? driverDescriptor(selectedDriver)?.defaultPort ?? ''
    sync(draft?.options)
  }
  get('readOnly').onchange = () => { c.fileHandleId = undefined }
  root.querySelector('[data-act=create-sqlite]').onclick = async () => { try { const picked = await DbHost.pickSqliteFile({ createIfMissing: true }); if (picked?.id) { c.fileHandleId = picked.id; c.createIfMissing = true; get('readOnly').checked = false; get('fileLabel').value = picked.displayPath || picked.name } } catch (error) { fail(error.message) } }
  root.querySelector('[data-act=pick-sqlite]').onclick = async () => { try { const picked = await DbHost.pickSqliteFile({ readOnly: get('readOnly').checked }); if (picked?.id) { c.fileHandleId = picked.id; get('fileLabel').value = picked.displayPath || picked.name } } catch (error) { fail(error.message) } }
  footer.querySelector('[data-act=clear-secret]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget
    button.disabled = true
    try {
      await Vault.remove(c.secretRef)
      c.secretRef = ''
      const secret = get('secret')
      secret.removeAttribute('placeholder')
      hint.classList.remove('hint-error')
      hint.textContent = '已清除保存的凭据'
      if (modal.dialog.open) (secret.offsetParent ? secret : get('name')).focus()
      button.remove()
    } catch (error) {
      button.disabled = false
      fail(`清除失败：${error.message}`)
    }
  })
  const submit = async (test, button) => {
    button.disabled = true; hint.classList.remove('hint-error')
    try {
      const form = read(); delete form.filePath; delete form.sqlitePath; validate(form)
      if (test) { hint.textContent = '正在测试连接…'; const result = await DbHost.test(toConnectionInput(form, get('secret').value ? { ephemeralSecret: get('secret').value } : {})); if (!result?.ok) throw new Error(result?.message || '连接失败'); hint.textContent = `连接成功 ${result.version || ''}` }
      else {
        hint.textContent = '正在保存…'
        if (existing) {
          const sessions = state.sessions.filter(session => session.connectionId === existing.id)
          if (sessions.some(session => session.transactionActive)) throw new Error('此连接仍有事务，请先提交或回滚后再修改配置')
          if (sessions.some(session => state.runtime.activeQuery?.consoleId === session.id || state.runtime.activeQuery?.consoleIds?.includes(session.id))) throw new Error('此连接仍有任务，请先等待完成')
          for (const session of sessions) await closeConsole(session)
        }
        if (get('secret').value) { const result = await Vault.set(`conn:${form.id}:auth`, get('secret').value); form.secretRef = result?.secretRef || result; if (!form.secretRef) throw new Error('凭据库未返回引用，连接未保存'); c.secretRef = form.secretRef }
        const saved = await saveConnection(form)
        rt.connectionConfigRevisions.set(saved.id, (rt.connectionConfigRevisions.get(saved.id) || 0) + 1)
        invalidateConnectionCompletion(saved.id, '连接配置已保存', false)
        await rt.side?.invalidateConnection?.(saved.id)
        state.selectedConnectionId = saved.id; modal.close(); rt.ui.renderAll(); toast('连接已保存', 'success')
      }
    } catch (error) { fail(error.message || String(error)) } finally { button.disabled = false }
  }
  footer.querySelector('[data-act=test]').onclick = (event) => void submit(true, event.currentTarget)
  footer.querySelector('[data-act=save]').onclick = (event) => void submit(false, event.currentTarget)
  renderKv(); sync(); get('name').focus()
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
