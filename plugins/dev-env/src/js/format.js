/** 字节/数值格式化（占用右对齐 tabular-nums 用）。 */

export function formatBytes(bytes) {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value <= 0) return '—'
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`
  return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`
}

export function formatCount(n) {
  const value = Number(n)
  return Number.isFinite(value) ? value.toLocaleString() : '—'
}

/** 版本命令可能附带日期、目标平台或虚拟机说明。概览只显示版本，原文留在悬停提示。 */
export function compactVersion({ family, version }) {
  if (!version) return ''
  if (family === 'go') return version.match(/\bgo(\d[\w.]+)/)?.[1] ?? version
  if (family === 'java') {
    const release = version.match(/(?:version\s+"|openjdk\s+"?|build\s+)(\d[\d._-]*\w*)/i)
    return release?.[1] ?? version
  }
  if (family === 'rust') return version.replace(/^(cargo|rustup)\s+/i, '').split(/\s|-(?=aarch64|x86_64|i686|arm)/)[0]
  return version.replace(/^(Python|uv)\s+/i, '').split(/\s+\(/)[0]
}

export function totalBytes(items = []) {
  // 每个目录的大小已包含子目录。以完整路径段比较，避免把 Cellar 再加到 Homebrew 安装目录上。
  const directories = new Map()
  for (const item of items) {
    if (!item.path || !(item.bytes > 0)) continue
    const windows = /^(?:[a-z]:|\\)/i.test(item.path)
    const path = windows ? item.path.replaceAll('\\', '/').toLowerCase() : item.path
    const key = path.replace(/\/+$/, '') + '/'
    directories.set(key, Math.max(directories.get(key) ?? 0, item.bytes))
  }
  let total = 0
  const paths = [...directories.keys()]
  for (const path of paths) {
    if (!paths.some(parent => parent !== path && path.startsWith(parent))) total += directories.get(path)
  }
  return total
}

export function platformLabel(platform) {
  if (platform === 'darwin') return 'macOS'
  if (platform === 'win32') return 'Windows'
  if (platform === 'linux') return 'Linux'
  return String(platform ?? '')
}

/** 前端按宿主平台提示目录格式，后端仍会在实际操作前校验路径。 */
export function absoluteDirectory(value, platform) {
  if (platform !== 'win32') return value.startsWith('/')
  const path = value.replaceAll('\\', '/')
  return /^[a-z]:\//i.test(path) || /^\/\/[^/]+\/[^/]+/.test(path)
}
