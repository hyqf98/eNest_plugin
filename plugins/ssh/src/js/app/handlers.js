/**
 * app/handlers.js — 右键菜单项构建器（连接卡片 / 分组 / 会话标签 / 历史 / 常用 / 侧栏更多 / 抽屉更多）、
 * 新建分组、清空历史
 *
 * 菜单项由组合根作为视图的动作依赖提供，视图不再反向导入本模块。
 * 档案级动作统一走 actions.js，导入导出走 assets-io.js；本层单向调用渲染刷新。
 */
import { api, store, sessions, state, isQuickSurface, canOpenLocal, toast, err, promptDialog, confirmDialog, activeSession, historyOwner } from './core.js'
import { renderRight, renderSessionTabs } from './render.js'
import { renderLeft } from './render-tree.js'
import { setActiveTab, mountActiveTerminal, persistWorkspace, orderPinnedTabs, openLocal } from './sessions.js'
import { connectActive, disconnectSession, closeTab } from './connections.js'
import { openCollection } from './drawers.js'
import { fillHint, runHint, bumpFont } from './commands.js'
import { openProfileForm } from './profile-form.js'
import { actions } from './actions.js'
import { exportAssets, importAssets, exportSnippets } from './assets-io.js'
import { sshResourceWidget } from '../launch-index.js'

/* ========== 会话工具项（监控 / 文件）：活动会话失效时置灰 ========== */
export function sessionToolItems(session) {
  const sessionId = session?.sessionId, local = session?.kind === 'local'
  const live = () => !!sessionId && session.status === 'connected' && sessions.get(session.tabId) === session && session.sessionId === sessionId
  return [['resources','监控'],['files',local ? '本机文件' : 'SFTP']].map(([view,label]) => ({ label, disabled: !live() || local && view === 'resources', onAct: () => {
    if (!live()) return toast('该会话已断开，请先重新连接', 'warn')
    if (session.tabId !== state.activeSessionId) setActiveTab(session.tabId)
    return window.SshWorkbenchBridge?.navigate?.(view)
  } }))
}


/* ========== 菜单项构建器 ========== */
export function profileMenuItems(profileId) {
  const p = store.findProfile(profileId)
  if (!p) return null
  const connected = session => session?.profileId === profileId && session.status === 'connected'
  const target = connected(activeSession()) ? activeSession() : [...sessions.values()].find(connected)
  return [
    { primary: true, label: '连接', onAct: () => void actions.connectProfileById(profileId) },
    { label: '终端', onAct: () => void actions.openTerminalFor(profileId) },
    { label: p.favorite ? '取消收藏' : '收藏连接', onAct: () => { store.upsertProfile({ ...p, favorite: !p.favorite }); renderLeft() } },
    { label: '编辑', onAct: () => actions.editProfile(profileId) },
    { label: '复制', onAct: () => actions.duplicateProfile(profileId) },
    { label: '删除', danger: true, onAct: () => void actions.deleteProfile(profileId) },
    { sep: true },
    { label: '历史', onAct: () => actions.viewHistoryFor(profileId) },
    { label: '移动分组', onAct: () => void actions.moveProfileToGroup(profileId) },
    { label: '复制命令', onAct: () => void actions.copySshCommand(profileId) },
    ...sessionToolItems(target),
    { label: '导出', onAct: () => void actions.exportOneProfile(profileId) },
  ]
}

