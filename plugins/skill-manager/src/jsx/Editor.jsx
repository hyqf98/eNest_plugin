/**
 * Editor —— 编辑页。阅读 / 编辑两个页签，停止输入 500 毫秒自动保存。
 * 文件被外面改过时（保存返回 stale），底部出黄条让用户选「重新载入」还是「保留我的」，不偷偷覆盖。
 */
import { useEffect, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { backend } from '../js/backend.js'
import { fileKind, fmtSize, highlightCode, renderMarkdown } from '../js/markdown.js'
import { TreeNode } from './Detail.jsx'
import { Dialog, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from '../ui/index.jsx'

const SAVE_DELAY_MS = 500
const icon = name => <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(name) }} />
const LANG_LABEL = { markdown: 'Markdown', code: '', text: '纯文本', image: '图片', binary: '二进制' }

export function Editor({ skill, file, onBack, onPick, notify }) {
  const [state, setState] = useState('loading')   // loading | ready | error
  const [fileInfo, setFileInfo] = useState(null)  // { text, hash, kind, editable, size }
  const [mode, setMode] = useState('read')        // read | edit
  const [draft, setDraft] = useState('')
  const [saveState, setSaveState] = useState('saved')   // saved | editing | saving | error
  const [stale, setStale] = useState(null)        // { latest } 文件被外面改了
  const [error, setError] = useState('')
  const saveTimer = useRef(0)
  const [tree, setTree] = useState([])
  const [expanded, setExpanded] = useState(() => new Set(file.split('/').slice(0, -1).map((_, index) => file.split('/').slice(0, index + 1).join('/'))))
  const [dialog, setDialog] = useState('')
  const [leaving, setLeaving] = useState(false)
  const current = useRef({ text: '', hash: '', revision: 0, saved: 0, stale: null })
  const pending = useRef(null)
  const alive = useRef(true)
  const request = useRef(0)
  const kind = fileInfo?.kind ?? fileKind(file)
  const readonly = !fileInfo?.editable

  const load = async () => {
    const id = ++request.current
    clearTimeout(saveTimer.current)
    setState('loading'); setError('')
    try {
      const result = await backend.skillReadForEdit(skill.path, file)
      if (!alive.current || request.current !== id) return
      current.current = { text: result.text, hash: result.hash, revision: 0, saved: 0, stale: null }
      setFileInfo(result); setDraft(result.text); setStale(null)
      setMode(result.editable ? 'edit' : 'read'); setState('ready'); setSaveState('saved')
    } catch (error) {
      if (!alive.current || request.current !== id) return
      setState(fileInfo ? 'ready' : 'error')
      if (fileInfo) notify(pluginErrorMessage(error, '技能文件重新载入失败，请重试。'))
      else setError(pluginErrorMessage(error, '技能文件读取失败，请检查文件权限后重试。'))
    }
  }
  useEffect(() => {
    alive.current = true
    void load()
    void backend.skillTree(skill.path).then(result => { if (alive.current) setTree(result.tree) }).catch(() => {})
    return () => { alive.current = false; clearTimeout(saveTimer.current) }
  }, [skill.path, file])

  // 同一文件只允许一次在写。每笔回执只确认提交那一版，再用新指纹写期间输入的文字。
  const drain = async () => {
    const item = current.current
    try {
      while (alive.current && item.revision !== item.saved) {
        const { text, revision, hash } = item
        if (!hash) throw new Error('无法核对磁盘版本，请重新载入')
        setSaveState('saving'); setError('')
        const result = await backend.skillSave(skill.path, file, text, hash)
        if (!alive.current) return false
        if (result?.stale) {
          item.stale = result.latest ?? {}
          setStale(item.stale); setSaveState('conflict')
          return false
        }
        if (!result?.ok || !result.hash) throw new Error('没有收到保存回执，请核对文件')
        item.hash = result.hash
        item.saved = revision
      }
      if (alive.current) setSaveState('saved')
      return alive.current
    } catch (error) {
      if (alive.current) {
        setSaveState('error')
        setError(pluginErrorMessage(error, '技能文件保存失败，请检查文件权限后重试。'))
      }
      return false
    }
  }
  const save = () => {
    clearTimeout(saveTimer.current)
    if (current.current.stale) return false
    if (pending.current) return pending.current
    if (current.current.saved === current.current.revision) return true
    pending.current = drain().finally(() => { pending.current = null })
    return pending.current
  }
  const onInput = event => {
    const item = current.current
    item.text = event.target.value
    item.revision++
    setDraft(item.text)
    if (item.stale || pending.current) return
    setSaveState('editing')
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(save, SAVE_DELAY_MS)
  }
  const leave = async path => {
    if (leaving || path === file) return
    setLeaving(true)
    const ok = await save()
    if (ok && alive.current && current.current.saved === current.current.revision) {
      if (path) onPick(path)
      else onBack()
    } else setLeaving(false)
  }
  const keepMine = () => {
    if (!stale?.hash || !stale.editable) return
    current.current.hash = stale.hash
    current.current.stale = null
    setStale(null)
    void save()
  }
  const toggle = path => setExpanded(prev => {
    const next = new Set(prev)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    return next
  })
  const saveLabel = { saved: readonly ? '只读' : '已保存', editing: '未保存', saving: '保存中', error: '保存失败', conflict: '存在冲突' }[saveState]

  return (
    <div className="sm-editor">
      <header className="sm-editor-head">
        <button type="button" className="sm-btn" onClick={() => leave()} disabled={leaving}>返回</button>
        <span className="sm-mono sm-editor-file" title={file}>{file}</span>
        {kind !== 'image' && (
          <div className="sm-seg" role="group" aria-label="阅读或编辑">
            <button type="button" aria-pressed={mode === 'read'} onClick={() => setMode('read')}>阅读</button>
            <button type="button" aria-pressed={mode === 'edit'} onClick={() => setMode('edit')} disabled={readonly} title={readonly ? '只读文件' : ''}>编辑</button>
          </div>
        )}
        {state === 'ready' && <span className="sm-save" role="status">{saveLabel}</span>}
        {!readonly && <button type="button" className="sm-btn sm-btn-primary" onClick={save} disabled={leaving || !!stale || state !== 'ready' || saveState === 'saving' || saveState === 'saved'}>保存</button>}
      </header>
      <div className="sm-editor-main">
        {tree.length > 0 && <aside className="sm-editor-files" aria-label="技能文件">
          {tree.map(node => <TreeNode key={node.path} node={node} depth={0} filesOpen={expanded} toggle={toggle} onPick={leave} />)}
        </aside>}
        <div className="sm-editor-body">
          {state === 'loading' && <div className="pk-loading-state" role="status">正在读取…</div>}
          {state === 'error' && <div className="sm-error" role="alert">{error}</div>}
          {state === 'ready' && kind === 'image' && (
            <div className="sm-image-view"><div className="sm-image-frame">{icon('image')}<span>图片预览</span></div><div className="sm-image-caption">{file} · {fmtSize(fileInfo.size)}</div></div>
          )}
          {state === 'ready' && kind !== 'image' && mode === 'read' && (
            <article className="sm-doc sm-editor-read" dangerouslySetInnerHTML={{ __html: kind === 'markdown' ? renderMarkdown(draft) : `<pre class="sm-code">${highlightCode(draft, file.split('.').pop() ?? '')}</pre>` }} />
          )}
          {state === 'ready' && kind !== 'image' && mode === 'edit' && (
            <textarea className="sm-code-edit" value={draft} readOnly={leaving} onChange={onInput} spellCheck={false} aria-label={`编辑 ${file}`} />
          )}
        </div>

      </div>
      {(stale || saveState === 'error') && state === 'ready' && (
        <div className="sm-alert sm-alert-warn" role="alert">
          <span>{stale ? '磁盘文件已更改，当前稿尚未保存' : error}</span>
          {stale && <button type="button" className="sm-btn" onClick={() => setDialog('compare')}>查看差异</button>}
          <button type="button" className="sm-btn" onClick={() => setDialog('reload')}>重新载入</button>
          {stale && <button type="button" className="sm-btn" disabled={!stale.hash || !stale.editable} onClick={keepMine}>保留我的</button>}
        </div>
      )}
      <Dialog open={!!dialog} onOpenChange={open => { if (!open) setDialog('') }}>
        <DialogOverlay />
        <DialogContent className="sm-dialog">
          <DialogTitle>{dialog === 'compare' ? '查看差异' : '放弃本地修改并重新载入？'}</DialogTitle>
          <DialogDescription>{file}</DialogDescription>
          {dialog === 'compare' && <div className="sm-compare">
            <section>本地稿<pre>{draft}</pre></section>
            <section>磁盘内容<pre>{stale?.text ?? '文件已不可读'}</pre></section>
          </div>}
          <div className="sm-dialog-foot">
            <button type="button" className="sm-btn" onClick={() => setDialog('')}>取消</button>
            {dialog === 'reload' && <button type="button" className="sm-btn sm-btn-primary" onClick={() => { setDialog(''); void load() }}>放弃并重新载入</button>}
          </div>
        </DialogContent>
      </Dialog>
      <footer className="sm-editor-foot"><span>{LANG_LABEL[kind] || file.split('.').pop()?.toUpperCase()}</span><span>{draft.split('\n').length} 行</span><span>UTF-8</span></footer>
    </div>
  )
}
