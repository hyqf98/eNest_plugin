/**
 * app/profile-form.js — 连接表单主流程：打开/回填、认证与代理字段联动、已存凭据的清除、
 * 读取草稿、测试连接、保存
 *
 * 保存与测试共用同一份 readConnectionDraft，保证两者的路由/认证不会分叉。
 * 表单模式（create/edit）是本模块私有状态；当前档案 id 在 core.state.formProfileId。
 * 跳板机区块与私钥字段工具在 jump-form.js。
 */
import { $, api, store, state, toast, err, isPerm, confirmDialog } from './core.js'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { renderTopStatus, updateFab } from './render.js'
import { renderLeft } from './render-tree.js'
import { buildConnectPayload, completePayloadCredentials } from './connections.js'
import { GROUP_NEW_SENTINEL, closeDropdown, syncSelectLabels, setGroupSelectValue } from './dropdown.js'
import { setColorValue, setColorPopOpen } from './color-picker.js'
import { initJumpFormFields, currentJumpDraft, setKeyField, updateJumpAuthFields } from './jump-form.js'
import { normalizeHexColor } from '../services/color.js'

let formMode = null
let returnFocus = null

/** 总览与新建连接共用地址识别，只拆分用户名、主机与端口。 */
function connectionTarget(text) {
  if (!text) return null
  const match = /^(?:ssh:\/\/)?(?:([\w.-]+)@)?(?:([\w.-]+)|\[([\da-f:]+)\])(?::(\d{1,5}))?$/i.exec(text)
  if (!match || (match[4] && (Number(match[4]) < 1 || Number(match[4]) > 65535))) return null
  return { username: match[1], host: match[2] || match[3], port: match[4] }
}

export function pasteConnectionTarget(event) {
  const host = event.currentTarget
  if (formMode !== 'create' || host.selectionEnd - host.selectionStart !== host.value.length) return
  const text = event.clipboardData?.getData('text/plain').trim()
  const target = connectionTarget(text)
  if (!target || target.host === text) return
  event.preventDefault()
  host.value = target.host
  if (target.username) $('f-username').value = target.username
  if (target.port) $('f-port').value = target.port
  if (!$('f-name').value.trim()) $('f-name').value = host.value
  host.dispatchEvent(new Event('input', { bubbles: true }))
}

export function openProfileForm(profile, address = '') {
  const target = !profile && typeof address === 'string' && address.trim() ? connectionTarget(address.trim()) : null
  if (!profile && typeof address === 'string' && address.trim() && !target) {
    toast('请输入主机名或 用户名@主机:端口，端口范围为 1 到 65535。', 'warn')
    return
  }
  returnFocus = document.activeElement
  formMode = profile ? 'edit' : 'create'
  state.formProfileId = profile ? profile.id : null
  const p = profile || {
    id: '',
    name: target?.host || '',
    host: target?.host || '',
    port: target?.port || 22,
    username: target?.username || '',
    authType: 'password',
    privateKeyHint: '',
    secretRef: '',
    jump: {},
    keepAliveSec: 30,
    timeoutMs: 20000,
    term: 'xterm-256color',
    cols: 120,
    rows: 32,
    env: 'dev',
    color: '',
    groupId: store.findGroup(store.state.ui.selectedGroupId)?.id || '',
    note: '',
    fingerprintPolicy: 'tofu',
  }

  $('form-title').textContent = profile ? '编辑连接' : '新建连接'
  $('f-name').value = p.name || ''
  $('f-host').value = p.host || ''
  $('f-host').placeholder = profile ? '主机名或地址' : '可粘贴 用户名@主机:端口'
  $('f-port').value = p.port || 22
  $('f-username').value = p.username || ''
  $('f-auth').value = p.authType || 'password'
  setKeyField($('f-keypath'), p)
  $('f-proxy-type').value = p.proxy?.type || ''
  $('f-proxy-host').value = p.proxy?.host || ''
  $('f-proxy-port').value = p.proxy?.port || 1080
  $('f-proxy-user').value = p.proxy?.username || ''
  $('f-proxy-password').value = ''
  updateProxyFields(p)
  $('f-tags').value = (p.tags || []).join(', ')
  $('f-favorite').checked = !!p.favorite
  $('f-monitor').checked = store.state.ui.monitorOff?.[p.id] !== true
  $('f-jumps').value = (p.jumps || []).map(hop => store.state.profiles.find(x => x.host === hop.host && x.username === hop.username && Number(x.port || 22) === Number(hop.port || 22))?.name || `${hop.username}@${hop.host}:${hop.port || 22}`).join('\n')
  $('f-password').value = ''
  $('f-passphrase').value = ''
  $('f-env').value = p.env || 'dev'
  setColorValue(p.color || '')
  $('f-note').value = p.note || ''
  $('f-keepalive').value = p.keepAliveSec || 30
  $('f-timeout').value = p.timeoutMs || 20000
  $('f-term').value = p.term || 'xterm-256color'
  $('f-cols').value = p.cols || 120
  $('f-rows').value = p.rows || 32
  $('f-fp').value = p.fingerprintPolicy || 'tofu'
  $('f-form-error').classList.remove('show')
  $('form-test-status').textContent = ''
  setColorPopOpen(false)
  $('form-metadata').open = !!(profile && (p.env === 'prod' || p.color || p.tags?.length || p.note || p.favorite))
  $('adv-block').open = false
  $('adv-block').querySelector('.ssh-inline-help').open = false

  updateAuthFields()
  const gid = p.groupId || ''
  $('f-group').dataset.former = gid
  setGroupSelectValue(gid)
  initJumpFormFields(p.jump || null)
  $('form-root').classList.add('show')
  $('form-root').querySelector('.modal-body').scrollTop = 0
  // 回填走原生 .value，kit 触发器标签需要显式同步
  syncSelectLabels()
  const firstField = target ? (target.username ? 'f-password' : 'f-username') : 'f-name'
  $(firstField).focus({ preventScroll: true })
}

