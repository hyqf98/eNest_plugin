/**
 * render-sftp.js — 目录列表与传输进度渲染，只持有刷新目录和条目菜单两项动作
 */
import { $, escapeHtml, activeSession, bindCtx } from './core.js'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'

import { joinPath } from '../services/paths.js'
import { transferListHtml, directoryTableHtml } from '../templates/sftp.js'

/** @type {{ sftpRefresh: Function, sftpEntryMenuItems: Function }} */
let sftpActions

/** 启动时由 composition.js 在任何渲染或事件绑定之前安装。 */
export function bindSftpActions(actions) {
  sftpActions = actions
}

/* ========== sftp（旧面板） ========== */

export function renderTransfers(transfers) {
  const panel = $('panel-sftp')
  if (!panel) return
  let box = document.getElementById('sftp-transfers')
  if (!transfers.size) {
    if (box) box.remove()
    return
  }
  if (!box) {
    box = document.createElement('div')
    box.className = 'sftp-transfers'
    box.id = 'sftp-transfers'
    panel.appendChild(box)
  }
  const items = Array.from(transfers.values()).sort((a, b) => b.ts - a.ts).slice(0, 6)
  box.innerHTML = transferListHtml(items)
}

export function renderSftp() {
  const body = $('sftp-list')
  const pathInput = $('sftp-path')
  const meta = $('sftp-meta')
  const s = activeSession()
  if (!body) return
  if (!s) {
    body.innerHTML = '<div class="empty">无会话</div>'
    return
  }
  if (pathInput && document.activeElement !== pathInput) pathInput.value = s.sftp.path || '.'
  const error = s.sftp.error ? pluginErrorMessage(s.sftp.error, '无法读取远程目录，请重新连接后重试。') : ''
  if (meta) {
    meta.textContent =
      error ||
      (s.sftp.entries && s.sftp.entries.length
        ? s.sftp.entries.length + ' 项' + (s.sftp.selected ? ' · 已选 ' + s.sftp.selected : '')
        : '')
  }
  const entries = s.sftp.entries || []
  if (!entries.length) {
    body.innerHTML =
      '<div class="empty">' +
      (error ? escapeHtml(error) : s.sessionId ? '空目录' : '未连接') +
      '</div>'
    return
  }
  body.innerHTML =
    directoryTableHtml(entries, s.sftp.selected)
  body.onclick = (ev) => {
    const tr = ev.target.closest('tr[data-idx]')
    if (!tr) return
    const e = entries[Number(tr.dataset.idx)]
    if (!e) return
    const isDir = e.isDir || e.isDirectory || e.type === 'dir' || e.type === 'd'
    s.sftp.selected = e.name
    if (isDir) {
      s.sftp.path = joinPath(s.sftp.path || '.', e.name)
      s.sftp.selected = ''
      void sftpActions.sftpRefresh()
    } else {
      renderSftp()
    }
  }
  // 条目右键：新建文件夹 / 重命名 / 删除 / 权限等增强操作
  bindCtx(body, (ev) => {
    const tr = ev.target.closest('tr[data-idx]')
    if (tr) {
      const e = entries[Number(tr.dataset.idx)]
      if (e) {
        // 右键即选中该条目，后续动作直接作用于它
        s.sftp.selected = e.name
        return sftpActions.sftpEntryMenuItems(e)
      }
    }
    return null
  })
}

