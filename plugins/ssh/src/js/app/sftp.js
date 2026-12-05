/**
 * app/sftp.js — 旧 SFTP 面板的远程操作（列表 / 上传 / 下载 / 新建 / 重命名 / 删除 / 权限）与传输进度
 *
 * 工作台模式下面板被 .wb-legacy-hidden 隐藏，但 quick 小窗与右键菜单仍走这里。
 * transfers Map 由宿主 ssh.transfer 事件驱动；宿主不推送时成功返回兜底标记完成。
 */
import { $, api, store, toast, err, promptDialog, confirmDialog, activeSession, remoteSession } from './core.js'
import { renderSftp, renderTransfers } from './render-sftp.js'
import { joinPath, normDirection, transferKey, transferBaseName, isOctalMode } from '../services/paths.js'

/* —— 传输进度（宿主 ssh.transfer 事件驱动：文件名 + 百分比 + 字节，done 后淡出） —— */
export const transfers = new Map() // key → { id, name, direction, transferred, total, done, error, ts }

/** 上传/下载发起时先落一条「排队中」记录，事件到达后无缝衔接 */
export function trackTransfer(sessionId, direction, path) {
  transfers.set(sessionId + '|' + direction + '|' + path, {
    id: store.uid('xfer'),
    name: transferBaseName(path),
    direction,
    transferred: 0,
    total: 0,
    done: false,
    error: '',
    ts: Date.now(),
  })
  renderTransfers(transfers)
}

/** 处理宿主 ssh.transfer 事件：{ sessionId, direction, path, transferred, total, done?, error? } */
export function onTransferEvent(payload) {
  const d = payload || {}
  if (!d.path) return
  const key = transferKey(d)
  const dir = normDirection(d.direction)
  const cur =
    transfers.get(key) ||
    {
      id: store.uid('xfer'),
      name: transferBaseName(d.path),
      direction: dir,
      total: 0,
      ts: Date.now(),
    }
  cur.direction = dir
  cur.transferred = Number(d.transferred) || 0
  if (d.total) cur.total = Number(d.total)
  cur.done = d.done === true
  cur.error = d.error ? String(d.error) : ''
  cur.ts = Date.now()
  transfers.set(key, cur)
  renderTransfers(transfers)
  // done/error 8s 后清理淡出的条目
  if (cur.done || cur.error) {
    setTimeout(() => {
      transfers.delete(key)
      renderTransfers(transfers)
    }, 8000)
  }
}

/** 宿主无 ssh.transfer 推送时，成功返回兜底标记完成 */
function settleTransfer(key) {
  if (!transfers.has(key)) return
  const t = transfers.get(key)
  if (!t.done && !t.error) {
    t.done = true
    if (!t.total) t.total = t.transferred
    renderTransfers(transfers)
    setTimeout(() => {
      transfers.delete(key)
      renderTransfers(transfers)
    }, 8000)
  }
}

function failTransfer(key, e) {
  if (!transfers.has(key)) return
  const t = transfers.get(key)
  t.error = err(e)
  t.done = true
  renderTransfers(transfers)
}

export async function sftpRefresh() {
  const s = remoteSession()
  if (!s || s.kind === 'local' || !s.sessionId) {
    toast('请先连接', 'warn')
    return
  }
  const path = ($('sftp-path')?.value || s.sftp.path || '.').trim() || '.'
  try {
    const res = await api.sftpList(s.sessionId, path)
    // 宿主直接返回 SftpEntry[]；也兼容 { entries|files|list, path }
    let entries
    let resolvedPath = path
    if (Array.isArray(res)) {
      entries = res
    } else {
      entries = (res && (res.entries || res.files || res.list)) || []
      if (res && typeof res.path === 'string' && res.path) resolvedPath = res.path
    }
    s.sftp = {
      path: resolvedPath,
      entries: Array.isArray(entries) ? entries : [],
      error: '',
      selected: s.sftp.selected || '',
    }
  } catch (e) {
    const msg = err(e)
    s.sftp = { ...s.sftp, error: api.hasHostSsh() ? msg : '功能未就绪' }
    toast(s.sftp.error, 'error')
  }
  renderSftp()
}

