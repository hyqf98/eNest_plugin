import { useEffect, useState } from 'react'
import { Icon } from '../components/Icon.jsx'
import { LazyThumb } from '../components/Thumb.jsx'
import { MoreMenu, Segmented, Select, Switch } from '../ui/index.jsx'
import { formatBytes, formatClock, formatTime } from '../lib/format.js'

export const CAPTURE_ACTIONS = [
  { value: 'annotate', label: '标注' },
  { value: 'preview', label: '预览' },
  { value: 'copy', label: '复制' },
  { value: 'pin', label: '贴图' }
]

const MODE_OPTIONS = [
  { value: 'image', label: <><Icon name="capture" />截图</> },
  { value: 'record', label: <><Icon name="record" />录屏</> }
]

const ACTIONS_BY_MODE = {
  image: [
    { id: 'image', icon: 'frame', label: '区域截图' },
    { id: 'full', icon: 'fullscreen', label: '全屏截图' },
    { id: 'longshot', icon: 'longshot', label: '长截图' }
  ],
  record: [
    { id: 'record', icon: 'record', label: '区域录屏' },
    { id: 'record-full', icon: 'recordFull', label: '全屏录屏' }
  ]
}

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

export function CaptureToolbar({ captureMode, onCaptureModeChange, active, busy }) {
  return (
    <div className="sa-stage-status">
      <Segmented
        className="sa-mode-segment"
        value={captureMode}
        options={MODE_OPTIONS}
        onChange={onCaptureModeChange}
        disabled={busy || Boolean(active)}
        ariaLabel="拍摄模式"
      />
    </div>
  )
}

function DisplayTarget({ displays, displayId, onDisplayChange, disabled }) {
  const choices = displays.map((display, index) => ({ value: String(display.id), label: display.primary ? '主显示器' : `显示器 ${index + 1}` }))
  if (!choices.length) return null
  if (choices.length === 1) return <span className="sa-display-name">{choices[0].label}</span>
  const selected = choices.find(choice => choice.value === String(displayId)) ?? choices[0]
  return <Select value={selected.value} options={choices} onChange={value => onDisplayChange(Number(value))}
    disabled={disabled} ariaLabel="选择拍摄显示器" />
}

export function QuickCaptureToolbar({ captureMode, onCaptureModeChange, displays, displayId, onDisplayChange, recordAudio, busy, active, onSessionAction, onAction, onNavigate, onSettings }) {
  const recording = captureMode === 'record'
  const [primary, ...alternatives] = ACTIONS_BY_MODE[captureMode]
  return (
    <div className="sa-quick-command">
      {active ? <SessionPill active={active} onAction={onSessionAction} /> : (
        <>
          <div className="sa-quick-split" role="group" aria-label={recording ? '开始录屏' : '开始截图'}>
            <button type="button" className="pk-btn pk-btn-primary sa-quick-primary" disabled={busy} onClick={() => { void onAction(primary.id) }}>
              <Icon name={primary.icon} />{primary.label}
            </button>
            <MoreMenu label="▾" ariaLabel={recording ? '其他录屏方式' : '其他截图方式'} buttonClassName="sa-capture-alternatives" disabled={busy}
              items={alternatives.map(action => ({ key: action.id, label: action.label, onSelect: () => { void onAction(action.id) } }))} />
          </div>
          <button type="button" className="pk-btn pk-btn-ghost sa-switch-capture" disabled={busy}
            aria-label={recording ? '切换到截图' : '切换到录屏'} onClick={() => onCaptureModeChange(recording ? 'image' : 'record')}>
            <Icon name={recording ? 'capture' : 'record'} />{recording ? '截图' : '录屏'}
          </button>
        </>
      )}
      <MoreMenu label="更多" ariaLabel="更多屏幕助手操作" items={[
        { key: 'tools', label: '工具箱', onSelect: () => onNavigate('tools') },
        { key: 'pins', label: '贴图', onSelect: () => onNavigate('pins') },
        { sep: true },
        { key: 'settings', label: '屏幕助手设置', onSelect: onSettings },
      ]} />
      {!active && displays.length > 1 && <DisplayTarget displays={displays} displayId={displayId} onDisplayChange={onDisplayChange} disabled={busy} />}
      {!active && recording && (
        <span className="sa-quick-target">{displays.length === 1 ? <><DisplayTarget displays={displays} /> · </> : null}系统声音{recordAudio ? '开' : '关'}</span>
      )}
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
  captureMode = 'image',
  displays = [],
  displayId,
  onDisplayChange,
  settings,
  onToggleAudio,
  recent = [],
  ensureThumb,
  busy,
  active,
  onAction,
  onOpenItem,
  onOpenLibrary,
  quick
}) {
  const disabled = busy || !!active
  const isRecording = captureMode === 'record'
  const actions = ACTIONS_BY_MODE[isRecording ? 'record' : 'image']
  const mediaSummary = `${recent.length} 项 · ${formatBytes(recent.reduce((sum, item) => sum + (item.bytes || 0), 0))}`
  const options = (isRecording || displays.length > 0) && (
    <div className="sa-stage-options" role="group" aria-label={isRecording ? '录屏选项' : '截图目标'}>
      {displays.length > 0 && (
        <div className="sa-stage-option">
          <Icon name="monitor" />
          <DisplayTarget displays={displays} displayId={displayId} onDisplayChange={onDisplayChange} disabled={disabled} />
        </div>
      )}
      {isRecording && (
        <div className="sa-stage-option">
          <span>系统声音</span>
          <Switch checked={settings.recordAudio === true} onCheckedChange={onToggleAudio} disabled={disabled} aria-label="录制系统声音" />
        </div>
      )}
    </div>
  )
  return (
    <div className="sa-view">
      <div className="sa-capture">
        {!quick && <section className="sa-stage" aria-label="屏幕拍摄">
          {busy && !active ? <div className="sa-stage-busy" role="status"><span className="sa-spinner" /> 正在准备…</div> : null}
          <StageArt />
          <div className="sa-stage-controls">
            <div className="sa-dock" role="group" aria-label={isRecording ? '开始录屏' : '开始截图'}>
              {actions.map((action, index) => (
                <button
                  key={action.id}
                  type="button"
                  className={`sa-dock-btn${index === 0 ? ' primary' : ''}`}
                  disabled={disabled}
                  onClick={() => onAction(action.id)}
                >
                  <Icon name={action.icon} />
                  {action.label}
                </button>
              ))}
            </div>
            {options}
          </div>
        </section>}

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
