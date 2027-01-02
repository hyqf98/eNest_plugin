/**
 * form.js — 新建/编辑连接抽屉（connectionFields 描述符驱动）
 * - 类型宫格按 kinds 注册表渲染；字段组 = 驱动 connectionFields 声明（schema 驱动）
 * - 密码只进 vault：vaultSlot=primary → mw:{connId}；其它 → mw:{connId}:{slot}
 * - 测试连接：临时 config + ephemeralSecret → api.testConnection
 * - 编辑不回显密码（placeholder「留空保持不变」）；visibleWhen 控制字段联动显隐
 * - 同一时刻只允许一个抽屉（drawerState）
 */
import { el, runner, helpDisclosure } from '@mw/components.js'
import { createDialog } from '@enest/plugin-kit/workbench'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { kindList, descriptorOf, connectionFieldsOf, pathValue, driverCatalogIssue } from '@mw/kinds.js'
import { CONNECTION_PATTERNS as PATTERNS } from '@mw/constants.js'
import api from '@mw/api.js'
import store from '@mw/store.js'
import { openConnTab, forgetSessionCaps, renderAll } from '@mw/tabs.js'
import { closeNavigation } from '@mw/tree/navigation.js'
import { isHome } from '@mw/tree/state.js'

import { getByPath, setByPath } from './fields.js'
import { connectionActionsTemplate, connectionFormTemplate, renderFieldsHtml } from './templates.js'

let drawerState = null

/** 表单字段可见性：visibleWhen { field, equals, not } */
function fieldVisible(root, field) {
  const cond = field.visibleWhen
  if (!cond) return true
  const control = root.querySelector(`[data-fk="${CSS.escape(cond.field)}"]`)
  if (!control) return false
  const actual = control.getAttribute('role') === 'switch' ? control.getAttribute('aria-checked') === 'true'
    : control.type === 'number' ? control.valueAsNumber : control.value
  const matches = cond.equals === undefined ? Boolean(actual) : actual === cond.equals
  return cond.not ? !matches : matches
}