export function groupMenuItems(groupId) {
  const g = groupId ? store.findGroup(groupId) : null
  const items = [
    {
      primary: true,
      label: '新建连接',
      onAct: () => {
        store.setUi({ selectedGroupId: groupId || '' })
        openProfileForm(null)
      },
    },
  ]
  if (g) {
    items.push(
      { sep: true },
      {
        label: '新建子组',
        onAct: async () => {
          const name = await promptDialog('新建子分组', '名称', '')
          if (!name) return
          store.upsertGroup({
            id: store.uid('grp'),
            name,
            parentId: g.id,
            color: '',
            sort: store.state.groups.length,
            collapsed: false,
          })
          renderLeft()
        },
      },
      {
        label: '重命名',
        onAct: async () => {
          const name = await promptDialog('重命名分组', '', g.name)
          if (!name) return
          store.upsertGroup({ ...g, name })
          renderLeft()
        },
      },
      {
        label: '删除分组',
        danger: true,
        onAct: async () => {
          const childCount = store.state.profiles.filter((p) => {
            const ids = new Set([groupId])
            let ch = true
            while (ch) {
              ch = false
              for (const gg of store.state.groups) {
                if (gg.parentId && ids.has(gg.parentId) && !ids.has(gg.id)) {
                  ids.add(gg.id)
                  ch = true
                }
              }
            }
            return ids.has(p.groupId || '')
          }).length
          const orphan = await confirmDialog('删除分组？连接将移入未分组。', {
            title: '删除分组',
            okText: '删除并移动',
            cancelText: '取消',
          })
          if (orphan === true) {
            if (!await store.removeGroup(groupId, 'orphan')) return
          } else if (orphan === false) {
            const cascade = await confirmDialog('级联删除分组及其 ' + childCount + ' 个连接？', {
              title: '级联删除',
              okText: '级联删除',
              danger: true,
            })
            if (!cascade) return
            if (!await store.removeGroup(groupId, 'cascade')) return
          } else {
            return
          }
          renderLeft()
        },
      }
    )
  } else {
    items.push(
      { sep: true },
      {
        label: '新建分组',
        onAct: async () => {
          const name = await promptDialog('新建分组', '名称', '')
          if (!name) return
          store.upsertGroup({
            id: store.uid('grp'),
            name,
            parentId: '',
            color: '',
            sort: store.state.groups.length,
            collapsed: false,
          })
          renderLeft()
        },
      }
    )
  }
  return items
}

export function sessionTabMenuItems(tabId) {
  const s = sessions.get(tabId)
  if (!s) return null
  if (s.kind === 'local') return [{ label:'新建本机终端', onAct:() => openLocal() }, { label:'关闭本机终端', onAct:() => closeTab(tabId) }]
  return [
    {
      primary: true,
      label: s.status === 'connected' ? '重连' : '连接',
      onAct: () => { setActiveTab(tabId); void connectActive(true) },
    },
    { label: '终端', onAct: () => void actions.openTerminalFor(s.profileId) },
    {
      label: '断开',
      disabled: !s.sessionId,
      onAct: async () => {
        await disconnectSession(s)
      },
    },
    { label: '重命名标签', onAct: async () => { const name = await promptDialog('重命名标签', '留空使用连接名称', s.title || ''); if (name != null) { s.title = name.trim().slice(0, 120); persistWorkspace(); renderSessionTabs(); mountActiveTerminal() } } },
    { label: s.pinned ? '取消固定标签' : '固定标签', onAct: () => { s.pinned = !s.pinned; orderPinnedTabs(); persistWorkspace(); renderSessionTabs() } },
    { label: '关闭', danger: true, onAct: () => void closeTab(tabId) },
    { sep: true },
    { label: '历史', onAct: () => actions.viewHistoryFor(s.profileId) },
    ...sessionToolItems(s),
  ]
}

export function historyItemMenuItems(histId) {
  const h = store.state.history.find((x) => x.id === histId)
  const target = activeSession()
  if (!h) return null
  return [
    { primary: true, label: '填入', onAct: () => void fillHint(h.command, target) },
    { label: '执行', onAct: () => void runHint(h.command, target) },
    {
      label: '复制',
      onAct: async () => {
        try {
          await api.copyText(h.command || '')
        } catch (e) {
          toast(err(e), 'error')
        }
      },
    },
    { sep: true },
    {
      label: '删除',
      danger: true,
      onAct: () => {
        store.state.history = store.state.history.filter((x) => x.id !== histId)
        store.queueSave('history', true)
        renderRight()
      },
    },
  ]
}

export function snippetMenuItems(snipId) {
  const s = store.state.snippets.find((x) => x.id === snipId)
  const target = activeSession()
  if (!s) return null
  return [
    { primary: true, label: '填入', onAct: () => void fillHint(s.command, target) },
    { label: '执行', onAct: () => void runHint(s.command, target) },
    { sep: true },
    {
      label: '编辑',
      onAct: async () => {
        const title = await promptDialog('标题', '', s.title)
        const command = await promptDialog('命令', '', s.command)
        if (command == null) return
        store.upsertSnippet({ ...s, title: title || s.title, command: command || s.command })
        renderRight()
      },
    },
    {
      label: '复制',
      onAct: async () => {
        try {
          await api.copyText(s.command || '')
        } catch (e) {
          toast(err(e), 'error')
        }
      },
    },
    { sep: true },
    {
      label: '删除',
      danger: true,
      onAct: async () => {
        if (!(await confirmDialog('删除常用命令？', { title: '删除', danger: true }))) return
        store.removeSnippet(snipId)
        renderRight()
      },
    },
  ]
}

