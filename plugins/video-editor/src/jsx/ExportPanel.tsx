/**
 * 导出面板：格式、画质、分辨率、帧率、去掉声音，加开始按钮和进度。
 *
 * 面板不关心走哪条引擎，由上层决定；它只负责收集参数和展示进度。
 */

import { type CSSProperties, memo } from 'react'
import { DownloadSimple, X } from '@phosphor-icons/react'
import { Button, Segmented, Select, Switch } from '../ui/index'
import type { ExportQuality, ExportResolution, ExportSettings, SystemStatus } from '../shared/contracts'

export interface ExportPanelProps {
  settings: ExportSettings
  onSettings: (next: ExportSettings) => void
  status: SystemStatus
  /** 这台机器的内置引擎能不能编码 H.264；没有 ffmpeg 且编不了时只能导出音频 */
  canEncodeVideo: boolean
  /** 成片时长（秒） */
  duration: number
  /** 这次导出会不会走快速复制 */
  fastCopy: boolean
  busy: boolean
  /** 0 到 1；导出中才有 */
  progress: number | null
  /** 导出中显示的阶段说明 */
  stage: string | null
  onStart: () => void
  onCancel?: () => void
  onClose: () => void
}

const QUALITY: { value: ExportQuality; label: string }[] = [
  { value: 'low', label: '标准' },
  { value: 'medium', label: '高清' },
  { value: 'high', label: '极高' },
]

const RESOLUTION: { value: ExportResolution; label: string }[] = [
  { value: 'keep', label: '跟随原视频' },
  { value: '1080', label: '1080P' },
  { value: '720', label: '720P' },
]

/** 下拉项必须有非空值，提交时将 keep 转回省略帧率。 */
const FRAME_RATES = ['keep', '24', '25', '30', '60']

const formatDuration = (seconds: number): string => {
  const safe = Math.round(seconds)
  return safe >= 60 ? `${Math.floor(safe / 60)} 分 ${safe % 60} 秒` : `${safe} 秒`
}

export const ExportPanel = memo(function ExportPanel(props: ExportPanelProps) {
  const { settings, onSettings, status, canEncodeVideo, duration, fastCopy, busy, progress, stage, onStart, onCancel, onClose } = props
  const patch = (extra: Partial<ExportSettings>) => onSettings({ ...settings, ...extra })

  const percent = progress === null ? undefined : Math.round(progress * 100)
  const videoSupported = status.ffmpeg || canEncodeVideo
  const audioOnly = settings.format === 'mp3'
  // 快速复制只在「不改分辨率帧率、导出视频」时成立
  const willFastCopy = fastCopy && status.ffmpeg && !audioOnly && settings.resolution === 'keep' && !settings.frameRate

  return (
    <div className="ve-export" role="region" aria-label="导出">
      <div className="ve-export-head">
        <span className="ve-export-title">导出</span>
        <Button variant="ghost" className="ve-icon-btn" aria-label="关闭导出面板" onClick={onClose} disabled={busy}><X /></Button>
      </div>

      <div className="ve-export-rows">
        <div className="ve-export-row">
          <span className="ve-export-label">格式</span>
          <Segmented
            value={audioOnly ? 'mp3' : 'mp4'}
            onChange={value => patch({ format: value as ExportSettings['format'] })}
            disabled={busy}
            ariaLabel="导出格式"
            options={[{ value: 'mp4', label: 'MP4 视频', disabled: !videoSupported }, { value: 'mp3', label: 'MP3 音频' }]}
          />
        </div>

        {!audioOnly && (
          <>
            <div className="ve-export-row">
              <span className="ve-export-label">画质</span>
              <Segmented value={settings.quality} onChange={value => patch({ quality: value as ExportQuality })} disabled={busy} ariaLabel="画质" options={QUALITY} />
            </div>
            <div className="ve-export-row">
              <span className="ve-export-label">分辨率</span>
              <Select value={settings.resolution} onChange={value => patch({ resolution: value as ExportResolution })} disabled={busy} ariaLabel="分辨率" options={RESOLUTION} />
            </div>
            <div className="ve-export-row">
              <span className="ve-export-label">帧率</span>
              <Select
                value={settings.frameRate ? String(settings.frameRate) : 'keep'}
                onChange={value => patch({ frameRate: value === 'keep' ? undefined : Number(value) })}
                disabled={busy}
                ariaLabel="帧率"
                options={FRAME_RATES.map(value => ({ value, label: value === 'keep' ? '跟随原视频' : `每秒 ${value} 帧` }))}
              />
            </div>
            <div className="ve-export-row">
              <span className="ve-export-label">去掉声音</span>
              <Switch checked={settings.mute} onCheckedChange={checked => patch({ mute: checked })} disabled={busy} aria-label="导出的视频不带声音" />
            </div>
          </>
        )}
      </div>

      <div className="ve-export-note">
        <p>成片约 {formatDuration(duration)}，导出时跳过轨道空隙。</p>
        {!status.ffmpeg && <p>使用内置引擎，导出速度较慢。</p>}
        {willFastCopy && <p>优先复制原始画面。切口偏离关键帧时会重新编码。</p>}
      </div>

      {busy ? (
        <div className="ve-export-progress">
          <div className="enest-progress" role="progressbar" aria-label="导出进度"
            aria-valuenow={percent} data-indeterminate={percent === undefined}
            style={{ '--enest-progress': `${percent ?? 0}%` } as CSSProperties} />
          <div className="ve-progress-text">
            <span>{stage ?? '正在准备…'}</span>
            {percent !== undefined && <span>{percent}%</span>}
          </div>
          {onCancel && <Button variant="ghost" onClick={onCancel}>取消</Button>}
        </div>
      ) : (
        <Button variant="primary" className="ve-export-start" onClick={onStart} disabled={duration <= 0}>
          <DownloadSimple /> 选择位置并导出
        </Button>
      )}
    </div>
  )
})
