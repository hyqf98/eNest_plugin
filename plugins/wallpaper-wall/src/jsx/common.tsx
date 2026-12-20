import type { ReactNode } from 'react'
import type { MediaType, WallpaperFit, EngineState, DownloadPhase, EngineInstallPhase } from '../shared/contracts'
import { formatBytes } from '../shared/contracts'
import { pkIconPaths } from '@enest/plugin-kit/icons'
import { Button, Dialog, DialogContent, DialogDescription, DialogOverlay, DialogTitle, Tooltip } from '../ui'
import type { I18nKey } from '../i18n'

export type IconName =
  | 'search' | 'download' | 'star' | 'monitor' | 'play' | 'settings' | 'folder'
  | 'chevron-left' | 'chevron-right'
  | 'refresh' | 'external' | 'trash' | 'close' | 'chevron' | 'check' | 'info'
  | 'image' | 'video' | 'gif' | 'web' | 'alert' | 'engine' | 'upload' | 'link' | 'stop' | 'menu'
  | 'wallpaper'

/* 图标统一走共享表：24 视图框、1.7 描边、圆头圆角。
   共享表里没有的三个（视频、动态网页、引擎）按同规格补在本地。 */
const localPaths: Partial<Record<IconName, ReactNode>> = {
  video: <><rect x="3" y="6" width="12.5" height="12" rx="2.5" /><path d="m15.5 10.5 5.5-3v9l-5.5-3Z" /></>,
  web: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.6 3.7 5.5 3.7 8.5s-1.2 5.9-3.7 8.5c-2.5-2.6-3.7-5.5-3.7-8.5s1.2-5.9 3.7-8.5Z" /></>,
  engine: <><rect x="3.5" y="7.5" width="12" height="9" rx="2" /><path d="M7.5 7.5V4h5v3.5M7.5 16.5V20h5v-3.5M15.5 10H20M15.5 14H20" /></>,
  // 侧栏品牌标记：一张带山形与太阳的风景图
  wallpaper: <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="9.5" r="1.6" /><path d="m3.5 17 5-5 3.5 3.5 2.5-2.5 6 6" /></>,
}

const alias: Partial<Record<IconName, keyof typeof pkIconPaths>> = {
  search: 'search', download: 'download', star: 'star', play: 'play', settings: 'settings', folder: 'folder',
  refresh: 'refresh', external: 'external', trash: 'trash', close: 'close', 'chevron-left': 'chevronLeft',
  'chevron-right': 'chevronRight', check: 'check', info: 'info', image: 'image', upload: 'upload', link: 'link',
  stop: 'stop', menu: 'more', alert: 'warn', gif: 'gif', monitor: 'monitor',
}

export function Icon({ name, size = 16, className = '', filled = false }: { name: IconName; size?: number; className?: string; filled?: boolean }) {
  const shared = alias[name]
  const content = shared ? pkIconPaths[shared] : undefined
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={className}
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 0 : 1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {content ? <g dangerouslySetInnerHTML={{ __html: content }} /> : localPaths[name]}
    </svg>
  )
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="wh-spinner" role="status" aria-live="polite">
      <span className="wh-spinner-ring" aria-hidden="true" />
      {label ? <span>{label}</span> : null}
    </span>
  )
}

export function EmptyState({ title, body, action, error = false }: { title: string; body?: string; action?: ReactNode; error?: boolean }) {
  return (
    <div className="pk-empty-state" role={error ? 'alert' : action ? undefined : 'status'}>
      <strong className="pk-empty-title">{title}</strong>
      {body ? <p className="pk-empty-hint">{body}</p> : null}
      {action}
    </div>
  )
}

export function ErrorBox({ message, onRetry, retryLabel }: { message: string; onRetry?: () => void; retryLabel?: string }) {
  return (
    <div className="wh-error" role="alert">
      <Icon name="alert" size={18} />
      <span>{message}</span>
      {onRetry ? <Button size="sm" onClick={onRetry}>{retryLabel || 'Retry'}</Button> : null}
    </div>
  )
}

