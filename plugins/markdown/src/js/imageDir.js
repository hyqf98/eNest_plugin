/**
 * markdown —— 本地图片目录解析（走宿主统一 API `shell.resolvePath`）。
 *
 * 用户可以在设置里手输 `~/图片`、`./assets`、裸相对路径或绝对路径。
 * 解析规则由宿主统一实现（跨 win32/posix），插件不自己拼 `~`。
 * 解析结果只用于选择器定位。外部目录由用户通过系统选择器确认，后端按宿主句柄复核。
 */

/** 相对路径的基准：插件私有 data 目录（宿主 shell.resolvePath 的 base） */
const BASE = 'data'

/**
 * @param {string} raw 用户输入（空 = 使用默认私有 assets）
 * @param {object} enestApi window.enest
 * @param {string} fallbackDir backend 报告的默认 assets 绝对路径（可空）
 * @returns {Promise<{ raw: string, path: string|null, exists: boolean, error: string|null, fallback: boolean }>}
 */
export async function resolveImageDir(raw, enestApi, fallbackDir) {
  const input = String(raw ?? '').trim()
  const api = enestApi || (typeof window !== 'undefined' ? (window.enest || window.zapi) : null)
  const fallback = fallbackDir || null
  if (!input) {
    return { raw: '', path: fallback, exists: true, error: null, fallback: true }
  }
  const result = await resolveWith(api, input, BASE)
  if (!result || !result.path) {
    return {
      raw: input,
      path: fallback,
      exists: false,
      error: result?.error || '路径解析失败',
      fallback: true,
    }
  }
  return { raw: input, path: result.path, exists: result.exists === true, error: null, fallback: false }
}

async function resolveWith(api, input, base) {
  if (!api?.shell?.resolvePath) return null
  try {
    return await api.shell.resolvePath({ input, base })
  } catch (e) {
    return { path: null, absolute: false, base: '', exists: false, error: e?.message || String(e) }
  }
}

async function directoryStates(files) {
  const [primary, named] = await Promise.all([files?.directoryGrant?.(), files?.directoryGrants?.()])
  return primary?.path ? [...(named || []), primary] : named || []
}

/** 只恢复通过身份检查的目录。同一路径有多份授权时优先使用可写的那份。 */
export async function imageDirectoryGrants(files) {
  const grants = new Map()
  for (const item of await directoryStates(files)) {
    if (item.active && !grants.get(item.path)?.writable) grants.set(item.path, item)
  }
  return Array.from(grants.values(), item => item.key ? `directory-grant:${item.key}` : 'directory-grant')
}

/** 只在用户点击设置页按钮时调用。用户可在系统选择器中改选其他目录。 */
export async function chooseImageDirectory(raw, host, current) {
  const files = host?.localFiles
  if (!files?.grantDirectory) throw new Error('请更新 eNest 后再选择本地图片目录')
  const hint = await resolveImageDir(raw, host)
  if (hint.error) throw new Error(hint.error)
  const grants = await directoryStates(files)
  const known = grants.find(item => item.path === hint.path && item.active && item.writable)
  if (known && known.path !== current) return known.path
  // 离线或只读的同名目录需重新授权。切换目录时保留原授权，旧文稿仍可预览旧图片。
  const previous = grants.find(item => item.key && item.path === hint.path && (!item.active || !item.writable))
  const key = previous?.key ?? (files.directoryGrants ? `md-images-${crypto.randomUUID()}` : undefined)
  try {
    const selected = await files.grantDirectory({
      path: hint.path || undefined, key, access: 'write', purpose: '保存和预览 Markdown 文稿的本地图片'
    })
    if (!selected?.active || !selected.writable || !selected.path) throw new Error('目录无法写入，请重新选择')
    return selected.path
  } catch (error) {
    if (error.message?.includes('这个目录已持续授权')) throw new Error('这个目录已授权。将它的完整路径填入上方，再点击「选择目录」即可使用。')
    throw error
  }
}

/** 展示用：把解析结果压成一行文案 */
export function describeImageDir(info) {
  if (!info) return ''
  if (info.error) return `${info.error}。当前使用插件默认目录${info.path ? ' ' + info.path : ''}`
  if (!info.raw) return `默认目录 ${info.path || ''}`
  return info.path
}
