/**
 * 密码本主界面：顶栏（居中搜索）+ 左栏分类与工具 + 右侧条目卡片与详情。
 * 数据层复用 js/store.js（storage 元数据 + vault 密码引用）；MCP handler 复用同一 store。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, Dialog, DialogContent, DialogTitle, DialogDescription } from '../ui/index.jsx'
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import * as store from '../js/store.js'
import { backend } from '../js/backend.js'
import { EntryList } from './EntryList.jsx'
import { EntryDetail } from './EntryDetail.jsx'
import { EntryDialog, CategoryDialog } from './EntryDialog.jsx'
import { Icon } from './icons.jsx'

const api = () => window.enest || window.zapi
const ALL = '__all__'
const DEFAULT_PREFERENCES = { sort: 'recent', length: 20 }
const { SettingsFrame, SettingsGroup, SettingsNumber, SettingsSelect, usePreferences } = createToolSettings(React, UI)

export function App() {
  const kitRef = useRef(null)
  const searchRef = useRef(null)
  const detailRef = useRef(null)
  const entryTrigger = useRef(null)
  const restoreListFocus = useRef(false)
  const [entries, setEntries] = useState([])
  const [categories, setCategories] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [keyword, setKeyword] = useState('')
  const [debounced, setDebounced] = useState('')
  const [activeCategory, setActiveCategory] = useState(ALL)
  const [selectedId, setSelectedId] = useState('')
  const [status, setStatus] = useState('就绪')
  const [entryDialog, setEntryDialog] = useState({ open: false, entry: null })
  const [categoryDialog, setCategoryDialog] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [mcpDialog, setMcpDialog] = useState(false)
  const [genDialog, setGenDialog] = useState(false)
  const [genResult, setGenResult] = useState('')
  const [genError, setGenError] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const bookPrefs = usePreferences('password-book.view.v1', DEFAULT_PREFERENCES, (value) => ({
    sort: value.sort === 'title' ? 'title' : 'recent',
    length: Number.isInteger(value.length) && value.length >= 8 && value.length <= 64 ? value.length : 20,
  }))

  const refresh = useCallback(() => {
    const snap = store.snapshot()
    setEntries(snap.entries)
    setCategories(snap.categories)
  }, [])

  useEffect(() => {
    refresh()
    const off = store.onChange(() => refresh())
    void store.load()
      .then(() => { refresh(); setLoading(false) })
      .catch((error) => { setLoadError(error?.message || String(error)); setLoading(false) })
    return () => { off() }
  }, [refresh])

  // 搜索防抖 120ms
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(keyword.trim().toLowerCase()), 120)
    return () => clearTimeout(timer)
  }, [keyword])

  const toast = useCallback((message, kind) => {
    kitRef.current?.toast?.(message, kind || 'success')
    setStatus(message)
  }, [])

  const copy = useCallback(async (text, options) => {
    try {
      await api()?.clipboard?.writeText?.(text, options || {})
      toast('已复制到剪贴板', 'success')
    } catch (error) {
      toast(error?.message || '复制失败', 'error')
    }
  }, [toast])

  const counts = useMemo(() => {
    const map = {}
    for (const entry of entries) map[entry.category] = (map[entry.category] || 0) + 1
    return map
  }, [entries])

  const filtered = useMemo(() => {
    let list = entries
    if (activeCategory !== ALL) list = list.filter((entry) => entry.category === activeCategory)
    if (debounced) {
      list = list.filter((entry) =>
        [entry.title, entry.site, entry.username].some((field) => String(field || '').toLowerCase().includes(debounced)))
    }
    return [...list].sort((first, second) => bookPrefs.value.sort === 'title'
      ? first.title.localeCompare(second.title, 'zh-CN') || second.updatedAt - first.updatedAt
      : second.updatedAt - first.updatedAt)
  }, [entries, activeCategory, debounced, bookPrefs.value.sort])

  const selected = useMemo(() => entries.find((entry) => entry.id === selectedId) || null, [entries, selectedId])

  useLayoutEffect(() => {
    const back = detailRef.current?.querySelector('.detail-back')
    if (selectedId && entryTrigger.current && back?.getClientRects().length) {
      back.focus({ preventScroll: true })
    } else if (!selectedId && restoreListFocus.current) {
      restoreListFocus.current = false
      const target = entryTrigger.current?.isConnected ? entryTrigger.current : searchRef.current
      target?.focus()
      entryTrigger.current = null
    }
  }, [selectedId])

  const returnToList = () => {
    restoreListFocus.current = true
    setSelectedId('')
  }

  const categoryText = useCallback((id) => {
    return categories.find((item) => item.id === id)?.name || '默认'
  }, [categories])

  const saveEntry = useCallback(async (draft) => {
    if (draft.id) {
      await store.updateEntry(draft.id, draft)
      toast(`已更新「${draft.title}」`, 'success')
    } else {
      const entry = await store.createEntry(draft)
      setSelectedId(entry.id)
      toast(`已创建「${entry.title}」，密码已加密保存`, 'success')
    }
  }, [toast])

  const createCategory = useCallback(async (name) => {
    const item = await store.createCategory(name)
    return item
  }, [])

  const confirmDelete = useCallback(async () => {
    const target = deleteTarget
    setDeleteTarget(null)
    if (!target) return
    try {
      await store.deleteEntry(target.id)
      if (selectedId === target.id) {
        restoreListFocus.current = true
        setSelectedId('')
      }
      toast(`已删除「${target.title}」`, 'success')
    } catch (error) {
      toast(error.message, 'error')
    }
  }, [deleteTarget, selectedId, toast])

  const openGenerator = async () => {
    setGenResult('')
    setGenError('')
    setGenDialog(true)
    try { setGenResult((await backend.generatePassword({ length: bookPrefs.value.length })).password) }
    catch { setGenError('密码生成失败，请重试。') }
  }

  const sidebarItems = [
    { id: ALL, name: '全部', count: entries.length },
    ...categories.map((item) => ({ id: item.id, name: item.name, count: counts[item.id] || 0 }))
  ]

  return (
    <main className="app">
      <header>
        <span className="brand-icon">{Icon.lock(18)}</span>
        <div className="search-wrap search-center">
          {Icon.search(14)}
          <input
            ref={searchRef} type="search" value={keyword} onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索标题 / 站点 / 用户名" aria-label="搜索条目"
          />
          {keyword && <button type="button" className="pk-btn pk-btn-ghost pk-btn-sm clear" aria-label="清空搜索" onClick={() => setKeyword('')}>×</button>}
        </div>
        <UI.SettingsGear className="pk-set-inline" onClick={() => setSettingsOpen(true)} />
      </header>

      <div className={selected ? 'layout showing-detail' : 'layout'}>
        <aside className="sidebar" aria-label="分类">
          <nav>
            {sidebarItems.map((item) => (
              <button
                type="button" key={item.id}
                className={'side-item' + (activeCategory === item.id ? ' active' : '')}
                aria-pressed={activeCategory === item.id}
                onClick={() => { setActiveCategory(item.id); setSelectedId(''); entryTrigger.current = null }}
              >
                <span>{item.id === ALL ? Icon.shield(13) : Icon.folder(13)} {item.name}</span>
                <span className="badge count">{item.count}</span>
              </button>
            ))}
          </nav>
          <div className="side-tools pk-float-tools" role="group" aria-label="密码本操作">
            <Button variant="primary" size="sm" className="side-new" onClick={() => setEntryDialog({ open: true, entry: null })}>{Icon.plus(13)} 新建条目</Button>
            <UI.MoreMenu ariaLabel="密码本工具" buttonClassName="pk-btn-sm" items={[
              { key: 'categories', label: '分类管理', onSelect: () => setCategoryDialog(true) },
              { key: 'generate', label: '生成密码', onSelect: () => void openGenerator() },
              { key: 'mcp', label: 'MCP 工具说明', onSelect: () => setMcpDialog(true) },
            ]} />
          </div>
        </aside>

        <section className="entries" aria-label="条目列表">
          {loading ? (
            <div className="pk-empty-state" role="status">正在读取密码本…</div>
          ) : loadError ? (
            <div className="pk-empty-state state-error" role="alert">
              <p>加载失败：{loadError}</p>
              <Button onClick={() => { setLoading(true); setLoadError(''); void store.load().then(() => { refresh(); setLoading(false) }).catch((e) => { setLoadError(e.message); setLoading(false) }) }}>重试</Button>
            </div>
          ) : entries.length === 0 ? (
            <div className="pk-empty-state">
              <p className="pk-empty-title">暂无密码条目</p>
              <p className="pk-empty-hint">密码加密存储在本机保险库。</p>
              <Button variant="primary" onClick={() => setEntryDialog({ open: true, entry: null })}>{Icon.plus(13)} 新建第一个条目</Button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="pk-empty-state">
              <p className="pk-empty-title">没有匹配的条目</p>
              <p className="pk-empty-hint">试试其他关键词，或切换分类。</p>
            </div>
          ) : (
            <EntryList
              entries={filtered} activeId={selectedId}
              onSelect={(entry, trigger) => { entryTrigger.current = trigger; setSelectedId(entry.id) }}
              onEdit={(entry) => setEntryDialog({ open: true, entry })}
              onDelete={(entry) => setDeleteTarget(entry)}
            />
          )}
        </section>

        <div ref={detailRef} className="detail-pane">
          {selected && <Button variant="ghost" className="detail-back" onClick={returnToList}>返回条目列表</Button>}
          <EntryDetail
            key={selectedId}
            entry={selected} categoryText={selected ? categoryText(selected.category) : ''}
            onEdit={(entry) => setEntryDialog({ open: true, entry })}
            onDelete={(entry) => setDeleteTarget(entry)}
            onCopy={copy} toast={toast}
          />
        </div>
      </div>

      <footer>
        <span>共 {entries.length} 条 · 当前 {filtered.length} 条</span>
        <span className="status-text" role="status">{status}</span>
        <span className="muted">{Icon.lock(12)} 密码加密存储于本机保险库</span>
      </footer>

      <SettingsFrame open={settingsOpen} onClose={() => setSettingsOpen(false)} title="密码本设置" status={bookPrefs.status}>
        <SettingsGroup title="条目列表">
          <SettingsSelect label="默认排序" value={bookPrefs.value.sort} choices={[[ 'recent', '最近更新' ], [ 'title', '标题正序' ]]}
            disabled={!bookPrefs.ready} onChange={(value) => void bookPrefs.setPreference('sort', value)} />
        </SettingsGroup>
        <SettingsGroup title="密码生成">
          <SettingsNumber label="生成密码长度" note="用于本插件的独立密码生成器，不修改已有条目。" value={bookPrefs.value.length}
            min={8} max={64} disabled={!bookPrefs.ready} onChange={(value) => void bookPrefs.setPreference('length', value)} />
        </SettingsGroup>
      </SettingsFrame>

      <EntryDialog
        open={entryDialog.open} onOpenChange={(open) => setEntryDialog({ open, entry: open ? entryDialog.entry : null })}
        entry={entryDialog.entry} categories={categories}
        onSave={saveEntry} onCreateCategory={createCategory}
      />

      <CategoryDialog
        open={categoryDialog} onOpenChange={setCategoryDialog}
        categories={categories} counts={counts}
        onRename={(id, name) => store.renameCategory(id, name)}
        onDelete={(id) => store.deleteCategory(id)}
        onCreate={createCategory}
      />

      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open) setDeleteTarget(null) }}>
        <DialogContent className="pb-dialog" aria-label="删除条目">
          <DialogTitle>删除条目</DialogTitle>
          <DialogDescription>
            将删除「{deleteTarget?.title}」的条目信息，并同步移除保险库中对应的加密密码。此操作不可撤销。
          </DialogDescription>
          <div className="dialog-actions">
            <span className="spacer" />
            <Button onClick={() => setDeleteTarget(null)}>取消</Button>
            <Button variant="danger" onClick={() => void confirmDelete()}>{Icon.trash(13)} 删除</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={genDialog} onOpenChange={setGenDialog}>
        <DialogContent className="pb-dialog pb-generator" aria-label="生成密码">
          <DialogTitle>生成密码</DialogTitle>
          <DialogDescription>使用系统级安全随机源生成的 {bookPrefs.value.length} 位密码（默认排除易混淆字符）。</DialogDescription>
          <div className="gen-result mono" aria-live="polite">{genResult || genError || '生成中…'}</div>
          <div className="dialog-actions">
            <span className="spacer" />
            <Button variant="ghost" onClick={() => void openGenerator()}>{Icon.refresh(13)} 重新生成</Button>
            <Button variant="primary" disabled={!genResult} onClick={() => { if (genResult) void copy(genResult, { excludeFromHistory: true }) }}>{Icon.copy(13)} 复制</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={mcpDialog} onOpenChange={setMcpDialog}>
        <DialogContent className="pb-dialog pb-mcp" aria-label="MCP 工具说明">
          <DialogTitle>MCP 工具说明</DialogTitle>
          <DialogDescription>
            在宿主设置「开发者 → MCP 服务」启用后，持有令牌的本机 AI 客户端可调用本插件的 5 个工具：
          </DialogDescription>
          <dl className="mcp-list">
            <dt className="mono">list</dt><dd>列出条目（不含密码）</dd>
            <dt className="mono">get</dt><dd>读取单条（含密码明文，仅供受信任助手按用户明确要求使用）</dd>
            <dt className="mono">create</dt><dd>新建条目（密码写入加密保险库）</dd>
            <dt className="mono">update</dt><dd>更新条目（未传字段不动，密码可选替换）</dd>
            <dt className="mono">delete</dt><dd>删除条目（同步移除保险库密码）</dd>
          </dl>
          <p className="mcp-note">MCP 执行期间如遇尚未授权的敏感能力（如保险库写入），宿主会返回 needs-consent，不会弹出授权框；请先在插件页面完成一次正常操作授权。</p>
          <div className="dialog-actions">
            <span className="spacer" />
            <Button onClick={() => setMcpDialog(false)}>知道了</Button>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  )
}