export async function sftpDownload() {
  const s = remoteSession()
  if (!s || !s.sessionId) {
    toast('请先连接', 'warn')
    return
  }
  const name = s.sftp.selected
  if (!name) {
    toast('请先选择文件', 'warn')
    return
  }
  const remote = joinPath(s.sftp.path || '.', name)
  const picked = await api.pickLocalFile({ kind: 'directory', access: 'write' })
  if (!picked?.id) return
  trackTransfer(s.sessionId, 'down', remote)
  try {
    const res = await api.sftpDownload(s.sessionId, remote, picked.id)
    if (res && res.ok === false) throw new Error(res.error || res.message || '下载失败')
    settleTransfer(s.sessionId + '|down|' + remote)
    const out = res && (res.localPath || res.path) ? ' → ' + (res.localPath || res.path) : ''
    toast('已下载 ' + name + out, 'success')
  } catch (e) {
    failTransfer(s.sessionId + '|down|' + remote, e)
    toast(err(e), 'error')
  }
}

export async function sftpUpload() {
  const s = remoteSession()
  if (!s || !s.sessionId) {
    toast('请先连接', 'warn')
    return
  }
  const picked = await api.pickLocalFile({ kind: 'file', access: 'read' })
  if (!picked?.id) return
  const base = picked.name || 'upload.bin'
  const remoteDir = s.sftp.path || '.'
  // 宿主 createWriteStream 需要完整远程文件路径，不能只传目录
  const remotePath = joinPath(remoteDir, base)
  trackTransfer(s.sessionId, 'up', remotePath)
  try {
    const res = await api.sftpUpload(s.sessionId, picked.id, remotePath)
    if (res && res.ok === false) throw new Error(res.error || res.message || '上传失败')
    settleTransfer(s.sessionId + '|up|' + remotePath)
    toast('已上传 ' + base, 'success')
    await sftpRefresh()
  } catch (e) {
    failTransfer(s.sessionId + '|up|' + remotePath, e)
    toast(err(e), 'error')
  }
}

/* —— sftp 增强：新建文件夹 / 重命名 / 删除 / 权限（HOST_LAG 降级） —— */
/** 统一降级文案：宿主方法缺失时提示更新壳子 */
function sftpHostLag(e) {
  const msg = err(e)
  if (msg.includes('功能未就绪') || !api.hasHostSsh()) {
    return '功能未就绪（更新壳子后可用）'
  }
  return msg
}

export async function sftpMkdir() {
  const s = remoteSession()
  if (!s || !s.sessionId) {
    toast('请先连接', 'warn')
    return
  }
  const name = await promptDialog('新建文件夹', '名称', '')
  if (name == null || !String(name).trim()) return
  const dirName = String(name).trim()
  try {
    const res = await api.sftpMkdir(s.sessionId, joinPath(s.sftp.path || '.', dirName))
    if (res && res.ok === false) throw new Error(res.error || res.message || '创建失败')
    toast('已创建 ' + dirName, 'success')
    await sftpRefresh()
  } catch (e) {
    toast(sftpHostLag(e), 'error')
  }
}

export async function sftpRename() {
  const s = remoteSession()
  if (!s || !s.sessionId) {
    toast('请先连接', 'warn')
    return
  }
  const name = s.sftp.selected
  if (!name) {
    toast('请先选择条目', 'warn')
    return
  }
  const next = await promptDialog('重命名', '', name)
  if (next == null || !String(next).trim() || String(next).trim() === name) return
  const newName = String(next).trim()
  try {
    const res = await api.sftpRename(
      s.sessionId,
      joinPath(s.sftp.path || '.', name),
      joinPath(s.sftp.path || '.', newName)
    )
    if (res && res.ok === false) throw new Error(res.error || res.message || '重命名失败')
    s.sftp.selected = newName
    toast('已重命名', 'success')
    await sftpRefresh()
  } catch (e) {
    toast(sftpHostLag(e), 'error')
  }
}

export async function sftpDelete() {
  const s = remoteSession()
  if (!s || !s.sessionId) {
    toast('请先连接', 'warn')
    return
  }
  const name = s.sftp.selected
  if (!name) {
    toast('请先选择条目', 'warn')
    return
  }
  const entry = (s.sftp.entries || []).find((e) => e.name === name)
  const isDir = !!(
    entry &&
    (entry.isDir || entry.isDirectory || entry.type === 'dir' || entry.type === 'd')
  )
  // 目录递归删除需二次确认
  let recursive = false
  if (isDir) {
    const ok = await confirmDialog(
      '「' + name + '」是目录，将递归删除其全部内容。继续？',
      { title: '删除目录', okText: '递归删除', danger: true }
    )
    if (!ok) return
    recursive = true
  } else {
    const ok = await confirmDialog('删除「' + name + '」？', {
      title: '删除',
      okText: '删除',
      danger: true,
    })
    if (!ok) return
  }
  try {
    const res = await api.sftpDelete(s.sessionId, joinPath(s.sftp.path || '.', name), recursive)
    if (res && res.ok === false) throw new Error(res.error || res.message || '删除失败')
    if (s.sftp.selected === name) s.sftp.selected = ''
    toast('已删除 ' + name, 'success')
    await sftpRefresh()
  } catch (e) {
    toast(sftpHostLag(e), 'error')
  }
}

