/** 新建/编辑弹层：标题、站点、用户名、密码（可生成）、标签、备注；实时强度提示。 */
import { useEffect, useRef, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { Button, Input, Checkbox, Slider, Dialog, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from '../ui/index.jsx'
import { backend } from '../js/backend.js'
import { StrengthDot } from './EntryList.jsx'

const STRENGTH_LABEL = { weak: '弱', fair: '中', strong: '强' }

function GeneratorInline({ defaultLength, onAdopt, replacing }) {
  const [length, setLength] = useState(defaultLength)
  const [symbols, setSymbols] = useState(true)
  const [digits, setDigits] = useState(true)
  const [uppercase, setUppercase] = useState(true)
  const [ambiguous, setAmbiguous] = useState(false)
  const [result, setResult] = useState('')
  const [error, setError] = useState('')

  const [generation, setGeneration] = useState(0)
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    let current = true
    setError('')
    setResult('')
    setConfirm(false)
    void backend.generatePassword({ length, symbols, digits, uppercase, ambiguous }).then(value => {
      if (current) setResult(value.password)
    }).catch(error => { if (current) setError(pluginErrorMessage(error, '密码生成失败，请重试。')) })
    return () => { current = false }
  }, [length, symbols, digits, uppercase, ambiguous, generation])

  return (
    <div className="pb-gen">
      <div className="pb-gen-result mono" aria-live="polite">{result || (error ? `生成失败：${error}` : <span className="pk-loading-state is-compact" role="status">生成中…</span>)}</div>
      <label className="pb-gen-length">
        <span>长度 <span className="mono">{length}</span></span>
        <Slider min={8} max={64} step={1} value={[length]} onValueChange={([v]) => setLength(v)} aria-label="密码长度" />
      </label>
      <div className="pb-gen-flags">
        <label className="pb-gen-flag"><Checkbox checked={uppercase} onCheckedChange={(v) => setUppercase(v === true)} /><span>大写</span></label>
        <label className="pb-gen-flag"><Checkbox checked={digits} onCheckedChange={(v) => setDigits(v === true)} /><span>数字</span></label>
        <label className="pb-gen-flag"><Checkbox checked={symbols} onCheckedChange={(v) => setSymbols(v === true)} /><span>符号</span></label>
        <label className="pb-gen-flag"><Checkbox checked={ambiguous} onCheckedChange={(v) => setAmbiguous(v === true)} /><span>排除易混淆字符</span></label>
      </div>
      {confirm && <p role="status">采用后会替换这条记录的密码。保存条目后生效。</p>}
      <div className="pb-gen-actions">
        <Button size="sm" onClick={() => confirm ? setConfirm(false) : setGeneration(value => value + 1)}>{confirm ? '取消' : '重新生成'}</Button>
        <Button variant="primary" size="sm" disabled={!result} onClick={() => {
          if (replacing && !confirm) setConfirm(true)
          else onAdopt(result)
        }}>{confirm ? '确认替换' : '采用'}</Button>
      </div>
    </div>
  )
}

