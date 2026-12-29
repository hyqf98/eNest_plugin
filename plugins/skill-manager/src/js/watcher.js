/**
 * watcher.js —— 文件监听，全部走壳的标准能力，不自己开 fs.watch。
 * 页面用固定标记 'directory-grant' 对持续授权目录开递归监听；事件到达后按路径分发给订阅者。
 * 后端的 host.request 白名单里没有 watch，所以监听只能在页面侧做。
 * 壳的限制：递归监听每实例最多 4 个，这里只用 1 个（盯主副本目录）。
 */

const api = () => window.enest || window.zapi
const GRANT = 'directory-grant'

const listeners = new Set()
let current = null

export function isGrantActive() {
  const host = api()
  return !!host?.localFiles?.directoryGrant
}

/** 查持续授权状态。宿主没这个方法（旧版壳）时返回 null。 */
export async function grantState() {
  const host = api()
  if (!host?.localFiles?.directoryGrant) return null
  return host.localFiles.directoryGrant()
}

/** 开递归监听。已开着就直接返回。没有授权或旧版壳时返回 false，界面退回手动刷新。 */
export async function startWatch(grant) {
  const host = api()
  if (!host?.localFiles?.watch || !host?.localFiles?.onWatch) return false
  if (current) return current.ready
  const session = { files: host.localFiles, watchId: null, off: null }
  current = session
  session.ready = (async () => {
    try {
      const permission = grant ?? await grantState()
      if (!permission?.active || current !== session) return false
      const { watchId } = await session.files.watch({ handleId: GRANT, recursive: true })
      // 窗口关闭或重新授权时，旧请求可能比新目录的监听更晚返回。
      if (current !== session) {
        await session.files.unwatch(watchId)
        return false
      }
      session.watchId = watchId
      session.off = session.files.onWatch(event => {
        if (current !== session || event.watchId !== watchId) return
        if (event.kind === 'closed') {
          session.watchId = null
          stopWatch()
          return
        }
        for (const fn of listeners) fn([event])
      })
      return true
    } catch (error) {
      // 授权目录不可用、达到监听上限等，都不算致命：界面退回手动刷新
      console.warn('[skill-manager] watch not started:', error?.message ?? error)
      return false
    } finally {
      if (!session.off && current === session) stopWatch()
    }
  })()
  return session.ready
}

export function stopWatch() {
  const session = current
  current = null
  session?.off?.()
  if (session?.watchId) void session.files.unwatch(session.watchId).catch(() => {})
}

/** 订阅变化。回调收到的事件数组，relativePath 是相对主副本目录的路径，如 product-skills/SKILL.md。返回取消函数。 */
export function onChange(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** 从 relativePath 里拆出技能目录名和技能内的相对路径。 */
export function splitEventPath(relativePath) {
  if (typeof relativePath !== 'string' || !relativePath) return null
  const i = relativePath.indexOf('/')
  return i < 0 ? { dir: relativePath, file: '' } : { dir: relativePath.slice(0, i), file: relativePath.slice(i + 1) }
}
