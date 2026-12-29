/**
 * markdown —— 阅读/呈现偏好应用层（设置 → CSS 变量与动效属性）+ 用户 CSS 主题存储。
 *
 * 呈现偏好全部落到 CSS 变量与 data-* 属性上，切换即时生效，不重建编辑器：
 *   --md-img-max-w / --md-img-max-h    图片最大宽高
 *   --md-html-max-w / --md-html-max-h  HTML 块最大宽高
 *   data-code-theme                    代码块配色（变量组在 CONTENT_CSS 里定义）
 *   data-md-motion / -preset / -scope  动效开关、预设、作用分区
 *
 * 用户 CSS 主题的持久化选择（重要）：
 *   优先用宿主统一 API `window.enest.files.stream`——它把文件写进宿主管理的
 *   插件私有输出区（{dataRoot}/plugin-files/<sha256(pluginId)>），带配额、生命周期和
 *   `storage.files.remove` 回收，正是「保存到持久化路径对应的插件位置」的要求；
 *   索引（名称 ↔ 文件 id）存 KV。
 *   当宿主不支持 files.stream 时退化为 KV 存 CSS 文本（单值 512KiB 上限，CSS 足够）。
 *   两种情况都额外尽力镜像到 backend 的 `theme.write`（KV：themes.index + theme:{name}），
 *   保证 backend 主题列表与 KV 主题索引都能列出并应用。
 */

import { call } from './rpc.js'
import { readPrivateText, writePrivateText } from './privateText.js'
import { applyTheme, adaptTyporaCss } from '../render/theme.js'

const THEME_INDEX_KEY = 'md.themes.index'
const THEME_CSS_KEY_PREFIX = 'md.theme.css.'

function api() {
  return (typeof window !== 'undefined' ? (window.enest || window.zapi) : null)
}

/* ---------------- 呈现偏好 ---------------- */

function num(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

/** 百分比或像素：0/空 = 不限（none） */
function length(value, fallbackPercent) {
  const n = num(value, fallbackPercent)
  if (n <= 0) return 'none'
  return `${n}%`
}

/**
 * @param {HTMLElement} [root] 忽略入参，统一写到 documentElement：
 *   变量与 data-* 属性只有挂在根元素上，才能同时覆盖编辑器、设置页与导出容器。
 */
export function applyContentMetrics(_root, settings = {}) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const style = root.style
  style.setProperty('--md-img-max-w', length(settings.imageMaxWidth, 100))
  style.setProperty('--md-img-max-h', settings.imageMaxHeight > 0 ? `${num(settings.imageMaxHeight, 0)}px` : 'none')
  style.setProperty('--md-html-max-w', length(settings.htmlBlockMaxWidth, 100))
  style.setProperty('--md-html-max-h', settings.htmlBlockMaxHeight > 0 ? `${num(settings.htmlBlockMaxHeight, 0)}px` : 'none')

  const codeTheme = String(settings.codeTheme || 'default')
  const allowed = new Set(['default', 'github', 'monokai', 'dracula', 'solarized', 'nord'])
  const theme = allowed.has(codeTheme) ? codeTheme : 'default'
  if (theme === 'default') root.removeAttribute('data-code-theme')
  else root.setAttribute('data-code-theme', theme)
}

/**
 * 动效：总开关 + 预设 + 分区（同样写在 documentElement 上）。
 * 分区从四个 switch 合成空格分隔列表（CSS 用 [attr~='x'] 包含匹配）。
 */
export function applyMotionSettings(_root, settings = {}) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const on = settings.motionEnabled === true
  root.dataset.mdMotion = on ? 'on' : 'off'
  const preset = String(settings.motionPreset || 'both')
  root.dataset.mdMotionPreset = ['flow', 'breathe', 'both', 'subtle'].includes(preset) ? preset : 'both'
  const scope = []
  if (settings.motionMermaid !== false) scope.push('mermaid')
  if (settings.motionTable !== false) scope.push('table')
  if (settings.motionHighlight !== false) scope.push('highlight')
  if (settings.motionCode !== false) scope.push('code')
  root.dataset.mdMotionScope = scope.join(' ')
}

/* ---------------- 用户 CSS 主题 ---------------- */

/**
 * CSS 安全过滤：去掉 @import（外链样式表）与 url(http(s)://…)（远程资源），
 * 避免上传的 CSS 把页面内容发到外部或加载任意远程样式。
 * 只做保守的文本替换，不改写合法规则。
 */
