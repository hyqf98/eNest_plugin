import { useEffect, useState, type ReactNode } from 'react'
import { Image, Warning } from '@phosphor-icons/react'
import { useMedia } from '../js/media'

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="gh-skeleton-hint" role="status" aria-live="polite">
      <span className="gh-spin" aria-hidden="true" />
      <span>{label || '加载中…'}</span>
    </span>
  )
}

export function Empty({ title, body, action, icon, className = '' }: { title: string; body?: string; action?: ReactNode; icon?: ReactNode; className?: string }) {
  return (
    <div className={`pk-empty-state gh-empty ${className}`.trim()}>
      {icon ? <i aria-hidden="true">{icon}</i> : null}
      <strong className="pk-empty-title">{title}</strong>
      {body ? <p className="pk-empty-hint">{body}</p> : null}
      {action}
    </div>
  )
}

export function ErrorBar({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="gh-error" role="alert">
      <Warning size={16} />
      <span style={{ flex: '1 1 auto', minWidth: 0 }}>{message}</span>
      {onRetry ? <button type="button" className="pk-btn pk-btn-sm" onClick={onRetry}>重试</button> : null}
    </div>
  )
}

/** 进度条；value 为 0..100 */
export function Progress({ value, tone }: { value: number; tone?: 'accent' | 'ok' | 'danger' }) {
  const percent = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0))
  return (
    <div className="gh-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} data-tone={tone}>
      <i style={{ width: `${percent}%` }} />
    </div>
  )
}

export function StatusBadge({ tone, children }: { tone?: 'accent' | 'ok' | 'danger' | 'warn'; children: ReactNode }) {
  return <span className="gh-status" data-tone={tone}>{children}</span>
}

/** 骨架卡片墙（配合顶部转圈提示条使用） */
export function SkeletonGrid({ count = 8 }: { count?: number }) {
  return (
    <div className="gh-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="gh-card">
          <div className="gh-lib-cover gh-skeleton" />
          <div className="gh-card-body" style={{ gap: 6 }}>
            <div className="gh-skeleton" style={{ height: 12, width: '86%' }} />
            <div className="gh-skeleton" style={{ height: 10, width: '52%' }} />
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * 封面图：加载完成前显示骨架，没有封面或失败时显示占位图标。
 * 基类 gh-cover 只负责填满父容器（width/height 100%），宽高比例由使用方的容器给出。
 * 不用 loading="lazy"：图片本身已由后端取回（media.load 按并发闸逐张给 data URL），
 * 而内嵌 webview 里浏览器的懒加载不触发，会让可见的封面一直是灰块。解码交给浏览器按需处理。
 */
export function Cover({ token, alt, className = '' }: { token: string; alt: string; className?: string }) {
  const url = useMedia(token)
  const [loaded, setLoaded] = useState(false)
  const [portrait, setPortrait] = useState(false)
  useEffect(() => { setLoaded(false) }, [url])
  return (
    <div className={('gh-cover ' + className).trim()} data-loaded={loaded} data-portrait={portrait}>
      <div className="gh-cover-fallback"><Image size={28} /></div>
      {url && !loaded && <div className="gh-skeleton gh-cover-loading" />}
      {url && <img
        src={url}
        alt={alt}
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={event => {
          const { naturalWidth, naturalHeight } = event.currentTarget
          setPortrait(naturalWidth < naturalHeight)
          setLoaded(true)
        }}
      />}
    </div>
  )
}