/** 已保存凭据的提示与「清除」按钮：按认证方式切换密码 / 私钥口令 */
export function updateSecretState(auth) {
  const keyAuth = auth === 'key'
  const field = keyAuth ? 'passphrase' : 'password'
  const label = keyAuth ? '私钥口令' : '密码'
  const stateEl = $(field + '-secret-state'), hint = $(field + '-secret-hint')
  const profile = state.formProfileId ? store.findProfile(state.formProfileId) : null
  const saved = !!profile?.secretRef && (profile.authType || 'password') === auth
  // 新建连接时没有已存凭据，「未保存密码」是句废话；只有编辑已有连接才提示留空保留。
  hint.textContent = saved ? `${label}已保存，留空保留` : ''
  stateEl.hidden = !saved
  stateEl.querySelector('button')?.remove()
  if (!saved) return
  const clear = document.createElement('button')
  clear.type = 'button'
  clear.className = 'btn sm danger'
  clear.textContent = `清除${label}`
  clear.onclick = async () => {
    const current = store.findProfile(profile.id)
    if (state.formProfileId !== profile.id || current?.secretRef !== profile.secretRef) return
    try { await api.vaultRemove(current.secretRef) }
    catch { /* ignore */ }
    const latest = store.findProfile(profile.id)
    if (latest?.secretRef === current.secretRef) await store.upsertProfile({ ...latest, secretRef: undefined })
    if (state.formProfileId === profile.id && $('f-auth').value === auth && $('form-root').classList.contains('show')) {
      $('f-' + field).focus({ preventScroll: true })
      updateSecretState(auth)
    }
  }
  stateEl.append(clear)
}

export function updateAuthFields() {
  const auth = $('f-auth').value
  $('f-keypath-wrap').hidden = auth !== 'key'
  $('f-password-wrap').hidden = auth !== 'password'
  $('f-passphrase-wrap').hidden = auth !== 'key'
  const help = $('f-auth-help')
  help.textContent = auth === 'agent' ? '使用系统 SSH Agent，连接时由宿主单独请求授权。'
    : auth === 'keyboard-interactive' ? '连接时按服务器提示输入，不在此处保存认证信息。' : ''
  help.hidden = !help.textContent
  if (auth === 'password' || auth === 'key') updateSecretState(auth)
  updateJumpAuthFields()
}

export function updateProxyFields(profile) {
  $('f-proxy-fields').hidden = !$('f-proxy-type').value
  const current = profile || (state.formProfileId ? store.findProfile(state.formProfileId) : null)
  const root = $('proxy-secret-state')
  root.replaceChildren()
  const text = document.createElement('span'); text.textContent = current?.proxy?.secretRef ? '代理密码已保存' : '未保存代理密码'
  root.append(text)
  if (current?.proxy?.secretRef) {
    const clear = document.createElement('button'); clear.type = 'button'; clear.className = 'btn sm danger'; clear.textContent = '清除代理密码'
    clear.onclick = async () => {
      try {
        await api.vaultRemove(current.proxy.secretRef)
        const latest = store.findProfile(current.id)
        if (latest) store.upsertProfile({ ...latest, proxy: { ...latest.proxy, secretRef: undefined } })
        updateProxyFields()
      } catch (error) { toast('清除失败：' + err(error), 'error') }
    }
    root.append(clear)
  }
}

