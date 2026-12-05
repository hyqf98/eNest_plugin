/**
 * services/paths.js — 远程路径拼接与传输任务键的纯计算
 *
 * 无 DOM。宿主传输事件里的 direction 有多套别名（upload/up/put/write…），
 * normDirection 收敛成 'up' | 'down'，transferKey 用它拼出 tasks Map 的键。
 */

/** 目录 + 文件名 → 远程路径；'.' 开头直接返回文件名，已带 / 的目录不再重复加 */
export function joinPath(dir, name) {
  if (!dir || dir === '.') return name
  if (dir.endsWith('/')) return dir + name
  return dir + '/' + name
}

/** direction 归一化：upload/up → 'up'；download/down → 'down'（其他一律 'down'） */
export function normDirection(d) {
  const s = String(d || '').toLowerCase()
  if (s === 'up' || s === 'upload' || s === 'put' || s === 'write') return 'up'
  return 'down'
}

/** 传输事件 payload → tasks Map 的键：`${sessionId}|${direction}|${path}` */
export function transferKey(payload) {
  const path = String(payload?.path || '')
  return String(payload?.sessionId || '') + '|' + normDirection(payload?.direction) + '|' + path
}

/** 路径最后一段（展示用）；无分隔符时原样返回 */
export function transferBaseName(p) {
  return String(p || '').split('/').filter(Boolean).pop() || String(p || '')
}

/** 权限输入校验：可选前导 0 + 3~4 位八进制 */
export function isOctalMode(mode) {
  return /^0?[0-7]{3,4}$/.test(mode)
}
