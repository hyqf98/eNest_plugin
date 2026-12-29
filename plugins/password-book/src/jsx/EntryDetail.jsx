/** 条目详情抽屉：字段展示 + 显示/复制密码（走 store.revealPassword）+ 编辑/删除。 */
import { useEffect, useRef, useState } from 'react'
import { Button, MoreMenu } from '../ui/index.jsx'
import * as store from '../js/store.js'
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

export function EntryDrawer({ entry, onClose, onEdit, onDelete, toast }) {
  const [secret, setSecret] = useState('')
  const [revealed, setRevealed] = useState(false)
  const [revealing, setRevealing] = useState(false)
  const active = useRef(false)
  const pending = useRef(false)

  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  if (!entry) return null

  const reveal = async () => {
    if (revealed) { setRevealed(false); setSecret(''); return }
    if (pending.current) return
    pending.current = true
    setRevealing(true)
    try {
      const { password } = await store.revealPassword(entry.id)
      if (active.current) { setSecret(password); setRevealed(true) }
    } catch (error) {
      toast(error.message, 'error')
    } finally { pending.current = false; if (active.current) setRevealing(false) }
  }

  const copySecret = async () => {
    try {
      const text = revealed ? secret : (await store.revealPassword(entry.id)).password
      if (!active.current) return
      if (!await api()?.clipboard?.writeText?.(text, { excludeFromHistory: true })) throw new Error('复制失败，请重试。')
      toast('密码已复制', 'success')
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
        <Button size="sm" onClick={onClose}>关闭</Button>
      </header>
      <div className="pb-drawer-body">
        <Field label="站点" mono>{entry.site || '—'}</Field>
        <Field label="用户名" mono actions={
          <Button size="sm" aria-label="复制用户名" onClick={async () => {
            try {
              if (!await api()?.clipboard?.writeText?.(entry.username)) throw new Error('复制失败，请重试。')
              toast('用户名已复制', 'success')
            } catch (error) { toast(error.message, 'error') }
          }}>复制</Button>
        }>{entry.username || '—'}</Field>
        <Field label="密码" mono actions={
          <>
            <Button size="sm" onClick={() => void reveal()} disabled={revealing}
              aria-label={revealed ? '隐藏密码' : '显示密码'}>{revealed ? '隐藏' : '显示'}</Button>
            <Button size="sm" onClick={() => void copySecret()} aria-label="复制密码">复制</Button>
          </>
        }>{revealed ? secret : MASK}</Field>
        <Field label="备注">{entry.notes || '—'}</Field>
        <Field label="更新时间">{relTime(entry.updatedAt)}</Field>
      </div>
      <footer className="pb-drawer-foot">
        <Button onClick={() => onEdit(entry)}>编辑</Button>
        <MoreMenu label="更多" ariaLabel="条目操作" items={[
          { key: 'delete', label: '删除', onSelect: () => onDelete(entry) },
        ]} />
      </footer>
    </aside>
  )
}
