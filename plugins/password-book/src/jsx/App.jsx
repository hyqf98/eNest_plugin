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
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import '@enest/plugin-kit/tool-settings.css'
import * as store from '../js/store.js'
import { EntryList, TagMenu } from './EntryList.jsx'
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
  const quickInput = api()?.quickInput
  const [useHostSearch, setUseHostSearch] = useState(Boolean(quickInput?.onChange && quickInput?.onAction))
  const latestKeyword = useRef('')
  const quickActions = useRef(null)
  const openNewWhenDocked = useRef(false)
  const copyPending = useRef(false)
  const activation = useRef(null)
  const unlockPending = useRef(false)
  const [deletePending, setDeletePending] = useState(false)
  const deleting = useRef(false)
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

  const showLoadError = useCallback(error => {
    setLoadError(pluginErrorMessage(error, '密码本读取失败，请重试。'))
    setLoading(false)
  }, [])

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
      .catch(showLoadError)
    return () => { off() }
  }, [refresh, showLoadError])

  const updateKeyword = useCallback((value, fromHost = false) => {
    latestKeyword.current = value
    setKeyword(value)
    setQuickIndex(0)
    if (!fromHost) kit?.setQuery?.(value)
  }, [])

  useEffect(() => {
    const offMode = kit?.onMode?.(next => {
      setMode(next)
      setSelectedId('')
      if (next === 'shell' && openNewWhenDocked.current) {
        openNewWhenDocked.current = false
        setEntryDialog({ open: true, entry: null })
      }
    })
    const offChange = quickInput?.onChange?.(value => updateKeyword(value, true))
    const offAction = quickInput?.onAction?.(action => quickActions.current?.(action))
    const offEnter = api()?.onEnter?.(event => {
      if ((event?.mode || kit?.mode) !== 'quick') return
      const query = typeof event.payload === 'string' ? event.payload : event.payload?.text
      if (query) updateKeyword(query)
    })
    return () => { offMode?.(); offChange?.(); offAction?.(); offEnter?.() }
  }, [quickInput, updateKeyword])

  useEffect(() => {
    if (!quick || !quickInput?.configure) return
    let active = true
    void quickInput.configure({ placeholder: '搜索标题、站点、用户名或标签', value: latestKeyword.current }).then(result => {
      if (active) setUseHostSearch(result !== false && Boolean(quickInput.onChange && quickInput.onAction))
    }).catch(() => { if (active) setUseHostSearch(false) })
    return () => { active = false }
  }, [quick, quickInput])

  const toast = useCallback((message, kind) => {
    kit?.toast?.(message, kind || 'success')
    setStatus(kind === 'error' ? pluginErrorMessage(message, '密码本操作失败，请重试。') : message)
  }, [])

  const counts = useMemo(() => {
    const map = Object.create(null)
    for (const entry of entries) for (const name of entry.tags) map[name] = (map[name] || 0) + 1
    return map
  }, [entries])

  // 条目里的新标签保存后才出现在目录，取消编辑不会新建全局标签。
  const availableTags = useMemo(() => {
    const existing = new Set(tags.map(tag => tag.name))
    return [...tags, ...Object.keys(counts).filter(name => !existing.has(name)).map(name => ({ id: 'entry-tag:' + name, name }))]
  }, [counts, tags])

  const filtered = useMemo(() => {
    const query = keyword.trim().toLowerCase()
    let list = entries
    if (activeTag) list = list.filter(entry => entry.tags.includes(activeTag))
    if (query) {
      list = list.filter(entry => [entry.title, entry.site, entry.username, ...entry.tags]
        .some(field => String(field || '').toLowerCase().includes(query)))
    }
    return [...list].sort((a, b) => prefs.value.sort === 'title'
      ? a.title.localeCompare(b.title, 'zh-CN') || b.updatedAt - a.updatedAt
      : b.updatedAt - a.updatedAt)
  }, [entries, activeTag, keyword, prefs.value.sort])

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

  activation.current = { quick, locked, keyword, id: filtered[quickIndex]?.id }
  const copyPassword = useCallback(async entry => {
    const selection = activation.current
    if (copyPending.current || !selection.quick || selection.locked || selection.keyword !== latestKeyword.current || selection.id !== entry.id) return
    copyPending.current = true
    try {
      const result = await store.revealPassword(entry.id)
      const current = activation.current
      if (!current.quick || current.locked || current.id !== entry.id || current.keyword !== selection.keyword || latestKeyword.current !== current.keyword) return
      if (!await api()?.clipboard?.writeText?.(result.password, { excludeFromHistory: true })) throw new Error('复制失败，请重试。')
      toast('密码已复制', 'success')
      if (activation.current.quick && activation.current.id === entry.id) void api()?.ui?.dismissQuick?.().catch(() => {})
    } catch (error) { toast(error.message || '复制失败', 'error') }
    finally { copyPending.current = false }
  }, [toast])

  const selectedQuick = filtered[quickIndex]
  quickActions.current = action => {
    if (!quick || locked || keyword !== latestKeyword.current || !filtered.length) return
    if (action === 'next') setQuickIndex(index => Math.min(index + 1, filtered.length - 1))
    else if (action === 'previous') setQuickIndex(index => Math.max(index - 1, 0))
    else if (action === 'submit' && selectedQuick) void copyPassword(selectedQuick)
  }

  function onSearchKeyDown(event) {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
    const actions = { ArrowDown: 'next', ArrowUp: 'previous', Enter: 'submit' }
    if (quick && actions[event.key]) { event.preventDefault(); quickActions.current(actions[event.key]) }
  }

  async function createOnDesktop() {
    if (openNewWhenDocked.current) return
    openNewWhenDocked.current = true
    try {
      const open = api()?.ui?.openInShell
      if (!open || await api().ui.openInShell() === false) throw new Error('无法打开桌面，请通过宿主打开密码本。')
    } catch (error) { openNewWhenDocked.current = false; toast(error.message, 'error') }
  }

  function clearFilters() {
    updateKeyword('')
    setActiveTag(null)
    if (quick && useHostSearch) void api()?.ui?.focusSearch?.().catch(() => {})
    else searchRef.current?.focus()
  }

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
    if (!target || deleting.current) return
    deleting.current = true
    setDeletePending(true)
    try {
      await store.deleteEntry(target.id)
      setDeleteTarget(null)
      if (selectedId === target.id) setSelectedId('')
      toast(`已删除「${target.title}」`)
    } catch (error) { toast(error.message, 'error') }
    finally { deleting.current = false; setDeletePending(false) }
  }, [deleteTarget, selectedId, toast])

  const unlock = async () => {
    if (!unlockPassword || unlockPending.current) return
    unlockPending.current = true
    setUnlocking(true)
    try {
      await store.unlock(unlockPassword)
      setUnlockPassword('')
      toast('已解锁')
    } catch (error) { toast(error.message, 'error') }
    finally { unlockPending.current = false; setUnlocking(false) }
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
            onChange={e => setUnlockPassword(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && !e.repeat) { e.preventDefault(); void unlock() } }}
            placeholder="同步密码" />
          <Button variant="primary" disabled={unlocking || !unlockPassword} onClick={() => void unlock()}>
            {unlocking ? <><span className="enest-runner" aria-hidden="true" />解锁中…</> : '解锁'}
          </Button>
        </div>
      </main>
    )
  }

  return (
    <main className={'pb-app' + (quick ? ' pb-quick' : '')} data-view={quick ? 'list' : prefs.value.layout}>
      {(!quick || (!useHostSearch && entries.length > 0)) && <header className="pb-head">
        {!quick && entries.length > 0 && (
          <TagMenu tags={availableTags} counts={counts} total={entries.length} active={activeTag} onPick={setActiveTag}
            onCreate={async name => {
              try { await store.createTag(name); toast('标签已创建') } catch (error) { toast(error.message, 'error') }
            }} />
        )}
        {entries.length > 0 && <div className="pb-search">
          {Icon.search(14)}
          <input ref={searchRef} type="search" value={keyword} onChange={event => updateKeyword(event.target.value)}
            onKeyDown={onSearchKeyDown} placeholder="搜索标题、站点、用户名或标签" aria-label="搜索条目" />
          {keyword && <Button size="sm" onClick={clearFilters}>清除</Button>}
        </div>}
        {!quick && <div className="pb-head-actions">
          {entries.length > 0 && <>
            <UI.Segmented ariaLabel="桌面视图" value={prefs.value.layout} options={[
              { value: 'list', label: '列表' }, { value: 'cards', label: '卡片' },
            ]} onChange={value => { if (prefs.ready) void prefs.setPreference('layout', value) }} />
            <Button variant="primary" onClick={() => setEntryDialog({ open: true, entry: null })}>新建</Button>
          </>}
          <Button onClick={() => setSettingsOpen(true)}>设置</Button>
        </div>}
      </header>}

      <div className="pb-body">
        <section className="pb-list-pane" ref={listRef} aria-label="条目列表">
          {loading ? <div className="pk-loading-state" role="status">正在读取密码本…</div>
            : loadError ? (
              <div className="pk-empty-state" role="alert">
                <p className="pk-empty-title">加载失败</p><p className="pk-empty-hint">{loadError}</p>
                <Button onClick={() => {
                  setLoading(true)
                  setLoadError('')
                  void store.load().then(() => { refresh(); setLoading(false) }).catch(showLoadError)
                }}>重试</Button>
              </div>
            ) : entries.length === 0 ? (
              <div className="pk-empty-state">
                <span className="pk-empty-icon pb-empty-glyph" aria-hidden="true">{Icon.lock(22)}</span>
                <p className="pk-empty-title">还没有密码</p>
                <Button variant="primary" onClick={() => quick ? void createOnDesktop() : setEntryDialog({ open: true, entry: null })}>{quick ? '桌面新建' : '新建'}</Button>
              </div>
            ) : filtered.length === 0 ? (
              <div className="pk-empty-state">
                <span className="pk-empty-icon pb-empty-glyph" aria-hidden="true">{Icon.search(22)}</span>
                <p className="pk-empty-title">没有匹配</p>
                <p className="pk-empty-hint">换个关键词或标签。</p>
                <Button size="sm" onClick={clearFilters}>清除</Button>
              </div>
            ) : quick ? (
              <EntryList entries={filtered} selectedId={filtered[quickIndex]?.id}
                onActivate={entry => setQuickIndex(filtered.findIndex(item => item.id === entry.id))} onHoverIndex={setQuickIndex} onOptionKeyDown={onSearchKeyDown} />
            ) : (
              <EntryList entries={filtered} selectedId={selectedId} onActivate={openEntry} />
            )}
        </section>

        {!quick && selected && (
          <EntryDrawer
            key={selected.id} entry={selected} onClose={() => setSelectedId('')}
            onEdit={entry => setEntryDialog({ open: true, entry })}
            onDelete={entry => setDeleteTarget(entry)}
            toast={toast}
          />
        )}
      </div>

      <footer className="pb-foot">
        {quick && selectedQuick && <><Button size="sm" onClick={() => void copyPassword(selectedQuick)}>复制密码</Button><span>回车复制 · 方向键选择</span></>}
        {!quick && entries.length > 0 && <span>{'当前 ' + filtered.length + ' 条'}</span>}
        <span className="pb-foot-status" role="status">{status}</span>
        {!quick && <span className="pb-foot-note">{syncConfigured ? <>{Icon.shield(11)} 已启用同步加密</> : '未设置同步密码，数据仅本机可解'}</span>}
      </footer>

      {!quick && (
        <>
          <EntryDialog
            open={entryDialog.open}
            onOpenChange={open => setEntryDialog({ open, entry: open ? entryDialog.entry : null })}
            entry={entryDialog.entry} tags={availableTags} defaultLength={prefs.value.length} onSave={saveEntry}
          />

          <SettingsFrame open={settingsOpen} onClose={() => setSettingsOpen(false)} title="密码本设置" closeLabel="关闭" status={prefs.status}>
            <SettingsPanel
              syncConfigured={syncConfigured}
              onSetSyncPassword={store.setSyncPassword}
              onToast={toast}
            />
            <SettingsGroup title="列表（即时生效）">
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

          <Dialog open={Boolean(deleteTarget)} onOpenChange={open => { if (!open && !deleting.current) setDeleteTarget(null) }}>
            <DialogOverlay />
            <DialogContent className="pb-dialog" aria-label="删除条目">
              <DialogTitle>删除条目</DialogTitle>
              <DialogDescription>将删除「{deleteTarget?.title}」中用户名为「{deleteTarget?.username}」的条目，删除后无法恢复。</DialogDescription>
              <div className="pb-dialog-actions">
                <span className="spacer" />
                <Button disabled={deletePending} onClick={() => setDeleteTarget(null)}>取消</Button>
                <Button variant="danger" disabled={deletePending} onClick={() => void confirmDelete()}>{deletePending ? '删除中…' : '删除'}</Button>
              </div>
            </DialogContent>
          </Dialog>
        </>
      )}
    </main>
  )
}
