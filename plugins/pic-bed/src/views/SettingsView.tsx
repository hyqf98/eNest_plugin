import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { CheckCircle, Cloud, CloudArrowUp, Code, Copy, Database, GithubLogo, ImageSquare, Mountains, Stack, Trash } from '@phosphor-icons/react'
import { useApp } from '../js/state'
import * as api from '../js/api'
import type { BedView } from '../js/api'
import type { AppSettings, BedDefinition, BedKind, Field } from '../shared/contracts'
import { Glyph } from '../components/Glyph'
import { Button, Dialog, DialogContent, DialogDescription, DialogOverlay, DialogTitle, Input, Select, Switch, Tooltip } from '../ui'

type Panel = 'beds' | 'service'

const bedIcons = { s3: Database, github: GithubLogo, smms: ImageSquare, webdav: Cloud, imgur: Mountains, custom: Code, piclist: Stack }

function BedIcon({ kind }: { kind: BedKind }) {
  return <span className="pb-bed-icon" data-kind={kind}><Glyph icon={bedIcons[kind] ?? Cloud} size={24} /></span>
}

export function SettingsView() {
  const app = useApp()
  const [editing, setEditing] = useState<BedView | null>(null)
  const [choosing, setChoosing] = useState(false)
  const panel: Panel = app.settingsPanel === 'service' ? 'service' : 'beds'

  const openBed = (bed: BedView): void => setEditing(structuredClone(bed))
  const addBed = (provider: BedDefinition): void => {
    setChoosing(false)
    setEditing({ id: '', kind: provider.kind, name: provider.label, config: {}, secretSet: [], createdAt: Date.now() })
  }

  return (
    <div className="pb-settings">
      <div className={editing ? "pb-settings-body is-editing" : "pb-settings-body"} key={editing ? 'editor' : panel}>
        {panel === 'service' ? <ServicePanel /> : editing ? (
          <BedForm bed={editing} isNew={!editing.id} onDone={saved => {
            setEditing(null)
            setChoosing(!saved && !editing.id && app.beds.length > 0)
          }} />
        ) : (
          <div className="pb-settings-overview">
            <section className="pb-card">
              <header className="pb-card-head">
                <h2 className="pb-section-title">{app.beds.length && !choosing ? '我的图床' : '选择服务，添加图床'}</h2>
                {app.beds.length > 0 && <Button variant={choosing ? 'ghost' : 'primary'} disabled={!app.definitions.length} onClick={() => setChoosing(!choosing)}>
                  {choosing ? '返回' : '添加图床'}
                </Button>}
              </header>
              {app.beds.length && !choosing ? (
                <ul className="pb-bed-list">
                  {app.beds.map(bed => {
                    const definition = app.definitions.find(item => item.kind === bed.kind)
                    const isDefault = bed.id === app.defaultBed?.id
                    return (
                      <li key={bed.id} className={isDefault ? 'pb-bed-row is-default' : 'pb-bed-row'}>
                        <button type="button" className="pb-bed-main" onClick={() => openBed(bed)} title={bed.name}>
                          <BedIcon kind={bed.kind} />
                          <span className="pb-bed-info">
                            <span className="pb-bed-name">{bed.name}</span>
                            {bed.name !== definition?.label && <span className="pb-bed-kind">{definition?.label ?? bed.kind}</span>}
                          </span>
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
              ) : app.definitions.length ? (
                <div className="pb-providers">
                  {app.definitions.map(provider => (
                    <Tooltip key={provider.kind} content={provider.summary}>
                      <button type="button" className="pb-provider" onClick={() => addBed(provider)}>
                        <BedIcon kind={provider.kind} />{provider.label}
                      </button>
                    </Tooltip>
                  ))}
                </div>
              ) : (
                <p className="pk-empty-state is-compact"><span>未读取到图床类型</span></p>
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
  const app = useApp()
  const remoteServices = app.definitions.filter(definition => definition.canDelete).map(definition => definition.label)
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
        <label className="pb-field pb-template">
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
        <span className="pb-field-label">移除记录时预选「同时删除云端」</span>
        <Switch checked={settings.deleteRemote} onCheckedChange={value => onSave({ deleteRemote: value })} aria-label="移除记录时预选「同时删除云端」" />
      </div>
      <span className="pb-field-hint">{remoteServices.length ? '支持 ' + remoteServices.join('、') + '。' : ''}确认时可取消勾选，缺少配置或对象标识时只移除相册记录。</span>
    </div>
  )
}

/**
 * 由适配器的字段声明驱动的表单。凭据先进保险库，拿到引用再交给后端；
 * 没重新填的凭据不提交，由后端沿用已有引用（引用不回传页面，所以这里只看得到「已配置」）。
 */
function BedForm({ bed, isNew, onDone }: { bed: BedView; isNew: boolean; onDone: (saved: boolean) => void }) {
  const app = useApp()
  const [draft, setDraft] = useState<BedView>(bed)
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const definition = useMemo(() => app.definitions.find(item => item.kind === draft.kind), [app.definitions, draft.kind])

  const [confirm, setConfirm] = useState<{ body: string; accept: () => void } | null>(null)
  const commit = useRef(false)
  const changed = draft.name !== bed.name || draft.kind !== bed.kind || JSON.stringify(draft.config) !== JSON.stringify(bed.config) || Object.values(secrets).some(Boolean)
  const cancel = (after?: () => void) => {
    if (commit.current) return
    const leave = () => { setSecrets({}); onDone(false); after?.() }
    if (changed) setConfirm({ body: '已填写的连接信息和临时凭据将清除。', accept: leave })
    else leave()
  }
  // 导航只有在本页完成保存或用户明确放弃草稿后才能切换。
  useLayoutEffect(() => {
    app.beforeNavigate.current = cancel
    return () => { app.beforeNavigate.current = null }
  })
  const changeKind = (kind: string) => {
    const provider = app.definitions.find(item => item.kind === kind)
    if (!provider || provider.kind === draft.kind || commit.current) return
    const fields = definition?.fields.filter(field => draft.config[field.key] || secrets[field.key]).map(field => field.label) ?? []
    const accept = () => {
      const name = !draft.name || draft.name === definition?.label ? provider.label : draft.name
      setDraft({ ...draft, kind: provider.kind, name, config: {}, secretSet: [] })
      setSecrets({}); setError('')
    }
    if (fields.length) setConfirm({ body: '切换到 ' + provider.label + ' 将清除' + fields.join('、') + '。', accept })
    else accept()
  }
  const groups = [
    { title: '基础连接', fields: [] as Field[] },
    { title: '认证', fields: [] as Field[] },
    { title: '公开链接', fields: [] as Field[] },
  ]
  for (const field of definition?.fields ?? []) {
    const auth = field.type === 'secret' || field.key === 'username'
    const link = ['urlPrefix', 'customUrl', 'prefix', 'resPath'].includes(field.key)
    groups[auth ? 1 : link ? 2 : 0].fields.push(field)
  }

  const save = async (): Promise<void> => {
    if (!definition || commit.current) return
    if (!draft.name.trim()) { setError('请填写图床名称'); return }
    // 必填的凭据：新填了，或之前已配置过，二者之一即可
    const missing = definition.fields.find(field => field.required && !(
      field.type === 'secret' ? secrets[field.key] || draft.secretSet.includes(field.key) : draft.config[field.key]?.trim()
    ))
    if (missing) { setError('请填写' + missing.label); return }
    commit.current = true
    setSaving(true)
    setError('')
    const refs: Record<string, string> = {}
    const revision = crypto.randomUUID()
    let submitted = false
    try {
      for (const [key, value] of Object.entries(secrets)) {
        if (value) refs[key] = await api.host.saveSecret('bed:' + revision + ':' + key, value)
      }
      submitted = true
      await app.saveConfig({ id: draft.id, kind: draft.kind, name: draft.name, config: draft.config, createdAt: draft.createdAt, secrets: refs })
      setSecrets({})
      onDone(true)
    } catch (failure) {
      if (!submitted) for (const ref of Object.values(refs)) await api.host.removeSecret(ref)
      setError(pluginErrorMessage(failure, '保存图床失败，请检查填写的配置。'))
    } finally { commit.current = false; setSaving(false) }
  }

  return (
    <section className="pb-card pb-bed-form">
      <header className="pb-card-head">
        <button type="button" className="pb-back" onClick={() => cancel()} disabled={saving}>返回</button>
        <h2 className="pb-section-title">{isNew ? '添加图床' : '编辑图床'}</h2>
        <BedIcon kind={draft.kind} />
      </header>

      <div className="pb-bed-form-body" ref={element => { if (element) element.inert = saving }}>
        {groups.map((group, index) => (index === 0 || group.fields.length > 0) && (
          <section className="pb-form-group" key={group.title}>
            <h3>{group.title}</h3>
            {index === 0 && <>
              {isNew && <label className="pb-field">
                <span className="pb-field-label">图床类型</span>
                <Select value={draft.kind} ariaLabel="图床类型" options={app.definitions.map(item => ({ value: item.kind, label: item.label }))} onChange={changeKind} />
                <span className="pb-field-hint">{definition?.summary}</span>
              </label>}
              <label className="pb-field">
                <span className="pb-field-label">名称<span className="pb-required" aria-hidden="true">*</span></span>
                <Input value={draft.name} placeholder="给这个图床起个名字" aria-label="图床名称" onChange={event => setDraft({ ...draft, name: event.target.value })} />
              </label>
            </>}
            {group.fields.map(field => (
              <FieldInput key={field.key} field={field} value={(field.type === 'secret' ? secrets[field.key] : draft.config[field.key]) ?? ''} configured={draft.secretSet.includes(field.key)}
                onChange={value => {
                  if (field.type === 'secret') setSecrets(current => ({ ...current, [field.key]: value }))
                  else setDraft({ ...draft, config: { ...draft.config, [field.key]: value } })
                }} />
            ))}
          </section>
        ))}
      </div>
      {error && <p className="pb-form-error" role="alert">{error}</p>}
      <footer className="pb-form-actions">
        <Button variant="ghost" onClick={() => cancel()} disabled={saving}>取消</Button>
        <Button variant="primary" onClick={save} disabled={saving}>{saving ? '保存中' : '保存图床'}</Button>
      </footer>
      <Dialog open={!!confirm} onOpenChange={open => { if (!open) setConfirm(null) }}>
        <DialogOverlay />
        <DialogContent className="pb-dialog">
          <DialogTitle>放弃未保存的修改？</DialogTitle>
          <DialogDescription>{confirm?.body}</DialogDescription>
          <div className="pb-form-actions">
            <Button onClick={() => setConfirm(null)}>继续编辑</Button>
            <Button variant="danger" onClick={() => { setConfirm(null); confirm?.accept() }}>放弃修改</Button>
          </div>
        </DialogContent>
      </Dialog>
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
          <h2 className="pb-section-title"><Glyph icon={CloudArrowUp} size={25} />本机上传服务</h2>
          <span className={running ? 'pb-state is-on' : 'pb-state'}>{running ? '运行中' : status?.state === 'starting' ? '启动中' : status?.state === 'failed' ? '启动失败' : '未开启'}</span>
        </header>

        <div className="pb-service-toggle">
          <div className="pb-service-toggle-text">
            <span className="pb-field-label">启用上传服务</span>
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
          <p className="pb-form-error" role="alert">{pluginErrorMessage(status.error, '本机上传服务启动失败，请重新开启服务。')}</p>
        ) : null}

        <p className="pb-field-hint">上传的图片会进入「相册」，和手动上传的一样可以复制链接与删除。</p>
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
            <dd>仅移除本地相册记录，正文 <code>{'{"list":[上传返回的 fullResult 条目]}'}</code></dd>
          </div>
          <div className="pb-endpoint">
            <dt><code>GET /heartbeat</code></dt>
            <dd>探活，返回 <code>{'{"success":true,"result":"alive"}'}</code></dd>
          </div>
        </dl>
        <p className="pb-field-hint">端口 {port}</p>
      </div>
    </section>
  )
}

