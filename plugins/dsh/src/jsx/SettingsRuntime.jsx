import { useEffect, useId, useRef, useState } from 'react'
import { Button, Input, Select, Segmented } from '@dsh/ui/index.jsx'
import { IconExternal, IconPulse, IconRestart, IconStack } from './icons.jsx'
import { KernelWelcome } from './KernelWelcome.jsx'
import { EmptyState, Field, InlineMessage, LoadingBlock, Panel } from './SettingsPrimitives.jsx'
import { formatTime, listData, sourceLabel } from './SettingsController.jsx'

function Process({ kind, state, settings, controller, navigate }) {
  const info = state.status?.[kind]
  const isWeb = kind === 'web'
  const error = info?.lastError || (!isWeb ? state.sdkError : null)
  const starting = isWeb && state.webBooting
  const status = error ? '需要处理' : starting ? '正在启动' : info?.running ? (isWeb || info.initialized ? '运行中' : '初始化中') : info ? '已停止' : '状态待刷新'
  const profile = info?.profile
  const selectedProfile = isWeb ? settings?.webProfile : settings?.sdkProfile
  const disabled = Boolean(controller.pending)
  const title = isWeb ? '桌面工作区' : '快速对话'
  const detail = isWeb ? (info?.running && info.startedAt ? formatTime(info.startedAt) + ' 启动' : '浏览器与桌面窗口') : state.prefs?.model || '待选择模型'
  return (
    <article className="dsh-settings-process">
      <div className="dsh-settings-process-heading">
        <div className="dsh-settings-process-title">
          <span className="dsh-settings-icon" aria-hidden="true">{isWeb ? <IconExternal /> : <IconStack />}</span>
          <div><h3>{title}</h3><p>{detail}</p></div>
        </div>
        <span className={`dsh-settings-status${error ? ' is-error' : info?.running ? ' is-running' : ''}`}>{status}</span>
      </div>
      <dl className="dsh-settings-process-facts">
        <div><dt>当前配置</dt><dd>{info?.running ? profile || '宿主未提供' : '未运行'}</dd></div>
        <div><dt>下次启动</dt><dd>{selectedProfile || '未读取'}</dd></div>
        {!isWeb && <div><dt>服务商</dt><dd>{state.prefs?.provider || '待设置'}</dd></div>}
        {isWeb && <div><dt>本地端口</dt><dd>{info?.port ? `127.0.0.1:${info.port}` : '未分配'}</dd></div>}
      </dl>
      {info?.portRetries > 0 && <p className="dsh-settings-help">端口占用，已自动换口 {info.portRetries} 次。</p>}
      <InlineMessage>{error}</InlineMessage>
      <div className="dsh-settings-actions">
        {!info?.running ? <Button variant="primary" disabled={disabled || starting || !state.runtime?.available} onClick={() => void controller.processAction(kind, 'start')}>{starting ? '启动中' : '启动'}</Button> : <>
          <Button disabled={disabled || !state.runtime?.available} onClick={() => controller.ask({
            title: `重启 ${title}？`,
            description: '当前进程会先停止，再按已保存的配置启动。正在进行的对话可能中断。',
            label: '重启进程',
            operation: `重启 ${title}`,
            task: async () => {
              const method = isWeb ? 'restartWeb' : 'restartSdk'
              await window.DshState[method]()
              await window.DshState.refreshStatus()
            },
            success: '重启请求已完成。请查看进程状态与日志。',
          })}><span className="dsh-settings-icon" aria-hidden="true"><IconRestart /></span>重启</Button>
          <Button variant="ghost" disabled={disabled} onClick={() => controller.ask({
            title: `停止 ${title}？`,
            description: '正在进行的对话可能中断。已有会话文件不会被删除，之后可手动重新启动。',
            label: '停止进程',
            operation: `停止 ${title}`,
            task: async () => {
              await window.DshState[isWeb ? 'stopWeb' : 'stopSdk']()
              await window.DshState.refreshStatus()
            },
            success: '进程已停止，会话文件保留。',
          })}>停止</Button>
        </>}
        <Button variant="ghost" disabled={disabled} onClick={() => navigate('logs', kind)}>查看日志</Button>
      </div>
    </article>
  )
}

