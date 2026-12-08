/**
 * useMindmapActions —— 思维导图的全部用户动作
 * 从 App 里分出来：App 只管持有界面状态与渲染，这里管「用户做了某件事之后发生什么」。
 * 动作都走数据层（store），再由 sync 把结果同步回界面。键盘、右键菜单、画布手势、
 * 各面板的按钮最终调的都是这里返回的同一批函数。
 *
 * @param deps
 *   store, kit, sync, reportError          数据层与同步、报错
 *   selectedId, editingId                  选中的节点、正在编辑的节点
 *   canvasApi                              画布的控制句柄（适配内容用）
 *   theme                                  当前主题（导出图片用）
 *   maps                                   导图列表（新建时取序号）
 *   set*: setSelectedId / setEditingId / setFocus / setSearch / setDialog / setMaps / setPrompt / setConfirmRequest
 */
import { useCallback, useMemo, useRef } from 'react'
import { DEFAULT_TOPIC_TEXT, findNode, findPath, flattenTree, normalizeTree } from '../../js/model.mjs'
import { buildContextMenu } from '../../js/contextMenu.js'
import { exportAs } from '../../js/exportActions.js'
import { parseFreeMind } from '../../js/freemind.mjs'
import { outlineToTree } from '../../js/outline.mjs'
import { buildScene } from '../../js/scene.mjs'
import { logInfo } from '@enest/plugin-kit/log'

/** 某个父节点下最后一个子节点的 id：新建之后用它来选中并进入编辑。 */
const lastChildId = (root, parentId) => findNode(root, parentId)?.children.at(-1)?.id ?? null

