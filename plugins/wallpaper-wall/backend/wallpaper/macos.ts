import type { CurrentWallpaper, DisplayInfo, SetWallpaperResult, WallpaperFit } from '@backend/contracts'
import { fail } from '@backend/util'
import { execFile } from '../exec'

// 系统屏幕标识在本次连接期间不随主屏顺序变化。加前缀，以便识别旧版传入的数字序号。
const SCREEN_ID_SCRIPT = String.raw`
function screenId(screen) {
  const id = ObjC.unwrap(screen.deviceDescription.objectForKey('NSScreenNumber'));
  if (!Number.isInteger(id)) throw new Error('无法获取系统显示器编号');
  return 'mac:' + id;
}
`

const LIST_SCRIPT = String.raw`
function run() {
  try {
    ObjC.import('AppKit');
    const screens = $.NSScreen.screens;
    const rows = [];
    for (let i = 0; i < screens.count; i++) {
      const screen = screens.objectAtIndex(i);
      const frame = screen.frame;
      rows.push({ id: screenId(screen), width: Number(frame.size.width), height: Number(frame.size.height), primary: i === 0 });
    }
    return JSON.stringify({ ok: true, screens: rows });
  } catch (error) {
    return JSON.stringify({ ok: false, error: String(error && error.message ? error.message : error) });
  }
}
`

const SET_SCRIPT = String.raw`
function run(argv) {
  const path = argv[0];
  const fit = argv[1] || 'fill';
  const confirmed = JSON.parse(argv[2]);
  const selected = argv.slice(3);
  const applied = [];
  try {
    if (fit === 'tile' || fit === 'span') throw new Error('macOS 不支持 ' + fit + ' 填充方式');
    ObjC.import('AppKit');
    const ws = $.NSWorkspace.sharedWorkspace;
    const screens = $.NSScreen.screens;
    // 先用同一份屏幕列表校验全部目标，避免拔掉显示器后只改了一部分就报错。
    const ids = Array.from({ length: screens.count }, (_, i) => screenId(screens.objectAtIndex(i)));
    if (confirmed && (confirmed.length !== ids.length || confirmed.some(id => ids.indexOf(id) < 0))) {
      throw new Error('显示器已变化，请重新选择');
    }
    const targets = selected.length ? selected.map(id => id.startsWith('mac:') ? id : ids[Number(id)]) : ids;
    if (!targets.length || targets.some(id => ids.indexOf(id) < 0)) {
      throw new Error('目标显示器不可用，请刷新后重新选择');
    }
    const options = $.NSMutableDictionary.dictionary;
    // 填充与适应都等比缩放，仅填充允许裁剪。居中沿用图片原尺寸。
    const scaling = fit === 'center' ? $.NSImageScaleNone : fit === 'stretch'
      ? $.NSImageScaleAxesIndependently : $.NSImageScaleProportionallyUpOrDown;
    options.setObjectForKey($.NSNumber.numberWithInteger(scaling), $.NSWorkspaceDesktopImageScalingKey);
    options.setObjectForKey($.NSNumber.numberWithBool(fit === 'fill'), $.NSWorkspaceDesktopImageAllowClippingKey);
    const url = $.NSURL.fileURLWithPath(path);
    for (const id of new Set(targets)) {
      const i = ids.indexOf(id);
      const screen = screens.objectAtIndex(i);
      const reason = Ref();
      const ok = ws.setDesktopImageURLForScreenOptionsError(url, screen, options, reason);
      if (!ok) {
        const detail = reason[0] ? ObjC.unwrap(reason[0].localizedDescription) : '';
        throw new Error('设置显示器 ' + (i + 1) + ' 失败' + (detail ? '：' + detail : ''));
      }
      applied.push(id);
    }
    return JSON.stringify({ ok: true, applied: applied });
  } catch (error) {
    const prefix = applied.length ? '已更换 ' + applied.length + ' 块屏幕的壁纸。' : '';
    return JSON.stringify({ ok: false, error: prefix + String(error && error.message ? error.message : error) });
  }
}
`

const CURRENT_SCRIPT = String.raw`
function run() {
  try {
    ObjC.import('AppKit');
    const ws = $.NSWorkspace.sharedWorkspace;
    const screens = $.NSScreen.screens;
    const rows = [];
    for (let i = 0; i < screens.count; i++) {
      const screen = screens.objectAtIndex(i);
      const url = ws.desktopImageURLForScreen(screen);
      const path = url && url.path ? ObjC.unwrap(url.path) : '';
      rows.push({ id: screenId(screen), path: path });
    }
    return JSON.stringify({ ok: true, rows: rows });
  } catch (error) {
    return JSON.stringify({ ok: false, error: String(error && error.message ? error.message : error) });
  }
}
`

export async function macosListDisplays(): Promise<DisplayInfo[]> {
  const result = await runJxa(LIST_SCRIPT)
  const screens = Array.isArray(result.screens) ? result.screens : []
  return screens.map((screen, index) => {
    const record = screen && typeof screen === 'object' ? screen as Record<string, unknown> : {}
    return {
      id: String(record.id),
      index,
      name: `显示器 ${index + 1}`,
      width: Number(record.width) || 0,
      height: Number(record.height) || 0,
      primary: record.primary === true,
    }
  })
}

export async function macosSetStatic(path: string, fit: WallpaperFit, displayIds: string[] = [], confirmed?: string[]): Promise<SetWallpaperResult> {
  if (displayIds.some(id => !/^(?:mac:)?\d{1,10}$/.test(id))) fail('INVALID_ARGUMENT', '显示器编号无效，请重新选择')
  const result = await runJxa(SET_SCRIPT, [path, fit, JSON.stringify(confirmed ?? null), ...displayIds])
  if (!Array.isArray(result.applied) || !result.applied.length) fail('WALLPAPER_SET_FAILED', '未设置任何显示器')
  return { ok: true, applied: result.applied.map(displayId => ({ displayId, path })) }
}

export async function macosCurrentWallpapers(): Promise<CurrentWallpaper[]> {
  const result = await runJxa(CURRENT_SCRIPT)
  const rows = Array.isArray(result.rows) ? result.rows : []
  return rows.map(row => {
    const record = row && typeof row === 'object' ? row as Record<string, unknown> : {}
    return { displayId: String(record.id), path: typeof record.path === 'string' ? record.path : '' }
  })
}

async function runJxa(script: string, args: string[] = []): Promise<Record<string, unknown>> {
  const { stdout } = await execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCREEN_ID_SCRIPT + script, '--', ...args], {
    timeoutMs: 30_000,
    maxBuffer: 2 * 1024 * 1024,
  })
  const trimmed = stdout.trim()
  const start = trimmed.indexOf('{')
  if (start < 0) fail('WALLPAPER_SET_FAILED', trimmed.slice(0, 500) || 'osascript 没有返回结果')
  let result: Record<string, unknown>
  try {
    result = JSON.parse(trimmed.slice(start)) as Record<string, unknown>
  } catch {
    fail('WALLPAPER_SET_FAILED', trimmed.slice(0, 500) || 'osascript 返回结果无法解析')
  }
  if (result.ok !== true) fail('WALLPAPER_SET_FAILED', typeof result.error === 'string' ? result.error : 'macOS 壁纸操作失败')
  return result
}
