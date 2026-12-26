/** 托盘和计时页对下一轮专注时长使用同一套预设和默认值。 */
export const DEFAULTS = { focusMin: 25, breakMin: 5, longBreakMin: 15, longBreakEvery: 4, autoStart: false, notify: true, preset: '25,5', sound: true }

export function durationPlan(settings) {
  const preset = String(settings.preset ?? DEFAULTS.preset)
  const durations = /^\d+,\d+$/.test(preset) ? preset.split(',') : [settings.focusMin, settings.breakMin]
  return { focusMin: Number(durations[0]), breakMin: Number(durations[1]) }
}

// 界面打开前只读影响卡片的两项，完整设置的迁移和保存仍交给 PluginKit。
export async function readIdleMinutes(api) {
  const stored = await api.storage.get('plugin.prefs.v1').catch(() => null)
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    return durationPlan({ ...DEFAULTS, ...stored }).focusMin || DEFAULTS.focusMin
  }
  const legacy = async key => {
    try { return await api.settings?.get?.(key) } catch { return undefined }
  }
  const [preset, focusMin] = await Promise.all([legacy('preset'), legacy('focusMin')])
  return durationPlan({ preset, focusMin }).focusMin || DEFAULTS.focusMin
}
