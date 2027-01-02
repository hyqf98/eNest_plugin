/**
 * 浏览状态：根目录、左侧树的展开状态、当前文件夹及其分页内容、两个面板各自的选择。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { logWarn, errorText } from '@enest/plugin-kit/log'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import type { FolderNode, MediaItem, RootEntry, ScanStatus } from '../shared/contracts'
import { browser, roots, toast, type TreeRoot } from './api'
import { applySelection } from './selection'

const PAGE_SIZE = 200
/** 左侧树里每个文件夹最多列出的文件数；更多文件请在右侧网格里操作 */
const TREE_FILE_LIMIT = 500

/** 一个关联目录在树里的状态：后端返回的节点 + 展开时加载的更深层子文件夹 */
export interface TreeState extends TreeRoot {
  /** 已展开加载的更深层子文件夹：文件夹 entryId → 它的子节点 */
  expanded: Map<string, FolderNode[]>
}

export function useBrowser() {
  const [rootList, setRootList] = useState<RootEntry[]>([])
  const [tree, setTree] = useState<TreeState[]>([])
  /** 用户主动展开的文件夹；根目录默认展开 */
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  /** 左侧树里已展开文件夹的文件：文件夹 entryId → 文件 */
  const treeGeneration = useRef(0)
  const [treeFiles, setTreeFiles] = useState<Map<string, MediaItem[]>>(new Map())
  const [current, setCurrent] = useState<FolderNode | null>(null)
  const [items, setItems] = useState<MediaItem[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  /** 切换文件夹时用递增的序号丢弃过期的列表结果 */
  const requestSeq = useRef(0)

  const [library, setLibrary] = useState<string | null>(null)
  const [scan, setScan] = useState<ScanStatus | null>(null)
  const [gridSelected, setGridSelected] = useState<string[]>([])
  const [gridAnchor, setGridAnchor] = useState<string | null>(null)
  const [treeSelected, setTreeSelected] = useState<string[]>([])
  const [treeAnchor, setTreeAnchor] = useState<string | null>(null)

  const reportError = useCallback((cause: unknown, fallback: string) => {
    const message = pluginErrorMessage(cause, fallback)
    setError(message)
    void toast(message, 'error')
  }, [])

  /** 刷新根节点后让子树按新的目录内容重新展开。 */
  const indexed = useRef(false)
  const refreshTree = useCallback(async () => {
    indexed.current = false
    const seq = ++treeGeneration.current
    const next = await browser.tree()
    if (treeGeneration.current !== seq) return []
    setTreeFiles(new Map())
    setTreeSelected([])
    setTreeAnchor(null)
    setTree(next.map(root => ({ ...root, expanded: new Map() })))
    // 文件移动后丢弃旧的子层级，避免复用已经失效的文件编号。
    setExpanded(new Set(next.map(root => root.node.entryId)))
    return next
  }, [])

  // 读完一页就显示，后续页串行读取。筛选、配对和跨页选片始终共用同一份顺序。
  const readPages = useCallback(async (node: FolderNode | null, root = '', keepSelection = false) => {
    const seq = ++requestSeq.current
    scopeRef.current = node ? null : root
    setCurrent(node)
    setLibrary(node ? null : root)
    if (!keepSelection) {
      setGridSelected([])
      setGridAnchor(null)
      setItems([])
      setTotal(0)
    }
    setLoading(true)
    setError('')
    try {
      let offset = 0
      const loaded: MediaItem[] = []
      const seen = new Set<string>()
      let lastPaint = 0
      while (seq === requestSeq.current) {
        const page = node ? await browser.folder(node.entryId, offset, PAGE_SIZE) : await browser.library(offset, root || undefined)
        if (seq !== requestSeq.current) return
        for (const item of page.items) {
          if (seen.has(item.entryId)) continue
          loaded.push(item)
          seen.add(item.entryId)
        }
        offset += PAGE_SIZE
        if (offset >= page.total || !keepSelection && (!lastPaint || Date.now() - lastPaint > 300)) {
          setItems([...loaded])
          setTotal(page.total)
          lastPaint = Date.now()
        }
        if (offset >= page.total) break
      }
      if (keepSelection) {
        const visible = new Set(loaded.map(item => item.entryId))
        setGridSelected(old => old.filter(id => visible.has(id)))
        setGridAnchor(old => old && visible.has(old) ? old : null)
      }
    } catch (cause) {
      if (seq === requestSeq.current) reportError(cause, '读取媒体失败')
    } finally {
      if (seq === requestSeq.current) setLoading(false)
    }
  }, [reportError])

  const openFolder = useCallback((node: FolderNode) => readPages(node), [readPages])
  const reloadCurrent = useCallback(() => readPages(current, library ?? '', true), [current, library, readPages])
  const scanSeq = useRef(0)
  const scopeRef = useRef(library)
  const runScan = useCallback(async (hashing = false) => {
    const seq = ++scanSeq.current
    try {
      let progress = await browser.scan(hashing)
      while (progress.running && seq === scanSeq.current) {
        setScan(progress)
        await new Promise(resolve => window.setTimeout(resolve, 460))
        if (seq !== scanSeq.current) return
        progress = await browser.status()
      }
      if (seq !== scanSeq.current) return
      if (progress.error) throw new Error(progress.error)
      indexed.current = !progress.skipped && !progress.cancelled
      if (progress.skipped) void toast('已跳过 ' + progress.skipped + ' 个暂时无法读取的项目', 'warn')
      if (scopeRef.current !== null) await readPages(null, scopeRef.current, true)
    } catch (cause) { reportError(cause, '整理媒体库失败') }
    finally { if (seq === scanSeq.current) setScan(null) }
  }, [readPages, reportError])

  const openLibrary = useCallback((root = '', hash = false) => {
    scopeRef.current = root
    void readPages(null, root)
    if (!root && tree.length && (hash || !indexed.current) && (!scan?.running || hash && !scan.hashing)) void runScan(hash)
  }, [readPages, runScan, scan, tree.length])

  const initialize = useCallback(async (hash = false) => {
    const seq = ++requestSeq.current
    setLoading(true)
    try {
      setError('')
      await browser.origin()
      const list = await roots.restore()
      if (seq !== requestSeq.current) return
      setRootList(list)
      const next = await refreshTree()
      if (seq !== requestSeq.current) return
      if (library !== null) {
        if (library && list.some(entry => entry.rootId === library && !entry.missing)) {
          const row = next.find(item => item.node.rootId === library)
          if (row) return await openFolder(row.node)
        }
        await readPages(null, library, true)
        if (!library && next.length && scopeRef.current === '') await runScan(hash)
        return
      }
      if (current && list.some(entry => entry.rootId === current.rootId && entry.missing)) {
        await readPages(null, current.rootId)
        return
      }
      const same = next.find(item => item.node.rootId === current?.rootId)
      if (same && current) {
        const target = current.depth && !error ? current : same.node
        await readPages(target, '', true)
      } else if (next.length) await openFolder(next[0].node)
      else if (list.length) await readPages(null, list[0].rootId)
    } catch (cause) {
      if (seq === requestSeq.current) reportError(cause, '媒体库打开失败，请点「刷新」重试。')
    } finally {
      // 已进入分页读取时，由新请求在末页或失败后结束加载。
      if (seq === requestSeq.current) setLoading(false)
    }
  }, [current, error, library, readPages, runScan, openFolder, refreshTree, reportError])

  useEffect(() => {
    void initialize()
    return () => { requestSeq.current++; scanSeq.current++ }
  }, [])

  const addRoot = useCallback(async (remember = false, hint?: RootEntry) => {
    try {
      const result = await roots.add(remember, hint)
      if (!result) return
      setRootList(await roots.list())
      const next = await refreshTree()
      if (!result.added) { void toast('这个文件夹已经关联过了', 'info'); return }
      await openFolder(next.find(root => root.node.rootId === result.entry.rootId)?.node ?? next[0].node)
    } catch (cause) {
      if (!String(cause).includes('operation cancelled')) reportError(cause, '关联文件夹失败')
    }
  }, [openFolder, refreshTree, reportError])

  const removeRoot = useCallback(async (rootId: string) => {
    try {
      const root = rootList.find(item => item.rootId === rootId)
      if (!root) return
      const previous = requestSeq.current
      const list = await roots.remove(root)
      // 取消关联也终止这次扫描，旧轮询不能再把已经清除的离线记录写回网格。
      scanSeq.current++
      setScan(null)
      setRootList(list)
      const leave = scopeRef.current === '' || scopeRef.current === rootId ||
        (previous === requestSeq.current && current?.rootId === rootId)
      if (leave) {
        requestSeq.current++
        scopeRef.current = null
        setCurrent(null)
        setLibrary(null)
        setItems([])
        setTotal(0)
        setGridAnchor(null)
        setGridSelected([])
        setLoading(false)
      }
      const seq = requestSeq.current
      const next = await refreshTree()
      if (!leave || seq !== requestSeq.current) return
      if (next.length) await openFolder(next[0].node)
      else if (list.length) await readPages(null, list[0].rootId)
    } catch (cause) {
      reportError(cause, '移除关联失败')
    }
  }, [current, rootList, openFolder, readPages, refreshTree, reportError])

  /**
   * 切换左侧树里某个文件夹的折叠状态；展开时加载它的子文件夹与文件。
   * 深层子文件夹首次展开时从后端拉取并缓存到 root.expanded。
   */
  const toggleExpand = useCallback(async (node: FolderNode) => {
    const epoch = treeGeneration.current
    const key = node.entryId
    // 还没展开过：展开并加载它的文件与子文件夹；已展开：折叠
    const willExpand = !expanded.has(key)
    setExpanded(previous => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
    if (!willExpand) return
    if (!treeFiles.has(key)) {
      browser.folder(key, 0, TREE_FILE_LIMIT).then(page => {
        if (epoch !== treeGeneration.current) return
        setTreeFiles(previous => new Map(previous).set(key, page.items))
      }).catch(cause => {
        // 树侧文件加载失败只表现为文件夹里没有文件，不报错；留 warn 说明真相
        void logWarn('tree', `树侧文件列表加载失败：${node.name} — ${errorText(cause)}`)
      })
    }
    // 根目录的直接子文件夹随 tree 一起下发，已经在 root.children 里；其它文件夹首次展开时拉取它的子文件夹
    if (node.depth === 0 || tree.some(root => root.expanded.has(key))) return
    const children = await browser.subfolders(key)
    if (epoch !== treeGeneration.current) return
    setTree(previous => previous.map(root => {
      if (root.node.rootId !== node.rootId) return root
      return { ...root, expanded: new Map(root.expanded).set(key, children) }
    }))
  }, [expanded, tree, treeFiles])

  /** 左侧树的显示顺序：文件夹与其中已加载的文件，按渲染顺序排列 */
  const treeOrder = useMemo(() => {
    const order: string[] = []
    const visit = (node: FolderNode) => {
      order.push(node.entryId)
      if (!expanded.has(node.entryId)) return
      for (const item of treeFiles.get(node.entryId) ?? []) order.push(item.entryId)
      const children = tree.find(root => root.node.rootId === node.rootId)?.expanded.get(node.entryId) ?? []
      for (const child of children) visit(child)
    }
    for (const root of tree) {
      order.push(root.node.entryId)
      if (expanded.has(root.node.entryId)) {
        for (const item of treeFiles.get(root.node.entryId) ?? []) order.push(item.entryId)
        for (const child of root.children) visit(child)
      }
    }
    return order
  }, [expanded, tree, treeFiles])

  const clickGrid = useCallback((item: MediaItem, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }, order: MediaItem[] = items) => {
    const result = applySelection({
      selected: gridSelected, anchor: gridAnchor, id: item.entryId,
      shift: event.shiftKey, toggle: event.metaKey || event.ctrlKey,
      order: order.map(entry => entry.entryId),
    })
    setGridSelected(result.selected)
    setGridAnchor(result.anchor)
  }, [gridAnchor, gridSelected, items])

  const clickTree = useCallback((node: FolderNode | MediaItem, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => {
    const result = applySelection({
      selected: treeSelected, anchor: treeAnchor, id: node.entryId,
      shift: event.shiftKey, toggle: event.metaKey || event.ctrlKey,
      order: treeOrder,
    })
    setTreeSelected(result.selected)
    setTreeAnchor(result.anchor)
  }, [treeAnchor, treeOrder, treeSelected])

  return {
    rootList, tree, expanded, treeFiles, current, items, total, loading, error,
    library, openLibrary, scan, runScan, setItems, initialize,
    gridSelected, treeSelected, treeOrder,
    addRoot, removeRoot, toggleExpand, openFolder, reloadCurrent, refreshTree,
    clickGrid, clickTree, setGridSelected, setGridAnchor, setTreeSelected, setTreeAnchor, setError, reportError,
  }
}
