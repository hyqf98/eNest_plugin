/** 确认层按实际目标应用列出配置差异。失败后保留逐应用回执。 */
import { useRef, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { Button, Dialog, DialogContent, DialogDescription, DialogOverlay, DialogTitle } from '../ui/index.jsx'
import { APP_MAP } from '../js/providers.js'

const nameOf = app => APP_MAP[app]?.name || app

export function SwitchDialog({ diffs, skipped, trigger, result, onDecision }) {
  const [applying, setApplying] = useState(false)
  const pending = useRef(false)
  const complete = Boolean(result)
  const cancel = () => { if (!pending.current) onDecision(false) }
  const restoreFocus = event => {
    event.preventDefault()
    const target = trigger?.matches(':disabled') ? trigger.closest('.provider-card') : trigger
    target?.focus({ preventScroll: true })
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) cancel() }}>
      <DialogOverlay />
      <DialogContent id="modal-diff" aria-describedby="diff-app" aria-busy={applying} onCloseAutoFocus={restoreFocus}>
        <div className="modal-head"><DialogTitle>{complete ? '切换结果' : '确认切换'}</DialogTitle></div>
        <div className="modal-body">
          <DialogDescription className="diff-app" id="diff-app">{diffs.length ? '目标应用 ' + diffs.length + ' 个' : '没有可切换的应用'}</DialogDescription>
          {result?.map(item => <p key={item.app} className="cc-switch-result" role={item.error ? 'alert' : undefined}>
            {nameOf(item.app)} · {item.error ? '切换未完成，配置已重新读取或将在打开时读取。' : '已切换'}
            {item.error && <span>{pluginErrorMessage(item.error, '请检查配置文件的写入权限后重试。')}</span>}
          </p>)}
          {!complete && diffs.map(({ app, provider, diff }, index) => (
            <details className="cc-diff-group" key={app} open={index === 0 ? true : undefined}>
              <summary>{nameOf(app)} · {provider.name} · {diff.rows.filter(row => row.changed).length} 项变化</summary>
              <div className="diff-table">
                <div className="diff-head"><span>字段</span><span>当前</span><span>切换后</span></div>
                {diff.rows.map(row => <div className={'diff-row' + (row.changed ? ' changed' : '')} key={row.k}>
                  <span className="k">{row.k}</span>
                  <span className="before">{row.before}</span>
                  <span className="after">{row.after}</span>
                </div>)}
              </div>
            </details>
          ))}
          {skipped.map(item => <p className="cc-switch-result" key={item.app}>{nameOf(item.app)} · 已跳过 · {item.reason}</p>)}
        </div>
        <div className="modal-foot">
          <div className="spacer" />
          <Button disabled={applying} onClick={cancel}>{complete ? '关闭' : '取消'}</Button>
          {!complete && <Button id="btn-diff-confirm" variant="primary" disabled={applying} onClick={() => {
            if (pending.current) return
            pending.current = true
            setApplying(true)
            onDecision(true)
          }}>{applying ? '切换中…' : '确认切换'}</Button>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
