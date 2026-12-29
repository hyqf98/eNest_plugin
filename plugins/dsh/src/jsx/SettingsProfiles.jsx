import { useCallback, useId, useState } from 'react'
import { Button, Input, Select } from '@dsh/ui/index.jsx'
import { IconPlus, IconRestart } from './icons.jsx'
import { EmptyState, Field, InlineMessage, LoadingBlock, Panel, SectionHeading } from './SettingsPrimitives.jsx'
import { listData } from './SettingsController.jsx'
import { SettingsProfileEditor } from './SettingsProfileEditor.jsx'

const TEMPLATES = ['web', 'headless', 'sdk', 'sdk-minimal', 'acp'].map((value) => ({ value, label: value }))

export function SettingsProfiles({ state, controller, editorDirty, setEditorDirty }) {
  const { resources, pending, run, ask, apply, requireLoad } = controller
  const profiles = listData(resources.profiles.data)
  const settings = resources.settings.data
  const [selected, setSelected] = useState('')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [template, setTemplate] = useState('web')
  const [source, setSource] = useState('')
  const [target, setTarget] = useState('')
  const [validation, setValidation] = useState('')
  const id = useId()
  const blocked = Boolean(pending)
  const onDirtyChange = useCallback((dirty) => setEditorDirty(dirty), [setEditorDirty])
  const selectedSummary = profiles.find((profile) => profile.name === selected)
  const profile = resources.profile.data?.name === selected ? resources.profile.data : null
  const selectedForRole = (profileName) => [settings?.webProfile, settings?.sdkProfile].some((name) => name?.toLowerCase() === profileName.toLowerCase())
  const runningProfile = (profileName) => ['web', 'sdk'].some((kind) => state.status?.[kind]?.running && state.status[kind].profile?.toLowerCase() === profileName.toLowerCase())

  const refresh = () => run('刷新 Profiles', async () => {
    await requireLoad(controller.loadProfiles())
    await requireLoad(controller.loadSettings())
  })
  const read = async (profileName) => {
    setSelected(profileName)
    setCreating(false)
    setEditorDirty(false)
    await requireLoad(controller.loadProfile(profileName))
  }
  const pick = (profileName) => {
    if (selected === profileName && profile && !resources.profile.error) return
    if (editorDirty) return ask({
      title: '放弃未保存的 Profile 更改？',
      description: '当前组合层、补丁或环境变量的更改尚未保存。切换只会重新读取配置，不会写入磁盘。',
      label: '放弃并切换', danger: true,
      task: () => read(profileName),
    })
    void run('读取 Profile', () => read(profileName))
  }
  const create = (event) => {
    event.preventDefault()
    setValidation('')
    const nextName = name.trim()
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(nextName) || nextName.endsWith('.')) {
      return setValidation('名称以字母或数字开头，最多 64 个字符。可以包含点、下划线和短横线，末尾不能用点。')
    }
    if (/^(?:desktop|node_modules)$/i.test(nextName) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:[.]|$)/i.test(nextName)) {
      return setValidation('这个名称由系统保留，请换一个名称。')
    }
    if (profiles.some((item) => item.name.toLowerCase() === nextName.toLowerCase())) return setValidation('这个名称已存在，请使用其他名称。')
    const task = async () => {
      await apply('profiles.create', { name: nextName, template })
      setName('')
      await Promise.all([requireLoad(controller.loadProfiles()), read(nextName)])
    }
    if (editorDirty) return ask({ title: '放弃未保存更改并创建？', description: '当前 Profile 的更改不会保存。新 Profile 会从所选模板创建，不会启动 Web 或 SDK。', label: '新建方案', task, success: 'Profile 已创建，尚未用于运行。' })
    void run('新建方案', task, 'Profile 已创建，尚未用于运行。')
  }
  const backup = (profileName) => ask({
    title: `停止进程并备份 ${profileName}？`,
    description: '为保证配置快照一致，宿主会停止 Web 与 SDK。正在进行的对话可能中断，会话文件不会删除。',
    label: '停止并备份', operation: '备份 Profile',
    task: async () => {
      await apply('profiles.backup', { name: profileName })
      await controller.refreshHost()
      await requireLoad(controller.loadBackups())
    },
    success: 'Profile 已备份，进程保持停止；可在「维护与诊断」查看备份。',
  })
  const remove = (profileName) => ask({
    title: `删除 ${profileName}？`,
    description: '将删除该方案的配置、凭据、依赖和自动备份。手动备份、全量备份和共用会话会保留。需要保留副本时，请先选择「备份此方案」。',
    detail: `profiles/${profileName}${editorDirty ? '，未保存的修改也会丢失。' : ''}`,
    label: '删除方案', danger: true,
    task: async () => {
      await apply('profiles.delete', { name: profileName, backupFirst: false })
      controller.clearProfile()
      setSelected('')
      if (source === profileName) setSource('')
      if (target === profileName) setTarget('')
      setEditorDirty(false)
      await Promise.all([
        controller.refreshHost(),
        requireLoad(controller.loadProfiles()),
        requireLoad(controller.loadBackups()),
      ])
    },
    success: '方案和专属自动备份已删除。',
  })
  const sync = (event) => {
    event.preventDefault()
    setValidation('')
    if (!source || !target || source === target) return setValidation('请选择不同的源方案与目标方案。')
    ask({
      title: `将 ${source} 的环境同步到 ${target}？`,
      description: '仅复制 API Key、代理与其他受支持的环境变量，保留目标的组合层、YAML 补丁与依赖。宿主会先备份目标，再覆盖环境并停止 Web 与 SDK。目标中的原有环境凭据可能被替换。这是一次性同步。',
      detail: `${source} → ${target}${editorDirty && selected === target ? '；目标编辑器内尚未保存的更改也将放弃。' : ''}`,
      label: '备份目标并同步', danger: true,
      task: async () => {
        await apply('profiles.sync', { source, target })
        if (selected === target) setEditorDirty(false)
        await Promise.all([
          selected === target && requireLoad(controller.loadProfile(target)),
          controller.refreshHost({ settings: true }),
          requireLoad(controller.loadProfiles()),
          requireLoad(controller.loadBackups()),
        ])
      },
      success: '目标环境已备份并同步，组合层、补丁与依赖保留。Web 与 SDK 已停止，请按需手动启动。',
    })
  }
  const mutableProfiles = profiles.filter((item) => !item.reserved && !item.error)
  const sourceOptions = mutableProfiles.map((item) => ({ value: item.name, label: item.name }))
  const targetOptions = mutableProfiles.filter((item) => item.name !== source).map((item) => ({ value: item.name, label: item.name }))

  return (
    <>
      <SectionHeading
        title="配置方案"
        description="选择方案查看组合层、补丁与环境变量。下次启动使用的方案可在「运行状态」中切换。"
        actions={<><Button variant="ghost" disabled={blocked || resources.profiles.loading} onClick={() => void refresh()}><span className="dsh-settings-icon" aria-hidden="true"><IconRestart /></span>刷新</Button><Button disabled={blocked} onClick={() => setCreating((value) => !value)}><span className="dsh-settings-icon" aria-hidden="true"><IconPlus /></span>{creating ? '收起创建' : '新建方案'}</Button></>}
      />
      <InlineMessage>{resources.profiles.error}</InlineMessage>
      <InlineMessage>{resources.settings.error ? `无法读取启动角色：${resources.settings.error}。相关删除操作已禁用。` : ''}</InlineMessage>
      {creating && <Panel title="从模板创建" description="创建只写入 Profile，不会自动切换启动角色或运行进程。">
        <form className="dsh-settings-create-form" onSubmit={create}>
          <Field label="方案名称" htmlFor={`${id}-name`}><Input id={`${id}-name`} autoComplete="off" spellCheck={false} maxLength={64} value={name} disabled={blocked} onChange={(event) => setName(event.target.value)} /></Field>
          <Field label="来源模板"><Select ariaLabel="来源模板" value={template} options={TEMPLATES} disabled={blocked} onChange={setTemplate} /></Field>
          <Button type="submit" variant="primary" disabled={blocked || !name.trim()}>创建</Button>
        </form>
      </Panel>}
      <InlineMessage>{validation}</InlineMessage>
      <div className="dsh-settings-stack dsh-settings-profiles-layout">
        {resources.profiles.loading && !resources.profiles.loaded ? <LoadingBlock label="正在读取方案…" /> : profiles.length ? <div className="dsh-settings-profile-list">
            {profiles.map((item) => (
              <Button key={item.name} variant="ghost" className={`dsh-settings-profile-choice${selected === item.name ? ' is-selected' : ''}`} disabled={blocked} aria-pressed={selected === item.name} onClick={() => pick(item.name)}>
                <span className="dsh-settings-profile-choice-heading"><strong>{item.name}</strong><span>{item.exists === false ? '模板' : item.builtin ? '内置模板' : '自定义'}</span></span>
                <span className="dsh-settings-profile-capabilities">{item.webCompatible ? '桌面工作区' : ''}{item.webCompatible && item.sdkCompatible ? ' / ' : ''}{item.sdkCompatible ? '快速对话' : ''}{!item.webCompatible && !item.sdkCompatible ? '其他运行模式' : ''}{item.exists === false ? '，未初始化' : ''}</span>
                {(settings?.webProfile === item.name || settings?.sdkProfile === item.name) && <span className="dsh-settings-role-flags">{settings?.webProfile === item.name && <span>工作区下次启动</span>}{settings?.sdkProfile === item.name && <span>快速对话下次启动</span>}</span>}
                {runningProfile(item.name) && <span className="dsh-settings-help">当前进程使用中</span>}
                {item.error && <span className="dsh-settings-inline-error">{item.error}</span>}
              </Button>
            ))}
          </div> : !resources.profiles.error && <EmptyState title="还没有可用的方案">从模板创建配置后，在「运行状态」选择对应角色。</EmptyState>}
        {selected && <>
          {resources.profile.loading ? <Panel><LoadingBlock label={`正在读取 ${selected}…`} /></Panel> : resources.profile.error ? <Panel title={selected}><InlineMessage>{resources.profile.error}</InlineMessage><Button disabled={blocked} onClick={() => void run('重新读取 Profile', () => read(selected))}>重新读取</Button></Panel> : profile ? <SettingsProfileEditor profile={profile} controller={controller} onSaved={(profileName) => requireLoad(controller.loadProfile(profileName))} onDirtyChange={onDirtyChange} /> : <Panel><EmptyState title="配置尚未读取" /></Panel>}
          {selectedSummary && <Panel className="dsh-settings-quiet-panel" title="方案操作">
            <div className="dsh-settings-actions">
              <Button disabled={blocked || selectedSummary.reserved || selectedSummary.exists === false} onClick={() => void backup(selected)}>备份此方案</Button>
              <Button variant="danger" disabled={blocked || selectedSummary.reserved || selectedSummary.exists === false || selectedForRole(selected) || runningProfile(selected) || Boolean(resources.settings.error) || !resources.settings.loaded} onClick={() => remove(selected)}>删除方案</Button>
            </div>
            {(selectedForRole(selected) || runningProfile(selected)) && <p className="dsh-settings-help">此方案已选作启动角色或正被进程使用。请先在「运行状态」更换角色并停止进程，再删除。</p>}
            {selectedSummary.exists === false && <p className="dsh-settings-help">这是未初始化的模板，尚无可备份或删除的目录。</p>}
          </Panel>}
        </>}
        <details className="dsh-profile-sync">
          <summary>跨方案同步环境</summary>
          <p>同步凭据与代理等环境设置，保留目标方案的运行角色和组合层。</p>
          <form className="dsh-settings-form" onSubmit={sync}>
            <Field label="源方案"><Select value={source} ariaLabel="同步源方案" options={sourceOptions} disabled={blocked || !sourceOptions.length} onChange={(value) => { setSource(value); if (value === target) setTarget('') }} /></Field>
            <Field label="目标方案"><Select value={target} ariaLabel="同步目标方案" options={targetOptions} disabled={blocked || !source || !targetOptions.length} onChange={setTarget} /></Field>
            <p className="dsh-settings-help">仅限当前 DSH_HOME 内的 Profile。不会读取系统 ~/.dsh。</p>
            <Button type="submit" disabled={blocked || !source || !target || source === target}>备份目标并同步</Button>
          </form>
        </details>
      </div>
    </>
  )
}
