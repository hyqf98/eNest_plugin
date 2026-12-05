/**
 * shell-theme.js — 跟随 eNest 壳子主题：读取壳子 token 映射为插件变量、插件设置注册、主题应用与变更通知、文本文件保存（系统保存失败回退剪贴板）。
 * 从 api.js 按职责拆出；api.js 仍 re-export 这些名字以保持现有 import 不变。
 */
import { api, hostCall, hostLag, toast, storageGet, StorageKeys, clipboardWrite } from './host-bridge.js'

const SHELL_TOKEN_KEYS = [
  '--bg',
  '--surface',
  '--surface-2',
  '--surface-3',
  '--border',
  '--border-strong',
  '--text',
  '--text-2',
  '--text-3',
  '--accent',
  '--accent-soft',
  '--accent-contrast',
  '--ok',
  '--ok-soft',
  '--danger',
  '--danger-soft',
  '--warn',
  '--radius-xl',
  '--radius-lg',
  '--radius-md',
  '--radius-sm',
  '--radius-pill',
  '--shadow-soft',
  '--shadow-float',
  '--font',
  '--mono'
]

let followShellTheme = true

export function setFollowShellTheme(v) {
  followShellTheme = v !== false
  return followShellTheme
}

export function getFollowShellTheme() {
  return followShellTheme
}

/** 插件内自存跟随壳主题（storage KV），不再注册壳设置页；旧值来自宿主 settings 的单向迁移 */
export async function registerPluginSettings() {
  const stored = await storageGet(StorageKeys.followShellTheme, null)
  if (stored === null) {
    let legacy = null
    try { legacy = await api?.settings?.get?.('followShellTheme') } catch { legacy = null }
    const value = legacy === undefined || legacy === null ? true : legacy !== false
    setFollowShellTheme(value)
    try { await api?.storage?.set?.(StorageKeys.followShellTheme, value) } catch { /* 下次启动重试 */ }
    return
  }
  setFollowShellTheme(stored !== false)
}

export async function applyShellTheme() {
  const apply = (tokens, mode) => {
    if (!followShellTheme) return
    if (!tokens || typeof tokens !== 'object') return
    const root = document.documentElement
    const pick = (...keys) => {
      for (const k of keys) {
        const v = tokens[k] ?? tokens[k.replace(/^--/, '')]
        if (v !== undefined && v !== null && v !== '') return v
      }
      return null
    }
    for (const key of SHELL_TOKEN_KEYS) {
      const bare = key.replace(/^--/, '')
      const aliases = [key, bare]
      if (key === '--surface-2') aliases.push('--color-surface-2', 'surface2')
      if (key === '--surface-3') aliases.push('--color-surface-3', 'surface3')
      if (key === '--accent-soft') aliases.push('accentSoft')
      if (key === '--ok-soft') aliases.push('--okSoft', 'okSoft')
      if (key === '--danger-soft') aliases.push('--dangerSoft', 'dangerSoft')
      if (key === '--shadow-soft') aliases.push('shadowSoft')
      if (key === '--shadow-float') aliases.push('shadowFloat')
      if (key === '--border-strong') aliases.push('--borderStrong', 'borderStrong')
      if (key === '--mono') aliases.push('--font-mono', 'fontMono', 'mono')
      if (key === '--font') aliases.push('font', 'fontFamily')
      const v = pick(...aliases)
      if (v) root.style.setProperty(key, v)
    }
    // legacy alias used by editor / grid
    const mono = pick('--mono', '--font-mono', 'fontMono', 'mono')
    if (mono) root.style.setProperty('--font-mono', mono)

    // 宿主未提供 --brand 系列：映射到 accent，使主按钮/执行按钮/激活态跟随壳子强调色
    const accent = pick('--accent', 'accent')
    if (accent) {
      root.style.setProperty('--brand', accent)
      root.style.setProperty('--brand-strong', accent)
    }
    const accentSoft = pick('--accent-soft', 'accentSoft')
    if (accentSoft) root.style.setProperty('--brand-soft', accentSoft)

    const m = mode || tokens.__mode || tokens.mode
    if (m === 'light' || m === 'dark') {
      root.dataset.theme = m
      root.dataset.scheme = m
    }
  }

  const restoreLocal = () => {
    // 关闭跟随主题时清掉 inline token，回落 CSS :root / data-theme
    const root = document.documentElement
    for (const key of [...SHELL_TOKEN_KEYS, '--font-mono', '--brand', '--brand-strong', '--brand-soft']) {
      root.style.removeProperty(key)
    }
  }

  const handle = (payload) => {
    if (!followShellTheme) {
      restoreLocal()
      return
    }
    if (!payload) return
    const tokens = payload.tokens || payload
    apply(tokens, payload.mode)
  }

  try {
    const t =
      (await api?.theme?.getTokens?.()) || (await api?.ui?.getThemeTokens?.())
    if (t?.tokens) handle({ ...t, mode: t.mode })
    else if (t && !t.tokens && typeof t === 'object') handle(t)
  } catch {
    /* ignore */
  }
  try {
    api?.ui?.onThemeChange?.(handle)
    api?.theme?.onThemeChange?.(handle)
  } catch {
    /* ignore */
  }
}

/** 宿主保存对话框（可能尚未实现）→ 失败回落剪贴板 */
export async function saveTextFile(filename, content, { successMsg } = {}) {
  const attempts = [
    () => hostCall('shell.saveTextFile', [{ defaultName: filename, filename, content }]),
    () => hostCall('shell.saveFileDialog', [{ defaultName: filename, content }]),
    () => hostCall('shell.saveFile', [{ filename, content, defaultName: filename }]),
    () => hostCall('shell.exportFile', [{ filename, content }])
  ]
  for (const fn of attempts) {
    try {
      const r = await fn()
      if (r === false || r === null || r === undefined || r?.canceled) return { ok: false, canceled: true }
      if (r?.ok === false) return { ok: false, error: r.error || '保存失败' }
      if (r !== false && r !== null && r !== undefined) {
        await toast(successMsg || `已保存 ${filename}`, 'success')
        return { ok: true, via: 'host', path: r?.path || r }
      }
    } catch (e) {
      if (!hostLag(e)) {
        await toast(String(e.message || e), 'error')
        return { ok: false, error: e }
      }
    }
  }
  const copied = await clipboardWrite(content)
  if (copied) {
    await toast(`${filename} 已复制到剪贴板（系统保存暂不可用）`, 'warn')
    return { ok: true, via: 'clipboard' }
  }
  await toast('导出失败：系统保存与剪贴板均不可用', 'error')
  return { ok: false }
}
