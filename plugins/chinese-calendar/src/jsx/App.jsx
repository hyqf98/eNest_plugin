/**
 * 中国日历 —— 单棵组件树。
 * quick / shell 差异全部走 [data-mode] CSS，不重建业务状态（见 ui-standard）。
 */
import { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarSettings } from './CalendarSettings.jsx'
import { MIN_YEAR, MAX_YEAR, addMonths, todayKey, toKey, diffDays } from '../core/index.js'
import { monthCells, weekHead } from '../core/grid.js'
import { Button } from '../ui/index.jsx'
import { AlmanacPanel } from './AlmanacPanel.jsx'
import { CountdownPanel, FestivalPopup } from './CountdownPanel.jsx'
import { AnchorPopup, YearPicker, MonthPicker } from './Picker.jsx'
import { DayHoverCard } from './DayHoverCard.jsx'
import { useDayHover } from './useDayHover.js'
import { WeatherCard } from './WeatherCard.jsx'
import { createWeatherStore } from '../services/weather.js'
import { WidgetCard } from './WidgetCard.jsx'
import { useWheelMonth } from './useWheelMonth.js'
import { logDebug, errorText } from '@enest/plugin-kit/log'

export const DEFAULTS = {
  weekStart: 1,                 // 0 周日 / 1 周一
  showLunar: true,              // 农历节日
  showSolar: true,              // 公历节日
  showTerm: true,               // 节气
  showInternational: true,      // 国际节日
  showWeather: true,
  accentMode: 'shell',          // shell 跟随壳子 / term 跟随节气
  widgetStyle: 'today',         // today / countdown / mini
  widgetOpen: true,
}

/** 月网格：42 格固定，行高随容器均分；ref 指向外层容器，供滚轮翻月绑定 */
const MonthGrid = forwardRef(function MonthGrid({ cells, head, today, selected, slide, onPick, gridHandlers }, ref) {
  return (
    <div ref={ref} className="grid-wrap">
      <div className="week-head">{head.map(({ day, name, weekend }) => <span key={day} data-weekend={weekend || undefined}>{name}</span>)}</div>
      <div className="grid" data-anim={slide || undefined} style={{ '--slide': `${slide * 12}px` }} {...gridHandlers}>
        {cells.map((cell, index) => (
          <button
            key={cell.key}
            type="button"
            className="day"
            data-outside={cell.outside || undefined}
            data-weekend={(head[index % 7].weekend && cell.tag !== 'work') || undefined}
            data-today={cell.key === toKey(today) || undefined}
            data-selected={cell.key === toKey(selected) || undefined}
            aria-label={[cell.key, cell.sub, cell.tag === 'work' ? '班' : cell.tag === 'rest' ? '休' : ''].filter(Boolean).join(' ')}
            aria-current={cell.key === toKey(today) ? 'date' : undefined}
            aria-pressed={cell.key === toKey(selected)}
            data-date={cell.key}
            onClick={() => onPick({ y: cell.y, m: cell.m, d: cell.d })}
            onKeyDown={event => {
              // 周视图按列移动，跨月后将焦点交给新月份中的目标日期。
              const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]
              if (!delta || event.ctrlKey || event.altKey || event.metaKey) return
              event.preventDefault()
              const target = new Date(cell.y, cell.m - 1, cell.d + delta)
              const next = { y: target.getFullYear(), m: target.getMonth() + 1, d: target.getDate() }
              const grid = event.currentTarget.closest('.grid-wrap')
              onPick(next)
              requestAnimationFrame(() => grid?.querySelector('[data-selected]')?.focus({ preventScroll: true }))
            }}
          >
            <span className="day-num">{cell.d}</span>
            <span className="day-sub" data-kind={cell.subKind || undefined}>{cell.sub}</span>
            {cell.tag && <span className="tag" data-kind={cell.tag}>{cell.tag === 'rest' ? '休' : '班'}</span>}
          </button>
        ))}
      </div>
    </div>
  )
})

