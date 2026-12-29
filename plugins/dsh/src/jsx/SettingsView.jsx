import { useEffect, useId, useState } from 'react'
import { Button, Select } from '@dsh/ui/index.jsx'
import { SettingsLogs } from './SettingsLogs.jsx'
import { ConfirmAction, InlineMessage } from './SettingsPrimitives.jsx'
import { useSettingsController } from './SettingsController.jsx'
import { SettingsRuntime } from './SettingsRuntime.jsx'
import { SettingsVersions } from './SettingsVersions.jsx'
import { SettingsProfiles } from './SettingsProfiles.jsx'
import { SettingsMaintenance } from './SettingsMaintenance.jsx'
import '@dsh/css/settings.css'

const SECTIONS = [
  { value: 'runtime', label: '运行状态' },
  { value: 'versions', label: '内核版本' },
  { value: 'profiles', label: '配置方案' },
  { value: 'logs', label: '进程日志' },
  { value: 'maintenance', label: '备份恢复' },
]

export function SettingsView({ state, onBack, initialForm, quick }) {
  const initialSection = initialForm === 'sdk-logs' ? 'logs' : ['versions', 'profiles', 'maintenance'].includes(initialForm) ? initialForm : 'runtime'
  const controller = useSettingsController(state, initialSection)
  const [editorDirty, setEditorDirty] = useState(false)
  const id = useId()
  useEffect(() => { if (initialForm === 'sdk-logs') void controller.selectLogs('sdk') }, [initialForm])
  const blocked = Boolean(controller.pending)
  const web = state.status?.web
  const sdk = state.status?.sdk
  const navigate = (next, logKind = controller.logKind) => {
    if (blocked || next === controller.section) return
    const change = () => {
      setEditorDirty(false)
      if (next === 'logs') void controller.selectLogs(logKind)
      controller.setSection(next)
    }
    if (editorDirty) return controller.ask({
      title: '放弃未保存的更改？',
      description: '离开后，本页未保存的设置将丢失。',
      label: '放弃并离开', danger: true, task: change,
    })
    change()
  }
  const back = () => {
    if (blocked) return
    if (editorDirty) return controller.ask({
      title: '放弃未保存的更改并返回？',
      description: '未保存的编辑内容将被丢弃，磁盘中的配置与运行进程不会因此更改。',
      label: '放弃并返回', danger: true, task: onBack,
    })
    onBack()
  }
  const changeTabWithKeys = (event, index) => {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || blocked) return
    event.preventDefault()
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1
    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? SECTIONS.length - 1 : (index + step + SECTIONS.length) % SECTIONS.length
    document.getElementById(`${id}-tab-${SECTIONS[nextIndex].value}`)?.focus()
    navigate(SECTIONS[nextIndex].value)
  }

  return (
    <div className="dsh-settings" aria-label="DSH 管理中心">
      <a className="dsh-settings-skip" href={`#${id}-panel`}>跳至管理内容</a>
      <header className="dsh-settings-header">
        <div className="dsh-settings-header-title">
          <h1>管理中心</h1>
          <Button size="sm" disabled={blocked} onClick={back}>{quick ? '返回对话' : '返回工作区'}</Button>
        </div>
      </header>
      <nav className="dsh-settings-navigation" aria-label="管理中心分区">
        <Select className="dsh-settings-section-select" ariaLabel="管理中心分区" options={SECTIONS} value={controller.section}
          disabled={blocked} onChange={navigate} />
        <div className="dsh-settings-tabs" role="tablist" aria-orientation="vertical" aria-label="管理中心分区">
          {SECTIONS.map(({ value, label }, index) => (
            <Button
              key={value} variant="ghost" className="dsh-settings-tab" role="tab"
              aria-label={label} title={label}
              id={`${id}-tab-${value}`} aria-selected={controller.section === value}
              aria-controls={`${id}-panel`} tabIndex={controller.section === value ? 0 : -1}
              disabled={blocked} onClick={() => navigate(value)} onKeyDown={(event) => changeTabWithKeys(event, index)}
            ><span className="dsh-settings-tab-label">{label}</span></Button>
          ))}
        </div>
        <div className="dsh-settings-header-status" role="group" aria-label="当前进程概况">
          <span className={`dsh-settings-header-process${web?.running ? ' is-running' : ''}`}><span aria-hidden="true" />工作区 <strong>{state.webBooting ? '启动中' : web?.running ? '运行中' : web ? '已停止' : '未读取'}</strong></span>
          <span className={`dsh-settings-header-process${sdk?.running ? ' is-running' : ''}`}><span aria-hidden="true" />快速对话 <strong>{sdk?.running ? sdk.initialized ? '运行中' : '初始化中' : sdk ? '已停止' : '未读取'}</strong></span>
          <span className="dsh-settings-nav-version">{state.runtime?.version ? `内核 v${state.runtime.version}` : state.ready ? '待选择内核' : '正在检测内核'}</span>
        </div>
      </nav>
      <main key={controller.section}
        className="dsh-settings-main" id={`${id}-panel`} role="tabpanel"
        aria-labelledby={`${id}-tab-${controller.section}`} aria-busy={blocked} tabIndex={-1}
      >
        <div className="dsh-settings-content">
          <div className="dsh-settings-feedback" aria-live="polite" aria-atomic="true">
            {controller.pending && <div className="dsh-settings-operation" role="status">{controller.section !== 'versions' && <span className="enest-runner" aria-hidden="true" />}<strong>{controller.pending}</strong><span>正在处理，请勿关闭当前页面。</span></div>}
            {controller.message && <InlineMessage kind={controller.message.kind} actions={<Button variant="ghost" onClick={() => controller.setMessage(null)} disabled={blocked} aria-label="关闭操作提示">关闭</Button>}>{controller.message.text}</InlineMessage>}
          </div>
          {controller.section === 'runtime' && <SettingsRuntime state={state} controller={controller} navigate={navigate} initialForm={initialForm} setEditorDirty={setEditorDirty} />}
          {controller.section === 'versions' && <SettingsVersions state={state} controller={controller} />}
          {controller.section === 'profiles' && <SettingsProfiles state={state} controller={controller} editorDirty={editorDirty} setEditorDirty={setEditorDirty} />}
          {controller.section === 'maintenance' && <SettingsMaintenance state={state} controller={controller} />}
          {controller.section === 'logs' && <SettingsLogs controller={controller} />}
        </div>
      </main>
      <ConfirmAction
        confirmation={controller.confirmation} phrase={controller.phrase} setPhrase={controller.setPhrase}
        pending={blocked} error={controller.confirmationError} onClose={controller.closeConfirmation} onConfirm={() => void controller.confirm()}
      />
    </div>
  )
}

export default SettingsView
