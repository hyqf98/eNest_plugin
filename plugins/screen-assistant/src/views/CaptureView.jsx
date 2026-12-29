import { useEffect, useState } from 'react'
import { Icon } from '../components/Icon.jsx'
import { LazyThumb } from '../components/Thumb.jsx'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/index.jsx'
import { formatBytes, formatClock, formatTime } from '../lib/format.js'

/** 桌面和平铺菜单复用相同的拍摄命令。 */
export const CAPTURE_ACTIONS = [
  { id: 'image', label: '区域截图' },
  { id: 'full', label: '全屏截图' },
  { id: 'longshot', label: '长截图' },
  { id: 'record', label: '区域录屏' },
  { id: 'record-full', label: '全屏录屏' }
]

export function SessionPill({ active, onAction }) {
  const [now, setNow] = useState(Date.now)
  const startedAt = active?.startedAt
  useEffect(() => {
    if (startedAt == null) return undefined
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [startedAt])
  if (!active) return null
  const pending = active.status === 'preparing'
  const paused = active.status === 'paused'
  const saving = active.status === 'saving'
  const label = active.kind === 'longshot' ? '长截图' : '录屏'
  const clock = formatClock(startedAt == null ? active.elapsedMs : now - startedAt)
  return (
    <div className="sa-session-pill" data-idle={pending || paused || saving}>
      {saving ? <span className="enest-runner" aria-hidden="true" /> : <i />}
      <span>{pending ? `待开始${label}` : saving ? `正在保存${label}…` : `${paused ? '已暂停' : `${label}中`} · ${clock}`}</span>
      {!pending && !saving && active.session.setPaused && (
        <button type="button" onClick={() => onAction(paused ? 'resume' : 'pause')}>{paused ? '继续' : '暂停'}</button>
      )}
      {!pending && !saving && <button type="button" className="sa-session-stop" onClick={() => onAction('stop')}>停止并保存</button>}
      {!saving && <button type="button" title={pending ? undefined : `放弃本次${label}`} onClick={() => onAction('cancel')}>{pending ? '取消' : '丢弃' + label}</button>}
    </div>
  )
}

/** 显式点击才启动拍摄，菜单只收纳低频选项。 */
export function QuickCaptureToolbar({ busy, active, onAction, onSessionAction, onNavigate, onSettings }) {
  return (
    <div className="sa-quick-command">
      {active ? <SessionPill active={active} onAction={onSessionAction} /> : (
        <>
          <Button variant="primary" disabled={busy} onClick={() => onAction('image')}>区域截图</Button>
          <Button disabled={busy} onClick={() => onAction('record')}>区域录屏</Button>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button type="button" className="pk-btn" disabled={busy}>其他方式</button>
            </DropdownMenuTrigger>
            <DropdownMenuContent aria-label="其他拍摄方式">
              {CAPTURE_ACTIONS.filter(action => action.id !== 'image' && action.id !== 'record').map(action => (
                <DropdownMenuItem key={action.id} onSelect={() => onAction(action.id)}>{action.label}</DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
      {busy && !active && <span className="sa-quick-preparing" role="status">正在准备…</span>}
      <Button className="sa-open-tools" onClick={() => onNavigate('tools')}>工具箱</Button>
      <Button onClick={onSettings}>设置</Button>
    </div>
  )
}

function StageArt() {
  return (
    <div className="sa-stage-art" aria-hidden="true">
      <div className="sa-mock">
        <span className="sa-mock-bar"><i /><i /><i /></span>
        <svg viewBox="0 0 480 276" className="sa-mock-coast" preserveAspectRatio="xMidYMid slice">
          <circle className="sa-mock-sun" cx="282" cy="112" r="36" />
          <path opacity=".12" d="M0 66 90 113Q137 101 184 130L236 149 313 129Q345 110 359 119L480 55V161H0Z" />
          <path opacity=".22" d="M0 91 72 109 105 133Q127 137 170 160H0ZM315 160 369 139 405 132 480 94V160Z" />
          <path opacity=".1" d="M0 160H480V276H0Z" />
          <path className="sa-mock-light" d="M260 166H303M268 173H297M272 180H289M275 188H284" />
          <path className="sa-mock-birds" d="M180 92q9-2 14 6 1-8 12-11m-1-12q6 0 9 5 2-6 8-7m-60 5q5-1 8 3 1-5 8-6" />
          <path opacity=".36" d="M0 137 58 164 94 170 156 198 221 213 119 218 0 214ZM480 149 437 176 386 184 338 202H480Z" />
          <path opacity=".48" d="M480 202 410 211 327 239 249 255 153 276H480Z" />
        </svg>
        <span className="sa-mock-sel">
          <b className="nw" /><b className="ne" /><b className="sw" /><b className="se" />
          <svg className="sa-mock-pointer" viewBox="0 0 24 24"><path d="M3 3 21 11 13 13 11 21Z" /></svg>
        </span>
      </div>
    </div>
  )
}

function RecentItem({ item, ensureThumb, onOpen }) {
  return (
    <button type="button" className="sa-recent-card" title={item.name} onClick={() => onOpen(item)}>
      <span className="sa-recent-thumb">
        <LazyThumb item={item} ensureThumb={ensureThumb} />
        {item.kind === 'video' ? <span className="sa-recent-play"><Icon name="play" size={14} /></span> : null}
      </span>
      <span className="sa-recent-info">
        <span className="sa-side-name">{item.name}</span>
        <span className="sa-side-meta">
          {item.kind === 'video' ? formatClock(item.durationMs || 0) : item.kind === 'gif' ? 'GIF' : formatTime(item.createdAt)}
        </span>
      </span>
    </button>
  )
}

export function CaptureView({
  recent = [],
  loading,
  ensureThumb,
  busy,
  active,
  onSessionAction,
  onAction,
  onOpenItem,
  onOpenLibrary,
  quick
}) {
  const mediaSummary = `${recent.length} 项 · ${formatBytes(recent.reduce((sum, item) => sum + (item.bytes || 0), 0))}`
  return (
    <div className="sa-view">
      <div className="sa-capture">
        {!quick && (
          <section className="sa-stage" aria-label="屏幕拍摄">
            {busy && !active ? <div className="pk-loading-state sa-stage-busy" role="status">正在准备…</div> : null}
            <StageArt />
            <div className="sa-stage-controls">
              {active
                ? <SessionPill active={active} onAction={onSessionAction} />
                : <div className="sa-dock" role="group" aria-label="拍摄方式">
                    {CAPTURE_ACTIONS.map(action => (
                      <button key={action.id} type="button" className="sa-dock-btn" data-action={action.id}
                        disabled={busy} onClick={() => void onAction(action.id)}>
                        {action.label}
                      </button>
                    ))}
                  </div>}
            </div>
          </section>
        )}

        {(quick || recent.length > 0) && <div className="sa-capture-bottom">
          <section className="sa-side-card recent">
            <div className="sa-side-head">
              <span>{quick ? '最近项目' : '最近'}</span>
              {quick && recent.length > 0 ? <small>{mediaSummary}</small> : null}
              {quick || recent.length > 0 ? (
                <button type="button" onClick={onOpenLibrary}>媒体库</button>
              ) : null}
            </div>
            {loading ? (
              <div className="pk-loading-state" role="status">正在读取最近项目…</div>
            ) : recent.length ? (
              <div className="sa-recent-strip">
                {recent.slice(0, 8).map(item => (
                  <RecentItem key={item.id} item={item} ensureThumb={ensureThumb} onOpen={onOpenItem} />
                ))}
              </div>
            ) : (
              <div className="pk-empty-state is-compact">
                <Icon name="image" />
                <strong className="pk-empty-title">暂无截图或录屏</strong>
              </div>
            )}
          </section>
        </div>}
      </div>
    </div>
  )
}
