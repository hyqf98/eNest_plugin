/**
 * markdown v2 —— 侧栏：大纲（折叠+检索定位） / 文件树（多根） / 资源（链接聚合卡片）。
 * 资源面板从当前文档动态提取全部引用，按类型分图标小卡片；图片卡悬停放大预览。
 * 导航位置、调宽和收起由 SidebarFrame 管理。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { call, resolveImageToDataUrl } from '../js/rpc.js'
import { extractResources, KIND_ICON, KIND_LABEL, titleFor } from '../js/resources.js'
import { Select } from '../ui/index.jsx'
import '../css/sidebar.css'

const tabs = [['outline', '大纲', 'list'], ['files', '文件', 'folder'], ['assets', '资源', 'link']]

function SidebarIcon({ name }) {
  return <span className="md-sidebar-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(name) }} />
}

export function Sidebar({ tab, onTab, onClose, open, outline, activeHeading, docPath, textRef, docVersion, recentFiles, openWithPicker, onOpenFile, onJump, toast, viewRef, imageDir }) {
  const [tree, setTree] = useState([])
  const [roots, setRoots] = useState([])
  const [activeRoot, setActiveRoot] = useState('')
  const directoryRevision = useRef(0)
  const directories = useRef(new Map())
  const [expanded, setExpanded] = useState(new Set())
  const [outlineQuery, setOutlineQuery] = useState('')
  const [collapsedOutline, setCollapsedOutline] = useState(new Set())
  const [hoverPreview, setHoverPreview] = useState(null)

  /* —— 资源列表：跟随文档版本（docVersion 每次内容变化 +1）—— */
  const resources = useMemo(() => {
    void docVersion
    return extractResources(textRef.current || '')
  }, [docVersion, textRef])

  const grouped = useMemo(() => {
    const map = {}
    for (const r of resources) (map[r.kind] ||= []).push(r)
    return map
  }, [resources])

  /* —— 图片缩略图 / 放大预览（经后端 dataUrl）—— */
  const thumbCache = useRef(new Map())
  const [thumbs, setThumbs] = useState({})
  const imageList = grouped.image || []
  useEffect(() => {
    const images = imageList.slice(0, 40)
    let alive = true
    for (const img of images) {
      if (thumbs[img.url] || thumbCache.current.has(img.url)) continue
      void resolveImageToDataUrl(docPath, img.url).then((dataUrl) => {
        if (!alive || !dataUrl) return
        thumbCache.current.set(img.url, dataUrl)
        setThumbs((prev) => ({ ...prev, [img.url]: dataUrl }))
      }).catch(() => {})
    }
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageList, docPath])

  const showPreview = useCallback((e, url) => {
    const dataUrl = thumbs[url] || thumbCache.current.get(url)
    if (!dataUrl) return
    const rect = e.currentTarget.getBoundingClientRect()
    setHoverPreview({ x: rect.right + 8, y: Math.max(8, rect.top - 20), dataUrl })
  }, [thumbs])
  const hidePreview = useCallback(() => setHoverPreview(null), [])
  useEffect(() => { hidePreview() }, [tab, open, docPath, hidePreview])

  /* —— 文件树 —— */
  const loadTree = useCallback(async (root, selected) => {
    const revision = ++directoryRevision.current
    const files = (window.enest || window.zapi).localFiles
    let handle = selected || directories.current.get(root)
    try {
      if (!handle) handle = (await files.confirmPaths([root]))[0]
      if (!handle?.id || handle.kind !== 'directory' || directoryRevision.current !== revision) return
      const nodes = await call('dir.list', handle.id)
      if (directoryRevision.current !== revision) return
      const previous = directories.current.get(root)
      if (previous && previous.id !== handle.id) void files.release([previous.id]).catch(() => {})
      directories.current.set(root, handle)
      setTree(nodes)
      setActiveRoot(root)
      setRoots(previous => previous.includes(root) ? previous : [root, ...previous])
    } catch {
      if (directoryRevision.current === revision) toast('目录读取失败，请重新选择', 'error')
    } finally {
      if (handle?.id && directories.current.get(root)?.id !== handle.id) void files.release([handle.id]).catch(() => {})
    }
  }, [toast])

  useEffect(() => {
    const revision = directoryRevision.current
    void call('dir.recentRoots').then(({ roots: r }) => {
      if (directoryRevision.current !== revision || !Array.isArray(r)) return
      setRoots(r)
    }).catch(() => {})
    return () => {
      directoryRevision.current++
      const ids = Array.from(directories.current.values(), file => file.id)
      directories.current.clear()
      if (ids.length) void (window.enest || window.zapi).localFiles.release(ids).catch(() => {})
    }
  }, [])

  const pickRoot = useCallback(async () => {
    const files = (window.enest || window.zapi).localFiles
    const revision = directoryRevision.current
    try {
      const [handle] = await files.pick({ kind: 'directory', multiple: false, access: 'read' })
      if (!handle) return
      if (revision !== directoryRevision.current) { await files.release([handle.id]); return }
      await loadTree(handle.displayPath, handle)
    } catch { toast('请选择可读取的目录', 'error') }
  }, [loadTree, toast])

  /* —— 资源卡片点击行为 —— */
  const jumpToAnchor = useCallback(url => {
    let target
    try { target = decodeURIComponent(url.slice(1)).toLowerCase() } catch { target = url.slice(1).toLowerCase() }
    const match = outline.find(heading => {
      const title = heading.text.toLowerCase().replace(/\s*\{#[\w-]+\}$/, '')
      return title === target || title.replace(/\s+/g, '-') === target
    })
    if (match) onJump(match.from)
    else toast('未找到该锚点标题', 'info')
  }, [outline, onJump, toast])

  const onItemClick = useCallback((r) => {
    if (r.kind === 'anchor') return jumpToAnchor(r.url)
    if (r.kind === 'web' || r.kind === 'mail' || r.kind === 'tel') {
      if (/^https?:\/\//i.test(r.url)) void window.enest?.shell?.openExternal?.(r.url)
      else if (/^mailto:/i.test(r.url) || /^tel:/i.test(r.url)) void window.enest?.shell?.openExternal?.(r.url)
      return
    }
    if (r.kind === 'doc' || r.kind === 'file') {
      // 相对路径：拼当前文档目录后尝试打开
      if (docPath && !/^https?:|^data:/i.test(r.url)) {
        const dir = docPath.slice(0, Math.max(docPath.lastIndexOf('/'), docPath.lastIndexOf('\\')) + 1)
        let clean
        try { clean = decodeURIComponent(r.url.split(/[?#]/)[0]) } catch { toast('文件链接无效', 'error'); return }
        void onOpenFile(/^(?:[\\/]|[A-Za-z]:[\\/])/.test(clean) ? clean : `${dir}${clean}`)
      }
      return
    }
    // image：滚动到文档中该图片位置
    const view = viewRef?.current
    if (!view) return
    const idx = (textRef.current || '').indexOf(r.url)
    if (idx >= 0) { view.dispatch({ selection: { anchor: idx }, scrollIntoView: true }); view.focus() }
  }, [jumpToAnchor, docPath, onOpenFile, viewRef, textRef, toast])

  /* —— 外链转本地 —— */
  const externalize = useCallback(async (r) => {
    try {
      const { url: local } = await call('assets.externalize', docPath || '', r.url, imageDir || undefined)
      const view = viewRef?.current
      const text = textRef.current || ''
      if (!view || !text.includes(r.url)) { toast('未能在文档中定位该链接', 'error'); return }
      const next = text.split(r.url).join(local)
      textRef.current = next
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
      thumbCache.current.delete(r.url)
      setThumbs((prev) => { const n = { ...prev }; delete n[r.url]; return n })
      toast('已转存本地', 'success')
    } catch (e) {
      toast(`转存失败：${e.message}`, 'error')
    }
  }, [docPath, viewRef, textRef, toast, imageDir])

  /* —— 大纲：检索过滤 + 层级折叠 —— */
  const visibleOutline = useMemo(() => {
    const nodes = outline.map((n, idx) => ({ ...n, idx }))
    const q = outlineQuery.trim().toLowerCase()
    if (q) return nodes.filter((n) => n.text.toLowerCase().includes(q))
    const hidden = new Set()
    let hideBelow = 0
    nodes.forEach((node) => {
      if (hideBelow > 0 && node.level > hideBelow) { hidden.add(node.idx); return }
      hideBelow = collapsedOutline.has(node.idx) ? node.level : 0
    })
    return nodes.map((n) => ({ ...n, hidden: hidden.has(n.idx) }))
  }, [outline, outlineQuery, collapsedOutline])

  const parentHeadings = useMemo(() => outline.flatMap((heading, index) =>
    outline[index + 1]?.level > heading.level ? [index] : []
  ), [outline])
  const allFolded = parentHeadings.every(index => collapsedOutline.has(index))

  const KIND_ORDER = ['image', 'web', 'doc', 'file', 'anchor', 'mail', 'tel']

  return (
    <aside className="md-sidebar" id="md-navigation" data-tab={tab} aria-label="文档导航">
      {/* 切换分类后按 Tab 直接进入当前面板。 */}
      <div className="md-sidebar-header">
        <button type="button" className="pk-iconbtn pk-iconbtn--sm md-sidebar-action" onClick={onClose}
          aria-label="关闭文档导航" title="收起侧栏（Esc）">
          <SidebarIcon name="close" />
        </button>
        <div className="md-sidebar-tabs" role="tablist" aria-label="文档导航" onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const index = tabs.findIndex(([key]) => key === tab)
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
            : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
          onTab(tabs[next][0])
          event.currentTarget.children[next].focus()
        }}>
          {tabs.map(([key, label, icon]) => (
            <button type="button" key={key} aria-label={label} id={`md-tab-${key}`} role="tab" aria-selected={tab === key} tabIndex={tab === key ? 0 : -1}
              aria-controls={tab === key ? 'md-tab-panel' : undefined} onClick={() => onTab(key)}
              title={key === 'assets' ? `资源 · ${resources.length}` : label}>
              <SidebarIcon name={icon} /><span className="md-tab-label">{label}</span>
            </button>
          ))}
        </div>
      </div>

      {tab === 'outline' && (
        <div id="md-tab-panel" role="tabpanel" aria-labelledby="md-tab-outline" className="md-sidebar-panel md-outline">
          {outline.length > 0 && <div className="md-outline-search">
            <SidebarIcon name="search" />
            <input type="search" placeholder="查找标题" value={outlineQuery}
              onChange={(e) => setOutlineQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Enter') {
                  const first = visibleOutline.find((n) => !n.hidden)
                  if (first) { onJump(first.from); setOutlineQuery('') }
                }
                if (e.key === 'Escape' && outlineQuery) {
                  e.preventDefault()
                  setOutlineQuery('')
                }
              }} aria-label="大纲检索" />
          </div>}
          {parentHeadings.length > 0 && !outlineQuery.trim() && (
            <div className="md-outline-toggle">
              <span>{outline.length} 个标题</span>
              <button type="button" className="pk-btn pk-btn-sm pk-btn-ghost"
                onClick={() => setCollapsedOutline(new Set(allFolded ? [] : parentHeadings))}>
                {allFolded ? '全部展开' : '全部折叠'}
              </button>
            </div>
          )}
          {!outline.length ? (
            <div className="md-outline-empty">
              <SidebarIcon name="list" />
              <span>输入 # 和空格创建标题</span>
              <button type="button" className="md-open-file" onClick={openWithPicker}><SidebarIcon name="folderOpen" />打开文件</button>
            </div>
          ) : !visibleOutline.length ? (
            <p className="md-sidebar-empty pk-empty-state is-compact"><span>没有匹配的标题</span></p>
          ) : <div role="tree">
            {visibleOutline.map(({ level, text, from, idx, hidden }) => hidden ? null : (
              <div key={idx} className={`md-outline-item md-outline-l${Math.min(level, 6)}`}
                role="treeitem" aria-level={level} aria-current={activeHeading === from ? 'location' : undefined}
                style={{ '--depth': outlineQuery.trim() ? 0 : level - 1 }}>
                {!outlineQuery.trim() && outline[idx + 1]?.level > level ? (
                  <button className="pk-iconbtn pk-iconbtn--sm md-outline-fold"
                    onClick={() => setCollapsedOutline(previous => {
                      const next = new Set(previous)
                      if (next.has(idx)) next.delete(idx); else next.add(idx)
                      return next
                    })}
                    aria-expanded={!collapsedOutline.has(idx)}
                    aria-label={collapsedOutline.has(idx) ? '展开子级' : '折叠子级'}
                    title={collapsedOutline.has(idx) ? '展开子级' : '折叠子级'}
                    dangerouslySetInnerHTML={{ __html: pkIcon('chevronRight') }} />
                ) : <span className="md-outline-fold-space" aria-hidden="true" />}
                <button className="md-outline-text" onClick={() => onJump(from)} title={text}>{text || '未命名标题'}</button>
              </div>
            ))}
          </div>}
        </div>
      )}

      {tab === 'files' && (
        <div id="md-tab-panel" role="tabpanel" aria-labelledby="md-tab-files" className="md-sidebar-panel md-files">
          <div className="md-files-head">
            {roots.length > 0 && <Select className="md-root-select" value={activeRoot || '选择目录'} ariaLabel="工作目录" onChange={root => void loadTree(root)}
              options={roots.map(root => ({ value: root, label: root.split(/[\\/]/).pop() || root }))} />}
            <button className={roots.length ? 'pk-iconbtn' : 'md-open-file'} onClick={pickRoot} title="打开目录" aria-label="打开目录">
              <SidebarIcon name="folderOpen" />{!roots.length && '打开目录'}
            </button>
            {activeRoot && <button className="pk-iconbtn" onClick={() => void loadTree(activeRoot)} aria-label="刷新" title="刷新"
              dangerouslySetInnerHTML={{ __html: pkIcon('refresh') }} />}
          </div>
          {tree.length > 0 ? (
            <div className="md-file-tree" role="tree">
              <TreeNodes nodes={tree} expanded={expanded} setExpanded={setExpanded} onOpenFile={onOpenFile} activePath={docPath} />
            </div>
          ) : activeRoot && <p className="md-sidebar-empty pk-empty-state is-compact"><span>目录为空</span></p>}
          <button type="button" className="md-open-file" onClick={openWithPicker}><SidebarIcon name="file" />打开文件</button>
          {recentFiles.length > 0 && (
            <div className="md-recent">
              <div className="md-sidebar-label">最近</div>
              {recentFiles.slice(0, 8).map((f) => (
                <button key={f.path} className="md-recent-item" onClick={() => onOpenFile(f.path)} title={f.path}>{f.name}</button>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'assets' && (
        <div id="md-tab-panel" role="tabpanel" aria-labelledby="md-tab-assets" className="md-sidebar-panel md-assets">
          {resources.length === 0 && <p className="md-sidebar-empty pk-empty-state is-compact"><span>本文档没有链接或图片</span></p>}
          {KIND_ORDER.map((kind) => {
            const items = grouped[kind]
            if (!items || !items.length) return null
            return (
              <div key={kind} className="md-asset-group">
                <div className="md-sidebar-label">{KIND_LABEL[kind]} · {items.length}</div>
                <div className="md-asset-grid">
                  {items.map((r, i) => {
                    const title = titleFor(r.url, r.label)
                    if (kind === 'image') {
                      const remote = /^https?:\/\//i.test(r.url)
                      return (
                        <div key={i} className="md-asset-row">
                          <button className="md-asset-card md-asset-image"
                            onMouseEnter={(e) => showPreview(e, r.url)} onMouseLeave={hidePreview}
                            onClick={() => onItemClick(r)} title={title}>
                            {thumbs[r.url]
                              ? <span className="md-asset-thumb"><img src={thumbs[r.url]} alt="" /></span>
                              : <span className="md-asset-thumb" aria-hidden="true" dangerouslySetInnerHTML={{ __html: KIND_ICON.image }} />}
                            <span className="md-asset-name">{title}</span>
                          </button>
                          {remote && docPath && (
                            <button className="pk-iconbtn pk-iconbtn--sm" title="下载并转存为本地图片" aria-label="下载并转存为本地图片"
                              onClick={() => void externalize(r)} dangerouslySetInnerHTML={{ __html: pkIcon('download') }} />
                          )}
                        </div>
                      )
                    }
                    return (
                      <button key={i} className={`md-asset-card md-asset-${kind}`}
                        onClick={() => onItemClick(r)} title={r.url}>
                        <span className="md-asset-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: KIND_ICON[kind] }} />
                        <span className="md-asset-name">{title}</span>
                        {kind === 'web' && <SidebarIcon name="external" />}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {hoverPreview && (
        <div className="md-img-hoverpop" style={{ left: Math.max(8, Math.min(hoverPreview.x, window.innerWidth - 308)), top: Math.max(8, Math.min(hoverPreview.y, window.innerHeight - 248)) }}>
          <img src={hoverPreview.dataUrl} alt="" />
        </div>
      )}
    </aside>
  )
}

function TreeNodes({ nodes, expanded, setExpanded, onOpenFile, activePath, depth = 0 }) {
  if (!nodes.length) return <p className="md-sidebar-empty pk-empty-state is-compact"><span>空目录</span></p>
  return (
    <>
      {nodes.map((node) => {
        const isOpen = expanded.has(node.path)
        return (
          <div key={node.path}>
            {node.type === 'dir' ? (
              <button className="md-tree-dir" style={{ '--depth': depth }} aria-expanded={isOpen} title={node.name}
                onClick={() => setExpanded((prev) => {
                  const next = new Set(prev)
                  if (next.has(node.path)) next.delete(node.path); else next.add(node.path)
                  return next
                })}>
                <SidebarIcon name={isOpen ? 'chevronDown' : 'chevronRight'} /><span>{node.name}</span>
              </button>
            ) : (
              <button className={`md-tree-file${node.path === activePath ? ' is-active' : ''}`} style={{ '--depth': depth }}
                onClick={() => onOpenFile(node.path)} title={node.path}>
                <SidebarIcon name="file" /><span>{node.name}</span>
              </button>
            )}
            {node.type === 'dir' && isOpen && node.children && (
              <TreeNodes nodes={node.children} expanded={expanded} setExpanded={setExpanded} onOpenFile={onOpenFile} activePath={activePath} depth={depth + 1} />
            )}
          </div>
        )
      })}
    </>
  )
}
