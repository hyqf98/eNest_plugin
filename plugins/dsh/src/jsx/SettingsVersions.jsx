import { Button } from '@dsh/ui/index.jsx'
import { IconRestart, IconUp } from './icons.jsx'
import { EmptyState, InlineMessage, InstallProgress, LoadingBlock, Panel, SectionHeading } from './SettingsPrimitives.jsx'
import { formatTime, listData, sourceLabel, versionKey } from './SettingsController.jsx'
import { useKernelInstall } from './useKernelInstall.js'

export function SettingsVersions({ state, controller }) {
  const installVersion = useKernelInstall()
  const { resources, pending, apply, run, ask, requireLoad, refreshHost } = controller
  const installed = listData(resources.versions.data)
  const remote = listData(resources.remote.data)
  const hasBundled = installed.some((item) => (item.channel || item.source) === 'bundled')
  const blocked = Boolean(pending)
  const firstInstall = !state.runtime?.available && installed.length === 0
  const refreshLocal = () => run('读取本地内核', () => requireLoad(controller.loadVersions()))
  const refreshRemote = () => run('获取远程版本', () => requireLoad(controller.loadRemote()))
  const refreshAfterChange = async () => {
    await Promise.all([refreshHost({ detect: true, settings: true }), requireLoad(controller.loadVersions())])
  }
  const activate = (version) => ask({
    title: `切换到 v${version.version}？`,
    description: '切换会停止 Web 与 SDK 并检查目标内核。已有 Profile 与会话保留；切换后请按需手动启动。',
    detail: `${sourceLabel(version.channel || version.source)} / ${version.path || version.version}`,
    label: '切换内核',
    operation: '切换内核',
    task: async () => {
      await apply('runtime.activate', { version: version.version, source: version.channel || version.source })
      await refreshAfterChange()
    },
    success: '内核已切换。Web 与 SDK 保持停止，可在「运行状态」中手动启动。',
  })
  const remove = (version) => ask({
    title: `卸载${version.active ? '当前' : '本地'}内核 v${version.version}？`,
    description: version.active
      ? '将停止使用此版本的工作区和快速对话，删除安装文件。配置方案、凭据、会话和备份会保留。其他本地版本需手动切换。'
      : '只删除此版本的安装文件。其他版本的工作区和快速对话会继续运行。',
    detail: version.path,
    label: '卸载内核', operation: '卸载内核', danger: true,
    task: async () => {
      const { cleared } = await apply('runtime.remove', { version: version.version, expectedActive: version.active })
      window.DshState.commit({
        upgrading: null,
        ...(cleared?.web && { webBooting: false, webTail: '' }),
        ...(cleared?.sdk && { sdkError: null, liveStatus: {} }),
      })
      await refreshAfterChange()
    },
    success: `本地内核 v${version.version} 已卸载。`,
  })
  const download = (version) => run(`下载 v${version.version}`, async () => {
    await installVersion('runtime.download', version.version)
    controller.markApplied()
    await requireLoad(controller.loadVersions())
  }, '下载与校验已完成。尚未切换正在使用的内核。')
  const upgrade = (version) => ask({
    title: firstInstall ? '安装并使用 v' + version.version + '？' : `升级到 v${version.version}？`,
    description: firstInstall ? '如有本地数据，插件会先创建备份。安装完成后，可返回工作区启动服务。' : '安装前会停止服务并备份已有数据。请先结束正在进行的对话。安装失败时会尝试回滚。',
    detail: state.runtime?.dshHome || 'DSH_HOME 尚未探测',
    label: firstInstall ? '安装并使用' : '备份并升级',
    operation: `升级 v${version.version}`,
    task: async () => {
      await installVersion('upgrade.oneClick', version.version)
      controller.markApplied()
      await refreshAfterChange()
      await requireLoad(controller.loadBackups())
    },
    success: '已启用所选内核，请在「运行状态」中启动服务。',
  })
  const installPending = pending && (/下载|升级|内核/.test(pending))

  return (
    <>
      <SectionHeading
        title={state.runtime?.version ? '当前内核 v' + state.runtime.version : '选择内核'}
        description={state.runtime?.available ? [sourceLabel(state.runtime.source), state.runtime.root].filter(Boolean).join(' · ') : '可使用本地内核，也可手动获取远程版本。'}
      />
      <InstallProgress progress={state.upgrading} pending={installPending ? pending : null} />
      <div className="dsh-settings-layout dsh-settings-version-layout" data-first-install={firstInstall}>
        <div className="dsh-settings-stack">
          <Panel
            title="本地内核"
            description={hasBundled ? '按来源区分同版本安装。存在兼容的内置内核时，可切回内置版。' : '安装后可在这里切换版本。'}
            actions={<Button variant="ghost" disabled={blocked || resources.versions.loading} onClick={() => void refreshLocal()}><span className="dsh-settings-icon" aria-hidden="true"><IconRestart /></span>刷新</Button>}
          >
            <InlineMessage>{resources.versions.error}</InlineMessage>
            {resources.versions.loading && !resources.versions.loaded ? <LoadingBlock label="正在读取本地内核…" /> : installed.length ? (
              <div className="dsh-settings-version-list">
                {installed.map((version) => {
                  const source = version.channel || version.source
                  return (
                    <article key={versionKey(version)} className={`dsh-settings-version${version.active ? ' is-active' : ''}`}>
                      <div className="dsh-settings-row">
                        <div className="dsh-settings-version-name"><strong>v{version.version}</strong><span>{sourceLabel(source)}</span></div>
                        {version.active && <span className="dsh-settings-status is-running">当前使用</span>}
                      </div>
                      {(version.path || version.installedAt) && <p className="dsh-settings-version-path">{version.path || formatTime(version.installedAt)}</p>}
                      <div className="dsh-settings-actions">
                        {!version.active && <Button disabled={blocked} onClick={() => activate(version)}>{source === 'bundled' ? '回退到内置版' : '切换到此版本'}</Button>}
                        {source === 'data' && <Button variant="danger" disabled={blocked || resources.versions.loading} onClick={() => remove(version)}>卸载</Button>}
                        {version.active && <span className="dsh-settings-help">运行设置与会话独立于内核安装。</span>}
                      </div>
                    </article>
                  )
                })}
              </div>
            ) : !resources.versions.error && <EmptyState title="未发现本地内核">{hasBundled ? '先获取远程版本并下载可校验的资产，或检查插件内置内核。' : '请在「远程版本」中选择要安装的版本。'}</EmptyState>}
          </Panel>
          <Panel
            title="远程版本"
            description={firstInstall ? "选好版本后再确认安装。" : "仅下载会保留当前版本。备份并升级会先停止服务、备份数据，再安装和检查新内核。"}
            actions={<Button variant={firstInstall ? 'primary' : undefined} disabled={blocked || resources.remote.loading} onClick={() => void refreshRemote()}><span className="dsh-settings-icon" aria-hidden="true"><IconUp /></span>{resources.remote.loaded ? '重新获取' : '获取版本'}</Button>}
          >
            <InlineMessage>{resources.remote.error ? `远程列表获取失败：${resources.remote.error}${remote.length ? '。下方保留上次成功获取的列表。' : ''}` : ''}</InlineMessage>
            {resources.remote.loading ? <LoadingBlock label="正在获取远程版本与资产信息…" /> : remote.length ? (
              <div className="dsh-settings-remote-list">
                {remote.map((version) => {
                  const verified = Boolean(version.npmInstallable)
                  const local = installed.some((item) => item.version === version.version && (item.channel || item.source) === 'data')
                  return (
                    <article className="dsh-settings-remote-version" key={version.version}>
                      <div className="dsh-settings-heading-copy">
                        <div className="dsh-settings-version-name"><strong>v{version.version}</strong>{version.distTag && <span>{version.distTag}</span>}</div>
                        <p>{version.date ? formatTime(version.date) : '发布时间未提供'}</p>
                        <span className="dsh-settings-help">{local ? '已安装到本地' : verified ? '支持在线安装' : '版本信息不完整，不可安装'}</span>
                      </div>
                      <div className="dsh-settings-actions">
                        {!local && verified && <Button disabled={blocked} onClick={() => void download(version)}>仅下载</Button>}
                        {verified && <Button variant="primary" disabled={blocked || installed.some((item) => item.active && item.version === version.version && (item.channel || item.source) === 'data')} onClick={() => upgrade(version)}>{firstInstall ? '安装并使用' : '备份并升级'}</Button>}
                      </div>
                    </article>
                  )
                })}
              </div>
            ) : <EmptyState title={resources.remote.loaded ? '当前没有可用的远程版本' : '尚未获取远程版本'}>{resources.remote.loaded ? '可以稍后重新获取。本地内核不受影响。' : '获取列表不会下载内核，也不会改变当前版本。'}</EmptyState>}
          </Panel>
        </div>
      </div>
    </>
  )
}
