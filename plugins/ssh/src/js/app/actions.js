/**
 * app/actions.js — 档案级动作：连接 / 编辑 / 复制 / 删除连接、复制 ssh 命令、移动分组、
 * 导出单个连接、为档案打开终端、查看档案历史
 *
 * 右键菜单项（handlers.js）与 render.js 的工具条按钮都通过这里的 actions.* 触发，
 * 不直接引用彼此，避免 render ↔ handlers 互相 import。
 */
import { $, api, store, sessions, state, toast, err, promptDialog, confirmDialog, downloadJson } from './core.js'
import { renderTopStatus, renderRight, renderCenterTabs } from './render.js'
import { renderLeft } from './render-tree.js'
import { setActiveTab } from './sessions.js'
import { connectProfile } from './connections.js'
import { setDrawerOpen } from './drawers.js'
import { syncSelectLabels } from './dropdown.js'
import { openProfileForm } from './profile-form.js'
import { EXPORT_FORMAT_PROFILES, EXPORT_VERSION } from '../constants.js'

/* ========== actions ========== */
export const actions = {
  async connectProfileById(id) {
    const profile = store.findProfile(id)
    store.setUi({ selectedProfileId: id, centerTab: 'term' })
    renderCenterTabs()
    if (profile) await connectProfile(profile)
    else toast('连接配置不存在', 'error')
  },
  editProfile(id) {
    const profile = store.findProfile(id)
    if (profile) openProfileForm(profile)
  },
  async duplicateProfile(id) {
    const profile = store.findProfile(id)
    if (!profile) return
    const copy = {
      ...store.clone(profile),
      id: store.uid('prof'),
      name: (profile.name || '连接') + ' 副本',
      secretRef: undefined,
      lastConnectedAt: undefined,
    }
    if (!await store.upsertProfile(copy)) return
    renderLeft()
    toast('已复制', 'success')
  },
  async deleteProfile(id) {
    const profile = store.findProfile(id)
    if (!profile) return
    const ok = await confirmDialog('删除「' + profile.name + '」？', {
      title: '删除连接',
      okText: '删除',
      danger: true,
    })
    if (!ok) return
    if (!await store.removeProfile(id)) return
    if (profile.secretRef) {
      try {
        await api.vaultRemove(profile.secretRef)
      } catch {
        /* ignore */
      }
    }
    if (store.state.ui.selectedProfileId === id) store.setUi({ selectedProfileId: '' })
    renderLeft()
    renderTopStatus()
    toast('已删除', 'success')
  },
  async copySshCommand(id) {
    const profile = store.findProfile(id)
    if (!profile) return
    const cmd =
      'ssh ' +
      (profile.username ? profile.username + '@' : '') +
      profile.host +
      (profile.port && profile.port !== 22 ? ' -p ' + profile.port : '')
    try {
      await api.copyText(cmd)
      toast('已复制', 'success')
    } catch (e) {
      toast(err(e), 'error')
    }
  },
  async moveProfileToGroup(id) {
    const profile = store.findProfile(id)
    if (!profile) return
    const flat = []
    const walk = (parentId, depth) => {
      for (const g of store.childrenOf(parentId)) {
        flat.push({ id: g.id, name: '　'.repeat(depth) + g.name, plain: g.name })
        walk(g.id, depth + 1)
      }
    }
    walk('', 0)
    const hint = flat.length ? flat.map((g) => g.plain).join(' / ') : '未分组'
    const name = await promptDialog('移动到分组', hint, '')
    if (name == null) return
    const trimmed = String(name).trim()
    if (!trimmed) {
      store.upsertProfile({ ...profile, groupId: '' })
      renderLeft()
      return
    }
    const target = flat.find((g) => g.plain === trimmed || g.name === name)
    if (!target) {
      toast('未找到分组', 'warn')
      return
    }
    store.upsertProfile({ ...profile, groupId: target.id })
    renderLeft()
  },
  async exportOneProfile(id) {
    const profile = store.findProfile(id)
    if (!profile) return
    const copy = store.clone(profile)
    delete copy.secretRef
    if (copy.proxy) copy.proxy = { ...copy.proxy, secretRef: undefined, ephemeralSecret: undefined }
    if (copy.jump) copy.jump = { ...copy.jump, secretRef: undefined }
      if (copy.jumps) copy.jumps = copy.jumps.map(hop => ({ ...hop, secretRef: undefined, ephemeralSecret: undefined }))
    downloadJson('enest-ssh-' + (profile.name || profile.id) + '.json', {
      format: EXPORT_FORMAT_PROFILES,
      version: EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      profiles: [copy],
      groups: [],
    })
  },
  async openTerminalFor(id) {
    const profile = store.findProfile(id)
    if (!profile) {
      toast('连接配置不存在', 'error')
      return
    }
    store.setUi({ selectedProfileId: id, centerTab: 'term' })
    renderCenterTabs()
    await connectProfile(profile)
  },
  viewHistoryFor(id) {
    store.setUi({
      rightTab: 'history',
      drawerOpen: true,
      historyScope: 'current',
      selectedProfileId: id || store.state.ui.selectedProfileId,
    })
    setDrawerOpen(true, false)
    const scope = $('right-scope')
    if (scope) {
      scope.value = 'current'
      syncSelectLabels()
    }
    const s = Array.from(sessions.values()).find((x) => x.profileId === id)
    if (s) setActiveTab(s.tabId)
    renderRight()
  },
}
