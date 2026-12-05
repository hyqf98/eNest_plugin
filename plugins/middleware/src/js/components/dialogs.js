/**
 * dialogs.js — 弹窗包装：middlewareDialog（kit createDialog 适配）/ dialogButtons / confirmDanger 两段式确认 / infoDialog
 * middlewareDialog 在 kit 的 {dialog, body, close} 之上追加 footer（.mw-dialog-footer > .mw-dialog-actions），
 * 并暴露 root = dialog 元素，供 infoDialog 调整宽度。
 */
import { createDialog } from '@enest/plugin-kit/workbench'
import { el, fieldRow } from './dom.js'

function middlewareDialog(options) {
  const dialog = createDialog(options)
  const footer = el('footer', { class: 'mw-dialog-footer' }, el('div', { class: 'mw-dialog-actions' }))
  dialog.dialog.append(footer)
  return { ...dialog, root: dialog.dialog, footer }
}

/** 在弹窗 footer 的 actions 容器追加「取消」+「提交」；返回两个按钮供调用方 disable */
export function dialogButtons(dlg, { submitLabel = '确定', onSubmit, danger = false }) {
  const cancel = el('button', { type: 'button', class: 'btn', onclick: dlg.close }, '取消')
  const submit = el('button', { type: 'button', class: `btn ${danger ? 'danger' : 'primary'}`, onclick: onSubmit }, submitLabel)
  dlg.footer.firstElementChild.append(cancel, submit)
  return { cancel, submit }
}

/* —— 两段式危险确认（输入名称 / 二次确认弹窗）——
 * 返回 true=用户确认执行。requireText 存在时必须原样输入才可提交。
 */
export async function confirmDanger({ title, message, requireText, confirmLabel = '确认执行' }) {
  return new Promise(resolve => {
    let confirmed = false
    const dlg = middlewareDialog({
      title,
      className: 'mw-danger-dialog',
      onClose: () => resolve(confirmed)
    })
    if (message) dlg.body.append(el('p', { class: 'mw-confirm-msg' }, message))
    const input = requireText ? el('input', { type: 'text', 'data-confirm-input': '', autocomplete: 'off' }) : null
    if (input) dlg.body.append(fieldRow(`输入 ${requireText} 以确认`, input))
    const { cancel, submit } = dialogButtons(dlg, {
      submitLabel: confirmLabel, danger: true,
      onSubmit: () => {
        if (input && input.value.trim() !== requireText) return
        confirmed = true
        dlg.close()
      }
    })
    if (input) {
      submit.disabled = true
      input.addEventListener('input', () => { submit.disabled = input.value.trim() !== requireText })
    }
    const initialFocus = input || cancel
    initialFocus.focus()
  })
}

/* —— 普通信息弹窗（详情 / 表单宿主）——
 * 返回 { close, body, footer, root }
 */
export function infoDialog({ title, width = 520 }) {
  const dlg = middlewareDialog({ title, className: 'mw-info-dialog' })
  if (width) dlg.root.style.maxWidth = `${width}px`
  return dlg
}
