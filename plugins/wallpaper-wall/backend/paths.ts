import { existsSync } from 'node:fs'
import { lstat, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import type { LibraryItem } from '@backend/contracts'
import { currentScope } from '@backend/runtime'
import { fail } from '@backend/util'

export interface PluginPaths {
  data: string
  cache: string
  thumbs: string
  bing: string
  engines: string
  scripts: string
  logs: string
  downloads: string
}

let cached: PluginPaths | undefined

/** 共享数据根只供旧版宿主兼容。新宿主仅在用户确认接管旧脚本时读取这里。 */
export function legacyDataPath(): string {
  return join(currentScope().context.appDataPath, 'wallpaper-house')
}

export function pluginPaths(): PluginPaths {
  if (cached) return cached
  const data = currentScope().context.pluginDataPath || legacyDataPath()
  cached = {
    data,
    cache: join(data, 'cache'),
    thumbs: join(data, 'cache', 'thumbs'),
    bing: join(data, 'cache', 'bing'),
    engines: join(data, 'engines'),
    scripts: join(data, 'source-scripts'),
    logs: join(data, 'logs'),
    downloads: join(data, 'cache', 'downloads'),
  }
  return cached
}

export async function ensurePluginPaths(): Promise<PluginPaths> {
  const paths = pluginPaths()
  await Promise.all([
    mkdir(paths.cache, { recursive: true }),
    mkdir(paths.thumbs, { recursive: true }),
    mkdir(paths.bing, { recursive: true }),
    mkdir(paths.engines, { recursive: true }),
    mkdir(paths.scripts, { recursive: true }),
    mkdir(paths.logs, { recursive: true }),
    mkdir(paths.downloads, { recursive: true }),
  ])
  return paths
}

export function suggestedLibraryPath(): string {
  return join(homedir(), 'Pictures', 'eNest Wallpapers')
}

export type HelperTarget = 'win32-x64' | 'darwin-arm64' | 'darwin-x64' | 'linux-x64'

export function helperTarget(): HelperTarget | null {
  const target = `${process.platform}-${process.arch}`
  return target === 'win32-x64' || target === 'darwin-arm64' || target === 'darwin-x64' || target === 'linux-x64'
    ? target
    : null
}

export function helperFileName(target: HelperTarget): string {
  return target.startsWith('win32-') ? 'wallpaper-host.exe' : 'wallpaper-host'
}

export function helperPathCandidates(target: HelperTarget): string[] {
  const packagePath = currentScope().context.packagePath
  const file = helperFileName(target)
  return [
    join(packagePath, 'runtime', 'helpers', target, file),
    join(packagePath, 'helper-cache', target, file),
    join(packagePath, 'dist', 'runtime', 'helpers', target, file),
  ]
}

export function resolveExistingHelper(target: HelperTarget): string | null {
  for (const candidate of helperPathCandidates(target)) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

export function comparablePath(path: string): string {
  return process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
}

/** 文件名仅允许一个路径段，切换壁纸目录后禁止把新目录里的同名文件当作旧记录。 */
export function resolveLibraryFile(root: string | null, item: LibraryItem): Promise<string>
export function resolveLibraryFile(root: string | null, item: LibraryItem, allowMissing: true): Promise<string | null>
export async function resolveLibraryFile(root: string | null, item: LibraryItem, allowMissing = false): Promise<string | null> {
  if (!root || !isAbsolute(root)) fail('LIBRARY_NOT_CONFIGURED', '请先设置壁纸库目录')
  const name = item.fileName
  if (!name || name === '.' || name === '..' || /[\\/:\0]/.test(name)) fail('LIBRARY_PATH_INVALID', '壁纸文件名无效')
  const path = resolve(root, name)
  if (item.displayPath !== name && comparablePath(item.displayPath) !== comparablePath(path)) {
    fail('LIBRARY_PATH_INVALID', '壁纸库目录已更改，请切换到原目录后重试')
  }
  const folder = await lstat(root)
  if (!folder.isDirectory()) fail('LIBRARY_PATH_INVALID', '壁纸库目录已被替换，请重新选择')
  const info = await lstat(path).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!info && allowMissing) return null
  if (!info) fail('LIBRARY_FILE_MISSING', '壁纸文件已丢失')
  if (!info.isFile() || info.isSymbolicLink()) fail('LIBRARY_PATH_INVALID', '壁纸路径已被替换，请重新导入')
  return path
}