export async function browseLocalFile(inputEl) {
  try {
    const picked = await api.pickLocalFile({ kind: 'file', access: 'read' })
    if (picked?.id && inputEl) {
      inputEl.value = picked.displayPath || picked.name
      inputEl.dataset.handleId = picked.id
      return picked.id
    }
  } catch (error) { toast(err(error), 'error') }
  return null
}

// Saving and testing share the same connection draft so their route/auth never diverge.
export function readConnectionDraft(id, existing) {
  const username = $('f-username').value.trim(), authType = $('f-auth').value
  const port = Number($('f-port').value || 22)
  if (!$('f-port').validity.valid || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('端口应为 1 到 65535 之间的整数。')
  }
  const jumpNames = $('f-jumps').value.split('\n').map(x => x.trim()).filter(Boolean)
  const jumps = jumpNames.map(name => {
    const item = store.state.profiles.find(p => p.id !== id && p.name === name) || existing?.jumps?.find(h => `${h.username}@${h.host}:${h.port || 22}` === name)
    return item ? { host: item.host, port: item.port, username: item.username, authType: item.authType, privateKeyHandleId: item.privateKeyHandleId, privateKeyHint: item.privateKeyHint, secretRef: item.secretRef } : null
  })
  if (jumps.length > 8 || jumps.some(x => !x)) throw new Error('跳板链最多 8 层，每行必须匹配一个已有连接名称。')
  let proxy
  const type = $('f-proxy-type').value
  if (type) {
    const host = $('f-proxy-host').value.trim(), port = Number($('f-proxy-port').value), proxyUser = $('f-proxy-user').value.trim()
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('请填写代理主机和有效端口（1–65535）。')
    const old = existing?.proxy
    const sameCredentialScope = old?.host === host && old?.port === port && old?.type === type && old?.username === proxyUser
    proxy = { type, host, port, username: proxyUser, secretRef: proxyUser && sameCredentialScope ? old.secretRef : undefined }
  }
  return {
    id, host: $('f-host').value.trim(), port, username, authType,
    secretRef: (existing?.authType || 'password') === authType ? existing?.secretRef : undefined,
    privateKeyHandleId: $('f-keypath').dataset.handleId || undefined, privateKeyHint: $('f-keypath').value || undefined,
    keepAliveSec: Number($('f-keepalive').value) || 30, timeoutMs: Number($('f-timeout').value) || 20000,
    term: $('f-term').value.trim() || 'xterm-256color', cols: Number($('f-cols').value) || 120, rows: Number($('f-rows').value) || 32,
    fingerprintPolicy: $('f-fp').value || 'tofu', jump: currentJumpDraft(username, existing?.jump?.secretRef) || undefined,
    jumps: jumps.length ? jumps : undefined, proxy,
  }
}

/** 「测试连接」：有 ssh.test 走它；宿主没有时 connect + 立即断开作为可达性/认证测试 */
export async function testConnection() {
  const status = $('form-test-status')
  let draft
  try { draft = readConnectionDraft(state.formProfileId || 'draft', state.formProfileId ? store.findProfile(state.formProfileId) : null) }
  catch (error) { status.textContent = pluginErrorMessage(error, '请检查连接配置后重试。'); return }
  if (!draft.host || !draft.username) {
    status.textContent = '请填写主机与用户名'
    return
  }
  if (!api.hasHostSsh()) {
    status.textContent = '功能未就绪'
    return
  }
  status.innerHTML = '<span class="pk-loading-state is-compact">测试中…</span>'
  try {
    const mainSecret = draft.authType === 'key' ? $('f-passphrase').value : draft.authType === 'password' ? $('f-password').value : ''
    const payload = buildConnectPayload(draft)
    if (mainSecret) payload.ephemeralSecret = mainSecret
    if (payload.proxy && $('f-proxy-password').value) payload.proxy.ephemeralSecret = $('f-proxy-password').value
    if (!(await completePayloadCredentials(payload))) { status.textContent = '已取消测试'; return }
    if (api.raw?.ssh?.test) {
      const res = await api.sshTest(payload)
      status.textContent =
        (res?.latencyMs ?? res?.latency ?? '?') +
        ' 毫秒 · ' +
        (res?.fingerprint || '') +
        ' · ' +
        (res?.server || res?.banner || '')
      return
    }
    // 宿主无 ssh.test：connect + 断开 作为可达性/认证测试
    const t0 = Date.now()
    const res = await api.sshConnect(payload)
    const latency = Date.now() - t0
    const sid = res && (res.sessionId || res.id)
    if (sid) {
      try {
        await api.sshDisconnect(sid)
      } catch {
        /* ignore */
      }
    }
    status.textContent =
      latency +
      ' 毫秒 · ' +
      (res?.fingerprint || '连接成功') +
      (res?.serverIdent ? ' · ' + res.serverIdent : '')
  } catch (e) {
    status.textContent = pluginErrorMessage(api.friendlyConnectError(e), '连接失败，请检查地址和登录信息。')
  }
}

