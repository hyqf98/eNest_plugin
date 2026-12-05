/**
 * mcp/profiles.js — MCP 连接档案工具：profiles.list / profile.save / profile.delete
 *
 * 档案只在前端 storage，对外一律脱敏视图（publicProfile）。认证方式不可经 MCP 更换，
 * 否则会丢弃已保存凭据。
 */
import { ok, str, wrap } from './shared.js'

/** 档案脱敏视图：去掉敏感字段与 secretRef 值本身，只留 hasCredential 布尔 */
export function publicProfile(profile) {
  const view = { ...(profile || {}) }
  delete view.password; delete view.passphrase; delete view.ephemeralSecret
  delete view.privateKeyPath; delete view.agentPath
  const mark = (hop) => {
    if (!hop || typeof hop !== 'object') return hop
    const next = { ...hop }
    delete next.password; delete next.passphrase; delete next.privateKeyPath; delete next.agentPath
    if (next.secretRef) next.hasCredential = true
    delete next.secretRef
    return next
  }
  if (view.secretRef) view.hasCredential = true
  delete view.secretRef
  if (view.jump) view.jump = mark(view.jump)
  if (Array.isArray(view.jumps)) view.jumps = view.jumps.map(mark)
  if (view.proxy) view.proxy = mark(view.proxy)
  return view
}

/** @param {Window} global 读取 global.SshStore / global.SshApi */
export function profileHandlers(global) {
  return {
    'profiles.list': wrap(async () => {
      const store = global.SshStore
      const profiles = store.state.profiles.map(publicProfile)
      return ok('共 ' + profiles.length + ' 个已保存连接', { profiles })
    }),

    'profile.save': wrap(async (args) => {
      const store = global.SshStore
      const profileId = str(args.profileId, 64)
      const existing = profileId ? store.findProfile(profileId) : null
      if (profileId && !existing) throw new Error('连接 ' + profileId + ' 不存在；省略 profileId 可新建')
      const authType = args.authType || existing?.authType || 'password'
      if (args.authType && existing && args.authType !== (existing.authType || 'password')) {
        throw new Error('不能通过 MCP 更换认证方式（会丢弃已保存凭据）。请在插件界面编辑该连接的认证方式')
      }
      if (args.secretRef && authType === 'agent') throw new Error('SSH Agent 认证不需要 secretRef')
      const profile = {
        ...(existing || {}),
        id: existing?.id || store.uid('prof'),
        name: str(args.name ?? existing?.name, 120) || 'SSH 连接',
        host: str(args.host ?? existing?.host, 255),
        port: Number(args.port ?? existing?.port) || 22,
        username: str(args.username ?? existing?.username, 64),
        authType,
        secretRef: str(args.secretRef ?? existing?.secretRef, 128) || undefined,
        env: args.env ?? existing?.env ?? 'dev',
        tags: Array.isArray(args.tags)
          ? [...new Set(args.tags.map((t) => str(t, 40)).filter(Boolean))].slice(0, 20)
          : (existing?.tags || []),
        note: str(args.note ?? existing?.note, 500) || '',
        keepAliveSec: Number(args.keepAliveSec ?? existing?.keepAliveSec) || 30,
        timeoutMs: Number(args.timeoutMs ?? existing?.timeoutMs) || 20000,
        fingerprintPolicy: args.fingerprintPolicy ?? existing?.fingerprintPolicy ?? 'tofu',
        groupId: str(args.groupId ?? existing?.groupId, 64) || '',
        lastConnectedAt: existing?.lastConnectedAt,
      }
      if (!profile.host || !profile.username) throw new Error('缺少主机或用户名')
      if (!await store.upsertProfile(profile)) throw new Error('保存失败：连接档案写入未成功')
      const hasCredential = Boolean(profile.secretRef) || authType === 'agent'
      return ok(
        (existing ? '已更新连接「' : '已创建连接「') + profile.name + '」（' + profile.id + '）' +
        (hasCredential ? '' : '；注意：尚未绑定凭据，connect 前需在插件界面保存密码或使用 ephemeralSecret'),
        { profileId: profile.id, created: !existing, hasCredential }
      )
    }),

    'profile.delete': wrap(async (args) => {
      const store = global.SshStore
      const api = global.SshApi
      const id = str(args.profileId, 64)
      const profile = store.findProfile(id)
      if (!profile) throw new Error('连接不存在：' + id)
      if (!await store.removeProfile(profile.id)) throw new Error('删除失败：连接档案写入未成功')
      if (profile.secretRef) {
        try { await api.vaultRemove(profile.secretRef) } catch { /* vault 清理尽力而为 */ }
      }
      return ok('已删除连接「' + (profile.name || profile.host) + '」', { profileId: profile.id, deleted: true })
    }),
  }
}
