import type { ReactNode } from 'react'

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="pb-spinner" role="status" aria-live="polite">
      <span className="pb-spinner-ring" aria-hidden="true" />
      {label ? <span className="pb-spinner-label">{label}</span> : null}
    </div>
  )
}

export function Empty({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="pb-empty">
      {icon ? <div className="pb-empty-icon">{icon}</div> : null}
      <h3 className="pb-empty-title">{title}</h3>
      {body ? <p className="pb-empty-body">{body}</p> : null}
      {action ? <div className="pb-empty-action">{action}</div> : null}
    </div>
  )
}

export function formatBytes(bytes: number): string {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function formatTime(at: number): string {
  const date = new Date(at)
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  const pad = (n: number): string => String(n).padStart(2, '0')
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  return sameDay ? time : `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`
}
