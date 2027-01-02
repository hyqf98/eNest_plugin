/**
 * 设置页：显示与动画、历史记录开关与保留策略。
 * 历史配置写到后端，立即生效。
 */
import { useCallback, useEffect, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { MotionControls } from '../MotionControls'
import { Select, Switch } from '../../ui/index.jsx'
import { backendMethods, call } from '../backend'

interface HistoryConfig {
  enabled: boolean
  keepDays: number
  maxBytes: number
}

const KEEP_DAYS = [1, 3, 7, 14, 30, 90]
const MAX_MB = [50, 100, 200, 500, 1024]
const KEEP_OPTIONS = KEEP_DAYS.map(days => ({ value: String(days), label: days + ' 天' }))
const SIZE_OPTIONS = MAX_MB.map(mb => ({ value: String(mb), label: mb + ' MB' }))

export function SettingsPage() {
  const [config, setConfig] = useState<HistoryConfig | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [legacy, setLegacy] = useState(false)
  const [importing, setImporting] = useState(false)

  useEffect(() => {
    void (async () => {
      try {
        setConfig(await call<HistoryConfig>(backendMethods.historyConfig))
        setLegacy(Boolean(await call<string>(backendMethods.historyLegacy)))
      } catch (err) {
        setError(pluginErrorMessage(err, '读取历史设置失败，请重新打开设置。'))
      }
    })()
  }, [])

  const update = useCallback(async (patch: { enabled?: boolean; keepDays?: number; maxBytesMB?: number }) => {
    setSaved(false)
    try {
      const next = await call<HistoryConfig>(backendMethods.historyConfig, [patch])
      setConfig(next)
      setLegacy(Boolean(await call<string>(backendMethods.historyLegacy)))
      setSaved(true)
      setTimeout(() => setSaved(false), 1500)
    } catch (err) {
      setError(pluginErrorMessage(err, '更新失败，请重新打开设置核对。'))
    }
  }, [])

  async function importHistory() {
    setImporting(true)
    try {
      if (await call<boolean>(backendMethods.historyImport)) {
        setLegacy(false)
        setSaved(true)
      }
    } catch (err) { setError(pluginErrorMessage(err, '导入历史记录失败，请稍后重试。')) }
    finally { setImporting(false) }
  }

  // 存档字节数换成 MB 后可能不在预设档位里（例如 190 MB 会落到 50 MB），
  // 取最接近的档位显示，避免下拉框显示与实际配置不一致
  const maxMb = config && MAX_MB.reduce((best, mb) => (Math.abs(mb - config.maxBytes / 1048576) < Math.abs(best - config.maxBytes / 1048576) ? mb : best), MAX_MB[0])

  return (
    <div className="tm-page" style={{ gridTemplateRows: 'minmax(0, 1fr)' }}>
      <div className="tm-settings">
        <section className="tm-card">
          <div className="tm-card-head"><span className="tm-card-title">显示与动画</span></div>
          <div className="tm-settings-body">
            <div className="tm-setting-row">
              <div>
                <div className="tm-setting-label">数据刷新与动画帧率</div>
                <div className="tm-setting-note">间隔越长，系统采样开销越小。窗口隐藏后每 5 秒采样一次。</div>
              </div>
              <MotionControls />
            </div>
          </div>
        </section>
        <section className="tm-card">
          <div className="tm-card-head">
            <span className="tm-card-title">历史记录</span>
            {saved ? <span className="tm-card-meta">已保存</span> : null}
            {error ? <span className="tm-card-meta" style={{ color: 'var(--danger, #c54f46)' }}>{error}</span> : null}
          </div>
          {config ? <div className="tm-settings-body">
            <div className="tm-setting-row">
              <div>
                <div className="tm-setting-label">记录历史</div>
                <div className="tm-setting-note">每 5 秒记一帧整机指标和当时最忙的进程，用于历史页回看</div>
              </div>
              <Switch aria-label="记录历史" checked={config.enabled} onCheckedChange={(enabled: boolean) => void update({ enabled })} />
            </div>
            <div className="tm-setting-row">
              <div>
                <div className="tm-setting-label">保留天数</div>
                <div className="tm-setting-note">超过天数的记录在清理时删除</div>
              </div>
              <Select ariaLabel="保留天数" value={String(config.keepDays)} disabled={!config.enabled}
                options={KEEP_OPTIONS} className="tm-rate" minWidth={116} hint={undefined}
                onChange={(value: string) => void update({ keepDays: Number(value) })} />
            </div>
            <div className="tm-setting-row">
              <div>
                <div className="tm-setting-label">占用上限</div>
                <div className="tm-setting-note">超过上限时从最旧的记录开始删</div>
              </div>
              <Select ariaLabel="占用上限" value={String(maxMb)} disabled={!config.enabled}
                options={SIZE_OPTIONS} className="tm-rate" minWidth={116} hint={undefined}
                onChange={(value: string) => void update({ maxBytesMB: Number(value) })} />
            </div>
            {legacy && <div className="tm-setting-row">
              <div>
                <div className="tm-setting-label">旧版性能记录</div>
                <div className="tm-setting-note">导入缺少的日期，保留原文件</div>
              </div>
              <button type="button" className="tm-btn" disabled={importing} onClick={() => void importHistory()}>{importing ? <><span className="enest-runner" aria-hidden="true" />导入中…</> : '导入'}</button>
            </div>}
          </div> : !error && <div className="pk-loading-state" role="status">正在读取设置…</div>}
        </section>
      </div>
    </div>
  )
}
