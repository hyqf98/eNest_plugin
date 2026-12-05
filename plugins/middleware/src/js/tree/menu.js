/**
 * menu.js — 连接项右键 / ⋯ 菜单：打开 / 编辑 / 复制配置 / 切换只读 / 删除
 * 编辑与删除走动态 import 到 connections/，避免 tree ↔ connections 静态循环。
 */
import { showContextMenu, confirmDanger } from '@mw/components.js'
import { connectionFieldsOf, pathValue } from '@mw/kinds.js'
import api from '@mw/api.js'
import store from '@mw/store.js'
import { activateWithPage, closeConnTab, forgetSessionCaps, renderAll } from '@mw/tabs.js'

export function showConnectionMenu(conn, x, y) {
  showContextMenu(x, y, [
    { label: '打开', icon: '↗', onClick: () => activateWithPage(conn.id) },
    { label: '编辑…', icon: '✎', onClick: () => import('@mw/connections.js').then(({ openConnectionDrawer }) => openConnectionDrawer(conn)) },
    { label: '复制配置', icon: '⧉', onClick: () => duplicateConnection(conn) },
    { label: conn.readOnly ? '取消只读' : '切换只读', icon: '🔒', onClick: () => toggleReadOnly(conn) },
    'hr',
    { label: '删除…', icon: '🗑', danger: true, onClick: () => removeConnectionFlow(conn) }
  ])
}

async function duplicateConnection(conn) {
  try {
    const copy = {
      ...structuredClone(conn),
      id: store.uid('mwc'),
      name: `${conn.name || '连接'}-副本`,
      createdAt: undefined,
      updatedAt: undefined
    }
    copy.secretRef = undefined // 凭据不复制，需重新输入密码
    delete copy.secretRef
    store.upsertConnection(copy)
    renderAll()
    void api.toast('已复制连接配置（凭据需重新填写）', 'success')
  } catch (e) {
    void api.toast(e?.message || '复制失败', 'error')
  }
}

async function toggleReadOnly(conn) {
  const fresh = store.getConnection(conn.id)
  if (!fresh) return
  try {
    forgetSessionCaps(conn.id)
    store.upsertConnection({ ...fresh, readOnly: !fresh.readOnly })
    renderAll()
    void api.toast(fresh.readOnly ? '已取消只读' : '已设为只读', 'success')
  } catch (e) {
    void api.toast(e?.message || '操作失败', 'error')
  }
}

/** 删除连接：两段式确认 → 关会话 → 删 vault 凭据（主槽 + 驱动声明的其它 secretRefPath）→ 清本地 */
async function removeConnectionFlow(conn) {
  const name = conn.name || conn.id
  const ok = await confirmDanger({
    title: '删除连接',
    message: `将删除连接「${name}」的配置与已存凭据（vault），不会影响中间件实例数据。`,
    requireText: name,
    confirmLabel: '删除连接'
  })
  if (!ok) return
  // 关会话（若开着）
  try {
    await api.closeConnection(api.sessionKeyOf(conn.id))
  } catch { /* 会话可能不存在 */ }
  // 删凭据
  if (conn.secretRef) {
    try {
      await api.vault.remove(conn.secretRef)
    } catch { /* host lag 不阻断本地删除 */ }
  }
  const refs = new Set(connectionFieldsOf(conn.kind).filter(field => field.secretRefPath).map(field => pathValue(conn, field.secretRefPath)))
  refs.delete(conn.secretRef)
  await Promise.allSettled([...refs].filter(Boolean).map(ref => api.vault.remove(ref)))
  if (store.tabs.includes(conn.id)) closeConnTab(conn.id)
  await api.forgetConnection(conn.id).catch(() => {})
  store.removeConnection(conn.id)
  renderAll()
  void api.toast(`已删除连接「${name}」`, 'success')
}
