/**
 * app/jump-form.js — 连接表单的跳板机区块：认证字段显隐、私钥字段回填、从已有连接选跳板或手动填写、
 * 读取当前跳板草稿
 *
 * "当前正在编辑的档案 id"在 core.state.formProfileId，用于把自己排除在可选跳板之外。
 * 跳板下拉用 dropdown.JUMP_MANUAL_SENTINEL 区分"手动填写"与"选中某个已保存连接"。
 */
import { $, api, store, state } from './core.js'
import { JUMP_MANUAL_SENTINEL, syncSelectLabels } from './dropdown.js'

export function updateJumpAuthFields() {
  const auth = $('f-jump-auth')?.value || 'password'
  const wrap = $('f-jump-keypath-wrap')
  if (wrap) wrap.style.display = auth === 'key' ? '' : 'none'
}

/* ========== 跳板机：从已有连接选择 + 手动微调 ========== */
function setJumpSelectValue(id, label) {
  const btn = $('f-jump-profile')
  if (!btn) return
  btn.dataset.value = id || ''
  const lab = btn.querySelector('.cs-label')
  if (lab) lab.textContent = label || '不使用跳板'
}

function clearJumpFields() {
  if ($('f-jump-host')) $('f-jump-host').value = ''
  if ($('f-jump-port')) $('f-jump-port').value = 22
  if ($('f-jump-user')) $('f-jump-user').value = ''
  if ($('f-jump-auth')) $('f-jump-auth').value = 'password'
  setKeyField($('f-jump-keypath'), {})
  updateJumpAuthFields()
  syncSelectLabels()
}

function fillJumpFromProfile(jp) {
  if (!jp) return
  $('f-jump-host').value = jp.host || ''
  $('f-jump-port').value = jp.port || 22
  $('f-jump-user').value = jp.username || ''
  const auth = jp.authType || (jp.privateKeyHandleId || jp.privateKeyHint ? 'key' : 'password')
  $('f-jump-auth').value = auth
  setKeyField($('f-jump-keypath'), jp)
  updateJumpAuthFields()
  syncSelectLabels()
}

function matchJumpProfile(jump) {
  if (!jump || !jump.host) return null
  if (jump.profileId) {
    const byId = store.findProfile(jump.profileId)
    if (byId && byId.id !== state.formProfileId) return byId
  }
  return (
    store.state.profiles.find(
      (p) =>
        p.id !== state.formProfileId &&
        p.host === jump.host &&
        (Number(p.port) || 22) === (Number(jump.port) || 22) &&
        (!jump.username || p.username === jump.username)
    ) || null
  )
}

export function initJumpFormFields(jump) {
  const matched = matchJumpProfile(jump)
  if (!jump || !jump.host) {
    setJumpSelectValue('', '不使用跳板')
    clearJumpFields()
    return
  }
  $('f-jump-host').value = jump.host || ''
  $('f-jump-port').value = jump.port || 22
  $('f-jump-user').value = jump.username || ''
  $('f-jump-auth').value = jump.authType || (jump.privateKeyHandleId || jump.privateKeyHint ? 'key' : 'password')
  setKeyField($('f-jump-keypath'), jump)
  updateJumpAuthFields()
  syncSelectLabels()
  if (matched) setJumpSelectValue(matched.id, matched.name || '跳板连接')
  else setJumpSelectValue(JUMP_MANUAL_SENTINEL, '手动填写')
}

export function jumpSelectItems() {
  const items = [
    { id: '', label: '不使用跳板', hint: '' },
    { id: JUMP_MANUAL_SENTINEL, label: '手动填写…', hint: '' },
  ]
  for (const p of store.state.profiles) {
    if (p.id === state.formProfileId) continue
    const hint = (p.username || '') + '@' + (p.host || '')
    items.push({ id: p.id, label: p.name || p.host || p.id, hint, color: p.color || '' })
  }
  return items
}

export function handleJumpSelect(id) {
  if (id === '') {
    setJumpSelectValue('', '不使用跳板')
    clearJumpFields()
    return
  }
  if (id === JUMP_MANUAL_SENTINEL) {
    setJumpSelectValue(JUMP_MANUAL_SENTINEL, '手动填写')
    return
  }
  const jp = store.findProfile(id)
  if (!jp) {
    setJumpSelectValue('', '不使用跳板')
    clearJumpFields()
    return
  }
  setJumpSelectValue(jp.id, jp.name || jp.host)
  fillJumpFromProfile(jp)
}

export function currentJumpDraft(usernameFallback, fallbackSecretRef) {
  const host = $('f-jump-host')?.value.trim() || ''
  if (!host) return null
  const selected = $('f-jump-profile')?.dataset.value || ''
  const jp = selected && selected !== JUMP_MANUAL_SENTINEL ? store.findProfile(selected) : null
  return {
    profileId: jp?.id || undefined,
    host,
    port: Number($('f-jump-port')?.value) || jp?.port || 22,
    username: $('f-jump-user')?.value.trim() || jp?.username || usernameFallback || '',
    authType: $('f-jump-auth')?.value || jp?.authType || (jp?.privateKeyHandleId || jp?.privateKeyHint ? 'key' : 'password'),
    privateKeyHandleId: $('f-jump-keypath')?.dataset.handleId || undefined,
    privateKeyHint: $('f-jump-keypath')?.value || undefined,
    secretRef: jp?.secretRef || fallbackSecretRef || undefined,
  }
}

export function setKeyField(inputEl, profile) {
  if (!inputEl) return
  inputEl.value = profile.privateKeyHint || profile.privateKeyPath || ''
  inputEl.dataset.handleId = api.hasLocalFileHandle(profile.privateKeyHandleId) ? profile.privateKeyHandleId : ''
}