export function sanitizeUserCss(css) {
  return String(css ?? '')
    .replace(/@import[^;]*;?/gi, '/* @import 已移除 */')
    .replace(/url\(\s*(['"]?)\s*(?:https?:)?\/\/[^)]*\)/gi, 'none')
    .replace(/expression\s*\(/gi, '/* expression( */')
}

async function readIndex() {
  const stored = await api()?.storage?.get?.(THEME_INDEX_KEY)
  if (stored == null) return []
  if (!Array.isArray(stored)) throw new Error('主题列表无法读取，请重新打开插件后再试')
  return stored.filter(entry => entry && typeof entry.id === 'string')
}

// 文件和索引分开持久化，替换、删除串行执行。先提交新索引，才可释放旧文件。
let themeWrites = Promise.resolve()
function enqueueThemeWrite(write) {
  const result = themeWrites.then(write)
  themeWrites = result.catch(() => {})
  return result
}

async function writeIndex(list, id, fallbackCss) {
  const storage = api().storage
  const key = THEME_CSS_KEY_PREFIX + id
  if (storage.commit) {
    await storage.commit([
      { op: 'set', key: THEME_INDEX_KEY, value: list },
      fallbackCss ? { op: 'set', key, value: fallbackCss } : { op: 'remove', key },
    ])
    return
  }
  if (fallbackCss) await storage.set(key, fallbackCss)
  await storage.set(THEME_INDEX_KEY, list)
  if (!fallbackCss) await storage.remove(key)
  await storage.flush()
}

async function releaseUnusedFile(fileId, list) {
  if (!fileId || !list || list.some(entry => entry.fileId === fileId)) return
  await api().storage.files?.remove?.(fileId).catch(() => {})
}

/**
 * 列出用户主题：宿主私有文件区（storage.files）+ backend themes/ 目录里手工放入的 CSS。
 * 返回 [{ id, name, source: 'user', fileId? }]
 */
export async function loadUserThemes() {
  const list = []
  const seen = new Set()
  const index = await readIndex().catch(() => [])
  for (const entry of index) {
    if (seen.has(entry.id)) continue
    seen.add(entry.id)
    list.push({ id: entry.id, name: entry.name || entry.id, source: 'user', fileId: entry.fileId })
  }
  // backend 目录里的 CSS（含老版本写入与用户手工放置）
  try {
    const { themes } = await call('theme.list')
    for (const theme of themes || []) {
      if (seen.has(theme.name)) continue
      seen.add(theme.name)
      list.push({ id: theme.name, name: theme.name, source: 'user' })
    }
  } catch { /* backend 未授权 */ }
  return list
}

/**
 * 保存（或覆盖）一个用户 CSS 主题。
 * @returns {Promise<{ id: string, name: string, fileId?: string, storage: 'files'|'kv' }>}
 */
export function saveUserTheme(name, css) {
  return enqueueThemeWrite(() => saveTheme(name, css))
}

async function saveTheme(name, css) {
  const id = String(name).trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5-]+/g, '-').replace(/^-+|-+$/g, '') || `theme-${Date.now()}`
  const clean = sanitizeUserCss(css)
  if (!clean.trim()) throw new Error('CSS 内容为空')

  const index = await readIndex()
  const previous = index.find((entry) => entry.id === id)
  let fileId
  let storage = 'kv'
  try {
    fileId = await writePrivateText(api(), clean, 'css')
    storage = 'files'
  } catch {
    // 宿主文件区不可用/超配额 → 退 KV
  }
  const next = index.filter((entry) => entry.id !== id)
  next.push({ id, name: String(name).trim() || id, ...(fileId ? { fileId } : {}), at: Date.now() })
  try {
    await writeIndex(next, id, fileId ? undefined : clean)
  } catch (error) {
    // 回执丢失时重新读取，只有确定未被引用的新文件才能删除。
    if (fileId) await releaseUnusedFile(fileId, await readIndex().catch(() => null))
    throw error
  }
  await releaseUnusedFile(previous?.fileId, next)

  // 尽力镜像到 backend themes/ 目录：老版本与手工管理都能看到
  try {
    await call('theme.write', id, clean)
  } catch { /* backend 未授权时忽略 */ }

  return { id, name: String(name).trim() || id, fileId, storage }
}

/** 读取主题 CSS（优先宿主私有文件区 → KV → backend 目录） */
export async function readUserTheme(id) {
  const index = await readIndex().catch(() => [])
  const entry = index.find((item) => item.id === id)
  if (entry?.fileId) {
    try {
      const text = await readPrivateText(api(), entry.fileId)
      if (text) return text
    } catch { /* 落到 KV */ }
  }
  try {
    const kv = await api()?.storage?.get?.(THEME_CSS_KEY_PREFIX + id)
    if (typeof kv === 'string' && kv) return kv
  } catch { /* 落到 backend */ }
  try {
    const { css } = await call('theme.read', id)
    return css || ''
  } catch {
    return ''
  }
}

/** 应用用户主题：注入 <style>（Typora CSS 兼容改写） */
export async function applyUserTheme(id, baseCss, current = () => true) {
  const css = await readUserTheme(id)
  if (!css || !current()) return false
  applyTheme(id, (baseCss || '') + adaptTyporaCss(sanitizeUserCss(css)))
  return true
}

/** 删除主题（回收宿主文件 + KV + backend 镜像） */
export function deleteUserTheme(id) {
  return enqueueThemeWrite(async () => {
    const index = await readIndex()
    const entry = index.find(item => item.id === id)
    const next = index.filter(item => item.id !== id)
    await writeIndex(next, id)
    await releaseUnusedFile(entry?.fileId, next)
    try {
      await call('theme.delete', id)
    } catch (error) {
      // 旧主题只存在于后台，调用失败时不能向用户报告删除成功。
      if (!entry) throw error
    }
  })
}

/**
 * 从本地 .css 文件导入：用 localFiles 句柄读取文本（32MiB 上限），
 * 然后走 saveUserTheme 的存储链路。
 */
export async function importUserThemeFromPicker() {
  const a = api()
  const handles = await a?.localFiles?.pick?.({ kind: 'file', multiple: false, access: 'read' })
  const handle = handles?.[0]
  if (!handle) return null
  let text
  try {
    if (!/\.css$/i.test(handle.name)) throw new Error('请选择 .css 文件')
    text = await a.localFiles.read({ handleId: handle.id, encoding: 'text', maxBytes: 4 * 1024 * 1024 })
  } finally {
    await a.localFiles.release?.([handle.id]).catch(() => {})
  }
  const name = handle.name.replace(/\.css$/i, '')
  const saved = await saveUserTheme(name, text)
  return { ...saved, css: sanitizeUserCss(text) }
}

export { THEME_INDEX_KEY, THEME_CSS_KEY_PREFIX }
