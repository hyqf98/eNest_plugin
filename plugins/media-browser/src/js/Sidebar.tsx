/** 媒体库和文件树使用相同的数据源。记住目录必须由用户单独点击长期授权入口。 */
import { useMemo, type DragEvent } from 'react'
import { CaretRight, Clock, FolderOpen, Flag, Heart, Images, X, CalendarDots, Copy, UserCircle } from '@phosphor-icons/react'
import type { MediaItem, FolderNode, RootEntry } from '../shared/contracts'
import { Button } from '../ui/index'
import { getApi } from './api'
import type { Album, Filters } from './library'
import { DRAG_TYPE, FolderTree, type TreeActions, type TreeLookup } from './FolderTree'
import type { useBrowser } from './useBrowser'

export type Removal = MediaItem | FolderNode
export function Sidebar({ state, visible, close, newAlbum, albums, library, remove, move, preview, openFolder, forget, add, deleteAlbum }: {
  state: ReturnType<typeof useBrowser>; visible: boolean; close: () => void; newAlbum: () => void; albums: Album[]
  library: (filters?: Partial<Filters>, title?: string, special?: 'timeline' | 'duplicates' | 'people', root?: string) => void
  remove: (items: Removal[]) => void; move: (ids: string[], target: FolderNode) => void
  preview: (item: MediaItem) => void; openFolder: (node: FolderNode) => void; forget: (id: string) => void
  add: (remember?: boolean, hint?: RootEntry) => void; deleteAlbum: (album: Album) => void
}) {
  const { tree, expanded, treeFiles, treeSelected, current, rootList } = state
  const selected = useMemo(() => new Set(treeSelected), [treeSelected])
  const lookup: TreeLookup = {
    isCollapsed: id => !expanded.has(id),
    childrenOf: id => {
      for (const root of tree) {
        if (root.node.entryId === id) return root.children
        if (root.expanded.has(id)) return root.expanded.get(id) ?? []
      }
      return []
    },
    filesOf: id => treeFiles.get(id) ?? [],
  }
  function dropOnFolder(target: FolderNode, event: DragEvent) {
    event.preventDefault()
    try {
      const ids = JSON.parse(event.dataTransfer.getData(DRAG_TYPE))
      if (Array.isArray(ids) && ids.length && ids.every(id => typeof id === 'string')) move(ids, target)
    } catch { /* 忽略其它应用的拖动。 */ }
  }
  const actions: TreeActions = {
    openFolder, dropOnFolder,
    toggleCollapse: node => { void state.toggleExpand(node).catch(error => state.reportError(error, '展开失败')) },
    clickTree: (node, event) => {
      state.clickTree(node, event)
      if ('kind' in node && !event.shiftKey && !event.ctrlKey && !event.metaKey) preview(node)
    },
    contextMenu: (node, event) => {
      event.preventDefault()
      if ('kind' in node) {
        const targets = selected.has(node.entryId) ? [...treeFiles.values()].flat().filter(i => selected.has(i.entryId)) : [node]
        window.PluginKit?.openMenu(event, [['open', '预览'], ['remove', '移到废纸篓', { danger: true }]], key => {
          if (key === 'open') preview(node)
          if (key === 'remove') remove(targets)
        })
        return
      }
      const root = !node.depth
      window.PluginKit?.openMenu(event, [
        ['open', '打开'],
        ...(state.gridSelected.length ? [['move', '移动所选到此目录'] as [string, string]] : []),
        ...(root && !rootList.find(r => r.rootId === node.rootId)?.grantKey && supportsGrants
          ? [['remember', '长期关联…'] as [string, string]] : []),
        ['remove', root ? '取消关联' : '移到废纸篓', { danger: true, disabled: !root && current?.entryId === node.entryId }],
      ], key => {
        if (key === 'open') openFolder(node)
        if (key === 'move') move(state.gridSelected, node)
        if (key === 'remember') add(true, rootList.find(r => r.rootId === node.rootId))
        if (key === 'remove') root ? forget(node.rootId) : remove([node])
      })
    },
  }
  const supportsGrants = typeof getApi().localFiles.directoryGrants === 'function'
  const navigate = (title: string, filters: Partial<Filters>, special?: 'timeline' | 'duplicates' | 'people') => () => library(filters, title, special)
  return <aside className="mb-side" aria-label="媒体库" hidden={!visible}>
    <div className="mb-section-head"><strong>媒体库</strong><Button variant="ghost" aria-label="收起文件夹" onClick={close}><X /></Button></div>
    <div className="mb-side-body">
      {state.gridSelected.length > 0 && <p>右键点击目标文件夹，选择「移动所选到此目录」。</p>}
      <div className="mb-links">
        <Button variant="ghost" onClick={navigate('全部媒体', {})}><Images />全部媒体</Button>
        <Button variant="ghost" onClick={navigate('最近添加', { status: 'recent', sort: 'added' })}><Clock />最近添加</Button>
        <Button variant="ghost" onClick={navigate('我的收藏', { status: 'favorite' })}><Heart />我的收藏</Button>
        <Button variant="ghost" onClick={navigate('待筛选', { status: 'pending' })}><Flag />待筛选</Button>
        <Button variant="ghost" onClick={navigate('已排除', { status: 'reject' })}><X />已排除</Button>
        <Button variant="ghost" onClick={navigate('时间轴', { sort: 'date' }, 'timeline')}><CalendarDots />时间轴</Button>
        <Button variant="ghost" onClick={navigate('人物', {}, 'people')}><UserCircle />人物</Button>
        <Button variant="ghost" onClick={navigate('重复文件', {}, 'duplicates')}><Copy />重复文件</Button>
      </div>
      <div className="mb-section-head"><strong>文件夹</strong><Button variant="ghost" title="临时关联文件夹" onClick={() => add()}>本次关联</Button></div>
      {supportsGrants && <Button size="sm" variant="ghost" onClick={() => add(true)}>长期关联文件夹</Button>}
      <FolderTree roots={tree.map(row => row.node)} currentId={current?.entryId ?? null} selected={selected} lookup={lookup} actions={actions} />
      {rootList.filter(root => root.missing).map(root => <div key={root.rootId} className="mb-wrap mb-missing-row">
        <Button size="sm" variant="ghost" title={root.displayPath} onClick={() => library({}, root.name + ' · 离线', undefined, root.rootId)}>{root.name} · 离线</Button>
        <Button size="sm" onClick={() => add(!!root.grantKey, root)}>重新关联</Button>
        <Button variant="ghost" title="取消关联" onClick={() => forget(root.rootId)}><X /></Button>
      </div>)}
      <div className="mb-section-head"><strong>相册</strong><Button variant="ghost" title="新建相册" onClick={newAlbum}>建普通相册</Button></div>
      <div className="mb-links">{albums.map(album => <Button key={album.id} variant="ghost" onClick={navigate(album.name, album.rules ?? { album: album.id })}
        onContextMenu={event => { event.preventDefault(); window.PluginKit?.openMenu(event, [['delete', '移除相册，保留文件', { danger: true }]], () => deleteAlbum(album)) }}>
        {album.rules ? <CaretRight /> : <FolderOpen />}{album.name}{album.rules && <small>智能</small>}
      </Button>)}</div>
    </div>
  </aside>
}
