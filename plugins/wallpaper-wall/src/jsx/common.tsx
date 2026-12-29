import type { CSSProperties, ReactNode } from 'react'
import type { MediaType, WallpaperFit, EngineState, DownloadPhase, EngineInstallPhase } from '../shared/contracts'
import { formatBytes } from '../shared/contracts'
import { pkIconPaths } from '@enest/plugin-kit/icons'
import { Button, Dialog, DialogContent, DialogDescription, DialogOverlay, DialogTitle } from '../ui'
import type { I18nKey } from '../i18n'

export type IconName =
  | 'search' | 'download' | 'star' | 'monitor' | 'play' | 'settings' | 'folder'
  | 'chevron-left' | 'chevron-right'
  | 'refresh' | 'external' | 'trash' | 'close' | 'chevron' | 'check' | 'info'
  | 'image' | 'video' | 'gif' | 'web' | 'alert' | 'engine' | 'upload' | 'link' | 'stop' | 'menu'
  | 'wallpaper' | 'sidebar' | 'filter' | 'clock' | 'code' | 'offline'

/* 图标优先走共享表，业务图标沿用同一视图框、描边和圆角。 */
const localPaths: Partial<Record<IconName, ReactNode>> = {
  offline: <path d="M3 3l18 18M9.6 5.3A6.5 6.5 0 0 1 19 10.4a4 4 0 0 1 1.8 6.7M6 7.4a6.5 6.5 0 0 0-1 3.3A4 4 0 0 0 6 18.5h11.5" />,
  video: <><rect x="3" y="6" width="12.5" height="12" rx="2.5" /><path d="m15.5 10.5 5.5-3v9l-5.5-3Z" /></>,
  web: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.6 3.7 5.5 3.7 8.5s-1.2 5.9-3.7 8.5c-2.5-2.6-3.7-5.5-3.7-8.5s1.2-5.9 3.7-8.5Z" /></>,
  engine: <><rect x="3.5" y="7.5" width="12" height="9" rx="2" /><path d="M7.5 7.5V4h5v3.5M7.5 16.5V20h5v-3.5M15.5 10H20M15.5 14H20" /></>,
  // 侧栏品牌标记：一张带山形与太阳的风景图
  wallpaper: <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="9.5" r="1.6" /><path d="m3.5 17 5-5 3.5 3.5 2.5-2.5 6 6" /></>,
}

const alias: Partial<Record<IconName, keyof typeof pkIconPaths>> = {
  sidebar: 'sidebar', filter: 'filter', clock: 'clock', code: 'code',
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

export function Loading({ label }: { label?: string }) {
  if (label) return <span className="pk-loading-state" role="status">{label}</span>
  return <span className="enest-runner" aria-hidden="true" />
}

export function EmptyState({ title, body, action, error = false }: { title: string; body?: string; action?: ReactNode; error?: boolean }) {
  return (
    <div className="pk-empty-state" role={error ? 'alert' : action ? undefined : 'status'}>
      {error && <Icon name="alert" size={28} />}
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

export function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="wh-setting-row">
      <span className="wh-setting-label">{label}</span>
      <div className="wh-setting-control">{children}</div>
    </div>
  )
}

// 设置和引擎共用卡片标题及右侧操作位，行内控件统一靠右。
export function Section({ title, icon, action, children, className = '' }: {
  title: string
  icon: IconName
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={'wh-settings-section ' + className}>
      <header className="wh-section-bar">
        <h2><Icon name={icon} size={17} />{title}</h2>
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
    <div className="enest-progress" role="progressbar" aria-label={label}
      aria-valuenow={percent == null ? undefined : Math.round(value)} data-indeterminate={percent == null}
      style={{ '--enest-progress': `${value}%` } as CSSProperties} />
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
    <Button className="wh-icon-btn" aria-label={label} title={label} onClick={onClick} disabled={disabled} variant={variant}>
      <Icon name={icon} />
    </Button>
  )
}