export function SettingsRuntime({ state, controller, navigate, initialForm = 'launch', setEditorDirty }) {
  const [form, setForm] = useState(initialForm)
  const formRef = useRef(null)
  useEffect(() => {
    if (initialForm === 'model') formRef.current?.scrollIntoView({ block: 'nearest' })
  }, [initialForm])
  const { resources, pending } = controller
  const settings = resources.settings.data
  const profiles = listData(resources.profiles.data)
  const [draft, setDraft] = useState(null)
  const [routing, setRouting] = useState({ provider: state.prefs?.provider || '', model: state.prefs?.model || '' })
  const [validation, setValidation] = useState('')
  const [routingValidation, setRoutingValidation] = useState('')
  const portId = useId()
  const providerId = useId()
  const modelId = useId()
  useEffect(() => {
    if (settings) setDraft({ ...settings, webPort: String(settings.webPort ?? 3000) })
  }, [settings])
  useEffect(() => {
    setRouting({ provider: state.prefs?.provider || '', model: state.prefs?.model || '' })
  }, [state.prefs?.provider, state.prefs?.model])

  const roleOptions = (kind) => {
    const key = `${kind}Profile`
    const options = profiles.filter((profile) => profile[`${kind}Compatible`] === true).map((profile) => ({
      value: profile.name,
      label: `${profile.name}${profile.exists === false ? '（模板，未初始化）' : ''}`,
    }))
    if (draft?.[key] && !options.some((option) => option.value === draft[key])) {
      options.unshift({ value: draft[key], label: `${draft[key]}（不可用或不兼容）`, disabled: true })
    }
    return options
  }
  const settingsDirty = Boolean(draft && settings && (
    draft.webProfile !== settings.webProfile || draft.sdkProfile !== settings.sdkProfile ||
    draft.webPortPolicy !== settings.webPortPolicy || Number(draft.webPort) !== settings.webPort
  ))
  const routingDirty = routing.provider !== (state.prefs?.provider || '') || routing.model !== (state.prefs?.model || '')
  useEffect(() => {
    setEditorDirty(settingsDirty || routingDirty)
  }, [settingsDirty, routingDirty, setEditorDirty])
  const saveRuntime = (event) => {
    event.preventDefault()
    setValidation('')
    if (!profiles.some((profile) => profile.name === draft.webProfile && profile.webCompatible)) return setValidation('请选择支持桌面工作区的配置。')
    if (!profiles.some((profile) => profile.name === draft.sdkProfile && profile.sdkCompatible)) return setValidation('请选择支持快速对话的配置。')
    const port = Number(draft.webPort)
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return setValidation('端口须为 1024 到 65535 之间的整数。')
    controller.saveSettings({ webProfile: draft.webProfile, sdkProfile: draft.sdkProfile, webPortPolicy: draft.webPortPolicy, webPort: port })
  }
  const saveRouting = (event) => {
    event.preventDefault()
    setRoutingValidation('')
    const provider = routing.provider.trim()
    const model = routing.model.trim()
    if (!provider || !model) return setRoutingValidation('请填写 DSH 模型配置中的服务商和模型标识。')
    void controller.saveModel({ provider, model })
  }

  const runtime = state.runtime
  const online = ['web', 'sdk'].filter(kind => state.status?.[kind]?.running).length
  const blocked = Boolean(pending)
  const serviceProps = { state, settings, controller, navigate }
  const refresh = () => settingsDirty
    ? controller.run('刷新运行状态', () => controller.refreshHost({ detect: true }))
    : controller.refreshRuntime()

  return (
    <>
      {runtime?.available || online > 0 ? (
        <section className="dsh-service-map" aria-label="内核与服务">
          <div className="dsh-runtime-core">
            <div className="dsh-runtime-meter" data-online={online} title={online + ' 个服务运行中'}>
              <IconPulse />
              <strong>{online} / 2</strong>
              <span>服务运行中</span>
            </div>
            <div className="dsh-kernel-summary">
              <strong>{runtime?.version ? 'v' + runtime.version : '待选择内核'}</strong>
              <span>{[sourceLabel(runtime?.source), runtime?.engine].filter(Boolean).join(' · ')}</span>
            </div>
            <div className="dsh-settings-actions">
              <Button disabled={blocked} onClick={() => navigate('versions')}>切换内核</Button>
              <Button className="pk-iconbtn" disabled={blocked} onClick={() => void refresh()} aria-label="刷新状态" title="刷新状态"><span className="dsh-settings-icon"><IconRestart /></span></Button>
            </div>
          </div>
          <Process kind="web" {...serviceProps} />
          <Process kind="sdk" {...serviceProps} />
        </section>
      ) : state.ready || runtime?.available === false ? (
        <KernelWelcome onVersions={() => navigate('versions')} busy={blocked} onRefresh={() => void refresh()} />
      ) : <LoadingBlock label="正在检测内核…" />}
      {/* 未安装时已有内核选择入口。真正的检测和服务异常仍保留原因。 */}
      <InlineMessage>{state.statusError || (runtime?.source !== 'none' && runtime?.error)}</InlineMessage>
      <div ref={formRef} className="dsh-settings-runtime-layout">
        <Panel>
          <div className="dsh-settings-row">
            <Segmented value={form} onChange={setForm} ariaLabel="设置项目" options={[
              { value: 'launch', label: settingsDirty ? '启动设置 · 未保存' : '启动设置' },
              { value: 'model', label: routingDirty ? '快速对话模型 · 未保存' : '快速对话模型' },
            ]} />
            {form === 'launch' && <Button variant="ghost" disabled={blocked} onClick={() => navigate('profiles')}>管理配置方案</Button>}
          </div>
          {form === 'launch' ? <>
            <InlineMessage>{resources.settings.error}</InlineMessage>
            <InlineMessage>{resources.profiles.error}</InlineMessage>
            {!draft ? (resources.settings.loading ? <LoadingBlock label="正在读取运行设置…" /> : <EmptyState title="运行设置尚未读取" action={<Button disabled={Boolean(pending)} onClick={() => void controller.run('读取运行设置', () => controller.requireLoad(controller.loadSettings()))}>重新读取</Button>} />) : (
              <form className="dsh-settings-form" onSubmit={saveRuntime}>
                <fieldset disabled={Boolean(pending) || resources.profiles.loading || Boolean(resources.profiles.error)}>
                  <div className="dsh-settings-form-grid">
                    <Field label="工作区配置">
                      <Select ariaLabel="Web Profile" value={draft.webProfile} options={roleOptions('web')} onChange={(webProfile) => setDraft((current) => ({ ...current, webProfile }))} disabled={Boolean(pending) || resources.profiles.loading || Boolean(resources.profiles.error)} />
                    </Field>
                    <Field label="快速对话配置">
                      <Select ariaLabel="SDK Profile" value={draft.sdkProfile} options={roleOptions('sdk')} onChange={(sdkProfile) => setDraft((current) => ({ ...current, sdkProfile }))} disabled={Boolean(pending) || resources.profiles.loading || Boolean(resources.profiles.error)} />
                    </Field>
                  </div>
                  <Field label="工作区端口" hint={draft.webPortPolicy === 'auto' ? '启动时自动选择空闲端口。' : '首选端口被占用时会自动换到空闲端口。'}>
                    <Segmented ariaLabel="工作区端口" value={draft.webPortPolicy} onChange={(webPortPolicy) => setDraft((current) => ({ ...current, webPortPolicy }))} options={[{ value: 'auto', label: '自动分配' }, { value: 'fixed', label: '首选端口' }]} disabled={Boolean(pending)} />
                  </Field>
                  {draft.webPortPolicy === 'fixed' && <Field label="首选端口" htmlFor={portId}>
                    <Input id={portId} className="dsh-settings-port-input" type="number" min="1024" max="65535" step="1" value={draft.webPort} onChange={(event) => setDraft((current) => ({ ...current, webPort: event.target.value }))} />
                  </Field>}
                </fieldset>
                <InlineMessage>{validation}</InlineMessage>
                <div className="dsh-settings-form-footer">
                  <span>{settingsDirty ? '保存后将停止两个服务。' : '下次启动时使用这些设置。'}</span>
                  <Button type="submit" variant="primary" disabled={Boolean(pending) || !settingsDirty || resources.profiles.loading || Boolean(resources.profiles.error)}>保存运行设置</Button>
                </div>
              </form>
            )}
          </> : (
            <form className="dsh-settings-form" onSubmit={saveRouting}>
              <fieldset disabled={blocked}>
                <div className="dsh-settings-form-grid">
                  <Field label="服务商标识（provider）" htmlFor={providerId}>
                    <Input id={providerId} value={routing.provider} autoComplete="off" spellCheck={false} onChange={event => setRouting({ ...routing, provider: event.target.value })} />
                  </Field>
                  <Field label="模型标识（model）" htmlFor={modelId}>
                    <Input id={modelId} value={routing.model} autoComplete="off" spellCheck={false} onChange={event => setRouting({ ...routing, model: event.target.value })} />
                  </Field>
                </div>
              </fieldset>
              <InlineMessage>{routingValidation}</InlineMessage>
              <div className="dsh-settings-form-footer">
                <span>填写工作区中已配置的模型标识。保存后会停止快速对话。</span>
                <Button type="submit" variant="primary" disabled={blocked || !routingDirty}>保存模型设置</Button>
              </div>
            </form>
          )}
        </Panel>
      </div>
    </>
  )
}