/* 唯一的「更多」菜单：导航动作 + 当前会话动作。
   rail 在侧栏收起/展开两种状态下都可见，因此它承担全插件唯一的 ⋯ 入口；
   会话级动作同时在会话标签右键菜单里可达（sessionTabMenuItems）。 */
export function sideMoreItems() {
  const s = activeSession()
  return [
    { primary: true, label: '新建连接', onAct: () => openProfileForm(null) },
    { label: '新建分组', onAct: () => void newGroup('') },
    ...(canOpenLocal() ? [{ label: '新建本机终端', onAct: () => openLocal() }] : []),
    ...(!isQuickSurface() ? [{ label: '打开服务器资源小组件', onAct: () => sshResourceWidget.open() }] : []),
    ...(isQuickSurface() ? [{ label: '在桌面展开', onAct: () => api.raw?.ui?.openInShell?.() }] : []),
    ...(!isQuickSurface() && s?.status === 'connected' ? [{
      label: document.querySelector('.wb-right:not([hidden])') ? '收起工具栏' : '打开文件工具栏',
      onAct: () => window.SshWorkbenchBridge?.toggleTools?.()
    }] : []),
    { sep: true },
    {
      label: store.state.ui.filterRecent ? '取消最近筛选' : '最近连接',
      onAct: () => {
        store.setUi({ filterRecent: !store.state.ui.filterRecent })
        renderLeft()
        window.SshWorkbenchBridge?.navigate?.('connections')
      },
    },
    { sep: true },
    { label: '历史与常用', onAct: () => openCollection() },
    { label: '导出', onAct: () => void exportAssets(true) },
    { label: '导入', onAct: () => void importAssets() },
    { sep: true },
    {
      label: '重连',
      disabled: !s || s.status === 'connecting' || s.kind === 'local' && !!s.sessionId,
      onAct: () => { if (!s || sessions.get(s.tabId) !== s) return; setActiveTab(s.tabId); void connectActive(true) },
    },
    {
      label: '断开',
      disabled: !(s && s.sessionId),
      onAct: async () => {
        if (!s) return
        await disconnectSession(s)
      },
    },
    ...sessionToolItems(s),
    { label: '字号 +', onAct: () => bumpFont(1) },
    { label: '字号 −', onAct: () => bumpFont(-1) },
  ]
}

export function drawerMoreItems() {
  return [
    {
      primary: true,
      label: '新建常用',
      onAct: async () => {
        const title = await promptDialog('标题', '', '')
        if (title == null) return
        const command = await promptDialog('命令', '', '')
        if (!command) return
        store.upsertSnippet({
          id: store.uid('snip'),
          title,
          command,
          tags: [],
          sort: store.state.snippets.length,
          pinned: false,
        })
        store.setUi({ rightTab: 'snippets' })
        renderRight()
      },
    },
    { label: '导出常用', onAct: () => void exportSnippets() },
    { sep: true },
    {
      label: '清空历史',
      danger: true,
      onAct: () => void clearHistory(),
    },
  ]
}

export async function newGroup(parentId = store.state.ui.selectedGroupId) {
  const name = (await promptDialog('新建分组', '名称', ''))?.trim()
  if (!name) return
  const parent = store.findGroup(parentId)?.id || ''
  if (store.childrenOf(parent).some(group => group.name === name)) return toast('此处已有同名分组', 'warn')
  const id = store.uid('grp')
  store.upsertGroup({
    id,
    name,
    parentId: parent,
    color: '',
    sort: store.state.groups.length,
    collapsed: false,
  })
  store.setUi({ selectedGroupId: id, selectedProfileId: '', search: '', filterRecent: false })
  renderLeft()
}

export async function clearHistory() {
  const scope = store.state.ui.historyScope
  const pid = historyOwner(activeSession())
  const msg = scope === 'current' && pid ? '清空当前连接历史？' : '清空全部历史？'
  if (!(await confirmDialog(msg, { title: '清空历史', danger: true, okText: '清空' }))) return
  if (scope === 'current' && pid) {
    store.state.history = store.state.history.filter((h) => h.profileId !== pid || h.pinned)
  } else {
    store.state.history = store.state.history.filter((h) => h.pinned)
  }
  store.queueSave('history', true)
  renderRight()
}

