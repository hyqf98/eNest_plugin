/** 迁移页：目标路径 + plan 预览（steps/configChanges/dataBytes）→ 确认执行（moveData 可选）。 */
import { useCallback, useRef, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { Button, Checkbox, Dialog, DialogContent, DialogTitle, DialogDescription, Input } from '../ui/index.jsx'
import { backend } from '../js/backend.js'
import { absoluteDirectory, formatBytes } from '../js/format.js'
import { Glyph } from './icons.jsx'

export function MigrateDialog({ selected, platform, say, runTask }) {
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState('')
  const [plan, setPlan] = useState(null)
  const planRevision = useRef(0)
  const [moveData, setMoveData] = useState(true)
  const [confirming, setConfirming] = useState(false)
  const [errorText, setErrorText] = useState('')
  const [starting, setStarting] = useState(false)
  const family = selected.family

  const buildPlan = useCallback(async () => {
    setErrorText('')
    if (!absoluteDirectory(target.trim(), platform)) { setErrorText('目标必须是完整的目录路径'); return }
    say('正在生成迁移方案…', 'busy')
    const revision = ++planRevision.current
    setPlan(null)
    try {
      const result = await backend.migratePlan(family, selected.id, target.trim())
      if (revision !== planRevision.current) return
      setPlan(result)
      say('迁移方案已生成，请确认后执行')
    } catch (error) {
      if (revision === planRevision.current) setErrorText(`生成方案失败：${error.message}`)
    }
  }, [family, say, selected.id, target, platform])

  const execute = useCallback(async () => {
    setConfirming(false)
    setStarting(true)
    setErrorText('')
    say(`正在迁移 ${family} → ${target}…`, 'busy')
    try {
      const spec = { kind: 'migrate.run', family, id: selected.id, target: target.trim(), moveData, __label: `迁移 ${family}` }
      const result = await runTask(spec)
      if (!result || result.ok === false) throw new Error(result?.note || '迁移启动失败')
      setOpen(false)
      if (result.taskId) return
      say(result.note ?? '迁移完成')
    } catch (error) { setErrorText(error.message); say(error.message, 'error') }
    finally { setStarting(false) }
  }, [family, moveData, runTask, say, selected.id, target])

  return (
    <div className="migrate-entry">
      <Button variant="primary" size="sm" onClick={() => { planRevision.current++; setErrorText(''); setPlan(null); setOpen(true) }}>迁移…</Button>
      <Dialog open={open} onOpenChange={open => { if (!starting) setOpen(open) }}>
        <DialogContent className="dev-dialog wide">
          <DialogTitle>迁移 {family} 数据目录</DialogTitle>
          <DialogDescription>把缓存/仓库等数据目录迁到新位置（如外置盘），配置同步指向新路径。</DialogDescription>
          <div className="form">
            <label>目标路径</label>
            <Input disabled={starting} className="pk-mono" value={target} placeholder={platform === 'win32' ? 'D:/Data/cache' : '/data/cache'}
              onChange={(event) => { planRevision.current++; setPlan(null); setTarget(event.target.value) }} />
          </div>
          <div className="dialog-actions left">
            <Button onClick={() => void buildPlan()} disabled={starting || !target.trim()}>生成方案</Button>
          </div>
          {errorText && <p role="alert" className="dev-error">{pluginErrorMessage(errorText, '迁移失败，请检查目标目录后重试。')}</p>}
          {plan && (
            <div className="plan">
              {plan.dataBytes !== undefined && <div className="plan-bytes">待迁移数据：约 {formatBytes(plan.dataBytes)}</div>}
              <div className="plan-title">步骤</div>
              <ol className="plan-steps">{plan.steps.map(step => <li key={step}>{step}</li>)}</ol>
              <div className="plan-title">配置变更</div>
              {plan.configChanges.map(change => (
                <div key={`${change.file}:${change.to}`} className={'plan-change' + (change.manual ? ' manual' : '')}>
                  {change.manual && <span className="badge risk-cautious">需手动</span>}
                  <span className="mono plan-file">{change.file}</span>
                  <span className="plan-arrow"><Glyph name="arrow" size={13} /></span>
                  <span className="mono">{change.to}</span>
                  {!change.manual && <span className="muted">（原：{change.from}）</span>}
                </div>
              ))}
              {plan.configChanges.some(change => change.manual) && (
                <div className="muted manual-note">标有「需手动」的变更本插件不代改（环境变量类设置请用系统或环境变量插件完成）。</div>
              )}
              <label className="move-data">
                <Checkbox disabled={starting} checked={moveData} onCheckedChange={checked => setMoveData(checked === true)} />
                <span>同时迁移数据（复制 → 校验 → 清理旧目录）；取消勾选只改配置</span>
              </label>
            </div>
          )}
          <div className="dialog-actions">
            <Button disabled={starting} onClick={() => setOpen(false)}>取消</Button>
            <Button variant="danger" disabled={!plan || starting} onClick={() => setConfirming(true)}>执行迁移</Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="dev-dialog">
          <DialogTitle>确认迁移</DialogTitle>
          <DialogDescription>
            目标目录为 <span className="mono">{target}</span>。{moveData ? '复制并校验数据后清理旧目录，更新可自动修改的配置。' : '仅更新可自动修改的配置，原数据留在旧目录。'}
            {plan?.configChanges.some(change => change.manual) && '标注“需手动”的配置由你修改。'}迁移开始后无法中断。
          </DialogDescription>
          <div className="dialog-actions">
            <Button onClick={() => setConfirming(false)}>取消</Button>
            <Button variant="danger" onClick={() => void execute()}>开始迁移</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
