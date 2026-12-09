/**
 * 设置页：刷新频率、历史记录开关与保留、单位。
 * 历史配置写到后端，立即生效。
 */
import { useCallback, useEffect, useState } from 'react'
import { backendMethods, call } from '../backend'

interface HistoryConfig {
  enabled: boolean
  keepDays: number
  maxBytes: number
}

const KEEP_DAYS = [1, 3, 7, 14, 30, 90]
const MAX_MB = [50, 100, 200, 500, 1024]

export function SettingsPage() {
  const [config, setConfig] = useState<HistoryConfig | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    void (async () => {
      try {
        setConfig(await call<HistoryConfig>(backendMethods.historyConfig))
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    })()
  }, [])

  const update = useCallback(async (patch: { enabled?: boolean; keepDays?: number; maxBytesMB?: number }) => {
    setSaved(false)
    try {
      const next = await call<HistoryConfig>(backendMethods.historyConfig, [patch])
      setConfig(next)
      setSaved(true)
      setTimeout(() => setSaved(false), 1500)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [])

  if (!config) {
    return <div className="tm-page"><div className="tm-empty"><span className="tm-empty-title">正在读取设置…</span>{error ? <span className="tm-empty-hint">{error}</span> : null}</div></div>
  }

  // 存档字节数换成 MB 后可能不在预设档位里（例如 190 MB 会落到 50 MB），
  // 取最接近的档位显示，避免下拉框显示与实际配置不一致
  const maxMb = MAX_MB.reduce((best, mb) => (Math.abs(mb - config.maxBytes / 1048576) < Math.abs(best - config.maxBytes / 1048576) ? mb : best), MAX_MB[0])

  return (
    <div className="tm-page" style={{ gridTemplateRows: 'minmax(0, 1fr)' }}>
      <div className="tm-settings">
        <section className="tm-card">
          <div className="tm-card-head">
            <span className="tm-card-title">历史记录</span>
            {saved ? <span className="tm-card-meta">已保存</span> : null}
            {error ? <span className="tm-card-meta" style={{ color: 'var(--danger, #c54f46)' }}>{error}</span> : null}
          </div>
          <div className="tm-settings-body">
            <div className="tm-setting-row">
              <div>
                <div className="tm-setting-label">记录历史</div>
                <div className="tm-setting-note">每 5 秒记一帧整机指标和当时最忙的进程，用于历史页回看</div>
              </div>
              <button type="button" className={`tm-switch${config.enabled ? ' on' : ''}`} onClick={() => void update({ enabled: !config.enabled })} aria-pressed={config.enabled} />
            </div>
            <div className="tm-setting-row">
              <div>
                <div className="tm-setting-label">保留天数</div>
                <div className="tm-setting-note">超过天数的记录在清理时删除</div>
              </div>
              <select className="tm-select" value={config.keepDays} disabled={!config.enabled} onChange={event => void update({ keepDays: Number(event.target.value) })}>
                {KEEP_DAYS.map(days => <option key={days} value={days}>{days} 天</option>)}
              </select>
            </div>
            <div className="tm-setting-row">
              <div>
                <div className="tm-setting-label">占用上限</div>
                <div className="tm-setting-note">超过上限时从最旧的记录开始删</div>
              </div>
              <select className="tm-select" value={maxMb} disabled={!config.enabled} onChange={event => void update({ maxBytesMB: Number(event.target.value) })}>
                {MAX_MB.map(mb => <option key={mb} value={mb}>{mb} MB</option>)}
              </select>
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
