import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Dialog, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from '@dsh/ui/index.jsx'
import { EmptyState, InlineMessage, InstallProgress, LoadingBlock } from './SettingsPrimitives.jsx'
import { errorText, formatTime } from './SettingsController.jsx'
import { useKernelInstall } from './useKernelInstall.js'

const NPM_URL = 'https://www.npmjs.com/package/@deepseek-ai/dsh'
const isVerified = (version) => Boolean(version.npmInstallable)

/** First-run guidance when no DSH runtime is available: install a published release online. */
export function KernelSetupDialog({ state, onClose }) {
  const installVersion = useKernelInstall()
  const [remote, setRemote] = useState({ loading: false, loaded: false, error: '', data: null })
  const [pending, setPending] = useState(null)
  const [error, setError] = useState('')
  const requests = useRef(0)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  const loadRemote = useCallback(async () => {
    const requestId = ++requests.current
    if (alive.current) setRemote((current) => ({ ...current, loading: true, error: '' }))
    try {
      const data = await window.DshApi.call('runtime.versions.available', { limit: 20 })
      if (alive.current && requests.current === requestId) setRemote({ loading: false, loaded: true, error: '', data: Array.isArray(data) ? data : [] })
    } catch (exception) {
      if (alive.current && requests.current === requestId) setRemote((current) => ({ ...current, loading: false, loaded: true, error: errorText(exception) }))
    }
  }, [])

  useEffect(() => { void loadRemote() }, [loadRemote])

  const dismiss = () => {
    if (!pending) onClose()
  }

  const install = useCallback((version) => {
    if (pending) return
    setError('')
    setPending(`安装内核 v${version.version}`)
    void (async () => {
      try {
        await installVersion('upgrade.oneClick', version.version)
        const [runtime] = await Promise.all([window.DshState.detect(), window.DshState.refreshStatus({ fresh: true })])
        if (!runtime.available || runtime.source !== 'data' || runtime.version !== version.version) {
          throw new Error('已安装内核，但未能确认当前版本。请在「内核版本」里刷新并选择。')
        }
        if (!alive.current) return
        window.DshApi.notice(`DSH 内核 v${version.version} 已安装并激活`, 'success')
        onClose()
        if (window.DshApi.raw?.getLaunchMode?.() !== 'quick') void window.DshState.ensureWeb().catch(() => {})
      } catch (exception) {
        if (alive.current) setError(errorText(exception))
      } finally {
        if (alive.current) setPending(null)
      }
    })()
  }, [installVersion, onClose, pending])

  const blocked = Boolean(pending)
  const items = (remote.data || []).filter(isVerified)
  return (
    <div className="dsh-settings dsh-kernel-setup-mount">
      <Dialog open onOpenChange={(next) => { if (!next && !blocked) void dismiss() }}>
        <DialogOverlay className="pk-dialog-overlay" />
        <DialogContent
          className="dsh-settings-dialog dsh-kernel-setup-dialog"
          onEscapeKeyDown={(event) => { if (blocked) event.preventDefault() }}
          onInteractOutside={(event) => { if (blocked) event.preventDefault() }}
        >
          <DialogTitle>选择内核版本</DialogTitle>
          <DialogDescription>
            对话需要 DSH 内核。选择版本后，插件会通过本机 npm 安装并检查内核。安装失败时自动回滚，保留已有配置和会话。
          </DialogDescription>
          <InstallProgress progress={state.upgrading} pending={pending} title="安装进度" />
          {remote.error ? <InlineMessage>获取版本列表失败：{remote.error}{remote.data?.length ? '。下方保留上次成功的列表。' : ''}</InlineMessage> : null}
          <InlineMessage>{error}</InlineMessage>
          {remote.loading ? <LoadingBlock label="正在获取可安装的内核版本…" /> : items.length ? (
            <div className="dsh-settings-remote-list">
              {items.map((version) => (
                <article className="dsh-settings-remote-version" key={version.version}>
                  <div className="dsh-settings-heading-copy">
                    <div className="dsh-settings-version-name"><strong>v{version.version}</strong>{version.distTag && <span>{version.distTag}</span>}</div>
                    <p>{version.date ? formatTime(version.date) : '发布时间未提供'} · npm 在线安装</p>
                  </div>
                  <div className="dsh-settings-actions">
                    <Button variant="primary" disabled={blocked} onClick={() => install(version)}>安装并使用</Button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <EmptyState title="暂无可安装的内核版本">
              请检查网络后重新获取，也可以稍后在管理中心选择版本。
            </EmptyState>
          )}
          <div className="dsh-settings-dialog-actions">
            <Button variant="ghost" disabled={blocked} onClick={() => void window.DshApi.openExternal(NPM_URL)}>查看内核发布</Button>
            <Button disabled={blocked || remote.loading} onClick={() => void loadRemote()}>{remote.loaded ? '重新获取列表' : '获取版本'}</Button>
            <Button disabled={blocked} onClick={() => void dismiss()}>稍后处理</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