export function useMindmapActions(deps) {
  const {
    store, kit, sync, reportError, selectedId, editingId, canvasApi, theme, maps,
    setSelectedId, setEditingId, setFocus, setSearch, setDialog, setMaps, setPrompt, setConfirmRequest,
  } = deps
  const clipboard = useRef(null)

  /* ---------- 节点（键盘、右键菜单、画布手势共用） ---------- */
  const actions = useMemo(() => {
    const findParentId = id => findPath(store.active.root, id)?.at(-2)?.id ?? null

    /** 加一个子主题并进入编辑。落点是折叠的节点时先展开，否则新建的子主题看不见。 */
    const addChild = (parentId = selectedId ?? store.active.root.id) => {
      const target = findNode(store.active.root, parentId)
      if (!target) return
      if (target.collapsed) store.updateNode(parentId, { collapsed: false })
      const node = store.addNode(parentId, { text: DEFAULT_TOPIC_TEXT })
      sync(node)
      // 新节点是落点的最后一个子节点。
      const id = lastChildId(node.root, target.id)
      setSelectedId(id)
      setEditingId(id)
      setFocus({ id, nonce: Date.now() })
    }

    /** 加一个同级主题，插在选中节点的后面；选中的是中心主题时等同加子主题。 */
    const addSibling = () => {
      if (!selectedId || selectedId === store.active.root.id) { addChild(store.active.root.id); return }
      const parentId = findParentId(selectedId)
      if (parentId == null) return
      const parent = findNode(store.active.root, parentId)
      if (parent?.collapsed) store.updateNode(parentId, { collapsed: false })
      const index = parent.children.findIndex(child => child.id === selectedId) + 1
      const node = store.addNode(parentId, { text: DEFAULT_TOPIC_TEXT }, { index })
      const id = lastChildId(node.root, parentId)
      sync(node)
      setSelectedId(id)
      setEditingId(id)
      setFocus({ id, nonce: Date.now() })
    }

    /** 删除选中的节点。中心主题不能删。删掉后选中原来的父节点，或同级里挨着的那个。 */
    const remove = () => {
      if (!selectedId) return
      const parentId = findParentId(selectedId)
      const parent = parentId ? findNode(store.active.root, parentId) : null
      const index = parent ? parent.children.findIndex(child => child.id === selectedId) : 0
      try {
        const next = store.deleteNode(selectedId)
        sync(next)
        const siblings = parentId ? findNode(next.root, parentId)?.children ?? [] : []
        setSelectedId(siblings[Math.min(index, siblings.length - 1)]?.id ?? parentId ?? next.root.id)
        setEditingId(null)
      } catch (error) { kit.toast(error.message, 'warn') }
    }

    /** 折叠或展开一个节点；没有子节点的节点不动。 */
    const toggleFold = (id = selectedId) => {
      if (!id) return
      const node = findNode(store.active.root, id)
      if (!node?.children.length) return
      sync(store.updateNode(id, { collapsed: !node.collapsed }))
    }

    return { addChild, addSibling, remove, toggleFold }
  }, [store, selectedId, sync, kit, setSelectedId, setEditingId, setFocus])

  const undo = useCallback(async () => {
    if (!await store.undo()) return
    sync(store.active)
    setSelectedId(null)
    setEditingId(null)
  }, [store, sync, setSelectedId, setEditingId])

  const redo = useCallback(async () => {
    if (!await store.redo()) return
    sync(store.active)
    setSelectedId(null)
    setEditingId(null)
  }, [store, sync, setSelectedId, setEditingId])

  /* ---------- 剪贴板（只在本次打开期间有效，不写系统剪贴板） ---------- */
  const copy = useCallback(() => {
    if (!selectedId) return
    const node = findNode(store.active.root, selectedId)
    clipboard.current = node || null
    if (node) kit.toast('已复制，可以在别的主题上粘贴', 'success')
  }, [selectedId, store, kit])

  const cut = useCallback(() => {
    if (!selectedId || selectedId === store.active.root.id) return
    const node = findNode(store.active.root, selectedId)
    if (!node) return
    clipboard.current = node
    actions.remove()
  }, [selectedId, store, actions])

  const paste = useCallback((parentId = selectedId ?? store.active.root.id) => {
    if (!clipboard.current) { kit.toast('没有可粘贴的内容', 'warn'); return }
    try {
      // 粘贴的是子树的深拷贝，全部换新 id，避免和原来的节点重复。
      const copyTree = normalizeTree(clipboard.current, { keepId: false })
      sync(store.addNode(parentId, { text: copyTree.text, note: copyTree.note, children: copyTree.children }))
    } catch (error) { reportError('粘贴')(error) }
  }, [selectedId, store, sync, kit, reportError])

  /* ---------- 编辑 ---------- */
  /** 确认编辑：空文字不接受，恢复原文字并提示——导图的节点不能没有文字。 */
  const commitEdit = useCallback(text => {
    const id = editingId
    setEditingId(null)
    if (!id) return
    const node = findNode(store.active.root, id)
    if (!node) return
    const next = String(text ?? '').trim()
    if (!next) { kit.toast('主题不能没有文字，已保留原来的内容', 'warn'); return }
    if (next === node.text) return
    try { sync(store.updateNode(id, { text: next })) }
    catch (error) { reportError('修改文字')(error) }
  }, [store, sync, kit, reportError, editingId, setEditingId])

  /* ---------- 拖拽 ---------- */
  /** 把一个节点拖到另一个节点上：成为它的最后一个子节点。 */
  const onDragMove = useCallback((nodeId, overId) => {
    if (!nodeId || !overId || nodeId === overId) return
    try {
      sync(store.moveNode(nodeId, overId))
      kit.toast('已移动', 'success')
    } catch (error) { kit.toast(error.message, 'warn') }
  }, [store, sync, kit])

  /* ---------- 搜索 ---------- */
  /** 让一个节点可见：展开它所在路径上所有折叠的祖先，并要求画布把它居中。 */
  const revealNode = useCallback(id => {
    const path = findPath(store.active.root, id)
    if (!path) return
    const folded = path.slice(0, -1).filter(node => node.collapsed).map(node => node.id)
    if (folded.length) {
      let next = store.active
      for (const nodeId of folded) next = store.updateNode(nodeId, { collapsed: false })
      sync(next)
    }
    setSelectedId(id)
    setFocus({ id, nonce: Date.now() })
  }, [store, sync, setSelectedId, setFocus])

  /** 在当前导图的全部主题（含折叠的）里按文字、备注、标签找。 */
  const runSearch = useCallback(query => {
    const text = String(query ?? '').trim().toLocaleLowerCase()
    if (!text) { setSearch({ open: true, query: '', ids: [], index: 0 }); return }
    const hit = node => node.text.toLocaleLowerCase().includes(text)
      || node.note.toLocaleLowerCase().includes(text)
      || node.tags.some(tag => tag.toLocaleLowerCase().includes(text))
    const ids = flattenTree(store.active.root).filter(hit).map(node => node.id)
    setSearch({ open: true, query, ids, index: 0 })
    if (ids.length) revealNode(ids[0])
  }, [store, setSearch, revealNode])

  /** 上一个 / 下一个命中，循环。 */
  const stepSearch = useCallback(delta => {
    setSearch(prev => {
      if (!prev.ids.length) return prev
      const index = (prev.index + delta + prev.ids.length) % prev.ids.length
      // revealNode 只读 store 并调 set*，不读 search，放在状态更新函数里不会读到过期的值。
      revealNode(prev.ids[index])
      return { ...prev, index }
    })
  }, [setSearch, revealNode])

  /* ---------- 右键菜单 ---------- */
  const runMenuAction = useCallback((key, node) => {
    switch (key) {
      case 'addChild': actions.addChild(node?.id ?? store.active.root.id); break
      case 'addSibling': actions.addSibling(); break
      case 'edit': if (node) { setSelectedId(node.id); setEditingId(node.id) } break
      case 'toggleFold': actions.toggleFold(node?.id); break
      case 'cut': cut(); break
      case 'copy': copy(); break
      case 'paste': paste(node?.id ?? store.active.root.id); break
      case 'delete': actions.remove(); break
      case 'fit': canvasApi.current?.fit(); break
      case 'selectAll': setSelectedId(store.active.root.id); break
      case 'export': setDialog('export'); break
      case 'import': setDialog('import'); break
      default: break
    }
  }, [actions, cut, copy, paste, canvasApi, setDialog, setSelectedId, setEditingId, store])

  const openContextMenu = useCallback((point, nodeId) => {
    const targetId = nodeId ?? selectedId
    const node = targetId ? findNode(store.active.root, targetId) : null
    if (nodeId) setSelectedId(nodeId)
    const items = buildContextMenu({
      hasSelection: Boolean(node), isRoot: node ? node.id === store.active.root.id : false,
      canFold: Boolean(node?.children.length), folded: Boolean(node?.collapsed), hasClipboard: Boolean(clipboard.current),
    }).map(item => item.sep ? item : { ...item, onSelect: () => runMenuAction(item.key, node) })
    window.PluginKit.openMenu({ clientX: point.x, clientY: point.y }, items, null, { ariaLabel: '主题操作' })
  }, [selectedId, store, runMenuAction, setSelectedId])

  /* ---------- 导出与导入 ---------- */
  const doExport = useCallback(async kind => {
    try {
      const result = await exportAs(kind, store.active, {
        kit, dark: theme.dark, fontFamily: theme.fontFamily,
        sceneFor: doc => buildScene(doc, { accent: theme.accent, dark: theme.dark }),
      })
      if (result.canceled) return
      if (!result.ok) kit.toast(result.error || '导出没有完成', 'warn')
      else logInfo('mindmap', `已导出 ${kind}`)
    } catch (error) { reportError('导出')(error) }
  }, [store, kit, theme, reportError])

  /** 导入一段大纲或一个 .mm 文件：总是建成一张新导图，不覆盖当前这张。 */
  const importAsNewMap = useCallback(async (source, fallbackName) => {
    try {
      // 以 < 开头的当作 FreeMind 的 .mm 文件，其余按大纲文本解析。
      const tree = typeof source === 'string' && /^\s*</.test(source) ? parseFreeMind(source) : null
      const root = tree || outlineToTree(source)
      if (!root) { kit.toast('没有识别出可导入的内容', 'warn'); return }
      const name = String(fallbackName || '').replace(/\.[a-z]+$/i, '').trim() || root.text.slice(0, 20) || '导入的导图'
      const created = await store.createMap({ name: name.slice(0, 60), root })
      sync(created)
      setSelectedId(null)
      setFocus(null)
      kit.toast(`已导入为「${created.name}」`, 'success')
      logInfo('mindmap', `导入新导图 ${created.id}`)
    } catch (error) { reportError('导入')(error) }
  }, [store, sync, kit, reportError, setSelectedId, setFocus])

  /* ---------- 导图 ---------- */
  /** 新建一张空白导图并切换过去。 */
  const createMap = useCallback(async () => {
    try {
      const created = await store.createMap({ name: `未命名导图 ${maps.length + 1}` })
      sync(created)
      setSelectedId(null)
      setEditingId(null)
    } catch (error) { reportError('新建导图')(error) }
  }, [store, sync, maps, reportError, setSelectedId, setEditingId])

  const switchMap = useCallback(async id => {
    if (id === store.active.id) return
    try {
      await store.setActive(id)
      setEditingId(null)
      setSelectedId(null)
      setSearch({ open: false, query: '', ids: [], index: 0 })
      sync(store.active)
    } catch (error) { reportError('切换导图')(error) }
  }, [store, sync, reportError, setEditingId, setSelectedId, setSearch])

  const renameMap = useCallback((id, current) => {
    setPrompt({ title: '重命名导图', defaultValue: current, resolve: async name => {
      if (!name || name === current) return
      try {
        const next = store.renameMap(id, name)
        if (id === store.active.id) sync(next)
        else setMaps(store.listMaps())
      } catch (error) { reportError('重命名')(error) }
    } })
  }, [store, sync, reportError, setPrompt, setMaps])

  const deleteMap = useCallback((id, name) => {
    setConfirmRequest({
      title: `删除「${name}」？`,
      message: '这张导图会连同全部主题一起删除，可以用 ⌘Z 撤销。',
      action: async () => {
        try {
          await store.deleteMap(id)
          setEditingId(null)
          setSelectedId(null)
          sync(store.active)
        } catch (error) { reportError('删除导图')(error) }
      },
    })
  }, [store, sync, reportError, setConfirmRequest, setEditingId, setSelectedId])

  return {
    ...actions, undo, redo, copy, cut, paste, commitEdit, onDragMove,
    runSearch, stepSearch, openContextMenu,
    doExport, importAsNewMap, createMap, switchMap, renameMap, deleteMap,
  }
}