export function MediaBadge({ mediaType, label }: { mediaType: MediaType; label?: string }) {
  const icon: IconName = mediaType === 'video' ? 'video' : mediaType === 'gif' ? 'gif' : mediaType === 'web' ? 'web' : 'image'
  return (
    <span className={`wh-media-badge wh-media-${mediaType}`}>
      <Icon name={icon} size={12} />
      {label || mediaType}
    </span>
  )
}

export function StatusDot({ state }: { state: EngineState | 'installed' | 'available' | 'unsupported' | 'error' }) {
  return <span className={`wh-status-dot wh-status-${state}`} aria-hidden="true" />
}

export function Field({ label, hint, children, wide = false }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`wh-field${wide ? ' wh-field-wide' : ''}`}>
      <span className="wh-field-label">{label}</span>
      {children}
      {hint ? <span className="wh-field-hint">{hint}</span> : null}
    </label>
  )
}

export function Section({ title, description, action, children }: { title: string; description?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="wh-section">
      <header className="wh-section-head">
        <div>
          <h2>{title}</h2>
          {description ? <p>{description}</p> : null}
        </div>
        {action}
      </header>
      {children}
    </section>
  )
}

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel,
  danger = false,
  busy = false,
  onConfirm,
  onClose,
  children,
}: {
  open: boolean
  title: string
  body: string
  confirmLabel: string
  cancelLabel: string
  danger?: boolean
  busy?: boolean
  onConfirm: () => void
  onClose: () => void
  children?: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={value => { if (!value) onClose() }}>
      <DialogOverlay />
      <DialogContent className="wh-dialog">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{body}</DialogDescription>
        {children}
        <div className="wh-dialog-actions">
          <Button onClick={onClose} disabled={busy}>{cancelLabel}</Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} disabled={busy}>{confirmLabel}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function ProgressBar({ percent, label }: { percent?: number; label?: string }) {
  const value = Math.max(0, Math.min(100, percent ?? 0))
  return (
    <div className="wh-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)} aria-label={label}>
      <span style={{ width: `${value}%` }} />
    </div>
  )
}

export function formatResolution(width?: number, height?: number): string {
  return width && height ? `${width} × ${height}` : '—'
}

export function formatDuration(ms?: number): string {
  if (!ms || ms < 0) return '—'
  const seconds = Math.round(ms / 1000)
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`
}

export function formatDate(value?: number): string {
  if (!value) return '—'
  try {
    return new Date(value).toLocaleString()
  } catch {
    return '—'
  }
}

export function fitOptions(t: (key: I18nKey) => string, fits: WallpaperFit[]) {
  return fits.map(fit => ({ value: fit, label: t(`fit.${fit}` as I18nKey) }))
}

export function mediaLabel(t: (key: I18nKey) => string, mediaType: MediaType): string {
  return t(`media.${mediaType}` as I18nKey)
}

export function phaseLabel(t: (key: I18nKey) => string, phase: DownloadPhase | EngineInstallPhase): string {
  switch (phase) {
    case 'queued': return t('state.queued')
    case 'download': return t('state.loading')
    case 'downloading': return t('action.downloading')
    case 'verify':
    case 'verifying': return t('state.loading')
    case 'extract':
    case 'install': return t('action.install')
    case 'thumbnail': return t('state.loading')
    case 'done': return t('state.done')
    case 'failed': return t('state.failed')
    case 'cancelled': return t('state.cancelled')
    default: return String(phase)
  }
}

export function bytes(value?: number): string {
  return formatBytes(value)
}

export function IconButton({ icon, label, onClick, disabled, variant }: { icon: IconName; label: string; onClick?: () => void; disabled?: boolean; variant?: string }) {
  return (
    <Tooltip content={label}>
      <Button className="wh-icon-btn" aria-label={label} title={label} onClick={onClick} disabled={disabled} variant={variant}>
        <Icon name={icon} />
      </Button>
    </Tooltip>
  )
}
