/**
 * App.jsx —— 思维导图主组件：把数据层、画布与各面板接起来
 * 这里只做「接线」：持有界面状态（当前导图、选中、编辑、面板显隐），把场景算出来交给
 * 画布与大纲，把用户的操作分发给数据层。数据怎么存、怎么撤销在 store.mjs，
 * 布局与颜色在 scene.mjs，键盘规则在 shortcuts.js，导出在 exportActions.js。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import { appearance } from '../appearance.js'
import { MindMapCanvas } from './MindMapCanvas.jsx'
import { OutlinePanel } from './OutlinePanel.jsx'
import { InspectorPanel } from './InspectorPanel.jsx'
import { ExportDialog, ImportDialog, MapSwitchDialog, ConfirmDialog } from './Dialogs.jsx'
import { SearchBar } from './SearchBar.jsx'
import { NodeEditor } from './NodeEditor.jsx'
import { PanelLeftIcon, ChevronDownIcon, SearchIcon } from './icons.jsx'
import { buildScene, sceneStats } from '../js/scene.mjs'
import { DEFAULT_TOPIC_TEXT, findNode, findPath } from '../js/model.mjs'
import { createStore } from '../js/store.mjs'
import { registerMindmapMcp } from '../js/mcp.mjs'
import { resolveShortcut, isTypingTarget, shortcutHints } from '../js/shortcuts.js'
import { useMindmapActions } from './hooks/useMindmapActions.js'
import { readTheme, sceneThemeKey } from '../js/theme.js'
import { resetFontCache } from '../js/measure.mjs'
import { logInfo, logWarn, logError, errorText } from '@enest/plugin-kit/log'

const { SettingsFrame, SettingsGroup, SettingsSwitch, usePreferences } = createToolSettings(React, UI)
const { Button, PromptDialog } = UI

const PREFS_KEY = 'mindmap.prefs.v1'
const PREFS_DEFAULTS = { showTips: true, showOutline: true, showInspector: true }
/* 场景重算的防抖：连续输入时不必每敲一个字都重新布局。 */
const SCENE_DEBOUNCE = 40

const normalizePrefs = value => ({
  showTips: value.showTips !== false,
  showOutline: value.showOutline !== false,
  showInspector: value.showInspector !== false,
})

/** 在可见节点列表里找到下一个该选中的节点。 */
function moveSelection(rows, currentId, key) {
  const index = rows.findIndex(row => row.node.id === currentId)
  if (index < 0) return rows[0]?.node.id ?? null
  if (key === 'selectUp') return rows[index - 1]?.node.id ?? rows[rows.length - 1]?.node.id ?? null
  if (key === 'selectDown') return rows[index + 1]?.node.id ?? rows[0]?.node.id ?? null
  const current = rows[index]
  if (key === 'selectLeft') {
    // 往根的方向走一级；已经是根就不动。
    return index > 0 ? rows.slice(0, index).reverse().find(row => row.depth === current.depth - 1)?.node.id ?? currentId : currentId
  }
  // 往外的方向走一级：选中第一个子节点；没有子节点就选下一个同级。
  const child = rows[index + 1]
  if (child && child.depth === current.depth + 1) return child.node.id
  const sibling = rows.slice(index + 1).find(row => row.depth === current.depth)
  return sibling?.node.id ?? currentId
}

