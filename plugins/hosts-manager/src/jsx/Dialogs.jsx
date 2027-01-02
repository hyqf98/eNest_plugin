/**
 * Dialogs —— 新建/改名的输入框、删除确认、没保存就切走的三选一。
 * 不用 window.prompt / window.confirm：前者在 Electron 里恒返回 null，后者由主进程接管，行为不可控。
 */
import { useRef, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { Button, Dialog, DialogContent, DialogDescription, DialogOverlay, DialogTitle, Input } from '../ui/index.jsx'

/** 单行输入框。request 为 null 时不渲染；onCancel 和 onSubmit 由上层把 request 置回 null。 */
export function AskNameDialog({ request, onCancel, onSubmit }) {
  const [value, setValue] = useState(request?.defaultValue ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  if (!request) return null
  const submit = async event => {
    event.preventDefault()
    if (pending.current) return
    const message = request.validate?.(value) ?? ''
    if (message) { setError(message); return }
    pending.current = true
    setBusy(true)
    try { await onSubmit(value.trim()) }
    catch (failure) { setError(pluginErrorMessage(failure, '保存失败，请重试。')) }
    finally { pending.current = false; setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={open => { if (!open && !pending.current) onCancel() }}>
      <DialogOverlay />
      <DialogContent className="hm-dialog" aria-label={request.title}>
        <DialogTitle>{request.title}</DialogTitle>
        <form className="hm-form" onSubmit={submit}>
          <Input
            autoFocus
            disabled={busy} aria-label="环境名称"
            onKeyDown={event => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229 || event.repeat)) event.preventDefault() }}
            value={value}
            placeholder="环境名字"
            onChange={event => { setValue(event.target.value); setError('') }}
          />
          {error && <p className="hm-form-error" role="alert">{error}</p>}
          <div className="hm-dialog-actions">
            <Button variant="ghost" disabled={busy} onClick={onCancel}>取消</Button>
            <Button variant="primary" disabled={busy} type="submit">{busy ? '保存中…' : request.okText}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** 删除和覆盖确认。初始焦点停在取消，避免按回车误写系统文件。 */
export function ConfirmDialog({ open, title, children, confirmLabel = '删除', busy = false, onCancel, onConfirm }) {
  return (
    <Dialog open={open} onOpenChange={value => { if (!value && !busy) onCancel() }}>
      <DialogOverlay />
      <DialogContent className="hm-dialog" onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
        onOpenAutoFocus={event => {
          const cancel = event.target.querySelector('[data-hm-cancel]')
          if (cancel) { event.preventDefault(); cancel.focus() }
        }}>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{children}</DialogDescription>
        <div className="hm-dialog-actions">
          <Button variant="ghost" data-hm-cancel onClick={onCancel} disabled={busy}>取消</Button>
          <Button variant="danger" onClick={onConfirm} disabled={busy}>{confirmLabel}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** 没保存就切走：保存、不保存、取消。 */
export function UnsavedDialog({ open, name, onSave, onDiscard, onCancel }) {
  return (
    <Dialog open={open} onOpenChange={value => { if (!value) onCancel() }}>
      <DialogOverlay />
      <DialogContent className="hm-dialog" aria-label="未保存的内容">
        <DialogTitle>保存对「{name}」的修改？</DialogTitle>
        <DialogDescription>不保存的话，这次的改动会丢失。</DialogDescription>
        <div className="hm-dialog-actions">
          <Button variant="ghost" onClick={onCancel}>取消</Button>
          <Button variant="ghost" onClick={onDiscard}>不保存</Button>
          <Button variant="primary" onClick={onSave}>保存</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
