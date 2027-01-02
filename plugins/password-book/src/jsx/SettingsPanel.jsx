/** 同步设置：设置/更换同步密码。密码强度实时提示，弱密码明确劝阻。 */
import { useEffect, useRef, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { Button, Input } from '../ui/index.jsx'
import { backend } from '../js/backend.js'

const MIN_LENGTH = 8

export function SettingsPanel({ syncConfigured, onSetSyncPassword, onToast }) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [report, setReport] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const saving = useRef(false)
  const fields = useRef(null)

  useEffect(() => {
    if (!password) { setReport(null); return }
    const timer = setTimeout(() => { backend.strength(password).then(setReport).catch(() => setReport(null)) }, 180)
    return () => clearTimeout(timer)
  }, [password])

  const submit = async () => {
    if (saving.current) return
    setError('')
    if (password.length < MIN_LENGTH) { setError(`同步密码至少 ${MIN_LENGTH} 位`); return }
    if (password !== confirm) { setError('两次输入不一致'); fields.current?.querySelector('input:last-of-type[aria-label="确认同步密码"]')?.focus(); return }
    saving.current = true
    setBusy(true)
    try {
      await onSetSyncPassword(password)
      setPassword(''); setConfirm(''); setReport(null)
      onToast?.(syncConfigured ? '同步密码已更换' : '同步密码已设置')
    } catch (e) { setError(pluginErrorMessage(e, '同步密码设置失败，请重试。')) }
    finally { saving.current = false; setBusy(false) }
  }

  return (
    <section className="pb-set-sync" aria-labelledby="pb-sync-title">
      <h3 id="pb-sync-title" className="pb-set-title">同步加密</h3>
      <p className="pb-set-note">
        密码用本机主密钥加密后存进插件数据，宿主「个人资料 → GitHub 同步」会把它一起带走。
        换电脑后在这里输入同一个同步密码即可解锁。
      </p>
      <p className={'pb-set-state ' + (syncConfigured ? 'on' : 'off')}>
        {syncConfigured ? '已设置同步密码：数据可在其它电脑解密' : '尚未设置同步密码：加密数据换电脑后无法解开'}
      </p>
      <div className="pb-set-fields" ref={fields} onKeyDown={event => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229 && !event.repeat) {
          event.preventDefault()
          void submit()
        }
      }}>
        <label className="pb-set-row"><span>{syncConfigured ? '新同步密码' : '同步密码'}</span>
          <Input type="password" value={password} maxLength={256} autoComplete="new-password"
            onChange={e => setPassword(e.target.value)} placeholder={`至少 ${MIN_LENGTH} 位`} />
        </label>
        <label className="pb-set-row"><span>再输一次</span>
          <Input type="password" value={confirm} maxLength={256} autoComplete="new-password"
            onChange={e => setConfirm(e.target.value)} placeholder="确认同步密码" aria-label="确认同步密码" aria-invalid={error === '两次输入不一致' || undefined} />
        </label>
      </div>
      {password && report && (
        <p className={'pb-set-strength strength-' + report.label}>
          强度：{report.label === 'strong' ? '强' : report.label === 'fair' ? '中' : '弱'}
          {report.label === 'weak' ? ' — 建议加长到 12 位以上并混合大小写、数字、符号' : ''}
        </p>
      )}
      {error && <p className="pb-form-error" role="alert">{error}</p>}
      <div className="pb-set-actions">
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void submit()}>
          {busy ? <><span className="enest-runner" aria-hidden="true" />保存中…</> : syncConfigured ? '更换同步密码' : '设置同步密码'}
        </Button>
      </div>
      <p className="pb-set-warn">
        同步密码是唯一防线：仓库里只有密文，密码弱就等于没加密。忘记同步密码将无法恢复其它电脑上的数据。
      </p>
    </section>
  )
}
