/**
 * files.js — SFTP 操作与本轮实例授权的本地文件句柄
 */
import { errMessage, has, missing } from './common.js'

export function createFileApi(api, { on, toast }) {
  async function sftpList(sessionId, path) {
    const s = api?.ssh?.sftp
    if (!has(s?.list)) throw missing('ssh.sftp.list')
    if (sessionId && typeof sessionId === 'object') return s.list(sessionId)
    return s.list({ sessionId, path })
  }

  async function sftpUpload(sessionId, localHandleId, remotePath) {
    const s = api?.ssh?.sftp
    if (!has(s?.upload)) throw missing('ssh.sftp.upload')
    return s.upload({ sessionId, localHandleId, remotePath })
  }

  async function sftpDownload(sessionId, remotePath, localDirectoryHandleId) {
    const s = api?.ssh?.sftp
    if (!has(s?.download)) throw missing('ssh.sftp.download')
    return s.download({ sessionId, remotePath, localDirectoryHandleId })
  }

  async function sftpMkdir(sessionKey, path) {
    const s = api?.ssh?.sftp
    if (!has(s?.mkdir)) throw missing('ssh.sftp.mkdir')
    return s.mkdir(sessionKey, path)
  }

  async function sftpRename(sessionKey, path, newPath) {
    const s = api?.ssh?.sftp
    if (!has(s?.rename)) throw missing('ssh.sftp.rename')
    return s.rename(sessionKey, path, newPath)
  }

  async function sftpDelete(sessionKey, path, recursive) {
    const s = api?.ssh?.sftp
    if (!has(s?.delete)) throw missing('ssh.sftp.delete')
    return s.delete(sessionKey, path, !!recursive)
  }

  async function sftpChmod(sessionKey, path, mode) {
    const s = api?.ssh?.sftp
    if (!has(s?.chmod)) throw missing('ssh.sftp.chmod')
    return s.chmod(sessionKey, path, String(mode))
  }

  function onSshTransfer(cb) {
    if (typeof cb !== 'function') return () => {}
    return on('ssh.transfer', cb)
  }

  const selectedLocalHandles = new Set()

  async function pickLocalFile(opts = {}) {
    try {
      if (!has(api?.localFiles?.pick)) throw missing('localFiles.pick')
      const handles = await api.localFiles.pick({ kind: opts.kind || 'file', access: opts.access || 'read' })
      const handle = handles?.[0] || null
      if (handle?.id) selectedLocalHandles.add(handle.id)
      return handle
    } catch (error) {
      toast(errMessage(error), 'error')
      return null
    }
  }

  return { sftpList, sftpUpload, sftpDownload, sftpMkdir, sftpRename, sftpDelete, sftpChmod, onSshTransfer, pickLocalFile, hasLocalFileHandle: id => selectedLocalHandles.has(id) }
}
