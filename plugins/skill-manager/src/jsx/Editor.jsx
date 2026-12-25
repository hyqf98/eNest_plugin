/**
 * Editor —— 编辑页。阅读 / 编辑两个页签，停止输入 500 毫秒自动保存。
 * 文件被外面改过时（保存返回 stale），底部出黄条让用户选「重新加载」还是「保留我的」，不偷偷覆盖。
 */
import { useEffect, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { backend } from '../js/backend.js'
import { fileKind, fmtSize, highlightCode, renderMarkdown } from '../js/markdown.js'
import { logError } from '@enest/plugin-kit/log'

const SOURCE = 'skill-manager'
const SAVE_DELAY_MS = 500
const icon = name => <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(name) }} />
const LANG_LABEL = { markdown: 'Markdown', code: '', text: '纯文本', image: '图片', binary: '二进制' }

export function Editor({ skill, file, onBack, notify }) {
  const [state, setState] = useState('loading')   // loading | ready | error
  const [fileInfo, setFileInfo] = useState(null)  // { text, hash, kind, editable, size }
  const [mode, setMode] = useState('read')        // read | edit
  const [draft, setDraft] = useState('')
  const [saveState, setSaveState] = useState('saved')   // saved | editing | saving | error
  const [stale, setStale] = useState(null)        // { latest } 文件被外面改了
  const [error, setError] = useState('')
  const saveTimer = useRef(0)
  const dirty = useRef(false)
  const hashRef = useRef('')
  const alive = useRef(true)

  const kind = fileInfo?.kind ?? fileKind(file)
  const readonly = !fileInfo?.editable

  const load = async () => {
    setState('loading'); setError(''); setStale(null)
    try {
      const r = await backend.skillReadForEdit(skill.path, file)
      if (!alive.current) return
      setFileInfo(r); setDraft(r.text); hashRef.current = r.hash; dirty.current = false
      setMode(r.editable ? 'edit' : 'read'); setState('ready'); setSaveState('saved')
    } catch (e) {
      if (alive.current) { setError(e?.message ?? String(e)); setState('error') }
    }
  }
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; clearTimeout(saveTimer.current) } }, [skill.path, file])

  const save = async () => {
    if (!dirty.current) return
    setSaveState('saving')
    try {
      const r = await backend.skillSave(skill.path, file, draft, hashRef.current)
      if (!alive.current) return
      if (r.ok) { hashRef.current = r.hash; dirty.current = false; setSaveState('saved') }
      else if (r.stale) { setStale(r.latest); setSaveState('saved') }
    } catch (e) {
      if (!alive.current) return
      setSaveState('error'); logError(SOURCE, `保存失败：${e?.message ?? e}`)
    }
  }

  const onInput = e => {
    setDraft(e.target.value); dirty.current = true; setSaveState('editing')
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => void save(), SAVE_DELAY_MS)
  }
  const reload = () => { clearTimeout(saveTimer.current); void load() }
  const keepMine = async () => {
    // 保留我的：用最新的内容指纹强制覆盖
    try {
      const r = await backend.skillSave(skill.path, file, draft, stale?.hash ?? '')
      if (r.ok) { hashRef.current = r.hash; dirty.current = false; setStale(null); setSaveState('saved'); notify('已保留你的修改') }
    } catch (e) { notify(`保存失败：${e?.message ?? e}`) }
  }

  const saveLabel = { saved: readonly ? '只读' : '已保存', editing: '编辑中', saving: '保存中', error: '保存失败' }[saveState]
  const saveIcon = { saved: readonly ? 'lock' : 'success', editing: 'edit', saving: 'spinner', error: 'error' }[saveState]

  return (
    <div className="sm-editor">
      <header className="sm-editor-head">
        <button type="button" className="sm-icon-btn" onClick={onBack} aria-label="返回" title="返回">{icon('back')}</button>
        <span className="sm-mono sm-editor-file">{file}</span>
        {kind !== 'image' && (
          <div className="sm-seg" role="group" aria-label="阅读或编辑">
            <button type="button" aria-pressed={mode === 'read'} onClick={() => setMode('read')}>{icon('eye')}阅读</button>
            <button type="button" aria-pressed={mode === 'edit'} onClick={() => setMode('edit')} disabled={readonly} title={readonly ? '只读文件' : ''}>{icon('code')}编辑</button>
          </div>
        )}
        <span className={`sm-save sm-save-${saveState}`}>{icon(saveIcon)}{saveLabel}</span>
      </header>

      <div className="sm-editor-body">
        {state === 'loading' && <div className="sm-loading">正在读取…</div>}
        {state === 'error' && <div className="sm-error" role="alert">{error}</div>}
        {state === 'ready' && kind === 'image' && (
          <div className="sm-image-view"><div className="sm-image-frame">{icon('image')}<span>图片预览</span></div><div className="sm-image-caption">{file} · {fmtSize(fileInfo.size)}</div></div>
        )}
        {state === 'ready' && kind !== 'image' && mode === 'read' && (
          <article className="sm-doc sm-editor-read" dangerouslySetInnerHTML={{ __html: kind === 'markdown' ? renderMarkdown(draft) : `<pre class="sm-code">${highlightCode(draft, file.split('.').pop() ?? '')}</pre>` }} />
        )}
        {state === 'ready' && kind !== 'image' && mode === 'edit' && (
          <textarea className="sm-code-edit" value={draft} onChange={onInput} spellCheck={false} aria-label={`编辑 ${file}`} />
        )}
      </div>

      {stale && (
        <div className="sm-alert sm-alert-warn" role="alert">
          {icon('warn')}<span>文件在插件外被修改</span>
          <button type="button" className="sm-btn" onClick={reload}>{icon('refresh')}重新加载</button>
          <button type="button" className="sm-btn sm-btn-primary" onClick={() => void keepMine()}>保留我的</button>
        </div>
      )}
      <footer className="sm-editor-foot"><span>{LANG_LABEL[kind] || file.split('.').pop()?.toUpperCase()}</span><span>{draft.split('\n').length} 行</span><span>UTF-8</span></footer>
    </div>
  )
}
