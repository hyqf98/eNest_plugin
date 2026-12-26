/**
 * 密码本主界面（重做版）：
 *   桌面按条目卡片或列表浏览。选中后展开详情，编辑和同步从这里进入。
 *   Quick（小窗）：只有搜索 + 列表，↑↓ 选择、Enter 复制密码并收窗，不提供编辑。
 * 数据层复用 js/store.js（KV 密文 + 主密钥）；MCP handler 复用同一 store。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { Button, Dialog, DialogOverlay, DialogContent, DialogTitle, DialogDescription } from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import { pkIcon } from '@enest/plugin-kit/icons'
import '@enest/plugin-kit/tool-settings.css'
import * as store from '../js/store.js'
import { EntryList, TagChips } from './EntryList.jsx'
import { EntryDrawer } from './EntryDetail.jsx'
import { EntryDialog } from './EntryDialog.jsx'
import { SettingsPanel } from './SettingsPanel.jsx'
import { Icon } from './icons.jsx'

const api = () => window.enest || window.zapi
const DEFAULT_PREFERENCES = { sort: 'recent', length: 20, layout: 'cards' }

const kitApi = window.PluginKit
/** 建立一个 kit 实例：统一处理 quick 占位符、高度、模式与 toast。 */
const kit = kitApi?.create?.({
  quickPlaceholder: '搜索标题 / 站点 / 用户名 / 标签',
  height: 480,
  prefs: true,
  defaults: DEFAULT_PREFERENCES,
})

const { SettingsFrame, SettingsGroup, SettingsNumber, SettingsSelect, usePreferences } = createToolSettings(React, UI)

