import { useEffect, useState } from 'react'
import { Icon } from '../components/Icon.jsx'
import { LazyThumb } from '../components/Thumb.jsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, MoreMenu } from '../ui/index.jsx'
import { formatBytes, formatClock, formatTime } from '../lib/format.js'

/** 五种拍摄方式共用一颗按钮：主按钮直接区域截图，其余从这个下拉选。 */
export const CAPTURE_ACTIONS = [
  { id: 'image', icon: 'frame', label: '区域截图' },
  { id: 'full', icon: 'fullscreen', label: '全屏截图' },
  { id: 'longshot', icon: 'longshot', label: '长截图' },
  { id: 'record', icon: 'record', label: '区域录屏' },
  { id: 'record-full', icon: 'recordFull', label: '全屏录屏' }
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
      <i />
      <span>{pending ? `待开始${label}` : saving ? `正在保存${label}…` : `${paused ? '已暂停' : `${label}中`} · ${clock}`}</span>
      {!pending && !saving && active.session.setPaused && (
        <button type="button" onClick={() => onAction(paused ? 'resume' : 'pause')}>{paused ? '继续' : '暂停'}</button>
      )}
      {!pending && !saving && <button type="button" className="sa-session-stop" onClick={() => onAction('stop')}>停止</button>}
      {!saving && <button type="button" title={pending ? undefined : `放弃本次${label}`} onClick={() => onAction('cancel')}>取消</button>}
    </div>
  )
}

/** 主操作与它的下拉拼成一颗按钮：主体直接拍摄，右侧 caret 展开全部五种方式。
 *  拍摄目标屏由宿主按插件窗口所在屏自动选定，所以这里不再提供显示器或声音选项。 */
export function CaptureCommand({ busy, disabled, onAction, className = '' }) {
  const primary = CAPTURE_ACTIONS[0]
  return (
    <div className={`sa-quick-merge${className ? ` ${className}` : ''}`} role="group" aria-label="开始拍摄">
      <button type="button" className="sa-quick-merge-main" disabled={busy || disabled} onClick={() => { void onAction(primary.id) }}>
        <Icon name={primary.icon} />{primary.label}
      </button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button" className="sa-quick-merge-caret" disabled={busy || disabled}
            aria-label="选择其它拍摄方式" title="选择其它拍摄方式">
            <Icon name="chevronDown" size={14} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" aria-label="拍摄方式">
          {CAPTURE_ACTIONS.map(action => (
            <DropdownMenuItem key={action.id} onSelect={() => { void onAction(action.id) }}>
              <span className="pk-menu-check" aria-hidden="true" />
              <span className="pk-menu-label">{action.label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/**
 * 小窗顶部只留一颗按钮和「更多」：拍摄方式全部收进下拉，
 * 显示器由宿主自动选，声音选项不再提供。
 */
export function QuickCaptureToolbar({ busy, active, onAction, onSessionAction, onNavigate, onSettings }) {
  return (
    <div className="sa-quick-command">
      {active ? <SessionPill active={active} onAction={onSessionAction} /> : (
        <CaptureCommand busy={busy} onAction={onAction} />
      )}
      <MoreMenu label="更多" ariaLabel="更多屏幕助手操作" items={[
        { key: 'tools', label: '工具箱', onSelect: () => onNavigate('tools') },
        { sep: true },
        { key: 'settings', label: '屏幕助手设置', onSelect: onSettings }
      ]} />
      {busy && !active && <span className="sa-quick-preparing" role="status"><span className="sa-spinner" /> 正在准备…</span>}
    </div>
  )
}

function StageArt() {
  return (
    <div className="sa-stage-art" aria-hidden="true">
      <div className="sa-mock">
        <span className="sa-mock-bar"><i /><i /><i /></span>
        <span className="sa-mock-body">
          <span className="sa-mock-side" />
          <span className="sa-mock-main"><span /><span /><span /><span /></span>
        </span>
        <span className="sa-mock-sel">
          <b className="nw" /><b className="ne" /><b className="sw" /><b className="se" />
          <em>1280 × 720</em>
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
            {busy && !active ? <div className="sa-stage-busy" role="status"><span className="sa-spinner" /> 正在准备…</div> : null}
            <StageArt />
            <div className="sa-stage-controls">
              {active
                ? <SessionPill active={active} onAction={onSessionAction} />
                : <CaptureCommand className="sa-stage-merge" busy={busy} onAction={onAction} />}
            </div>
          </section>
        )}

        <div className="sa-capture-bottom">
          <section className="sa-side-card recent">
            <div className="sa-side-head">
              <span>{quick ? '最近项目' : '最近'}</span>
              {quick && recent.length > 0 ? <small>{mediaSummary}</small> : null}
              {quick || recent.length > 0 ? (
                <button type="button" onClick={onOpenLibrary}>{quick ? <>媒体库<Icon name="right" /></> : '全部'}</button>
              ) : null}
            </div>
            {recent.length ? (
              <div className="sa-recent-strip">
                {recent.slice(0, 8).map(item => (
                  <RecentItem key={item.id} item={item} ensureThumb={ensureThumb} onOpen={onOpenItem} />
                ))}
              </div>
            ) : (
              <div className="pk-empty-state">
                <Icon name="image" />
                <strong className="pk-empty-title">暂无截图或录屏</strong>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
