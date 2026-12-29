import { stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { resolveLibraryFile } from '@backend/paths'
import type {
  CurrentWallpaper,
  DisplayInfo,
  SetWallpaperRequest,
  SetWallpaperResult,
  StaticWallpaperCapabilities,
  WallpaperFit,
} from '@backend/contracts'
import { WALLPAPER_FITS } from '@backend/contracts'
import { loadSettings, libraryStore } from '@backend/store'
import { fail } from '@backend/util'
import { windowsCurrentWallpapers, windowsListDisplays, windowsSetStatic } from './windows'
import { macosCurrentWallpapers, macosListDisplays, macosSetStatic } from './macos'
import { LinuxWallpaperService } from './linux'

const linux = new LinuxWallpaperService()

export class StaticWallpaperService {
  capabilities(): StaticWallpaperCapabilities {
    if (process.platform === 'win32') {
      return {
        supported: true,
        platform: 'win32',
        session: 'Windows',
        multiMonitor: true,
        fits: [...WALLPAPER_FITS],
        current: true,
      }
    }
    if (process.platform === 'darwin') {
      return {
        supported: true,
        platform: 'darwin',
        session: 'macOS',
        multiMonitor: true,
        fits: ['fill', 'fit', 'stretch', 'center'],
        current: true,
      }
    }
    const capability = linux.capabilities()
    const session = linux.session()
    return {
      supported: capability.supported,
      platform: 'linux',
      session: session.label,
      // Linux 适配器统一替换整张桌面，不能把屏幕列表当成单屏设置能力。
      multiMonitor: false,
      fits: capability.fits,
      current: session.kind !== 'kde',
      reason: capability.reason,
    }
  }

  async listDisplays(): Promise<DisplayInfo[]> {
    if (process.platform === 'win32') return windowsListDisplays()
    if (process.platform === 'darwin') return macosListDisplays()
    return linux.listDisplays()
  }

  async setStatic(request: SetWallpaperRequest): Promise<SetWallpaperResult> {
    const settings = await loadSettings()
    const path = await this.resolvePath(request)
    const fit = request.fit && WALLPAPER_FITS.includes(request.fit) ? request.fit : settings.defaultFit
    const selected = request.displayIds
    if (selected && !selected.length) fail('INVALID_ARGUMENT', '请先选择目标屏幕')
    // 省略目标用于后台全屏轮换。交互入口只有显式确认全部才传 all。
    const all = selected === undefined || selected.length === 1 && selected[0] === 'all'
    const confirmed = request.confirmedDisplayIds
    if (process.platform === 'win32' || process.platform === 'darwin') {
      if (selected && !confirmed?.length) fail('INVALID_ARGUMENT', '请刷新后重新确认目标显示器')
      // 显式选择全部时仍逐屏提交确认时的设备标识。系统脚本在修改前复核同一批屏幕。
      const targets = all ? confirmed : [...new Set(selected)]
      if (process.platform === 'win32') {
        return windowsSetStatic(path, fit, targets?.map(id => id.slice(4)) ?? null, confirmed?.map(id => id.slice(4)))
      }
      return macosSetStatic(path, fit, targets, confirmed)
    }
    if (!all) fail('WALLPAPER_UNSUPPORTED', '当前桌面只能同时设置全部显示器')
    return linux.setStatic(path, fit)
  }

  async current(): Promise<CurrentWallpaper[]> {
    if (process.platform === 'win32') return windowsCurrentWallpapers()
    if (process.platform === 'darwin') return macosCurrentWallpapers()
    return linux.current()
  }

  async dispose(): Promise<void> {
    if (process.platform === 'linux') await linux.dispose()
  }

  private async resolvePath(request: SetWallpaperRequest): Promise<string> {
    const settings = await loadSettings()
    if (request.libraryId) {
      await libraryStore.load()
      const item = libraryStore.get(request.libraryId)
      if (!item) fail('LIBRARY_FILE_MISSING', '本地库项目不存在')
      return resolveLibraryFile(settings.libraryPath, item)
    }
    if (!request.path || !isAbsolute(request.path)) fail('INVALID_ARGUMENT', '需要 libraryId 或绝对壁纸路径')
    if (!settings.libraryPath) fail('LIBRARY_NOT_CONFIGURED', '请先设置壁纸库目录')
    const root = resolve(settings.libraryPath)
    const candidate = resolve(request.path)
    if (!isInside(root, candidate)) fail('LIBRARY_PATH_INVALID', '只允许设置当前壁纸库内的文件')
    const info = await stat(candidate).catch(() => null)
    if (!info?.isFile()) fail('LIBRARY_FILE_MISSING', '壁纸文件不存在')
    return candidate
  }
}

function isInside(root: string, candidate: string): boolean {
  const relativePath = relative(root, candidate)
  return relativePath === '' || (!relativePath.startsWith('..') && !isAbsolute(relativePath))
}

export const staticWallpaperService = new StaticWallpaperService()

export type { WallpaperFit }