export async function saveProfileForm() {
  const errEl = $('f-form-error')
  const name = $('f-name').value.trim()
  const host = $('f-host').value.trim()
  const username = $('f-username').value.trim()
  const env = $('f-env').value
  if (!name || !host || !username) {
    const missing = !name ? 'name' : !host ? 'host' : 'username'
    const labels = { name: '连接名称', host: '主机', username: '用户名' }
    errEl.textContent = '请填写' + labels[missing]
    errEl.classList.add('show')
    $('f-' + missing).focus()
    errEl.scrollIntoView({ block: 'nearest' })
    return
  }
  if (env === 'prod') {
    const dup = store.state.profiles.find(
      (p) => p.id !== state.formProfileId && p.env === 'prod' && p.name === name
    )
    if (dup) {
      const cont = await confirmDialog('生产环境已有同名连接，仍要保存？', {
        title: '名称冲突',
        okText: '仍要保存',
      })
      if (!cont) return
    }
  }

  const existing = state.formProfileId ? store.findProfile(state.formProfileId) : null
  const id = state.formProfileId || store.uid('prof')
  const authType = $('f-auth').value
  const groupId = $('f-group').dataset.value || ''
  if (groupId === GROUP_NEW_SENTINEL) {
    errEl.textContent = '请先完成分组选择'
    errEl.classList.add('show')
    return
  }

  let connection
  try {
    connection = readConnectionDraft(id, existing)
    const issue = store.profileEditIssue(connection)
    if (issue) throw new Error(issue)
  } catch (error) {
    errEl.textContent = pluginErrorMessage(error, '请检查连接配置后重试。')
    errEl.classList.add('show')
    if (!$('f-port').validity.valid) $('f-port').focus()
    errEl.scrollIntoView({ block: 'nearest' })
    return
  }
  const profile = {
    ...(existing || {}),
    id,
    name,
    ...connection,
    env,
    tags: [...new Set($('f-tags').value.split(/[,，]/).map(x => x.trim()).filter(Boolean))],
    favorite: $('f-favorite').checked,
    color: normalizeHexColor($('f-color').value) || undefined,
    groupId,
    note: $('f-note').value.trim() || '',
    fingerprintPolicy: $('f-fp').value || 'tofu',
    lastConnectedAt: existing?.lastConnectedAt,
  }

  try {
    const proxyPassword = $('f-proxy-password').value
    if (profile.proxy?.username && proxyPassword) {
      if (!api.hasVault()) throw new Error('功能未就绪，无法保存代理密码')
      const result = await api.vaultSet('profile:' + id + ':proxy', proxyPassword)
      if (!result.secretRef) throw new Error('代理密码保存失败')
      profile.proxy.secretRef = result.secretRef
    }
    if (authType === 'password') {
      const pw = $('f-password').value
      if (pw) {
        if (!api.hasVault()) {
          errEl.textContent = '功能未就绪，无法保存密码'
          errEl.classList.add('show')
          return
        }
        const { secretRef } = await api.vaultSet('profile:' + id + ':auth', pw)
        if (!secretRef) throw new Error('密码保存失败')
        // 只存 secretRef，不落明文
        profile.secretRef = secretRef
      }
    } else if (authType === 'key') {
      const pp = $('f-passphrase').value
      if (pp) {
        if (!api.hasVault()) {
          errEl.textContent = '功能未就绪，无法保存密钥口令'
          errEl.classList.add('show')
          return
        }
        const { secretRef } = await api.vaultSet('profile:' + id + ':auth', pp)
        if (!secretRef) throw new Error('密钥口令保存失败')
        profile.secretRef = secretRef
      }
    }
  } catch (e) {
    if (isPerm(e)) errEl.textContent = '功能未就绪：无保存密码权限'
    else errEl.textContent = pluginErrorMessage(e, '密码保存失败，请稍后重试。')
    errEl.classList.add('show')
    return
  }

  delete profile.password
  delete profile.passphrase

  const monitor = $('f-monitor').checked
  if (!await store.upsertProfile(profile)) return
  const monitorOff = { ...store.state.ui.monitorOff }
  if (monitor) delete monitorOff[id]
  else monitorOff[id] = true
  closeProfileForm()
  store.setUi({ selectedProfileId: id, selectedGroupId: groupId, monitorOff })
  renderLeft()
  renderTopStatus()
  updateFab()
  toast(formMode === 'edit' ? '已保存' : '已创建', 'success')
}

/** 关闭表单（取消按钮） */
export function closeProfileForm() {
  closeDropdown()
  $('form-root').classList.remove('show')
  if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
  returnFocus = null
}