export function App() {
  const kitRef = useRef(null)
  if (!kitRef.current) kitRef.current = window.PluginKit.create({ title: '思维导图' })
  const kit = kitRef.current
  const host = kit.api

  /* ---------- 界面状态 ---------- */
  const [store] = useState(() => createStore(host?.storage, {
    onLoadError: message => kit.toast(message, 'error'),
    onSaveError: error => { kit.toast('保存失败，本次修改可能在重启后丢失', 'error'); logError('mindmap', `保存失败：${errorText(error)}`) },
    log: (level, message) => { if (level === 'error') logError('mindmap', message); else if (level === 'warn') logWarn('mindmap', message); else logInfo('mindmap', message) },
  }))
  const [ready, setReady] = useState(false)
  const [doc, setDoc] = useState(null)
  const [maps, setMaps] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [narrow, setNarrow] = useState(() => matchMedia('(max-width: 800px)').matches)
  const [detailId, setDetailId] = useState(null)
  const [outlineOpen, setOutlineOpen] = useState(false)
  useEffect(() => {
    const dismissPanel = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.target.closest('input, textarea, [role=dialog]')) return
      if (detailId) setDetailId(null)
      else setOutlineOpen(false)
    }
    document.addEventListener('keydown', dismissPanel)
    return () => document.removeEventListener('keydown', dismissPanel)
  }, [detailId])
  useEffect(() => {
    const media = matchMedia('(max-width: 800px)')
    const onResize = () => { setNarrow(media.matches); setDetailId(null) }
    media.addEventListener('change', onResize)
    return () => media.removeEventListener('change', onResize)
  }, [])
  const [editingId, setEditingId] = useState(null)
  const [dialog, setDialog] = useState(null) // null | 'export' | 'import' | 'maps'
  const [prompt, setPrompt] = useState(null) // { title, defaultValue, resolve }
  const [confirmRequest, setConfirmRequest] = useState(null) // { title, message, action }
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [search, setSearch] = useState({ open: false, query: '', index: 0, ids: [] })
  const [focus, setFocus] = useState(null) // { id, nonce }：要求画布把某个节点居中
  const clipboard = useRef(null)
  const prefs = usePreferences(PREFS_KEY, PREFS_DEFAULTS, normalizePrefs)

  /* ---------- 主题与场景 ---------- */
  const [theme, setTheme] = useState(() => readTheme())
  const themeRef = useRef(theme)
  useEffect(() => { themeRef.current = theme }, [theme])
  const [fontVersion, setFontVersion] = useState(0)
  useEffect(() => {
    // 外观变了：主题色要重读，字体可能也换了，量宽缓存作废后重新布局。
    // 只订阅、不调用 useAppearanceLayout：登记已经在 entry.js 做过一次。
    const apply = () => { resetFontCache(); setTheme(readTheme()); setFontVersion(v => v + 1) }
    const off = appearance?.onChange(apply)
    // 壳的外观是异步读回来的，kit 读到后会推一次；这里再兜一次，避免初始主题停在兜底值上。
    const timer = setTimeout(apply, 0)
    return () => { off?.(); clearTimeout(timer) }
  }, [])

  /* 场景：导图内容、主题或字体变了才重算；连续编辑时防抖。 */
  const sceneKey = doc ? `${doc.id}:${doc.updatedAt}:${sceneThemeKey(theme)}:${fontVersion}` : 'none'
  const [scene, setScene] = useState(null)
  useEffect(() => {
    if (!doc) { setScene(null); return }
    const timer = setTimeout(() => {
      try { setScene(buildScene(doc, { accent: theme.accent, dark: theme.dark })) }
      catch (error) { logError('mindmap', `布局失败：${errorText(error)}`); kit.toast('这张导图暂时画不出来', 'error') }
    }, SCENE_DEBOUNCE)
    return () => clearTimeout(timer)
    // sceneKey 已经概括了 doc、theme、fontVersion 的变化，用不着把它们再列一遍。
  }, [sceneKey])

  const stats = useMemo(() => (doc ? sceneStats(doc) : null), [doc])
  const selectedNode = useMemo(() => (doc && selectedId ? findNode(doc.root, selectedId) : null), [doc, selectedId])
  const selectedDepth = useMemo(() => {
    if (!doc || !selectedId) return -1
    const path = findPath(doc.root, selectedId)
    return path ? path.length - 1 : -1
  }, [doc, selectedId])
  /* 分支 id → 颜色：给大纲面板的色点用，预先建表免得每行都找一遍。 */
  const branchColors = useMemo(() => {
    const table = new Map()
    if (scene) for (const node of scene.nodes) if (!table.has(node.branch)) table.set(node.branch, node.color)
    return table
  }, [scene])
  const colorOfSelected = scene?.nodes.find(node => node.id === selectedId)?.color || theme.accent

  /* 画布的视口控制（放大、缩小、适配内容）。
     画布回传一个引用稳定的控制对象，它的方法每次调用时现取最新的实现。
     这里的回调也保持引用稳定，画布不会因为回调变了而反复重发。 */
  const canvasApi = useRef(null)
  const handleCanvasReady = useCallback(controls => { canvasApi.current = controls }, [])

  /* ---------- 载入 ---------- */
  useEffect(() => {
    let disposed = false
    ;(async () => {
      const ok = await store.load()
      if (disposed) return
      setReady(true)
      if (!ok) return
      setMaps(store.listMaps())
      setDoc(store.active)
    })()
    return () => { disposed = true }
  }, [store])

  /* ---------- 把数据层的变化同步到界面 ---------- */
  const sync = useCallback(nextDoc => {
    setDoc(nextDoc || store.active)
    setMaps(store.listMaps())
  }, [store])

  /* MCP 工具是绕过界面直接改数据层的：订阅数据层的变化，界面才跟得上。 */
  // 换了活动导图时把选中与编辑清掉，避免选中一个已不在当前导图里的主题。
  useEffect(() => store.subscribe(reason => {
    if (reason === 'maps') { setSelectedId(null); setEditingId(null) }
    sync()
  }), [store, sync])

  /* MCP 注册：数据就绪后立即做，不等页面可见（冷启动的页面是隐藏的）。
     数据载入失败（blocked）时不注册：那是一个只会报错的工具面。
     注册失败静默降级——宿主不支持 MCP 或握手被拒时，界面照常可用。 */
  useEffect(() => {
    if (!ready || store.blocked) return
    registerMindmapMcp({ store, getTheme: () => themeRef.current }).catch(() => {})
  }, [ready, store])

  const reportError = useCallback(action => error => {
    if (error?.message === '已取消') return
    logError('mindmap', `${action}失败：${errorText(error)}`)
    kit.toast(error?.message || `${action}失败`, 'error')
  }, [kit])

  /* ---------- 用户动作 ----------
     增删改、折叠、剪贴板、编辑、拖拽、搜索、右键菜单、导出导入、导图切换都在 useMindmapActions 里。
     这里只把数据层、当前状态和几个 set* 交给它。 */
  const {
    addChild, addSibling, remove, toggleFold,
    undo, redo, copy, cut, paste, commitEdit, onDragMove,
    runSearch, stepSearch, openContextMenu,
    doExport, importAsNewMap, createMap, switchMap, renameMap, deleteMap,
  } = useMindmapActions({
    store, kit, sync, reportError, selectedId, editingId, canvasApi, theme, maps,
    setSelectedId, setEditingId, setFocus, setSearch, setDialog, setMaps, setPrompt, setConfirmRequest,
  })

  /* ---------- 快捷键 ---------- */
  useEffect(() => {
    if (!ready || !doc) return
    const onKey = event => {
      // 焦点在输入框、对话框或菜单里时，按键归它们自己：不解析、不拦截。
      // 编辑框里的回车 / Esc / Tab 由 NodeEditor 处理，搜索框同理。
      if (isTypingTarget(event.target)) return
      // 工具上的键盘激活与焦点移动优先于添加、折叠主题的快捷键。
      if (event.target.closest?.('button') && ['Tab', 'Enter', ' '].includes(event.key)) return
      const action = resolveShortcut(event, {
        hasSelection: Boolean(selectedId) || Boolean(editingId),
        canUndo: store.canUndo(), canRedo: store.canRedo(), editing: Boolean(editingId),
      })
      if (!action) return
      event.preventDefault()
      switch (action) {
        case 'addChild': addChild(); break
        case 'addSibling': addSibling(); break
        case 'edit': setEditingId(selectedId); break
        case 'delete': remove(); break
        case 'toggleFold': toggleFold(); break
        case 'undo': undo(); break
        case 'redo': redo(); break
        case 'search': setSearch(prev => ({ ...prev, open: true })); break
        case 'zoomIn': canvasApi.current?.zoomIn(); break
        case 'zoomOut': canvasApi.current?.zoomOut(); break
        case 'fit': canvasApi.current?.fit(); break
        case 'selectAll': setSelectedId(doc.root.id); break
        case 'escape': setEditingId(null); setSearch(prev => ({ ...prev, open: false, query: '', ids: [] })); break
        case 'selectUp': case 'selectDown': case 'selectLeft': case 'selectRight': {
          const rows = visibleRowsOf(doc.root)
          const next = moveSelection(rows, selectedId, action)
          setSelectedId(next); setFocus({ id: next, nonce: Date.now() })
          break
        }
        default: break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // set* 是状态设置函数，React 保证它们引用稳定，不必列进来。
  }, [ready, doc, selectedId, editingId, store, addChild, addSibling, remove, toggleFold, undo, redo])

  const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
  // 大纲和详情需要时浮在画布上，切换节点不会自动挤压画布或重置缩放。
  const showInspector = prefs.value.showInspector && Boolean(selectedNode) && detailId === selectedId
  const showOutline = prefs.value.showOutline && outlineOpen

  if (!ready || !doc || !scene) {
    const failed = ready && !doc
    return (
      <div className="mm-app mm-app-loading">
        <div className={failed ? 'pk-empty-state' : 'pk-loading-state'} role={failed ? 'alert' : 'status'} aria-busy={!failed}>
          <span>{failed ? '读取导图失败，请重新打开插件。' : '正在读取导图…'}</span>
        </div>
      </div>
    )
  }

  return (
    <div className="mm-app">
      <header className="mm-topbar">
        <div className="mm-topbar-group mm-document-tools">
          {prefs.value.showOutline && (
            <Button size="sm" variant="ghost" className="mm-outline-trigger" aria-expanded={showOutline} aria-label="主题目录" title="主题目录" onClick={() => {
              setOutlineOpen(open => !open)
              if (narrow) setDetailId(null)
            }}><PanelLeftIcon size={17} /></Button>
          )}
          {!search.open && <>
            <button type="button" className="mm-map-switch" onClick={() => setDialog('maps')} aria-label="切换导图" title={doc.name}>
              <span className="mm-map-switch-name">{doc.name}</span>
              <span className="mm-map-switch-count">{stats.visible} 项</span>
              <ChevronDownIcon size={13} />
            </button>
            <Button size="sm" variant="ghost" className="mm-search-trigger" title="查找主题" aria-label="查找主题"
              onClick={() => setSearch(prev => ({ ...prev, open: true }))}><SearchIcon size={16} /></Button>
          </>}
          <SearchBar
            open={search.open}
            query={search.query}
            total={search.ids.length}
            index={search.index}
            onChange={query => {
              if (narrow) setOutlineOpen(false)
              runSearch(query)
            }}
            onClose={() => setSearch({ open: false, query: '', ids: [], index: 0 })}
            onStep={stepSearch}
          />
        </div>
        <div className="mm-topbar-group mm-file-tools">
          <Button size="sm" variant="ghost" onClick={() => setDialog('export')}>导出</Button>
          <Button size="sm" variant="ghost" onClick={() => setDialog('import')}>导入</Button>
          <Button size="sm" variant="ghost" onClick={() => setSettingsOpen(true)}>设置</Button>
        </div>
      </header>
      <div className="mm-body">
        {showOutline && <OutlinePanel root={doc.root} selectedId={selectedId} colorOf={id => branchColors.get(id) || theme.accent} onSelect={id => {
          setSelectedId(id)
          setFocus({ id, nonce: Date.now(), center: true })
          if (narrow) setOutlineOpen(false)
        }} onToggleFold={toggleFold} onEdit={id => {
          setSelectedId(id)
          setEditingId(id)
          setFocus({ id, nonce: Date.now(), center: true })
          if (narrow) setOutlineOpen(false)
        }} />}
        <MindMapCanvas
          scene={scene}
          onLayoutChange={value => sync(store.setLayout(doc.id, value))}
          theme={theme}
          selectedId={selectedId}
          editingId={editingId}
          highlightIds={search.ids.length ? new Set(search.ids) : null}
          focusId={focus}
          onSelect={setSelectedId}
          onToggleFold={toggleFold}
          onEdit={setEditingId}
          onAddChild={id => addChild(id)}
          onMove={onDragMove}
          onContextMenu={openContextMenu}
          onReady={handleCanvasReady}
        >
          {editingId && selectedNode && (
            <NodeEditor
              node={scene.nodes.find(node => node.id === editingId) || {}}
              value={selectedNode.text}
              // 新建的主题带着占位文字：全选，一打字就替换掉。编辑已有内容时光标在末尾。
              selectAll={selectedNode.text === DEFAULT_TOPIC_TEXT}
              onCancel={() => setEditingId(null)}
              onSubmit={text => { commitEdit(text) }}
            />
          )}
        </MindMapCanvas>
        {showInspector && (
          <InspectorPanel
            node={selectedNode}
            color={colorOfSelected}
            depth={selectedDepth}
            onChange={(id, patch) => sync(store.updateNode(id, patch))}
            onClose={() => setDetailId(null)}
          />
        )}
      </div>
      <footer className="mm-statusbar">
        <span>{stats.total} 个主题</span>
        <span>最深 {stats.maxDepth} 层</span>
        <span className="mm-statusbar-spacer" />
        {selectedNode && <button type="button" className="mm-locate" onClick={() => addChild(selectedId)}>子主题</button>}
        {selectedNode && <button type="button" className="mm-locate" onClick={() => setFocus({ id: selectedId, nonce: Date.now(), center: true })}>定位选中主题</button>}
        {selectedNode && prefs.value.showInspector && (
          <button type="button" className="mm-locate" aria-pressed={showInspector} onClick={() => {
            setDetailId(showInspector ? null : selectedId)
            if (narrow) setOutlineOpen(false)
          }}>主题详情</button>
        )}
        {prefs.value.showTips && <span className="mm-statusbar-hint">{shortcutHints(isMac).slice(0, 5).map(([keys, label]) => <span key={keys}><kbd>{keys}</kbd> {label}</span>)}</span>}
      </footer>

      <ExportDialog open={dialog === 'export'} onOpenChange={open => { if (!open) setDialog(null) }} onExport={doExport} />
      <ImportDialog
        open={dialog === 'import'}
        onOpenChange={open => { if (!open) setDialog(null) }}
        onImportOutline={text => importAsNewMap(text)}
        onImportFile={(content, name) => importAsNewMap(content, name)}
        onImportError={message => kit.toast(`读取文件失败：${message}`, 'error')}
        localFiles={host?.localFiles}
      />
      <MapSwitchDialog
        open={dialog === 'maps'}
        onOpenChange={open => { if (!open) setDialog(null) }}
        maps={maps}
        activeId={doc.id}
        onSelect={switchMap}
        onCreate={createMap}
        onRename={renameMap}
        onDelete={deleteMap}
      />
      <ConfirmDialog request={confirmRequest} onClose={() => setConfirmRequest(null)} />
      {prompt && (
        <PromptDialog
          title={prompt.title}
          defaultValue={prompt.defaultValue}
          onCancel={() => { prompt.resolve(null); setPrompt(null) }}
          onSubmit={value => { prompt.resolve(value); setPrompt(null) }}
        />
      )}
      <SettingsFrame open={settingsOpen} onClose={() => setSettingsOpen(false)} title="思维导图设置" status={prefs.status}>
        <SettingsGroup title="界面">
          <SettingsSwitch label="显示大纲面板" note="从工具栏打开目录，可以定位和折叠主题。" checked={prefs.value.showOutline} disabled={!prefs.ready} onChange={value => prefs.setPreference('showOutline', value)} />
          <SettingsSwitch label="显示详情面板" note="选中主题后在右侧编辑备注、链接、优先级与标签。" checked={prefs.value.showInspector} disabled={!prefs.ready} onChange={value => prefs.setPreference('showInspector', value)} />
          <SettingsSwitch label="显示快捷键提示" note="在底部状态栏显示常用快捷键。" checked={prefs.value.showTips} disabled={!prefs.ready} onChange={value => prefs.setPreference('showTips', value)} />
        </SettingsGroup>
      </SettingsFrame>
    </div>
  )
}

/** 先序列出可见节点（与大纲面板同一套顺序），用于方向键移动选择。 */
function visibleRowsOf(root) {
  const rows = []
  const stack = [{ node: root, depth: 0 }]
  while (stack.length) {
    const { node, depth } = stack.pop()
    rows.push({ node, depth })
    if (node.collapsed) continue
    for (let i = node.children.length - 1; i >= 0; i -= 1) stack.push({ node: node.children[i], depth: depth + 1 })
  }
  return rows
}
