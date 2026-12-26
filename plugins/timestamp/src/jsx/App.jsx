/** 转换、批量与日期计算共用时区和单位，窗口收窄时保留当前输入与时钟。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, SettingsGear } from '../ui/index.jsx'
import { pkIcon } from '@enest/plugin-kit/icons'
import { parseTime, timeRows, formatZoned, formatTemplates, durationText, zoneOffsetText } from '../js/core.mjs'
import { SettingsDialog } from './SettingsDialog.jsx'

const api = window.enest || window.zapi
const WORLD_KEY = 'timestamp.worldZones.v1'
const RECENT_KEY = 'timestamp.recents.v1'

export function App() {
  const kitRef = useRef(null)
  const inputRef = useRef(null)
  const zoneAddRef = useRef(null)
  const workspaceRef = useRef(null)
  const paneRef = useRef(null)

  const [mode, setMode] = useState(() => api?.getLaunchMode?.() || new URLSearchParams(location.search).get('mode') || 'shell')
  const [tab, setTab] = useState('convert')
  const [clockOpen, setClockOpen] = useState(false)
  const [input, setInput] = useState('')
  const [unit, setUnit] = useState('auto')
  const [zone, setZone] = useState('Asia/Shanghai')
  const [paused, setPaused] = useState(false)
  const [rows, setRows] = useState([])
  const [selected, setSelected] = useState(0)
  const [error, setError] = useState('')
  const [templates, setTemplates] = useState([])
  const [clock, setClock] = useState('--:--:--')
  const [clockZone, setClockZone] = useState('--')
  const [clockOffset, setClockOffset] = useState('')
  const [nowSec, setNowSec] = useState('--')
  const [nowMs, setNowMs] = useState('--')
  const [dateText, setDateText] = useState('')
  const [worldZones, setWorldZones] = useState([])
  const [zoneAdd, setZoneAdd] = useState('')
  const [batchInput, setBatchInput] = useState('')
  const [batchFormat, setBatchFormat] = useState('date')
  const [batchResult, setBatchResult] = useState('')
  const [dateStart, setDateStart] = useState('')
  const [dateEnd, setDateEnd] = useState('')
  const [dateResult, setDateResult] = useState('')
  const [dateAddStart, setDateAddStart] = useState('')
  const [dateOffset, setDateOffset] = useState('+1d')
  const [addResult, setAddResult] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settings, setSettings] = useState({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, defaultUnit: 'auto', batchFormat: 'date' })

  const nowRef = useRef(Date.now())
  /* 日期框正在被编辑时不回写，否则每敲一个字符就被时间戳框的结果覆盖。 */
  const dateEditingRef = useRef(false)
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  const visibleRef = useRef(true)
  const timerRef = useRef(null)
  const stateRef = useRef({})
  stateRef.current = { input, unit, zone, rows, selected, dateStart, dateEnd, dateAddStart, dateOffset, batchFormat, batchInput, worldZones, zoneAddText: zoneAdd }

  const copy = useCallback((text) => {
    return kitRef.current.copy(text).catch((error) => {
      kitRef.current.toast(error.message, 'error')
      return false
    })
  }, [])

  const saveText = useCallback((name, content) => {
    return kitRef.current.saveText(name, content).catch((error) => {
      kitRef.current.toast(error.message, 'error')
      return null
    })
  }, [])

  /* —— 收藏 / 历史转换（等价原 remember/loadRecents） —— */
  const recentsRef = useRef([])
  const remember = useCallback((expr, value) => {
    if (!expr || /^(now|现在)$/i.test(expr)) return
    recentsRef.current = recentsRef.current.filter((r) => r.expr !== expr)
    recentsRef.current.unshift({ expr, value, at: Date.now() })
    recentsRef.current = recentsRef.current.slice(0, 20)
    kitRef.current?.save(RECENT_KEY, recentsRef.current).catch(() => {})
  }, [])

  /* —— 结果行 + 格式模板（等价原 render/paint/renderTemplates） —— */
  const render = useCallback(() => {
    const s = stateRef.current
    try {
      const ms = parseTime(s.input, s.unit, s.zone, nowRef.current)
      const nextRows = timeRows(ms, s.zone, nowRef.current)
      setRows(nextRows)
      if (!dateEditingRef.current) setDateText(formatZoned(ms, s.zone))
      setError('')
      setTemplates(formatTemplates(ms, s.zone, nowRef.current))
    } catch (e) {
      setRows([])
      setTemplates([])
      setError(e instanceof RangeError ? '未知时区，请使用 Asia/Shanghai 等 IANA 名称' : e.message)
    }
  }, [])

  /* —— 时钟心跳（等价原 tick/start） —— */
  const tick = useCallback(() => {
    const s = stateRef.current
    const now = Date.now()
    if (!pausedRef.current) nowRef.current = now
    try {
      const zoned = formatZoned(nowRef.current, s.zone)
      setClock(zoned)
      setClockZone(s.zone)
      setClockOffset(zoneOffsetText(nowRef.current, s.zone))
      setNowSec(String(Math.floor(nowRef.current / 1000)))
      setNowMs(String(nowRef.current))
      if (!s.input.trim() || /^(now|现在)$/i.test(s.input.trim())) render()
    } catch {
      /* 转换器已展示无效时区错误 */
    }
  }, [render])

  const start = useCallback(() => {
    clearInterval(timerRef.current)
    if (visibleRef.current && !pausedRef.current) timerRef.current = setInterval(tick, 1000)
    tick()
  }, [tick])

  /* —— 添加世界时钟时区（等价原 addWorldZone） —— */
  const addWorldZone = useCallback(() => {
    const value = stateRef.current.zoneAddText?.trim()
    if (!value) return
    try {
      formatZoned(nowRef.current, value)
    } catch {
      kitRef.current.toast('未知时区，请使用 IANA 名称', 'error')
      return
    }
    if (value === stateRef.current.zone || stateRef.current.worldZones.includes(value)) {
      kitRef.current.toast('该时区已在列表中', 'info')
      setZoneAdd('')
      return
    }
    setWorldZones((prev) => {
      const next = [...prev, value].slice(-6)
      kitRef.current?.save(WORLD_KEY, next).catch(() => {})
      return next
    })
    setZoneAdd('')
  }, [])

  /* —— 批量（等价原 batch-run/copy/save） —— */
  const runBatch = useCallback(() => {
    const lines = stateRef.current.batchInput.split(/\r?\n/).filter((v) => v.trim())
    if (lines.length > 1000) return kitRef.current.toast('每批最多 1000 行', 'warn')
    const snapshot = Date.now()
    const result = lines
      .map((line) => {
        try {
          const ms = parseTime(line, stateRef.current.unit, stateRef.current.zone, snapshot),
            f = stateRef.current.batchFormat
          return (
            line +
            '\t' +
            (f === 'iso'
              ? new Date(ms).toISOString()
              : f === 's'
                ? Math.floor(ms / 1000)
                : f === 'ms'
                  ? ms
                  : formatZoned(ms, stateRef.current.zone))
          )
        } catch (e) {
          return line + '\t错误：' + e.message
        }
      })
      .join('\n')
    setBatchResult(result)
  }, [])

  /* —— 日期计算（等价原 dateDiff/dateAdd，随输入实时） —— */
  const dateDiff = useCallback(() => {
    const s = stateRef.current
    try {
      const start = parseTime(s.dateStart, s.unit, s.zone, nowRef.current)
      const end = parseTime(s.dateEnd, s.unit, s.zone, nowRef.current)
      const diff = end - start
      setDateResult(durationText(diff) + '\n' + diff + ' 毫秒 / ' + (diff / 3600000).toFixed(4) + ' 小时')
    } catch (e) {
      setDateResult(e.message)
    }
  }, [])

  const dateAdd = useCallback(() => {
    const s = stateRef.current
    try {
      const offset = s.dateOffset.trim()
      if (!/^[+-]?\d+(?:\.\d+)?[smhdw]$/i.test(offset)) throw new Error('偏移使用 +1d、-2h 或 +30m')
      const baseText = s.dateAddStart.trim() || s.dateStart
      const start = parseTime(baseText, s.unit, s.zone, nowRef.current)
      const end = parseTime(offset, 'auto', s.zone, start)
      setAddResult(formatZoned(end, s.zone) + '\n' + end + ' 毫秒')
    } catch (e) {
      setAddResult(e.message)
    }
  }, [])

  /* —— 键盘选择（等价原 quick onAction next/prev 语义，输入框 ↑ ↓） —— */
  const move = useCallback((delta) => {
    setSelected((prev) => Math.max(0, Math.min(stateRef.current.rows.length - 1, prev + delta)))
  }, [])

  useEffect(() => {
    setClockOpen(false)
    workspaceRef.current?.scrollTo(0, 0)
    paneRef.current?.scrollTo(0, 0)
  }, [mode, tab])

  useEffect(() => {
    paneRef.current?.querySelector('.result-row.selected')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  /* —— 生命周期：PluginKit 一次初始化 + latest-ref 桥接 —— */
  const renderRef = useRef(render)
  renderRef.current = render
  const tickRef = useRef(tick)
  tickRef.current = tick
  const moveRef = useRef(move)
  moveRef.current = move
  const startRef = useRef(start)
  startRef.current = start
  const copyRef = useRef(copy)
  copyRef.current = copy

  useEffect(() => {
    const kit = PluginKit.create({
      title: '时间戳',
      quickPlaceholder: '时间戳、日期或 +30m',
      height: 480,
      prefs: true,
      defaults: {
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        defaultUnit: 'auto',
        batchFormat: 'date',
      },
      onQuery(value) {
        setInput(value)
      },
      onAction(action) {
        if (action === 'submit') {
          const row = stateRef.current.rows[stateRef.current.selected]
          if (row) copyRef.current(row.value)
        } else if (action === 'clear') {
          setInput('')
        } else {
          moveRef.current(action === 'next' ? 1 : -1)
        }
      },
    })
    kitRef.current = kit
    setMode(kit.mode)
    const offMode = kit.onMode(setMode)
    let alive = true
    void (async () => {
      await kit.ready
      if (!alive) return
      setSettings({ ...kit.settings })
      let tz = kit.settings.timeZone || 'UTC'
      try {
        formatZoned(nowRef.current, tz)
      } catch {
        tz = 'UTC'
        kit.toast('默认时区无效，已使用 UTC', 'warn')
      }
      setZone(tz)
      setUnit(kit.settings.defaultUnit || 'auto')
      setBatchFormat(kit.settings.batchFormat || 'date')
      const savedZones = await kit.load(WORLD_KEY, [])
      if (!alive) return
      if (Array.isArray(savedZones)) setWorldZones(savedZones.filter((z) => typeof z === 'string' && safeZone(() => Boolean(formatZoned(nowRef.current, z)), false)).slice(0, 6))
      const saved = await kit.load(RECENT_KEY, [])
      if (!alive) return
      if (Array.isArray(saved)) recentsRef.current = saved.filter((r) => r && r.expr).slice(0, 20)
      setDateStart(formatZoned(nowRef.current, tz))
      setDateEnd(formatZoned(nowRef.current + 86400000, tz))
      kit.onSettings((next) => {
        setSettings({ ...next })
        setZone(next.timeZone || 'UTC')
        setUnit(next.defaultUnit || 'auto')
        setBatchFormat(next.batchFormat || 'date')
      })
    })()
    api?.onOut?.(() => {
      visibleRef.current = false
      clearInterval(timerRef.current)
    })
    api?.onDestroy?.(() => clearInterval(timerRef.current))
    api?.onEnter?.(({ payload }) => {
      visibleRef.current = true
      const text = typeof payload === 'string' ? payload : payload?.text
      if (text) {
        setInput(text)
        setTab('convert')
      }
      startRef.current()
    })
    return () => {
      alive = false
      offMode()
      clearInterval(timerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    start()
  }, [mode, paused, start])

  /* —— 输入/单位/时区变化 → 重新渲染（等价原 oninput/onchange） —— */
  useEffect(() => {
    render()
  }, [input, unit, zone, render])

  /* —— 时区变化 → 心跳刷新 —— */
  useEffect(() => {
    tick()
  }, [zone, tick])

  /* —— 日期计算实时（等价原 input 监听） —— */
  useEffect(() => {
    dateDiff()
  }, [dateStart, dateEnd, unit, zone, dateDiff])
  useEffect(() => {
    dateAdd()
  }, [dateAddStart, dateStart, dateOffset, unit, zone, dateAdd])

  const pauseToggle = () => {
    setPaused((value) => !value)
  }

  /* 双向转换：把日期框的内容解析回时间戳框。日期框为空时反过来，用当前时间戳填满它。 */
  const swapDirection = () => {
    try {
      if (dateText.trim()) {
        const ms = parseTime(dateText, unit, zone, nowRef.current)
        setInput(unit === 'ms' ? String(ms) : String(Math.floor(ms / 1000)))
      } else {
        const ms = parseTime(input, unit, zone, nowRef.current)
        setDateText(formatZoned(ms, zone))
      }
    } catch {
      kitRef.current?.toast('无法识别这个日期', 'warn')
    }
  }

  return (
    <main className="time-studio">
      <header>
        <span className="live-dot" id="live-dot" aria-hidden="true" data-state={paused ? 'paused' : 'running'}></span>
        <span id="live-state" className="live-label">{paused ? '时钟已暂停' : '时钟运行中'}</span>
        <time className="mono quick-only" title={clock}>{clock.slice(-8)}</time>
        <nav role="tablist" aria-label="功能区">
          <button type="button" data-tab="convert" role="tab" aria-selected={tab === 'convert'} onClick={() => setTab('convert')}>转换</button>
          <button type="button" data-tab="batch" role="tab" aria-selected={tab === 'batch'} onClick={() => setTab('batch')}>批量</button>
          <button type="button" data-tab="date" role="tab" aria-selected={tab === 'date'} onClick={() => setTab('date')}>日期计算</button>
        </nav>
        <Button id="pause" variant="ghost" size="sm" pressed={paused} onClick={pauseToggle}>{paused ? '继续' : '暂停'}</Button>
        <SettingsGear className="pk-set-inline" onClick={() => setSettingsOpen(true)} />
      </header>
      <div ref={workspaceRef} className="workspace">
        <section ref={paneRef} className="pane-scroll">
          <aside className="clock-panel" data-expanded={clockOpen}>
            <div className="clock-meta">
              <p className="eyebrow">当前时间</p>
              <time id="clock"><span>{clock.slice(0, 10)}</span> {clock.slice(11)}</time>
              <span id="clock-zone">{clockZone}</span>
              <span id="clock-offset" className="pk-badge-mini">{clockOffset}</span>
              <button
                id="use-now"
                type="button"
                className="ghost-wide"
                title="把当前时间填进转换框"
                onClick={() => {
                  nowRef.current = Date.now()
                  setInput(String(unit === 'ms' ? nowRef.current : Math.floor(nowRef.current / 1000)))
                  setSelected(0)
                  setTab('convert')
                  tick()
                }}
              >
                使用当前时间
              </button>
            </div>
            <details className="world">
              <summary className="eyebrow">时区速览</summary>
              <div id="world-clocks">
                {[zone, ...worldZones.filter((z) => z !== zone)].map((z) => (
                  <div key={z} className={'world-row' + (z === zone ? ' primary' : '')}>
                    <button
                      type="button"
                      className="world-name"
                      title={z + ' · 点击设为转换时区'}
                      onClick={() => {
                        setZone(z)
                        renderRef.current()
                        tickRef.current()
                      }}
                    >
                      {z.split('/').pop().replace(/_/g, ' ')}
                    </button>
                    <span className="world-right">
                      <time className="mono">{safeZone(() => formatZoned(nowRef.current, z), '').slice(11)}</time>
                      <span className="world-offset">{safeZone(() => zoneOffsetText(nowRef.current, z), '').replace('UTC', '')}</span>
                    </span>
                    <button
                      type="button"
                      className="world-del"
                      aria-label={'移除 ' + z}
                      tabIndex={z === zone ? -1 : 0}
                      onClick={() => {
                        if (z === zone) return
                        setWorldZones((prev) => {
                          const next = prev.filter((x) => x !== z)
                          kitRef.current?.save(WORLD_KEY, next).catch(() => {})
                          return next
                        })
                      }}
                    >
                      <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('close', 13) }} />
                    </button>
                  </div>
                ))}
              </div>
              <div className="zone-picker">
                <input
                  id="zone-add"
                  ref={zoneAddRef}
                  list="zones"
                  placeholder="添加时区，如 Asia/Tokyo"
                  aria-label="添加时区"
                  value={zoneAdd}
                  onChange={(e) => setZoneAdd(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addWorldZone()
                    }
                  }}
                />
                <button id="zone-add-btn" type="button" aria-label="添加时区" onClick={addWorldZone}>添加</button>
              </div>
            </details>
          </aside>
          <section className="converter" data-page="convert" hidden={tab !== 'convert'}>
            <div className="swap">
              <label className="swap-field">
                <span className="swap-label">时间戳</span>
                <input
                  id="input"
                  ref={inputRef}
                  className="swap-input mono"
                  aria-label="时间戳"
                  placeholder={nowSec === '--' ? '如 1766000000' : `${nowSec}（当前）`}
                  autoComplete="off"
                  spellCheck="false"
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      e.preventDefault()
                      move(e.key === 'ArrowDown' ? 1 : -1)
                    } else if (e.key === 'Enter') {
                      const row = stateRef.current.rows[selected]
                      if (row) {
                        copy(row.value)
                        remember(stateRef.current.input.trim(), row.value)
                        setSelected(stateRef.current.selected)
                      }
                    }
                  }}
                />
              </label>
              <button type="button" className="swap-button" aria-label="交换方向" title="交换方向" onClick={swapDirection}>
                <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('convert', 16) }} />
              </button>
              <label className="swap-field">
                <span className="swap-label">日期</span>
                <input
                  className="swap-input mono"
                  aria-label="日期时间"
                  placeholder="输入日期，回车反算时间戳"
                  autoComplete="off"
                  spellCheck="false"
                  value={dateText}
                  onChange={(event) => setDateText(event.target.value)}
                  onFocus={() => { dateEditingRef.current = true }}
                  onBlur={() => {
                    dateEditingRef.current = false
                    try {
                      const ms = parseTime(dateText, unit, zone, nowRef.current)
                      setInput(unit === 'ms' ? String(ms) : String(Math.floor(ms / 1000)))
                    } catch { /* 未输完时保留原值 */ }
                  }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return
                    if (event.key === 'Enter') event.currentTarget.blur()
                  }}
                />
              </label>
            </div>
            <div className="query">
              <div className="options">
                <label>
                  单位
                  <select id="unit" value={unit} onChange={(e) => setUnit(e.target.value)}>
                    <option value="auto">自动</option>
                    <option value="s">秒</option>
                    <option value="ms">毫秒</option>
                  </select>
                </label>
                <label>
                  时区
                  <input id="zone" list="zones" aria-label="目标时区" value={zone} onChange={(e) => setZone(e.target.value)} />
                </label>
              </div>
              <p id="error" role="alert">{error}</p>
            </div>
            <div id="results" className="results" role="region" aria-label="转换结果" tabIndex={-1}>
              {rows.map((row, i) => (
                <button
                  key={row.label + String(i)}
                  type="button"
                  className={'result-row' + (i === selected ? ' selected' : '')}
                  onClick={() => {
                    setSelected(i)
                    copy(row.value)
                    remember(stateRef.current.input.trim(), row.value)
                  }}
                >
                  <span className="label">{row.label}</span>
                  <span className="value mono">{row.value}</span>
                  {/* 整行是复制按钮，行尾只放图形提示；读屏靠行内文字 */}
                  <span className="copy-hint" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('copy', 14) }} />
                </button>
              ))}
            </div>
            <details className="conversion-extras">
              <summary className="eyebrow">时间预设<span className="shell-only">与格式模板</span></summary>
              <div className="presets">
                {[
                  ['-1h', '一小时前'],
                  ['+30m', '半小时后'],
                  ['+1d', '一天后'],
                ].map(([value, label]) => (
                  <button key={value} type="button" data-relative={value} onClick={() => {
                    setInput(value)
                    nowRef.current = Date.now()
                    renderRef.current()
                    document.getElementById('results')?.focus()
                  }}>{label}</button>
                ))}
              </div>
              <div className="templates">
                <p className="eyebrow">格式模板</p>
                <div id="template-grid" className="template-grid">
                  {templates.map((template) => (
                    <button key={template.label} type="button" className="template-card" onClick={() => {
                      copy(template.value)
                      remember(stateRef.current.input.trim(), template.value)
                    }}>
                      <span className="t-label">{template.label}</span>
                      <span className="t-value mono">{template.value}</span>
                    </button>
                  ))}
                </div>
              </div>
            </details>
          </section>
          <section className="batch" data-page="batch" hidden={tab !== 'batch'}>
            <div className="section-title">
              <h2>逐行转换</h2>
              <select id="batch-format" aria-label="输出格式" value={batchFormat} onChange={(e) => setBatchFormat(e.target.value)}>
                <option value="date">所选时区日期</option>
                <option value="iso">ISO UTC</option>
                <option value="s">Unix 秒</option>
                <option value="ms">Unix 毫秒</option>
              </select>
            </div>
            <textarea
              id="batch-input"
              placeholder="每行一个时间戳或日期，沿用转换页的单位和时区"
              aria-label="批量输入"
              value={batchInput}
              onChange={(e) => setBatchInput(e.target.value)}
            ></textarea>
            <div className="actions">
              <button id="batch-run" type="button" className="pk-btn primary" onClick={runBatch}>转换</button>
              <button id="batch-copy" type="button" className="pk-iconbtn" hidden={!batchResult}
                aria-label="复制结果" title="复制结果" onClick={() => batchResult && copy(batchResult)}
                dangerouslySetInnerHTML={{ __html: pkIcon('copy') }} />
              <button
                id="batch-save"
                type="button"
                className="pk-btn"
                hidden={!batchResult}
                onClick={() => batchResult && saveText('timestamps.tsv', '输入\t结果\n' + batchResult)}
              >
                导出 TSV
              </button>
            </div>
            <pre id="batch-output" aria-live="polite">{batchResult || '先输入需要转换的内容'}</pre>
          </section>
          <section className="date-math" data-page="date" hidden={tab !== 'date'}>
            <h2>时间差</h2>
            <div className="field-grid">
              <label>起点<input id="date-start" placeholder="2026-10-13 09:00:00" value={dateStart} onChange={(e) => setDateStart(e.target.value)} /></label>
              <label>终点<input id="date-end" placeholder="2026-10-14 18:30:00" value={dateEnd} onChange={(e) => setDateEnd(e.target.value)} /></label>
            </div>
            <button id="date-diff" type="button" className="pk-btn primary" onClick={dateDiff}>计算间隔</button>
            <output id="date-result" aria-live="polite">{dateResult}</output>
            <p className="note">按所选时区解析；1 天为精确 24 小时，DST 跳变日按真实秒数计。</p>
            <hr />
            <h2>日期加减</h2>
            <div className="field-grid">
              <label>起点<input id="date-add-start" placeholder="同上，默认使用时间差起点" value={dateAddStart} onChange={(e) => setDateAddStart(e.target.value)} /></label>
              <label>偏移<input id="date-offset" value={dateOffset} placeholder="+1d / -2h / +30m" onChange={(e) => setDateOffset(e.target.value)} /></label>
            </div>
            <output id="add-result" aria-live="polite">{addResult}</output>
            <div className="actions">
              <button id="date-add" type="button" className="pk-btn primary" onClick={dateAdd}>计算偏移</button>
              <button id="add-copy" type="button" className="pk-iconbtn"
                aria-label="复制偏移结果" title="复制偏移结果" onClick={() => copy(addResult)}
                dangerouslySetInnerHTML={{ __html: pkIcon('copy') }} />
            </div>
          </section>
        </section>
      </div>
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChange={(key, value) => {
          setSettings((prev) => ({ ...prev, [key]: value }))
          kitRef.current?.setPref(key, value)
          if (key === 'timeZone') setZone(value || 'UTC')
          if (key === 'defaultUnit') setUnit(value || 'auto')
          if (key === 'batchFormat') setBatchFormat(value || 'date')
        }}
      />
    </main>
  )
}

/** 时区渲染容错：无效时区返回 fallback（等价原 try/catch 心跳容错） */
function safeZone(fn, fallback) {
  try {
    return fn()
  } catch {
    return fallback
  }
}