export function openConnectionDrawer(existing = null, preferredKind = null) {
  if (drawerState?.open) return
  const kinds = kindList()
  if (!kinds.length || existing && !descriptorOf(existing.kind)) {
    void api.toast(driverCatalogIssue()?.title ?? '请先安装并启用所需驱动', 'warn')
    return
  }
  const editing = !!existing
  const fromHome = isHome()
  const c = existing
    ? structuredClone(existing)
    : { id: store.uid('mwc'), kind: descriptorOf(preferredKind)?.kind ?? kinds[0].kind, name: '', env: 'dev', readOnly: false, note: '' }

  const fields = connectionFieldsOf(c.kind)

  const title = editing ? '编辑连接' : '新建连接'
  const content = connectionFormTemplate(kinds, fields, c, editing)
  const { dialog: root, close } = createDialog({ title, content, className: 'drawer', onClose: () => {
    if (drawerState === root) drawerState = null
  } })
  drawerState = root
  const helpList = el('ul')
  const fieldHelp = helpDisclosure('连接参数说明', helpList)
  const fieldHost = root.querySelector('[data-el=kindFields]')
  fieldHost.after(fieldHelp)
  const footer = document.createElement('footer')
  footer.className = 'mw-dialog-footer connection-actions'
  footer.innerHTML = connectionActionsTemplate(fromHome)
  root.append(footer)
  let backdropPointer = false
  const onBackdrop = ({ target, clientX, clientY }) => {
    const { left, top, right, bottom } = root.getBoundingClientRect()
    return target === root && (clientX < left || clientX >= right || clientY < top || clientY >= bottom)
  }
  root.addEventListener('pointerdown', event => { backdropPointer = onBackdrop(event) })
  root.addEventListener('click', event => {
    if (backdropPointer && onBackdrop(event)) close()
    backdropPointer = false
  })

  const setTip = (value, type = '') => {
    const el = root.querySelector('[data-el=testTip]')
    el.textContent = type === 'err' ? pluginErrorMessage(value, '连接操作失败，请检查连接配置后重试。') : value
    el.dataset.state = type
    el.hidden = !el.textContent
  }

  root.querySelector('[data-act=cancel]').addEventListener('click', close)

  // 草稿仅保留在当前弹窗中。切换驱动后，凭据需要重新填写。
  const drafts = new Map()
  let revision = 0
  const invalidateTest = () => {
    revision++
    setTip('')
  }
  root.querySelector('[data-el=typeSeg]').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-kind]')
    if (!btn || btn.dataset.kind === c.kind) return
    const draft = {}
    for (const field of connectionFieldsOf(c.kind)) {
      if (field.type === 'password') continue
      const control = fieldHost.querySelector('[data-fk="' + CSS.escape(field.key) + '"]')
      if (!control) continue
      setByPath(draft, field, field.type === 'switch' ? control.classList.contains('on') : control.value)
    }
    drafts.set(c.kind, draft)
    invalidateTest()
    c.kind = btn.dataset.kind
    root.querySelectorAll('[data-el=typeSeg] button').forEach(button => button.setAttribute('aria-pressed', String(button === btn)))
    const values = drafts.get(c.kind) ?? {}
    if (existing?.kind === c.kind) {
      for (const field of connectionFieldsOf(c.kind)) {
        if (field.type !== 'password') continue
        const path = field.secretRefPath ?? 'secretRef'
        setByPath(values, { path }, pathValue(existing, path))
      }
    }
    fieldHost.innerHTML = renderFieldsHtml(connectionFieldsOf(c.kind), values, existing?.kind === c.kind)
    fieldHelp.open = false
    applyVisibility()
  })

  root.addEventListener('click', event => {
    const control = event.target.closest('button.switch[data-fk]')
    if (!control) return
    control.setAttribute('aria-checked', String(control.classList.toggle('on')))
    control.dispatchEvent(new Event('change', { bubbles: true }))
  })

  const updateDependentFields = event => {
    const key = event.target.dataset?.fk
    if (key) invalidateTest()
    if (key && connectionFieldsOf(c.kind).some(field => field.visibleWhen?.field === key)) applyVisibility()
  }
  root.addEventListener('input', updateDependentFields)
  root.addEventListener('change', updateDependentFields)

  function applyVisibility() {
    const notes = []
    for (const field of connectionFieldsOf(c.kind)) {
      const el = root.querySelector(`[data-el=kindFields] [data-fk="${CSS.escape(field.key)}"]`)
      if (!el) continue
      const target = el.closest('.form-row, .switch-row') || el
      target.hidden = !fieldVisible(root, field)
      if (!target.hidden && field.tip) notes.push(`${field.label}：${field.tip}`)
    }
    fieldHelp.hidden = !notes.length
    helpList.replaceChildren(...notes.map(note => el('li', {}, note)))
  }

  applyVisibility()

  /** 从表单读取连接对象（不含明文密码；密码单独处理） */
  function readForm() {
    const kind = c.kind
    const val = (key) => (root.querySelector(`[data-fk="${CSS.escape(key)}"]`)?.value ?? '').trim()
    const conn = {
      id: c.id,
      kind,
      name: val('name'),
      env: root.querySelector('[data-fk=env]')?.value || 'dev',
      readOnly: root.querySelector('[data-fk=readOnly]')?.classList.contains('on') ?? false,
      note: val('note'),
      secretRef: existing?.kind === kind ? c.secretRef : undefined
    }
    for (const field of connectionFieldsOf(kind)) {
      if (!fieldVisible(root, field)) continue
      if (field.type === 'password') continue // 凭据单独走 vault
      const el = root.querySelector(`[data-el=kindFields] [data-fk="${CSS.escape(field.key)}"]`)
      if (!el) continue
      if (field.type === 'switch') {
        setByPath(conn, field, el.classList.contains('on'))
      } else if (field.type === 'number') {
        const raw = el.value.trim()
        if (raw !== '') setByPath(conn, field, Number(raw))
      } else {
        const value = el.value.trim()
        if (value !== '') setByPath(conn, field, value)
      }
    }
    for (const field of connectionFieldsOf(kind)) {
      if (existing?.kind === kind && field.type === 'password' && field.secretRefPath) {
        const ref = pathValue(c, field.secretRefPath)
        if (typeof ref === 'string') setByPath(conn, { path: field.secretRefPath }, ref)
      }
    }
    return conn
  }

  function validate(conn) {
    if (!conn.name) throw new Error('请填写连接名称')
    for (const field of connectionFieldsOf(conn.kind)) {
      if (!fieldVisible(root, field) || field.type === 'password') continue
      const value = getByPath(conn, field)
      if (field.required && (value === undefined || value === null || value === '')) {
        throw new Error(`请填写${field.label}`)
      }
      if (value !== undefined && value !== '' && field.pattern) {
        const result = PATTERNS[field.pattern]?.(String(value)) ?? true
        if (result !== true) throw new Error(`${field.label}${result}`)
      }
    }
  }

  /** 密码 → vault；返回待保存的 conn（secretRef 已回填） */
  async function persistSecrets(conn) {
    for (const field of connectionFieldsOf(conn.kind)) {
      if (field.type !== 'password' || !fieldVisible(root, field)) continue
      const el = root.querySelector(`[data-el=kindFields] [data-fk="${CSS.escape(field.key)}"]`)
      const value = el?.value ?? ''
      if (!value) continue
      const slot = field.vaultSlot ?? 'primary'
      if (!/^[\w-]{1,64}$/.test(slot)) throw new Error('驱动凭据槽无效')
      const vaultKey = slot === 'primary' ? `mw:${conn.id}` : `mw:${conn.id}:${slot}`
      const ref = await api.vault.set(vaultKey, value)
      setByPath(conn, { path: field.secretRefPath ?? 'secretRef' }, ref)
    }
    return conn
  }

  /** 表单明文密码 → ephemeralSecret（仅测试连接用） */
  function applyTemporaryCredentials(config) {
    for (const field of connectionFieldsOf(c.kind)) {
      if (field.type !== 'password' || !fieldVisible(root, field)) continue
      const el = root.querySelector(`[data-el=kindFields] [data-fk="${CSS.escape(field.key)}"]`)
      const value = el?.value ?? ''
      if (value) setByPath(config, { path: field.ephemeralSecretPath ?? 'ephemeralSecret' }, value)
    }
    return config
  }

  root.querySelector('[data-act=test]').addEventListener('click', async (e) => {
    const request = revision
    const btn = e.currentTarget
    btn.disabled = true
    const old = btn.textContent
    btn.replaceChildren(runner(), '测试中…')
    setTip('正在测试连接…')
    try {
      const conn = readForm()
      validate(conn)
      const res = await api.testConnection(applyTemporaryCredentials(api.toMwConfig(conn)))
      if (request !== revision || !root.open) return
      const detail = [res?.message, res?.latencyMs ? `${res.latencyMs}ms` : null].filter(Boolean).join(' · ')
      if (res?.ok === true) {
        setTip(`连接成功${detail ? ' · ' + detail : ''}`, 'ok')
      } else {
        setTip(res, 'err')
      }
    } catch (err) {
      if (request === revision && root.open) setTip(err, 'err')
    } finally {
      btn.disabled = false
      btn.textContent = old
    }
  })

  root.querySelector('[data-act=save]').addEventListener('click', async (e) => {
    invalidateTest()
    const btn = e.currentTarget
    btn.disabled = true
    try {
      const conn = readForm()
      validate(conn)
      await persistSecrets(conn)
      await store.saveConnection(conn)
      if (existing) forgetSessionCaps(conn.id)
      close()
      if (fromHome) {
        closeNavigation()
        renderAll()
        const card = document.querySelector('[data-mw-id="' + CSS.escape(conn.id) + '"]')
        card?.scrollIntoView({ block: 'nearest' })
        card?.querySelector('[data-dash-action]')?.focus({ preventScroll: true })
      } else await openConnTab(conn.id)
      void api.toast(`连接「${conn.name}」已保存`, 'success')
    } catch (err) {
      setTip(err, 'err')
      btn.disabled = false
    }
  })
}
