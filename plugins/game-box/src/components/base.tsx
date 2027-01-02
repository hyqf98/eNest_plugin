import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Image, Warning } from '@phosphor-icons/react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { ACTIVE_STATES, type Task } from '../shared/contracts'
import { taskLabel, taskPercent, taskProgressTone } from '../js/taskLabels'
import { useMedia } from '../js/media'

/** 列表和详情占据剩余空间，有内容的面板仅用一行提示后台任务。 */
export function Spinner({ label, compact = false }: { label: string; compact?: boolean }) {
  return <div className={compact ? 'pk-loading-state is-compact' : 'pk-loading-state'} role="status">{label}</div>
}

export function Empty({ title, body, action, icon, className = '' }: { title: string; body?: string; action?: ReactNode; icon?: ReactNode; className?: string }) {
  return (
    <div className={`pk-empty-state gh-empty ${className}`.trim()}>
      {icon ? <i className="pk-empty-icon" aria-hidden="true">{icon}</i> : null}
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
      <span style={{ flex: '1 1 auto', minWidth: 0 }}>{pluginErrorMessage(message, '内容加载失败，请重试。')}</span>
      {onRetry ? <button type="button" className="pk-btn pk-btn-sm" onClick={onRetry}>重试</button> : null}
    </div>
  )
}

/** 下载卡片与详情共用失败原因，保留原任务上的错误供后续操作判断。 */
export function taskErrorMessage(task: Task): string {
  if (task.state === 'install_failed') {
    return '安装失败。' + pluginErrorMessage(task.installError || task.error, '请检查安装目录和剩余空间后重试。')
  }
  const reason = pluginErrorMessage(task.error, '请检查下载地址和目录后重试。')
  return task.state === 'failed' ? '下载失败。' + reason : reason
}

/** 总大小未知和解压时显示等待动画，暂停、失败或卡住时保留当前进度。 */
export function Progress({ task }: { task: Task }) {
  const measured = task.totalBytes > 0 && task.state !== 'installing'
  const percent = measured ? Math.max(0, Math.min(100, taskPercent(task))) : undefined
  return (
    <div
      className="enest-progress"
      role="progressbar"
      aria-label={taskLabel(task.state)}
      aria-valuenow={percent}
      data-tone={taskProgressTone(task.state)}
      data-indeterminate={!measured}
      data-paused={task.stalled || !ACTIVE_STATES.includes(task.state)}
      style={percent == null ? undefined : { '--enest-progress': percent + '%' } as CSSProperties}
    />
  )
}

export function StatusBadge({ tone, children }: { tone?: 'accent' | 'ok' | 'danger' | 'warn'; children: ReactNode }) {
  return <span className="gh-status" data-tone={tone}>{children}</span>
}

/**
 * 封面图：未就绪或加载失败时显示静态图标。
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
