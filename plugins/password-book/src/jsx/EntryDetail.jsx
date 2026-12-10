/** 条目详情抽屉：字段展示 + 显示/复制密码（走 store.revealPassword）+ 编辑/删除。 */
import { useEffect, useState } from 'react'
import { Button } from '../ui/index.jsx'
import * as store from '../js/store.js'
import { Icon } from './icons.jsx'
import { relTime } from './EntryList.jsx'

const MASK = '••••••••'

const api = () => window.enest || window.zapi

function Field({ label, mono, children, actions }) {
  return (
    <div className="pb-field">
      <span className="pb-field-label">{label}</span>
      <span className={'pb-field-value' + (mono ? ' mono' : '')}>{children}</span>
      {actions ? <span className="pb-field-actions">{actions}</span> : null}
    </div>
  )
}

export function EntryDrawer({ entry, onClose, onEdit, onDelete, onCopy, toast }) {
  const [secret, setSecret] = useState('')
  const [revealed, setRevealed] = useState(false)
  const [revealing, setRevealing] = useState(false)

  useEffect(() => {
    setSecret(''); setRevealed(false); setRevealing(false)
  }, [entry?.id])

  if (!entry) return null

  const reveal = async () => {
    if (revealed) { setRevealed(false); setSecret(''); return }
    setRevealing(true)
    try {
      const { password } = await store.revealPassword(entry.id)
      setSecret(password); setRevealed(true)
    } catch (error) {
      toast(error.message, 'error')
    } finally { setRevealing(false) }
  }

  const copySecret = async () => {
    try {
      const text = revealed ? secret : (await store.revealPassword(entry.id)).password
      await api()?.clipboard?.writeText?.(text, { excludeFromHistory: true })
      toast('密码已复制（不进剪贴板历史）', 'success')
    } catch (error) { toast(error.message, 'error') }
  }

  return (
    <aside className="pb-drawer" role="dialog" aria-label={`条目详情 ${entry.title}`}>
      <header className="pb-drawer-head">
        <div className="pb-drawer-title">
          <h2>{entry.title}</h2>
          <div className="pb-drawer-tags">
            {entry.tags.map(name => <span className="pb-chip-xs" key={name}>{name}</span>)}
          </div>
        </div>
        <button type="button" className="pk-iconbtn pk-iconbtn--sm" onClick={onClose} aria-label="关闭详情" title="关闭">{Icon.close(14)}</button>
      </header>
      <div className="pb-drawer-body">
        <Field label="站点" mono>{entry.site || '—'}</Field>
        <Field label="用户名" mono actions={
          <button type="button" className="pk-iconbtn pk-iconbtn--sm" title="复制用户名" aria-label="复制用户名"
            onClick={async () => { try { await api()?.clipboard?.writeText?.(entry.username); toast('用户名已复制', 'success') } catch (e) { toast(e.message, 'error') } }}>{Icon.copy()}</button>
        }>{entry.username || '—'}</Field>
        <Field label="密码" mono actions={
          <>
            <button type="button" className="pk-iconbtn pk-iconbtn--sm" onClick={() => void reveal()} disabled={revealing}
              title={revealed ? '隐藏' : '显示'} aria-label={revealed ? '隐藏密码' : '显示密码'}>{revealed ? Icon.eyeOff() : Icon.eye()}</button>
            <button type="button" className="pk-iconbtn pk-iconbtn--sm" onClick={() => void copySecret()} title="复制密码" aria-label="复制密码">{Icon.copy()}</button>
          </>
        }>{revealed ? secret : MASK}</Field>
        <Field label="备注">{entry.notes || '—'}</Field>
        <Field label="更新时间" mono>{relTime(entry.updatedAt)}</Field>
      </div>
      <footer className="pb-drawer-foot">
        <Button onClick={() => onEdit(entry)}>{Icon.edit(13)} 编辑</Button>
        <Button variant="danger" onClick={() => onDelete(entry)}>{Icon.trash(13)} 删除</Button>
      </footer>
    </aside>
  )
}