export async function sftpChmod() {
  const s = remoteSession()
  if (!s || !s.sessionId) {
    toast('请先连接', 'warn')
    return
  }
  const name = s.sftp.selected
  if (!name) {
    toast('请先选择条目', 'warn')
    return
  }
  const input = await promptDialog('权限（八进制，如 0644 / 0755）', '0644', '0644')
  if (input == null || !String(input).trim()) return
  const mode = String(input).trim()
  if (!isOctalMode(mode)) {
    toast('权限格式无效：请输入 0644 这类八进制', 'warn')
    return
  }
  try {
    const res = await api.sftpChmod(s.sessionId, joinPath(s.sftp.path || '.', name), mode)
    if (res && res.ok === false) throw new Error(res.error || res.message || 'chmod 失败')
    toast('已设置 ' + name + ' → ' + mode, 'success')
    await sftpRefresh()
  } catch (e) {
    toast(sftpHostLag(e), 'error')
  }
}

/** SFTP 条目右键菜单（含增强操作；宿主方法未就绪时置灰） */
export function sftpEntryMenuItems(entry) {
  if (!entry) return null
  const s = activeSession()
  const raw = api.raw
  const hasMkdir = typeof raw?.ssh?.sftp?.mkdir === 'function'
  const hasRename = typeof raw?.ssh?.sftp?.rename === 'function'
  const hasDelete = typeof raw?.ssh?.sftp?.delete === 'function'
  const hasChmod = typeof raw?.ssh?.sftp?.chmod === 'function'
  const isDir = !!(entry.isDir || entry.isDirectory || entry.type === 'dir' || entry.type === 'd')
  return [
    {
      primary: true,
      label: '下载' + (isDir ? '（文件 only）' : ''),
      disabled: isDir,
      onAct: () => void sftpDownload(),
    },
    { label: '上传到此目录', onAct: () => void sftpUpload() },
    { sep: true },
    { label: '新建文件夹', disabled: !hasMkdir, onAct: () => void sftpMkdir() },
    { label: '重命名', disabled: !hasRename, onAct: () => void sftpRename() },
    {
      label: '删除' + (isDir ? '（递归）' : ''),
      danger: true,
      disabled: !hasDelete,
      onAct: () => void sftpDelete(),
    },
    { label: '权限…', disabled: !hasChmod, onAct: () => void sftpChmod() },
    { sep: true },
    {
      label: '复制路径',
      onAct: async () => {
        try {
          await api.copyText(joinPath(s?.sftp?.path || '.', entry.name))
          toast('已复制', 'success')
        } catch (e) {
          toast(err(e), 'error')
        }
      },
    },
  ]
}

/** 工具条「更多」菜单：刷新 / 上传 / 下载 / 新建 / 重命名 / 删除 / 权限 */
export function sftpMoreItems() {
  const raw = api.raw
  const hasMkdir = typeof raw?.ssh?.sftp?.mkdir === 'function'
  const hasRename = typeof raw?.ssh?.sftp?.rename === 'function'
  const hasDelete = typeof raw?.ssh?.sftp?.delete === 'function'
  const hasChmod = typeof raw?.ssh?.sftp?.chmod === 'function'
  const hasSel = !!activeSession()?.sftp?.selected
  return [
    { primary: true, label: '刷新', onAct: () => void sftpRefresh() },
    { label: '上传', onAct: () => void sftpUpload() },
    { label: '下载', disabled: !hasSel, onAct: () => void sftpDownload() },
    { sep: true },
    { label: '新建文件夹', disabled: !hasMkdir, onAct: () => void sftpMkdir() },
    { label: '重命名', disabled: !hasRename || !hasSel, onAct: () => void sftpRename() },
    { label: '删除', danger: true, disabled: !hasDelete || !hasSel, onAct: () => void sftpDelete() },
    { label: '权限…', disabled: !hasChmod || !hasSel, onAct: () => void sftpChmod() },
  ]
}