export function EntryDialog({ open, onOpenChange, entry, tags, onSave, defaultLength }) {
  const editing = Boolean(entry?.id)
  const [title, setTitle] = useState('')
  const [site, setSite] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [selectedTags, setSelectedTags] = useState([])
  const [newTag, setNewTag] = useState('')
  const [notes, setNotes] = useState('')
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [genOpen, setGenOpen] = useState(false)
  const [tagError, setTagError] = useState('')
  const saving = useRef(false)

  useEffect(() => {
    setGenOpen(false)
    setTagError('')
    setTitle(open ? entry?.title || '' : '')
    setSite(entry?.site || '')
    setUsername(entry?.username || '')
    setPassword('')
    setSelectedTags(entry?.tags ? [...entry.tags] : [])
    setNewTag('')
    setNotes(entry?.notes || '')
    setReport(null)
    setError('')
  }, [open, entry])

  useEffect(() => {
    if (!password) { setReport(null); return }
    let current = true
    setReport(null)
    const timer = setTimeout(() => { backend.strength(password).then(result => { if (current) setReport(result) }).catch(() => {}) }, 200)
    return () => { current = false; clearTimeout(timer) }
  }, [password])

  const toggleTag = name => {
    setTagError('')
    if (selectedTags.includes(name)) setSelectedTags(current => current.filter(item => item !== name))
    else if (selectedTags.length >= 8) setTagError('每条记录最多选择 8 个标签。')
    else setSelectedTags(current => [...current, name])
  }

  const addTag = () => {
    const name = newTag.trim()
    if (!name) return
    if (selectedTags.includes(name)) { setNewTag(''); return }
    if (selectedTags.length >= 8) { setTagError('每条记录最多选择 8 个标签。'); return }
    setTagError('')
    setSelectedTags(current => [...current, name])
    setNewTag('')
  }
  const tagsToShow = [...new Set([...tags.map(tag => tag.name), ...selectedTags])]

  const submit = async () => {
    if (saving.current) return
    setError('')
    if (!title.trim()) { setError('标题不能为空'); return }
    if (!username.trim()) { setError('用户名不能为空'); return }
    if (!editing && !password) { setError('密码不能为空，可点击「生成」创建'); return }
    saving.current = true
    setBusy(true)
    try {
      await onSave({
        id: entry?.id,
        title: title.trim(), site: site.trim(), username: username.trim(),
        password: password || undefined,
        tags: selectedTags,
        notes: notes.trim(),
        strength: report?.label,
      })
      onOpenChange(false)
    } catch (e) {
      setError(pluginErrorMessage(e, '密码条目保存失败，请重试。'))
    } finally { saving.current = false; setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (!saving.current) onOpenChange(next) }}>
      <DialogOverlay />
      <DialogContent className="pb-dialog" aria-label={editing ? '编辑条目' : '新建条目'}>
        <DialogTitle>{editing ? '编辑条目' : '新建条目'}</DialogTitle>
        <DialogDescription>{editing ? '密码留空表示不修改当前密码。' : '密码用本机主密钥加密后保存，随插件数据一起同步。'}</DialogDescription>
        <div className="pb-form">
          <label className="pb-form-row"><span>标题 *</span>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={128} placeholder="如 GitHub、测试库" autoFocus />
          </label>
          <label className="pb-form-row"><span>站点 / 地址</span>
            <Input value={site} onChange={(e) => setSite(e.target.value)} maxLength={256} placeholder="如 github.com 或 10.0.0.12:5432" className="mono" />
          </label>
          <label className="pb-form-row"><span>用户名 *</span>
            <Input value={username} onChange={(e) => setUsername(e.target.value)} maxLength={128} placeholder="登录账号 / 邮箱" className="mono" />
          </label>
          <div className="pb-form-row">
            <span>{editing ? '密码' : '密码 *'}</span>
            <span className="pb-password-line">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={256}
                placeholder={editing ? '留空 = 不修改' : '输入或生成'} className="mono" autoComplete="new-password" />
              <Button aria-expanded={genOpen} onClick={() => setGenOpen(value => !value)}>生成</Button>
            </span>
            {genOpen && <GeneratorInline defaultLength={defaultLength} replacing={editing || Boolean(password)} onAdopt={(text) => { setPassword(text); setGenOpen(false) }} />}
            {password && report && (
              <span className="pb-strength">
                <StrengthDot level={report.label} />
                <span className="mono">{report.score} 分 · {STRENGTH_LABEL[report.label]}</span>
                {report.issues.length > 0 && <span className="pb-issues">{report.issues.join('；')}</span>}
              </span>
            )}
          </div>
          <div className="pb-form-row">
            <span>标签</span>
            <div className="pb-tag-picker">
              {tagsToShow.map(name => (
                <button type="button" key={name}
                  className={'pb-chip-xs pick' + (selectedTags.includes(name) ? ' active' : '')}
                  aria-pressed={selectedTags.includes(name)} onClick={() => toggleTag(name)}>{name}</button>
              ))}
              <span className="pb-tag-new">
                <Input value={newTag} onChange={(e) => setNewTag(e.target.value)} maxLength={24} placeholder="新标签"
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && !e.repeat) { e.preventDefault(); addTag() } }} />
                <Button size="sm" onClick={addTag}>添加</Button>
              </span>
            </div>
            {tagError && <span className="pb-form-error" role="alert">{tagError}</span>}
          </div>
          <label className="pb-form-row"><span>备注</span>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1024} rows={3} placeholder="恢复邮箱、2FA 备份提示等（不存放明文密码）" />
          </label>
        </div>
        {error && <p className="pb-form-error" role="alert">{error}</p>}
        <div className="pb-dialog-actions">
          <span className="spacer" />
          <Button disabled={busy} onClick={() => onOpenChange(false)}>取消</Button>
          <Button variant="primary" disabled={busy} onClick={() => void submit()}>{busy ? <><span className="enest-runner" aria-hidden="true" />保存中…</> : '保存'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