export function App({ isForeground }) {
  const kitRef = useRef(null)
  const api = window.enest || window.zapi
  const [mode, setMode] = useState(() => api?.getLaunchMode?.() || new URLSearchParams(location.search).get('mode') || 'shell')
  const [settings, setSettings] = useState(DEFAULTS)
  const [settingsReady, setSettingsReady] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [selected, setSelected] = useState(() => todayKey())
  const cursor = selected
  const [moreAnchor, setMoreAnchor] = useState(null)
  const [dayOpen, setDayOpen] = useState(false)
  const [slide, setSlide] = useState(0)
  const [tick, setTick] = useState(() => Date.now())
  const [picker, setPicker] = useState(null)          // 'year' | 'month' | null
  const [pickerAnchor, setPickerAnchor] = useState(null)
  const [countdownAnchor, setCountdownAnchor] = useState(null)
  const [festivalPopup, setFestivalPopup] = useState(null)  // { festival, anchor }
  const gridRef = useRef(null)
  const quick = mode === 'quick'
  const hoverCtl = useDayHover({ enabled: quick && !dayOpen && !picker && !settingsOpen && !moreAnchor && !countdownAnchor })
  const weatherStore = useMemo(() => createWeatherStore({ load: key => kitRef.current?.load(key, null), save: (key, value) => kitRef.current?.save(key, value) }), [])

  // 分钟级时钟：驱动「当前时辰」高亮与跨日刷新
  useEffect(() => {
    const timer = setInterval(() => setTick(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const kit = PluginKit.create({ title: '中国日历', prefs: true, defaults: DEFAULTS })
    kitRef.current = kit
    kit.onMode(setMode)
    // 界面按需加载时，宿主的进入或离开事件可能已在组件挂载前送达。
    let visible = isForeground()
    const onEnter = () => { visible = true; if (kit.settings.showWeather !== false) weatherStore.start() }
    const onOut = () => { visible = false; weatherStore.stop() }
    const offEnter = api?.onEnter?.(onEnter)
    const offOut = api?.onOut?.(onOut)
    const offSettings = kit.onSettings((value, key) => {
      setSettingsReady(true)
      setSettings({ ...DEFAULTS, ...value })
      if (value.showWeather === false) weatherStore.stop()
      else if (visible && (!key || key === 'showWeather')) weatherStore.start()
    })
    return () => { offEnter?.(); offOut?.(); offSettings(); weatherStore.stop(); kit.destroy() }
  }, [])

  const visibleTypes = useMemo(() => {
    const set = new Set()
    if (settings.showLunar) set.add('lunar')
    if (settings.showSolar) set.add('solar')
    if (settings.showTerm) set.add('term')
    if (settings.showInternational) set.add('international')
    return set
  }, [settings.showLunar, settings.showSolar, settings.showTerm, settings.showInternational])

  const cells = useMemo(() => monthCells(cursor, { startWeekday: settings.weekStart, visibleTypes }), [cursor, settings.weekStart, visibleTypes])
  const head = useMemo(() => weekHead(settings.weekStart), [settings.weekStart])
  const highlights = settings.showTerm ? cells.filter(cell => !cell.outside && cell.info?.term?.isTermDay) : []
  const today = todayKey()
  const diff = diffDays(today, selected)
  const selectedCell = cells.find(cell => cell.key === toKey(selected))
  // 悬停卡按锚点的 data-date 回查格子数据
  const cellFor = anchor => cells.find(cell => cell.key === anchor?.dataset?.date)

  const go = useCallback(delta => {
    setSlide(Math.sign(delta))
    setSelected(current => {
      const next = addMonths(current, delta)
      return next.y < MIN_YEAR || next.y > MAX_YEAR ? current : next
    })
  }, [])
  const prevMonth = useCallback(() => go(-1), [go])
  const nextMonth = useCallback(() => go(1), [go])
  useWheelMonth(gridRef, prevMonth, nextMonth)

  const jumpTo = date => {
    if (date.y < MIN_YEAR || date.y > MAX_YEAR) return
    setSelected({ y: date.y, m: date.m, d: date.d })
  }
  const hovered = hoverCtl.hover?.anchor?.isConnected ? cellFor(hoverCtl.hover.anchor) : null
  const summary = hovered ?? selectedCell
  const almanac = <AlmanacPanel key={toKey(selected)} date={selected} festivals={selectedCell?.festivals ?? []} tick={tick}
    onSelectFestival={(festival, anchor) => setFestivalPopup({ festival, anchor })} />
  const openExternal = async url => {
    try { await api?.shell?.openExternal?.(url) } catch (e) { logDebug('open', `外部链接打开失败（${url}）：${errorText(e)}`) }
  }

  return (
    <div className="cal" data-mode={mode} data-surface={mode}>
      <header className="cal-header">
        <div className="cal-title">
          <button type="button" className="cal-year" aria-label="选择年份" aria-expanded={picker === 'year'}
            onClick={event => { setPickerAnchor(event.currentTarget); setPicker(picker === 'year' ? null : 'year') }}>
            {cursor.y}<span className="cal-unit">年</span>
          </button>
          <button type="button" className="cal-month" aria-label="选择月份" aria-expanded={picker === 'month'}
            onClick={event => { setPickerAnchor(event.currentTarget); setPicker(picker === 'month' ? null : 'month') }}>
            {cursor.m}<span className="cal-unit">月</span>
          </button>
          {diff !== 0 && selectedCell && <span className="cal-diff">{diff > 0 ? `${diff} 天后` : `${-diff} 天前`}</span>}
          <WeatherCard store={weatherStore} enabled={settings.showWeather} />
        </div>
        <div className="cal-nav" role="group" aria-label="日历操作">
          <Button onClick={prevMonth} disabled={cursor.y === MIN_YEAR && cursor.m === 1}>上月</Button>
          <Button onClick={() => jumpTo(todayKey())}>今天</Button>
          <Button onClick={nextMonth} disabled={cursor.y === MAX_YEAR && cursor.m === 12}>下月</Button>
          {quick ? <Button aria-expanded={!!moreAnchor} onClick={event => setMoreAnchor(moreAnchor ? null : event.currentTarget)}>更多</Button> : <>
            <Button pressed={!!countdownAnchor} onClick={event => setCountdownAnchor(countdownAnchor ? null : event.currentTarget)}>节日倒数</Button>
            <Button disabled={!settingsReady} onClick={() => setSettingsOpen(true)}>设置</Button>
          </>}
        </div>
        {moreAnchor && <AnchorPopup className="cal-more" align="right" anchor={moreAnchor} onClose={() => setMoreAnchor(null)}>
          <Button onClick={() => { setCountdownAnchor(moreAnchor); setMoreAnchor(null) }}>节日倒数</Button>
          <Button disabled={!settingsReady} onClick={() => { setSettingsOpen(true); setMoreAnchor(null) }}>设置</Button>
        </AnchorPopup>}
      </header>

      <div className="cal-body">
        <main className="cal-main">
          <MonthGrid ref={gridRef} cells={cells} head={head} today={today} selected={selected} slide={slide} gridHandlers={hoverCtl.gridHandlers}
            onPick={jumpTo} />
          {!quick && highlights.length > 0 && (
            <nav className="month-events" aria-label="本月节气">
              {highlights.map(cell => (
                <button type="button" key={cell.key} title={cell.info.term.name} aria-pressed={cell.key === toKey(selected)} onClick={() => jumpTo(cell)}>
                  <strong>{cell.d} 日</strong>{cell.info.term.name}
                </button>
              ))}
            </nav>
          )}
        </main>
        {quick && (
          <aside className="dock" aria-label="当日信息">
            <Button aria-expanded={dayOpen} onClick={() => setDayOpen(!dayOpen)}>{dayOpen ? '收起当日信息' : '当日信息'}</Button>
            {dayOpen ? almanac : summary?.info ? <div aria-live="polite">
              {summary.key !== selectedCell?.key && <span className="pk-muted">预览 · {summary.key}</span>}
              <DayHoverCard cell={summary} anchor={null} docked maxItems={8} />
            </div> : <span className="pk-muted">请选择日期</span>}
          </aside>
        )}
        {!quick && (
          <div className="cal-side">
            {settings.widgetOpen && (diff !== 0 || settings.widgetStyle !== 'today') && (
              <WidgetCard style={settings.widgetStyle} weather={weatherStore.snapshot().data[weatherStore.snapshot().cities[0]?.id]} />
            )}
            {almanac}
          </div>
        )}
      </div>

      {picker === 'year' && <YearPicker anchor={pickerAnchor} year={cursor.y} onClose={() => setPicker(null)} onPick={y => { go((y - cursor.y) * 12); setPicker(null) }} />}
      {picker === 'month' && <MonthPicker anchor={pickerAnchor} month={cursor.m} onClose={() => setPicker(null)} onPick={m => { go(m - cursor.m); setPicker(null) }} />}
      {festivalPopup && (
        <FestivalPopup festival={festivalPopup.festival} anchor={festivalPopup.anchor} onClose={() => setFestivalPopup(null)} onOpenExternal={openExternal} />
      )}
      {countdownAnchor && (
        <CountdownPanel
          anchor={countdownAnchor}
          onClose={() => setCountdownAnchor(null)}
          visibleTypes={visibleTypes}
          onOpenExternal={openExternal}
        />
      )}
      <CalendarSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} settings={settings} onChange={(key, value) => kitRef.current?.setPref(key, value)} />
    </div>
  )
}