export function App() {
  const [mode, setMode] = useState(() => kit?.mode || api()?.getLaunchMode?.() || 'shell')
  const [entries, setEntries] = useState([])
  const [tags, setTags] = useState([])
  const [locked, setLocked] = useState(false)
  const [syncConfigured, setSyncConfigured] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [keyword, setKeyword] = useState('')
  const [debounced, setDebounced] = useState('')
  const [activeTag, setActiveTag] = useState(null)
  const [selectedId, setSelectedId] = useState('')
  const [status, setStatus] = useState('')
  const [entryDialog, setEntryDialog] = useState({ open: false, entry: null })
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [unlockPassword, setUnlockPassword] = useState('')
  const [unlocking, setUnlocking] = useState(false)
  const listRef = useRef(null)
  const searchRef = useRef(null)

  const prefs = usePreferences('password-book.view.v2', DEFAULT_PREFERENCES, (value) => ({
    sort: value.sort === 'title' ? 'title' : 'recent',
    layout: value.layout === 'list' ? 'list' : 'cards',
    length: Number.isInteger(value.length) && value.length >= 8 && value.length <= 64 ? value.length : 20,
  }))

  const quick = mode === 'quick'

  const refresh = useCallback(() => {
    const snap = store.snapshot()
    setEntries(snap.entries)
    setTags(snap.tags)
    setLocked(snap.locked)
    setSyncConfigured(snap.syncConfigured)
  }, [])

  useEffect(() => {
    refresh()
    const off = store.onChange(() => refresh())
    void store.load()
      .then(() => {
        // 旧版密码在宿主 vault，宿主同步带不走；首次加载时一次性搬进 KV。
        return store.migrateLegacy().catch(() => ({ migrated: 0, skipped: 0 }))
      })
      .then(result => {
        refresh(); setLoading(false)
        if (result?.migrated) setStatus(`已迁移 ${result.migrated} 条旧密码到加密存储`)
      })
      .catch(error => { setLoadError(error?.message || String(error)); setLoading(false) })
    return () => { off() }
  }, [refresh])

  // 模式变化：kit 通知时同步，顺便清空选中避免两套布局状态串味
  useEffect(() => {
    if (!kit?.onMode) return
    return kit.onMode(next => { setMode(next); setSelectedId('') })
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(keyword.trim().toLowerCase()), 120)
    return () => clearTimeout(timer)
  }, [keyword])

  const toast = useCallback((message, kind) => {
    kit?.toast?.(message, kind || 'success')
    setStatus(message)
  }, [])

  const counts = useMemo(() => {
    const map = {}
    for (const entry of entries) for (const name of entry.tags) map[name] = (map[name] || 0) + 1
    return map
  }, [entries])

  const filtered = useMemo(() => {
    let list = entries
    if (activeTag) list = list.filter(entry => entry.tags.includes(activeTag))
    if (debounced) {
      list = list.filter(entry => [entry.title, entry.site, entry.username, ...entry.tags]
        .some(field => String(field || '').toLowerCase().includes(debounced)))
    }
    return [...list].sort((a, b) => prefs.value.sort === 'title'
      ? a.title.localeCompare(b.title, 'zh-CN') || b.updatedAt - a.updatedAt
      : b.updatedAt - a.updatedAt)
  }, [entries, activeTag, debounced, prefs.value.sort])

  const selected = useMemo(() => filtered.find(entry => entry.id === selectedId) || null, [filtered, selectedId])
  useEffect(() => {
    if (selectedId && !selected) setSelectedId('')
  }, [selectedId, selected])

  // Quick：选中项跟随列表变化，保证 ↑↓ 始终有落点
  const [quickIndex, setQuickIndex] = useState(0)
  useLayoutEffect(() => {
    if (!quick) return
    if (quickIndex >= filtered.length) {
      setQuickIndex(Math.max(0, filtered.length - 1))
      return
    }
    listRef.current?.querySelector('.pb-row[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [filtered, quick, quickIndex])

  const copyPassword = useCallback(async (entry) => {
    try {
      const { password } = await store.revealPassword(entry.id)
      await api()?.clipboard?.writeText?.(password, { excludeFromHistory: true })
      toast(`已复制「${entry.title}」的密码`, 'success')
      // 复制成功才收窗；失败保持小窗，用户能看到错误。
      if (quick && typeof api()?.ui?.dismissQuick === 'function') api().ui.dismissQuick().catch(() => {})
    } catch (error) {
      toast(error.message || '复制失败', 'error')
    }
  }, [quick, toast])

  // Quick 键盘：↑↓ 移动、Enter 复制、Esc 由宿主处理
  useEffect(() => {
    if (!quick) return
    const onKey = (event) => {
      if (event.isComposing || !filtered.length) return
      if (event.key === 'ArrowDown') { event.preventDefault(); setQuickIndex(index => Math.min(index + 1, filtered.length - 1)) }
      else if (event.key === 'ArrowUp') { event.preventDefault(); setQuickIndex(index => Math.max(index - 1, 0)) }
      else if (event.key === 'Enter') {
        const target = filtered[quickIndex]
        if (target) { event.preventDefault(); void copyPassword(target) }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [quick, filtered, quickIndex, copyPassword])

  const saveEntry = useCallback(async (draft) => {
    if (draft.id) {
      await store.updateEntry(draft.id, draft)
      toast(`已更新「${draft.title}」`)
    } else {
      const entry = await store.createEntry(draft)
      setSelectedId(entry.id)
      toast(`已创建「${entry.title}」，密码已加密保存`)
    }
  }, [toast])

  const confirmDelete = useCallback(async () => {
    const target = deleteTarget
    setDeleteTarget(null)
    if (!target) return
    try {
      await store.deleteEntry(target.id)
      if (selectedId === target.id) setSelectedId('')
      toast(`已删除「${target.title}」`)
    } catch (error) { toast(error.message, 'error') }
  }, [deleteTarget, selectedId, toast])

  const unlock = async () => {
    if (!unlockPassword) return
    setUnlocking(true)
    try {
      await store.unlock(unlockPassword)
      setUnlockPassword('')
      toast('已解锁')
    } catch (error) { toast(error.message, 'error') }
    finally { setUnlocking(false) }
  }

  const openEntry = (entry) => { setSelectedId(entry.id) }

  /* —— 锁屏：Quick 与 Shell 都先要求输入同步密码 —— */
  if (locked) {
    return (
      <main className="pb-app pb-locked">
        <div className="pb-lock-card">
          <span className="pb-lock-icon">{Icon.lock(22)}</span>
          <h1>密码本已锁定</h1>
          <p>这台电脑没有本机密钥，请输入你在原来电脑上设置的同步密码来解锁。</p>
          <input type="password" value={unlockPassword} autoFocus aria-label="同步密码"
            onChange={e => setUnlockPassword(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void unlock() }}
            placeholder="同步密码" />
          <Button variant="primary" disabled={unlocking || !unlockPassword} onClick={() => void unlock()}>
            {unlocking ? '解锁中…' : '解锁'}
          </Button>
        </div>
      </main>
    )
  }

  return (
    <main className={'pb-app' + (quick ? ' pb-quick' : '')} data-view={quick ? 'list' : prefs.value.layout}>
      <header className="pb-head">
        <span className="pb-brand" aria-hidden="true">{Icon.lock(16)}</span>
        <div className="pb-search">
          {Icon.search(14)}
          <input ref={searchRef} type="search" value={keyword} onChange={e => setKeyword(e.target.value)}
            placeholder="搜索标题 / 站点 / 用户名 / 标签" aria-label="搜索条目" />
          {keyword && <button type="button" className="pb-search-clear" aria-label="清空搜索" onClick={() => setKeyword('')}>{Icon.close(12)}</button>}
        </div>
        {!quick && (
          <div className="pb-head-actions">
            <button type="button" className="pk-iconbtn" aria-label="卡片视图" aria-pressed={prefs.value.layout === 'cards'} disabled={!prefs.ready}
              title={prefs.value.layout === 'cards' ? '切换到列表' : '切换到卡片'}
              onClick={() => void prefs.setPreference('layout', prefs.value.layout === 'cards' ? 'list' : 'cards')}
              dangerouslySetInnerHTML={{ __html: pkIcon(prefs.value.layout === 'cards' ? 'list' : 'grid') }} />
            <Button variant="primary" size="sm" onClick={() => setEntryDialog({ open: true, entry: null })}>{Icon.plus(13)} 新建</Button>
            <button type="button" className="pk-iconbtn pk-iconbtn--sm" aria-label="密码本设置" title="设置" onClick={() => setSettingsOpen(true)}>{Icon.settings(15)}</button>
          </div>
        )}
      </header>

      {!quick && (
        <TagChips tags={tags} counts={counts} total={entries.length} active={activeTag} onPick={setActiveTag}
          onCreate={async () => {
            const name = window.prompt('新标签名称')
            if (!name?.trim()) return
            try { await store.createTag(name.trim()); toast('标签已创建') } catch (e) { toast(e.message, 'error') }
          }} />
      )}

      <div className="pb-body">
        <section className="pb-list-pane" ref={listRef} aria-label="条目列表">
          {loading ? <div className="pk-empty-state">正在读取密码本…</div>
            : loadError ? (
              <div className="pk-empty-state">
                <p className="pk-empty-title">加载失败</p><p className="pk-empty-hint">{loadError}</p>
                <Button onClick={() => { setLoading(true); setLoadError(''); void store.load().then(() => { refresh(); setLoading(false) }).catch(e => { setLoadError(e.message); setLoading(false) }) }}>重试</Button>
              </div>
            ) : entries.length === 0 ? (
              <div className="pk-empty-state">
                <span className="pb-empty-glyph" aria-hidden="true">{Icon.lock(22)}</span>
                <p className="pk-empty-title">还没有密码</p>
                <p className="pk-empty-hint">{quick ? '在大窗里新建第一条记录。' : '密码用主密钥加密，随插件数据同步。'}</p>
                {!quick && <Button variant="primary" onClick={() => setEntryDialog({ open: true, entry: null })}>{Icon.plus(13)} 新建第一条</Button>}
              </div>
            ) : filtered.length === 0 ? (
              <div className="pk-empty-state">
                <span className="pb-empty-glyph" aria-hidden="true">{Icon.search(22)}</span>
                <p className="pk-empty-title">没有匹配</p>
                <p className="pk-empty-hint">换个关键词或标签。</p>
                <Button size="sm" onClick={() => {
                  setKeyword('')
                  setActiveTag(null)
                  searchRef.current?.focus()
                }}>清除筛选</Button>
              </div>
            ) : quick ? (
              <EntryList entries={filtered} selectedId={filtered[quickIndex]?.id}
                onActivate={copyPassword} onHoverIndex={setQuickIndex} />
            ) : (
              <EntryList entries={filtered} selectedId={selectedId} onActivate={openEntry} />
            )}
        </section>

        {!quick && selected && (
          <EntryDrawer
            entry={selected} onClose={() => setSelectedId('')}
            onEdit={entry => setEntryDialog({ open: true, entry })}
            onDelete={entry => setDeleteTarget(entry)}
            onCopy={() => {}} toast={toast}
          />
        )}
      </div>

      <footer className="pb-foot">
        <span>{quick ? 'Enter 复制密码 · ↑↓ 选择' : `共 ${entries.length} 条 · 当前 ${filtered.length} 条`}</span>
        <span className="pb-foot-status" role="status">{status}</span>
        {!quick && <span className="pb-foot-note">{syncConfigured ? <>{Icon.shield(11)} 已启用同步加密</> : '未设置同步密码，数据仅本机可解'}</span>}
      </footer>

      {!quick && (
        <>
          <EntryDialog
            open={entryDialog.open}
            onOpenChange={open => setEntryDialog({ open, entry: open ? entryDialog.entry : null })}
            entry={entryDialog.entry} tags={tags} onSave={saveEntry}
            onCreateTag={async name => { await store.createTag(name) }}
          />

          <SettingsFrame open={settingsOpen} onClose={() => setSettingsOpen(false)} title="密码本设置" status={prefs.status}>
            <SettingsPanel
              syncConfigured={syncConfigured}
              onSetSyncPassword={async password => { await store.setSyncPassword(password); toast('同步密码已设置，数据可随同步在其它电脑解锁') }}
              onToast={toast}
            />
            <SettingsGroup title="列表">
              <SettingsSelect label="桌面视图" value={prefs.value.layout} choices={[[ 'cards', '卡片' ], [ 'list', '列表' ]]}
                disabled={!prefs.ready} onChange={value => void prefs.setPreference('layout', value)} />
              <SettingsSelect label="默认排序" value={prefs.value.sort}
                choices={[['recent', '最近更新'], ['title', '标题正序']]}
                disabled={!prefs.ready} onChange={value => void prefs.setPreference('sort', value)} />
            </SettingsGroup>
            <SettingsGroup title="密码生成">
              <SettingsNumber label="生成密码长度" note="用于新建条目时的生成器。" value={prefs.value.length}
                min={8} max={64} disabled={!prefs.ready} onChange={value => void prefs.setPreference('length', value)} />
            </SettingsGroup>
          </SettingsFrame>

          <Dialog open={Boolean(deleteTarget)} onOpenChange={open => { if (!open) setDeleteTarget(null) }}>
            <DialogOverlay />
            <DialogContent className="pb-dialog" aria-label="删除条目">
              <DialogTitle>删除条目</DialogTitle>
              <DialogDescription>将删除「{deleteTarget?.title}」及其加密密码，不可撤销。</DialogDescription>
              <div className="pb-dialog-actions">
                <span className="spacer" />
                <Button onClick={() => setDeleteTarget(null)}>取消</Button>
                <Button variant="danger" onClick={() => void confirmDelete()}>{Icon.trash(13)} 删除</Button>
              </div>
            </DialogContent>
          </Dialog>
        </>
      )}
    </main>
  )
}
