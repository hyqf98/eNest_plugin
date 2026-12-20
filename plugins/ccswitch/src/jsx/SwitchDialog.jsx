import { useState } from 'react'
import { Button, Dialog, DialogContent, DialogDescription, DialogOverlay, DialogTitle } from '../ui/index.jsx'
import { pkIcon } from '@enest/plugin-kit/icons'
import { APP_MAP } from '../js/providers.js'

export function SwitchDialog({ diffs, trigger, onDecision }) {
  const [applying, setApplying] = useState(false)
  const targets = diffs.map(({ app, provider }) => `${APP_MAP[app]?.name || app} → ${provider.name}`).join('；')
  const cancel = () => { if (!applying) onDecision(false) }
  const restoreFocus = event => {
    event.preventDefault()
    const target = trigger?.matches(':disabled') ? trigger.closest('.provider-card') : trigger
    target?.focus({ preventScroll: true })
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) cancel() }}>
      <DialogOverlay />
      <DialogContent id="modal-diff" aria-describedby="diff-app" aria-busy={applying} onCloseAutoFocus={restoreFocus}>
        <div className="modal-head">
          <DialogTitle>切换确认</DialogTitle>
          <button type="button" className="icon-btn modal-close" aria-label="取消切换" disabled={applying} onClick={cancel}>
            <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('close', 16) }} />
          </button>
        </div>
        <div className="modal-body">
          <DialogDescription className="diff-app" id="diff-app">{targets}</DialogDescription>
          <div className="diff-table" id="diff-table">
            <div className="diff-head"><span>字段</span><span>当前</span><span>切换后</span></div>
            {diffs[0].diff.rows.map(row => (
              <div className={'diff-row' + (row.changed ? ' changed' : '')} key={row.k}>
                <span className="k" title={row.k}>{row.k}</span>
                <span className="before" title={row.before}>{row.before}</span>
                <span className="after" title={row.after}>{row.after}</span>
              </div>
            ))}
            {diffs.length > 1 && <div className="field-hint">{`通用供应商：将同步写入 ${diffs.length} 个应用`}</div>}
          </div>
        </div>
        <div className="modal-foot">
          <div className="spacer" />
          <Button variant="ghost" disabled={applying} onClick={cancel}>取消</Button>
          <Button id="btn-diff-confirm" variant="primary" disabled={applying} onClick={() => {
            setApplying(true)
            onDecision(true)
          }}>{applying ? '切换中…' : '确认切换'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
