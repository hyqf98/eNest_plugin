import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import type { EngineListItem, EngineSettings, WallpaperCapabilities } from '../shared/contracts'
import { DEFAULT_ENGINE_SETTINGS, FPS_LIMITS, VIDEO_QUALITIES } from '../shared/contracts'
import type { I18nKey } from '../i18n'
import { Button, Dialog, DialogContent, DialogDescription, DialogOverlay, DialogTitle, Select, Switch } from '../ui'
import { Icon, Section, SettingRow as Row, StatusDot } from './common'

interface EnginesViewProps {
  capabilities: WallpaperCapabilities | null
  settings: EngineSettings | null
  diagnostics: { engineId: string; lines: string[] } | null
  t: (key: I18nKey) => string
  onStop: () => void
  onDiagnostics: (engineId: string) => void
  onCloseDiagnostics: () => void
  onApplySettings: (patch: Partial<EngineSettings>) => void
}

// 引擎回退成功时仍处于运行状态。通知和引擎页只显示回退结果，省去附在后面的原始异常。
export function engineStatusMessage({ message, state }: { state: string; message?: string }, t: EnginesViewProps['t']) {
  if (!message) return ''
  if (message.includes('启动失败，已回退内置引擎：')) return t('message.engineFallback')
  if (state !== 'error') return message
  if (message.startsWith('helper ')) return t('error.engine')
  return pluginErrorMessage(message, t('error.engine'))
}

// 设置页和引擎页使用相同的播放选项，并按当前引擎能力显示自动暂停开关。
export function EngineControls({ settings, engine, t, onApplySettings }: {
  settings: EngineSettings
  engine?: EngineListItem
  t: EnginesViewProps['t']
  onApplySettings: EnginesViewProps['onApplySettings']
}) {
  return (
    <>
      <Section icon="monitor" title={t('settings.performance')}>
        <Row label={t('label.fps')}>
          <Select
            value={String(settings.fpsLimit)}
            options={FPS_LIMITS.map(value => ({ value: String(value), label: `${value} FPS` }))}
            onChange={value => onApplySettings({ fpsLimit: Number(value) as EngineSettings['fpsLimit'] })}
            ariaLabel={t('label.fps')}
          />
        </Row>
        <Row label={t('label.quality')}>
          <Select
            value={settings.quality}
            options={[
              { value: 'low', label: t('quality.low') },
              { value: 'medium', label: t('quality.medium') },
              { value: 'high', label: t('quality.high') },
            ]}
            onChange={value => onApplySettings({ quality: value as EngineSettings['quality'] })}
            ariaLabel={t('label.quality')}
          />
        </Row>
        <Row label={t('label.videoQuality')}>
          <Select
            value={settings.videoQuality}
            options={VIDEO_QUALITIES.map(value => ({ value, label: t(`quality.${value}` as I18nKey) }))}
            onChange={value => onApplySettings({ videoQuality: value as EngineSettings['videoQuality'] })}
            ariaLabel={t('label.videoQuality')}
          />
        </Row>
        <Row label={t('label.mute')}><Switch checked={settings.mute} onCheckedChange={value => onApplySettings({ mute: value })} aria-label={t('label.mute')} /></Row>
      </Section>
      <Section icon="play" title={t('settings.playback')}>
        {engine?.capabilities.pauseOnFullscreen && <Row label={t('label.pauseFullscreen')}><Switch checked={settings.pauseOnFullscreen} onCheckedChange={value => onApplySettings({ pauseOnFullscreen: value })} aria-label={t('label.pauseFullscreen')} /></Row>}
        {engine?.capabilities.pauseOnBattery && <Row label={t('label.pauseBattery')}><Switch checked={settings.pauseOnBattery} onCheckedChange={value => onApplySettings({ pauseOnBattery: value })} aria-label={t('label.pauseBattery')} /></Row>}
        <Row label={t('label.pauseLock')}><Switch checked={settings.pauseOnLock} onCheckedChange={value => onApplySettings({ pauseOnLock: value })} aria-label={t('label.pauseLock')} /></Row>
        <Row label={t('label.lowPower')}><Switch checked={settings.lowPower} onCheckedChange={value => onApplySettings({ lowPower: value })} aria-label={t('label.lowPower')} /></Row>
      </Section>
    </>
  )
}

export function EnginesView({
  capabilities,
  settings,
  diagnostics,
  t,
  onStop,
  onDiagnostics,
  onCloseDiagnostics,
  onApplySettings,
}: EnginesViewProps) {
  if (!capabilities) return <div className="wh-view"><div className="pk-loading-state" role="status">{t('state.loading')}</div></div>
  const engine = capabilities.engines.find(item => item.descriptor.id === capabilities.activeEngineId) ?? capabilities.engines[0]
  const status = engine?.status ?? capabilities.engineStatus
  const message = engineStatusMessage(status, t)
  const running = status.state === 'running' || status.state === 'paused'
  const statusLabel = {
    starting: t('state.loading'),
    running: t('state.running'),
    stopped: t('state.stopped'),
    paused: t('state.paused'),
    error: t('state.failed'),
  }[status.state]

  return (
    <div className="wh-view wh-engines-view">
      <div className="wh-settings-columns">
        <section className="wh-settings-section wh-engine-summary">
          <header className="wh-engine-status">
            <div className="wh-engine-icon"><Icon name="engine" size={26} /></div>
            <div className="wh-engine-heading">
              <h2>{engine?.descriptor.name ?? t('label.engine')}</h2>
              <span className="wh-inline-status"><StatusDot state={status.state} />{statusLabel}</span>
            </div>
            <div className="wh-engine-status-actions">
              <Button onClick={() => onDiagnostics(capabilities.activeEngineId)}><Icon name="info" />{t('action.diagnostics')}</Button>
              {running && <Button onClick={onStop}><Icon name="stop" />{t('action.stop')}</Button>}
            </div>
          </header>
          {message && <p className="wh-hint">{message}</p>}
          {engine && <div className="wh-engine-caps">
            <span>{t('label.capabilities')}</span>
            {engine.capabilities.mediaTypes.map(type => <span key={type}>{t(('media.' + type) as I18nKey)}</span>)}
            {engine.capabilities.multipleMonitors && <span>{t('label.multiMonitor')}</span>}
            {engine.capabilities.fpsLimit && <span>{t('label.fps')}</span>}
            {engine.capabilities.pauseOnFullscreen && <span>{t('label.pauseFullscreen')}</span>}
          </div>}
        </section>
        <EngineControls engine={engine} settings={settings ?? DEFAULT_ENGINE_SETTINGS} t={t} onApplySettings={onApplySettings} />
      </div>

      <Dialog open={Boolean(diagnostics)} onOpenChange={open => { if (!open) onCloseDiagnostics() }}>
        <DialogOverlay />
        <DialogContent className="wh-dialog wh-dialog-wide">
          <DialogTitle>{t('action.diagnostics')}</DialogTitle>
          <DialogDescription>{diagnostics?.engineId}</DialogDescription>
          <pre className="wh-diagnostics">{diagnostics?.lines.join('\n')}</pre>
          <div className="wh-dialog-actions"><Button onClick={onCloseDiagnostics}>{t('action.close')}</Button></div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
