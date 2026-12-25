/**
 * tray.mjs —— 中国日历托盘卡片的内容计算
 * 内容与界面左上角的「今日」「倒计时」小组件同一口径（见 jsx/WidgetCard.jsx），
 * 全部来自 core 的纯函数，不含天气（天气要联网，面板等不了）。
 */
import { dayInfo, collectFestivals, upcomingHolidays, todayKey, toKey, WEEKDAY_NAMES } from './core/index.js'
import { HOLIDAY_STORAGE_KEY, restoreOverrides } from './services/holidayRefresh.js'

/** 离今天最近的几个节日，和小组件一样最多 3 个，且不显示调休上班日 */
const FESTIVAL_LIMIT = 3

/**
 * 算卡片内容。
 * 法定假期的覆盖表要先从缓存恢复才准；它由 startHolidayRefresh 在启动时异步恢复，
 * 这里再恢复一次以防面板比它先到。restoreOverrides 幂等，重复恢复没有副作用。
 */
export async function calendarCard(storage) {
  if (storage?.get) {
    try { restoreOverrides(await storage.get(HOLIDAY_STORAGE_KEY)) } catch { /* 缓存损坏时用内置表 */ }
  }
  const today = todayKey()
  const info = dayInfo(today)
  if (!info) return null
  const festivals = collectFestivals(info)
    .filter(item => item.type !== 'legal' || !item.isWork)
    .slice(0, FESTIVAL_LIMIT)
    .map(item => ({ name: item.short, type: item.type }))
  const holidays = upcomingHolidays(today, 2).map(item => ({
    name: item.name,
    start: toKey(item.start).slice(5).replace('-', '/'),
    days: item.days,
    daysUntil: item.daysUntil,
    today: item.today,
  }))
  return {
    day: info.d,
    weekday: WEEKDAY_NAMES[info.weekday],
    lunarMonth: info.lunar.month,
    lunarDay: info.lunar.day,
    yearGanzhi: info.ganzhi.year,
    zodiac: info.zodiac,
    dayGanzhi: info.ganzhi.day,
    festivals,
    holidays,
  }
}
