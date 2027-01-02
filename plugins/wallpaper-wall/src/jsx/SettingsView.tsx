import { useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import type {
  AppSettings,
  DiagnosticsReport,
  LibraryFolderResult,
  RotationSettings,
  RotationState,
  SourceListEntry,
  SourceScriptInfo,
  WallpaperCapabilities,
  WallpaperFit,
} from '../shared/contracts'
import { DEFAULT_ENGINE_SETTINGS, parseWallpaperError } from '../shared/contracts'
import type { I18nKey } from '../i18n'
import { Button, Input, Select, Switch } from '../ui'
import { EngineControls } from './EnginesView'
import { EmptyState, Icon, Section, SettingRow as Row, StatusDot, fitOptions, formatDate } from './common'

interface SettingsViewProps {
  settings: AppSettings | null
  folder: LibraryFolderResult | null
  sources: SourceListEntry[]
  rotation: RotationSettings | null
  rotationState?: RotationState
  capabilities: WallpaperCapabilities | null
  scripts: SourceScriptInfo[]
  diagnostics: DiagnosticsReport | null
  busy: boolean
  t: (key: I18nKey) => string
  onUpdate: (patch: Partial<AppSettings>) => void
  onPickFolder: () => void
  onUseDefaultFolder: () => void
  onSaveKey: (sourceId: string, key: string) => void
  onRemoveKey: (sourceId: string) => void
  onToggleSource: (sourceId: string, enabled: boolean) => void
  onToggleBackground: (enabled: boolean) => void
  onUpdateRotation: (patch: Partial<RotationSettings>) => void
  onNextRotation: () => void
  onInstallScriptFile: () => void
  onInstallScriptUrl: (url: string) => void
  onToggleScript: (id: string, enabled: boolean) => void
  onRemoveScript: (id: string) => void
  onRefreshDiagnostics: () => void
  onOpenExternal: (url: string) => void
}

export function SettingsView({
  settings,
  folder,
  sources,
  rotation,
  rotationState,
  capabilities,
  scripts,
  diagnostics,
  busy,
  t,
  onUpdate,
  onPickFolder,
  onUseDefaultFolder,
  onSaveKey,
  onRemoveKey,
  onToggleSource,
  onToggleBackground,
  onUpdateRotation,
  onNextRotation,
  onInstallScriptFile,
  onInstallScriptUrl,
  onToggleScript,
  onRemoveScript,
  onRefreshDiagnostics,
  onOpenExternal,
}: SettingsViewProps) {
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({})
  const [scriptUrl, setScriptUrl] = useState('')
  const fits = capabilities?.static.fits ?? ['fill', 'fit', 'stretch', 'center', 'tile', 'span']
  const engine = capabilities?.engines.find(item => item.descriptor.id === capabilities.activeEngineId) ?? capabilities?.engines[0]
  const engineSettings = settings?.engineSettings ?? DEFAULT_ENGINE_SETTINGS

  const libraryPath = folder?.path || settings?.libraryPath || t('state.notConfigured')

  return (
    <div className="wh-view wh-settings-view">
      <div className="wh-settings-columns">
        <div className="wh-settings-basics">
          <Section title={t('settings.general')} icon="settings">
            <div className="wh-setting-list">
              <Row label={t('label.background')}>
                <Switch checked={settings?.backgroundEnabled ?? false} onCheckedChange={onToggleBackground} disabled={busy} aria-label={t('label.background')} />
              </Row>
              {fits.length > 1 && <Row label={t('label.defaultFit')}>
                <Select
                  value={settings?.defaultFit ?? 'fill'}
                  options={fitOptions(t, fits as WallpaperFit[])}
                  onChange={value => onUpdate({ defaultFit: value as WallpaperFit })}
                  ariaLabel={t('label.defaultFit')}
                />
              </Row>}
            </div>
          </Section>
          <Section title={t('settings.library')} icon="folder">
            <code className="wh-path" title={libraryPath}>{libraryPath}</code>
            <div className="wh-folder-actions">
              <Button onClick={onPickFolder} disabled={busy}>{t('action.chooseFolder')}</Button>
              <Button variant="ghost" onClick={onUseDefaultFolder} disabled={busy}>{t('action.useDefaultFolder')}</Button>
            </div>
            {folder?.path && folder.writable === false && (
              <span className="wh-setting-error"><Icon name="alert" size={14} />{folder.message || t('error.libraryNotWritable')}</span>
            )}
          </Section>
        </div>

        {capabilities?.static.supported && <Section icon="clock" title={t('settings.rotation')} className="wh-rotation-section"
          action={<Button size="sm" onClick={onNextRotation} disabled={busy || !rotation?.enabled}>{t('action.next')}</Button>}>
          {rotation ? (
            <div className="wh-setting-list">
              <p className="wh-hint">{t('hint.scope')}</p>
              {rotation.enabled && <div className="wh-rotation-state" role="status">
                <span>{t(rotationState?.running ? 'state.running' : 'state.paused')} · {t('label.applied')} {rotationState?.appliedCount ?? 0}</span>
                {rotationState?.nextAt && <span>{t('label.nextAt')} {new Date(rotationState.nextAt).toLocaleString()}</span>}
                {rotationState?.message && <span>{pluginErrorMessage(rotationState.message, t('message.wallpaperFailed'))}</span>}
                {!settings?.backgroundEnabled ? <span>{t('hint.background')}</span> : !rotationState?.running && (
                  <Button onClick={() => onUpdateRotation({ enabled: true })} disabled={busy}>{t('action.resume')}</Button>
                )}
              </div>}
              <Row label={t('label.enableRotation')}><Switch checked={rotation.enabled} onCheckedChange={value => onUpdateRotation({ enabled: value })} aria-label={t('settings.rotation')} /></Row>
              <Row label={t('label.interval')}>
                <Select
                  value={String(rotation.intervalMinutes)}
                  options={[15, 30, 60, 180, 360, 720, 1440].map(value => ({ value: String(value), label: value < 60 ? `${value} ${t('unit.minutes')}` : `${Math.round(value / 60)} ${t('unit.hours')}` }))}
                  onChange={value => onUpdateRotation({ intervalMinutes: Number(value) })}
                  ariaLabel={t('label.interval')}
                />
              </Row>
              <Row label={t('label.rotationSource')}>
                <Select value={rotation.source} options={[{ value: 'library', label: t('library.title') }, { value: 'favorites', label: t('favorites.title') }]} onChange={value => onUpdateRotation({ source: value as RotationSettings['source'] })} ariaLabel={t('label.rotationSource')} />
              </Row>
              <Row label={t('label.order')}>
                <Select value={rotation.order} options={[{ value: 'sequential', label: t('order.sequential') }, { value: 'random', label: t('order.random') }]} onChange={value => onUpdateRotation({ order: value as RotationSettings['order'] })} ariaLabel={t('label.order')} />
              </Row>
              {fits.length > 1 && <Row label={t('label.rotationFit')}>
                <Select value={rotation.fit} options={fitOptions(t, fits as WallpaperFit[])} onChange={value => onUpdateRotation({ fit: value as WallpaperFit })} ariaLabel={t('label.rotationFit')} />
              </Row>}
              {engine?.detection.installed && <Row label={t('label.includeDynamic')}><Switch checked={rotation.includeDynamic} onCheckedChange={value => onUpdateRotation({ includeDynamic: value })} aria-label={t('label.includeDynamic')} /></Row>}
            </div>
          ) : null}
        </Section>}

        <Section title={t('settings.sources')} icon="web" className="wh-sources-section">
          <div className="wh-source-settings">
            {!sources.length && <EmptyState title={t('state.notConfigured')} />}
            {sources.map(source => (
              <article key={source.id} className="wh-source-setting" data-requires-key={source.requiresKey}>
                <header>
                  <div className="wh-source-title">
                    <strong>{source.name}</strong>
                    <span>{source.mediaTypes.map(type => t(`media.${type}` as I18nKey)).join(' · ')}</span>
                    {source.requiresKey ? <span className={`wh-key-state${source.hasKey ? ' saved' : ''}`}>{source.hasKey ? t('label.stored') : t('label.notStored')}</span> : null}
                  </div>
                  <Switch checked={source.enabled} onCheckedChange={value => onToggleSource(source.id, value)} disabled={busy} aria-label={`${source.name} ${source.enabled ? t('source.enabled') : t('source.disabled')}`} />
                </header>
                {source.requiresKey ? (
                  <div className="wh-key-row">
                    <Input
                      type="password"
                      value={keyDrafts[source.id] ?? ''}
                      placeholder={t('placeholder.apiKey')}
                      onChange={event => setKeyDrafts(current => ({ ...current, [source.id]: event.target.value }))}
                      aria-label={`${source.name} ${t('label.apiKey')}`}
                    />
                    <Button size="sm" onClick={() => { onSaveKey(source.id, keyDrafts[source.id] ?? ''); setKeyDrafts(current => ({ ...current, [source.id]: '' })) }} disabled={busy || !(keyDrafts[source.id] ?? '').trim()}>{t('action.save')}</Button>
                    {source.hasKey ? <Button size="sm" variant="ghost" onClick={() => onRemoveKey(source.id)} disabled={busy}>{t('action.removeKey')}</Button> : null}
                    {source.keyUrl ? <Button size="sm" variant="ghost" onClick={() => onOpenExternal(source.keyUrl as string)}>{t('action.openSource')}</Button> : null}
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        </Section>

        {engine?.detection.supported && (
          <EngineControls engine={engine} settings={engineSettings} t={t}
            onApplySettings={patch => onUpdate({ engineSettings: { ...engineSettings, ...patch } })} />
        )}

        <Section title={t('settings.scripts')} icon="code"
          action={<Button size="sm" onClick={onInstallScriptFile} disabled={busy}>{t('action.installScript')}</Button>}>
          <div className="wh-script-url">
            <Input value={scriptUrl} onChange={event => setScriptUrl(event.target.value)} placeholder={t('placeholder.scriptUrl')} aria-label={t('placeholder.scriptUrl')} />
            <Button size="sm" onClick={() => { onInstallScriptUrl(scriptUrl.trim()); setScriptUrl('') }} disabled={busy || !scriptUrl.trim()}>{t('action.installFromUrl')}</Button>
          </div>
          <div className="wh-script-list">
            {scripts.length ? scripts.map(script => (
              <div key={script.id} className="wh-script-row">
                <div>
                  <strong>{script.name}</strong>
                  <span>{formatDate(script.installedAt)}</span>
                  {script.legacyPending ? <span>{t('hint.legacyScript')}</span> : null}
                  {script.error ? <span>{pluginErrorMessage(parseWallpaperError(script.error).message, t('error.script'))}</span> : null}
                </div>
                <Switch checked={script.enabled} onCheckedChange={value => onToggleScript(script.id, value)} disabled={busy} aria-label={script.name} />
                <Button size="sm" variant="ghost" aria-label={t('action.remove') + ' ' + script.name} onClick={() => onRemoveScript(script.id)} disabled={busy}>{t('action.remove')}</Button>
              </div>
            )) : <EmptyState title={t('settings.noScripts')} />}
          </div>
        </Section>

        <Section title={t('settings.diagnostics')} icon="info"
          action={<Button size="sm" onClick={onRefreshDiagnostics} disabled={busy}>{t('action.refresh')}</Button>}>
          {diagnostics ? (
            <div className="wh-setting-list">
              <Row label={t('label.platform')}><span>{diagnostics.platform}-{diagnostics.arch}</span></Row>
              <Row label={t('label.engine')}><span className="wh-inline-status"><StatusDot state={diagnostics.helperInstalled ? 'installed' : 'unsupported'} />{diagnostics.helperTarget} · {diagnostics.helperInstalled ? t('state.installed') : t('state.notInstalled')}</span></Row>
              <Row label={t('library.title')}><span>{diagnostics.libraryCount} {t('unit.items')}</span></Row>
            </div>
          ) : <p className="pk-empty-state is-compact">{t('state.notConfigured')}</p>}
        </Section>
      </div>
    </div>
  )
}
