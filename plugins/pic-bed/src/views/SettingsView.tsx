import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, CheckCircle, Copy, Plus, Trash } from '@phosphor-icons/react'
import { useApp } from '../js/state'
import * as api from '../js/api'
import type { BedView } from '../js/api'
import type { AppSettings, Field } from '../shared/contracts'
import { Spinner } from '../components/base'
import { Glyph } from '../components/Glyph'
import { Button, Input, Select, Switch, Tooltip } from '../ui'

type Panel = 'beds' | 'service'

export function SettingsView() {
  const app = useApp()
  const [panel, setPanel] = useState<Panel>(app.settingsPanel === 'service' ? 'service' : 'beds')
  const [editing, setEditing] = useState<BedView | null>(null)
  const [isNew, setIsNew] = useState(false)

  const close = (): void => app.setNav('gallery')
  const openBed = (bed: BedView): void => { setEditing(structuredClone(bed)); setIsNew(false) }
  const addBed = (): void => {
    const first = app.definitions[0]
    if (!first) return
    setEditing({ id: '', kind: first.kind, name: '', config: {}, secretSet: [], createdAt: Date.now() })
    setIsNew(true)
  }

  return (
    <div className="pb-settings">
      <header className="pb-nav">
        <div className="pb-nav-bar">
          <button type="button" className="pb-back" onClick={close} aria-label="返回"><Glyph icon={ArrowLeft} size={16} /><span>设置</span></button>
          <div className="pb-seg" role="tablist" aria-label="设置分区">
            <button type="button" role="tab" aria-selected={panel === 'beds'} className="pb-seg-item" onClick={() => setPanel('beds')}>图床</button>
            <button type="button" role="tab" aria-selected={panel === 'service'} className="pb-seg-item" onClick={() => setPanel('service')}>上传服务</button>
          </div>
        </div>
      </header>

      <div className="pb-settings-body">
        {panel === 'service' ? <ServicePanel /> : editing ? (
          <BedForm bed={editing} isNew={isNew} onDone={() => setEditing(null)} />
        ) : (
          <div className="pb-settings-2col">
            <section className="pb-card">
              <header className="pb-card-head">
                <h3 className="pb-section-title">图床</h3>
                <Button size="sm" variant="primary" onClick={addBed}><Glyph icon={Plus} size={14} />添加</Button>
              </header>
              {app.beds.length ? (
                <ul className="pb-bed-list">
                  {app.beds.map(bed => {
                    const definition = app.definitions.find(item => item.kind === bed.kind)
                    const isDefault = app.settings.defaultBedId ? bed.id === app.settings.defaultBedId : bed === app.beds[0]
                    return (
                      <li key={bed.id} className={isDefault ? 'pb-bed-row is-default' : 'pb-bed-row'}>
                        <button type="button" className="pb-bed-main" onClick={() => openBed(bed)}>
                          <span className="pb-bed-name">{bed.name}</span>
                          <span className="pb-bed-kind">{definition?.label ?? bed.kind}</span>
                        </button>
                        {isDefault ? <span className="pb-badge">默认</span> : (
                          <Tooltip content="设为默认">
                            <button type="button" className="pb-icon-btn" aria-label="设为默认" onClick={() => { void setDefault(app, bed) }}><Glyph icon={CheckCircle} size={15} /></button>
                          </Tooltip>
                        )}
                        <Tooltip content="删除">
                          <button type="button" className="pb-icon-btn is-danger" aria-label="删除" onClick={() => { void removeBed(app, bed) }}><Glyph icon={Trash} size={15} /></button>
                        </Tooltip>
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <p className="pb-hint">还没有图床。点「添加」配置一个。</p>
              )}
            </section>

            <section className="pb-card">
              <header className="pb-card-head"><h3 className="pb-section-title">上传偏好</h3></header>
              <Preferences settings={app.settings} onSave={patch => { void app.saveSettings(patch) }} />
            </section>
          </div>
        )}
      </div>
    </div>
  )
}

type App = ReturnType<typeof useApp>

/** 设为默认图床：原样回传当前图床，只改偏好里的默认项 */
async function setDefault(app: App, bed: BedView): Promise<void> {
  await app.saveSettings({ defaultBedId: bed.id })
}

/** 删除图床：确认框在后端（宿主原生确认）；不再被引用的凭据由页面从保险库移除 */
async function removeBed(app: App, bed: BedView): Promise<void> {
  const result = await app.removeBed(bed.id)
  for (const ref of result) await api.host.removeSecret(ref)
}

function Preferences({ settings, onSave }: { settings: AppSettings; onSave: (patch: Partial<AppSettings>) => void }) {
  return (
    <div className="pb-prefs">
      <label className="pb-field">
        <span className="pb-field-label">默认链接格式</span>
        <Select
          value={settings.linkFormat}
          ariaLabel="默认链接格式"
          options={[
            { value: 'markdown', label: 'Markdown' }, { value: 'url', label: 'URL' }, { value: 'html', label: 'HTML' },
            { value: 'ubb', label: 'UBB' }, { value: 'custom', label: '自定义' }
          ]}
          onChange={value => onSave({ linkFormat: value as AppSettings['linkFormat'] })}
        />
      </label>
      {settings.linkFormat === 'custom' ? (
        <label className="pb-field">
          <span className="pb-field-label">自定义模板</span>
          <Input value={settings.customLinkTemplate} placeholder="![$fileName]($url)" aria-label="自定义模板"
            onChange={event => onSave({ customLinkTemplate: event.target.value })} />
          <span className="pb-field-hint">可用变量：$url、$fileName（不含扩展名）、$extName（含点）</span>
        </label>
      ) : null}
      <label className="pb-field">
        <span className="pb-field-label">文件名</span>
        <Select
          value={settings.naming}
          ariaLabel="文件名规则"
          options={[{ value: 'timestamp', label: '时间戳' }, { value: 'origin', label: '保留原名' }, { value: 'hash', label: '内容摘要' }]}
          onChange={value => onSave({ naming: value as AppSettings['naming'] })}
        />
      </label>
      <div className="pb-field pb-field-row">
        <span className="pb-field-label">上传后自动复制链接</span>
        <Switch checked={settings.autoCopy} onCheckedChange={value => onSave({ autoCopy: value })} aria-label="上传后自动复制链接" />
      </div>
      <div className="pb-field pb-field-row">
        <span className="pb-field-label">删除时同时删除云端文件</span>
        <Switch checked={settings.deleteRemote} onCheckedChange={value => onSave({ deleteRemote: value })} aria-label="删除时同时删除云端文件" />
      </div>
      <span className="pb-field-hint">这是确认条上的默认值；每次删除前都会再确认，并可当场改选。不支持删除的图床只移除记录。</span>
    </div>
  )
}

/**
 * 由适配器的字段声明驱动的表单。凭据先进保险库，拿到引用再交给后端；
 * 没重新填的凭据不提交，由后端沿用已有引用（引用不回传页面，所以这里只看得到「已配置」）。
 */
function BedForm({ bed, isNew, onDone }: { bed: BedView; isNew: boolean; onDone: () => void }) {
  const app = useApp()
  const [draft, setDraft] = useState<BedView>(bed)
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const definition = useMemo(() => app.definitions.find(item => item.kind === draft.kind), [app.definitions, draft.kind])

  // 切换图床类型时清空不再适用的字段，避免把上一个类型的配置带过去
  useEffect(() => {
    const allowed = new Set(definition?.fields.map(field => field.key) ?? [])
    setDraft(current => ({ ...current, config: Object.fromEntries(Object.entries(current.config).filter(([key]) => allowed.has(key))) }))
  }, [definition])

  const save = async (): Promise<void> => {
    if (!definition) return
    if (!draft.name.trim()) { setError('请填写图床名称'); return }
    // 必填的凭据：新填了，或之前已配置过，二者之一即可
    const missing = definition.fields.find(field => field.required && !(
      field.type === 'secret' ? secrets[field.key] || draft.secretSet.includes(field.key) : draft.config[field.key]?.trim()
    ))
    if (missing) { setError('请填写' + missing.label); return }
    setSaving(true)
    setError('')
    try {
      const refs: Record<string, string> = {}
      for (const [key, value] of Object.entries(secrets)) {
        if (value) refs[key] = await api.host.saveSecret('bed:' + (draft.id || 'new') + ':' + key, value)
      }
      await app.saveConfig({ id: draft.id, kind: draft.kind, name: draft.name, config: draft.config, createdAt: draft.createdAt, secrets: refs })
      onDone()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally { setSaving(false) }
  }

  return (
    <section className="pb-card pb-bed-form">
      <header className="pb-card-head">
        <button type="button" className="pb-back" onClick={onDone} aria-label="返回图床列表"><Glyph icon={ArrowLeft} size={16} /><span>{isNew ? '添加图床' : '编辑图床'}</span></button>
      </header>

      <div className="pb-bed-form-body">
        {isNew ? (
          <div className="pb-kind-grid" role="radiogroup" aria-label="图床类型">
            {app.definitions.map(item => (
              <button key={item.kind} type="button" role="radio" aria-checked={draft.kind === item.kind}
                className={draft.kind === item.kind ? 'pb-kind is-active' : 'pb-kind'}
                onClick={() => setDraft({ ...draft, kind: item.kind, name: draft.name || item.label, config: {}, secretSet: [] })}>
                <span className="pb-kind-label">{item.label}</span>
                <span className="pb-kind-summary">{item.summary}</span>
              </button>
            ))}
          </div>
        ) : null}

        <label className="pb-field">
          <span className="pb-field-label">名称</span>
          <Input value={draft.name} placeholder="给这个图床起个名字" aria-label="图床名称" onChange={event => setDraft({ ...draft, name: event.target.value })} />
        </label>

        {definition?.fields.map(field => (
          <FieldInput key={field.key} field={field} value={draft.config[field.key] ?? ''} configured={draft.secretSet.includes(field.key)}
            onChange={value => {
              if (field.type === 'secret') setSecrets(current => ({ ...current, [field.key]: value }))
              else setDraft({ ...draft, config: { ...draft.config, [field.key]: value } })
            }} />
        ))}

        {error ? <p className="pb-form-error" role="alert">{error}</p> : null}

        <div className="pb-form-actions">
          <Button variant="ghost" onClick={onDone} disabled={saving}>取消</Button>
          <Button variant="primary" onClick={() => { void save() }} disabled={saving}>
            {saving ? <Spinner /> : null}保存
          </Button>
        </div>
      </div>
    </section>
  )
}

function FieldInput({ field, value, configured, onChange }: { field: Field; value: string; configured: boolean; onChange: (value: string) => void }) {
  if (field.type === 'switch') {
    return (
      <div className="pb-field pb-field-row">
        <span className="pb-field-label">{field.label}</span>
        <Switch checked={value === 'true'} onCheckedChange={checked => onChange(checked ? 'true' : '')} aria-label={field.label} />
      </div>
    )
  }
  if (field.type === 'select') {
    return (
      <label className="pb-field">
        <span className="pb-field-label">{field.label}</span>
        <Select value={value || (field.options[0]?.value ?? '')} ariaLabel={field.label} options={field.options} onChange={onChange} />
      </label>
    )
  }
  return (
    <label className="pb-field">
      <span className="pb-field-label">{field.label}{field.required ? <span className="pb-required" aria-hidden="true">*</span> : null}</span>
      <Input
        type={field.type === 'secret' ? 'password' : 'text'}
        value={value}
        placeholder={configured ? '已配置，留空保持不变' : field.placeholder}
        autoComplete="off"
        aria-label={field.label}
        onChange={event => onChange(event.target.value)}
      />
      {field.hint ? <span className="pb-field-hint">{field.hint}</span> : null}
    </label>
  )
}

function ServicePanel() {
  const app = useApp()
  const status = app.service
  const [toggling, setToggling] = useState(false)
  const running = status?.state === 'running'
  const needsConsent = !!status?.enabled && status.state === 'failed' && status.error.includes('授权')
  const port = status?.address ? new URL(status.address).port : '36677'

  const toggle = async (next: boolean): Promise<void> => {
    setToggling(true)
    try { await api.host.setServiceEnabled(next) } catch (error) { await app.notify(error instanceof Error ? error.message : String(error), 'error') }
    finally { setToggling(false) }
  }
  const copyAddress = async (): Promise<void> => {
    if (!status?.address) return
    await api.host.writeText(status.address)
    await app.notify('已复制服务地址', 'success')
  }

  return (
    <section className="pb-service">
      <div className="pb-card pb-service-main">
        <header className="pb-card-head">
          <h3 className="pb-section-title">本机上传服务</h3>
          <span className={running ? 'pb-state is-on' : 'pb-state'}>{running ? '运行中' : status?.state === 'starting' ? '启动中' : status?.state === 'failed' ? '启动失败' : '未开启'}</span>
        </header>
        <p className="pb-hint">
          开启后在本机监听端口，兼容 PicList 的上传接口。Typora、Obsidian 等按 PicGo / PicList 配置的软件可以直接把图片传到这里。
          服务不依赖插件页面：关掉页面或重启应用后仍会运行。
        </p>

        <div className="pb-service-toggle">
          <div className="pb-service-toggle-text">
            <span className="pb-field-label">启用上传服务</span>
            <span className="pb-field-hint">默认只监听本机 127.0.0.1，只有这台电脑上的软件能访问</span>
          </div>
          <Switch checked={!!status?.enabled} disabled={toggling} onCheckedChange={checked => { void toggle(checked) }} aria-label="启用上传服务" />
        </div>

        {running && status?.address ? (
          <div className="pb-service-address">
            <code>{status.address}</code>
            <Tooltip content="复制地址">
              <button type="button" className="pb-icon-btn" aria-label="复制服务地址" onClick={() => { void copyAddress() }}><Glyph icon={Copy} size={14} /></button>
            </Tooltip>
          </div>
        ) : null}

        {status?.error ? (
          <p className="pb-form-error" role="alert">
            {status.error}
            {needsConsent ? <span className="pb-field-hint"> 到「插件设置 → 权限管理」里把「运行本机后端」与「在本机监听端口并提供常驻服务」设为允许。</span> : null}
          </p>
        ) : null}
      </div>

      <div className="pb-card pb-service-api">
        <header className="pb-card-head"><h3 className="pb-section-title">接口</h3></header>
        <dl className="pb-endpoints">
          <div className="pb-endpoint">
            <dt><code>POST /upload</code></dt>
            <dd>multipart 文件，可带 <code>?picbed=</code> 与 <code>?configName=</code> 选择图床</dd>
          </div>
          <div className="pb-endpoint">
            <dt><code>POST /delete</code></dt>
            <dd>正文 <code>{'{"list":[上传返回的 fullResult 条目]}'}</code></dd>
          </div>
          <div className="pb-endpoint">
            <dt><code>GET /heartbeat</code></dt>
            <dd>探活，返回 <code>{'{"success":true,"result":"alive"}'}</code></dd>
          </div>
        </dl>
        <p className="pb-field-hint">端口 {port}；被占用时服务会启动失败，不会自动换端口。</p>
      </div>

      <div className="pb-card pb-service-usage">
        <header className="pb-card-head"><h3 className="pb-section-title">在外部软件里使用</h3></header>
        <ol className="pb-steps">
          <li><strong>Typora</strong>：偏好设置 → 图像 → 上传服务选「PicGo (app)」或自定义命令，上传地址填 <code>{status?.address || 'http://127.0.0.1:' + port}</code></li>
          <li><strong>Obsidian</strong>：安装 Image auto upload 插件，上传服务选 PicGo (app)，接口地址同上</li>
          <li><strong>其它软件</strong>：凡是支持 PicGo / PicList Server 的，都按同一地址配置</li>
        </ol>
        <p className="pb-field-hint">上传的图片会进入「相册」，和手动上传的一样可以复制链接与删除。</p>
      </div>
    </section>
  )
}

