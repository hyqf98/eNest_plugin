/** 资料限制、临时限制与用户交还本地控制分别生效，切换会话不会放宽其中任何一层。 */
export function syncInput(entry) {
  const { session, canvas, wrap, profile } = entry
  const connected = session.state.phase === 'connected'
  const readOnly = profile.viewOnly || entry.restricted
  const block = !connected || readOnly || entry.local || wrap.inert || !!entry.dialogs
  const button = wrap.querySelector('[data-cmd="input"]')
  const status = wrap.querySelector('.input-status')
  const hadFocus = canvas.contains(document.activeElement)
  if (block) canvas.inert = true
  try {
    if (session.setViewOnly(block) !== block) throw new Error('会话输入权限不匹配')
    canvas.inert = block
    button.textContent = block ? '启用远程输入' : '退出远程输入'
    button.disabled = !connected || readOnly
    button.setAttribute('aria-pressed', String(!block))
    status.textContent = readOnly ? '只读' : block ? '本地控制' : '远程输入'
  } catch {
    canvas.inert = true
    entry.local = true
    try { session.setViewOnly(true) } catch { /* 本地仍由 inert 拦截 */ }
    status.textContent = '输入状态未确认，已阻断'
    button.textContent = '重试'
    button.disabled = !connected
    button.setAttribute('aria-pressed', 'false')
  }
  if (hadFocus && canvas.inert) {
    document.activeElement?.blur()
    const host = window.enest || window.zapi
    host?.ui?.setInputContext?.('workbench')?.catch?.(() => {})
  }
}

export function releaseInput(entry) {
  entry.local = true
  syncInput(entry)
}

/** 对话框可以嵌套。仅恢复本来可输入的同一连接，期间切窗、失去焦点或交还本地均优先。 */
export function suspendInputs(sessions) {
  const suspended = [...sessions.values()]
  for (const entry of suspended) {
    if (!entry.dialogs) entry.resumeSession = entry.canvas.inert ? null : entry.connectedAt
    entry.dialogs = (entry.dialogs || 0) + 1
    syncInput(entry)
  }
  return () => {
    for (const entry of suspended) {
      if (sessions.get(entry.id) !== entry || --entry.dialogs) continue
      if (entry.resumeSession !== entry.connectedAt) entry.local = true
      syncInput(entry)
    }
  }
}

/** 统一确认两种不同后果。浏览器原生模态框允许嵌套在资料编辑框之上，取消后恢复焦点。 */
export function confirmAction(profile, title, message) {
  const dialog = document.createElement('dialog')
  dialog.setAttribute('aria-label', title)
  dialog.innerHTML = `<form method="dialog">
    <div class="dlg-head"><h3></h3></div>
    <div class="dlg-body"><strong></strong><span></span></div>
    <div class="dlg-foot">
      <button class="pk-btn pk-btn-ghost" autofocus value="cancel">取消</button>
      <button class="pk-btn pk-btn-danger" value="confirm"></button>
    </div>
  </form>`
  dialog.querySelector('h3').textContent = title
  dialog.querySelector('strong').textContent = profile.name + ' · ' + profile.host + ':' + profile.port
  dialog.querySelector('span').textContent = message
  dialog.querySelector('[value="confirm"]').textContent = title
  document.body.append(dialog)
  return new Promise(resolve => {
    dialog.onclose = () => {
      dialog.remove()
      resolve(dialog.returnValue === 'confirm')
    }
    dialog.showModal()
  })
}
