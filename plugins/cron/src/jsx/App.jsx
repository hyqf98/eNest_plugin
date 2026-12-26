/**
 * Cron 工具主界面：表达式编辑、预设与执行时间预览。
 * 工具栏和设置共用预览偏好，表达式解析与时间计算由 core.mjs 提供。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import { pkIcon } from '@enest/plugin-kit/icons'
import {
  DOMAINS,
  expandExpression,
  PRESETS,
  FIELD_CHIPS,
  parseExpression,
  nextFire,
  describe,
  parseCrontabLine,
} from '../js/core.mjs'
const PRESET_KEY = 'cron_presets_v1'
const TZ_KEY = 'cron_tz_preview'
const COUNT_KEY = 'cron_preview_count'
const pad = (n) => String(n).padStart(2, '0')
const { SettingsFrame, SettingsGroup, SettingsSelect } = createToolSettings(React, UI)
const { MoreMenu } = UI
const PREVIEW_COUNTS = [5, 10, 20]

function readDraft(expression, withSeconds) {
  const expanded = expandExpression(expression, withSeconds)
  const fields = expanded ? expanded.split(/\s+/) : []
  return { expression, withSeconds: withSeconds ?? fields.length === 6, fields }
}

const initialDraft = readDraft('*/5 * * * *')

function usePreview(expression, withSeconds, previewCount) {
  const [now, setNow] = useState(Date.now)
  const [revision, refresh] = useState(0)
  const preview = useMemo(() => {
    try {
      const schedule = parseExpression(expression, { withSeconds })
      const fireRows = nextFire(schedule, new Date(), previewCount)
      return { schedule, fireRows, humanize: describe(schedule) }
    } catch (error) {
      return { errorMessage: error.message, humanize: '' }
    }
  }, [expression, withSeconds, previewCount, revision])

  useEffect(() => {
    if (!preview.fireRows) return
    const due = preview.fireRows[0].getTime()
    let timer
    function tick() {
      clearTimeout(timer)
      if (document.hidden) return
      const time = Date.now()
      setNow(time)
      const remaining = due - time
      if (remaining <= 0) refresh(value => value + 1)
      else timer = setTimeout(tick, Math.min(remaining, remaining <= 90000 ? 1000 : 30000))
    }
    tick()
    document.addEventListener('visibilitychange', tick)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', tick) }
  }, [preview])
  return { ...preview, now }
}

export function App() {
  const kitRef = useRef(null)

  const [{ expression, withSeconds, fields }, setDraft] = useState(initialDraft)
  const [previewCount, setPreviewCount] = useState(10)
  const [timezone, setTimezone] = useState('local')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [preferencesReady, setPreferencesReady] = useState(false)
  const [userPresets, setUserPresets] = useState([])
  const [savingPresets, setSavingPresets] = useState(false)
  const [crontabText, setCrontabText] = useState('')
  const [crontabStatus, setCrontabStatus] = useState('')
  const order = withSeconds ? DOMAINS : DOMAINS.slice(1)
  const { schedule, errorMessage, humanize, fireRows, now } = usePreview(expression, withSeconds, previewCount)

  const utcMode = timezone === 'UTC'
  const formatLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}${withSeconds ? ':' + pad(d.getSeconds()) : ''}`
  const formatUtc = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${withSeconds ? ':' + pad(d.getUTCSeconds()) : ''}`
  function countdown(ms) {
    if (ms < 0) return '已过期'
    const s = Math.ceil(ms / 1000)
    if (s < 90) return `${s} 秒`
    const m = Math.round(s / 60)
    if (m < 90) return `${m} 分钟`
    const h = Math.round(m / 60)
    if (h < 48) return `${h} 小时`
    const dayCount = Math.round(h / 24)
    if (dayCount < 60) return `${dayCount} 天`
    return `${(dayCount / 365).toFixed(1)} 年`
  }

  useEffect(() => {
    document.title = schedule ? `Cron · ${expression}` : 'Cron 工具'
  }, [expression, schedule])

  const presetsRef = useRef(null)
  const [showPresets, setShowPresets] = useState(true)
  const movePresets = direction => {
    const strip = presetsRef.current
    if (strip) strip.scrollBy({ left: direction * Math.max(128, strip.clientWidth - 130) })
  }

  /* ── 域构建器联动（等价原 syncExpressionFromFields / chip 点击 / 手动输入） ── */
  function setField(index, value) {
    const next = Array.from({ length: Math.max(fields.length, order.length) }, (_, position) =>
      index === position ? value.replace(/\s/g, '') : fields[position] ?? '*')
    setDraft({ expression: next.map(field => field || '*').join(' '), withSeconds, fields: next })
  }

  function switchMode(seconds) {
    if (seconds === withSeconds) return
    if (!schedule) { setDraft(readDraft(expression, seconds)); return }
    const next = seconds ? ['0', ...fields] : fields.slice(1)
    setDraft(readDraft(next.map(field => field || '*').join(' '), seconds))
  }

  async function updatePreview(key, value) {
    const kit = kitRef.current
    if (!kit || !preferencesReady) return
    try {
      await kit.save(key, String(value))
      await kit.flush()
      if (kitRef.current !== kit) return
      if (key === TZ_KEY) setTimezone(value)
      else setPreviewCount(Number(value))
    } catch {
      kit.toast('无法保存 Cron 预览设置', 'error')
    }
  }

  /* ── 预设（storage 复用 PRESET_KEY 契约） ── */
  async function persistPresets(rows, message) {
    const kit = kitRef.current
    if (!kit || !preferencesReady || savingPresets) return
    setSavingPresets(true)
    try {
      await kit.save(PRESET_KEY, rows)
      await kit.flush()
      if (kitRef.current !== kit) return
      setUserPresets(rows)
      if (message) kit.toast(message, 'success')
    } catch {
      if (kitRef.current === kit) kit.toast('预设保存失败，请重试', 'error')
    } finally {
      if (kitRef.current === kit) setSavingPresets(false)
    }
  }

  const onPresetClick = preset => setDraft(readDraft(preset.expr))

  function savePreset() {
    if (!schedule) return
    const source = withSeconds ? schedule.raw : expression.trim()
    const preset = { name: humanize.slice(0, 30) || source, expr: source }
    const rows = [preset, ...userPresets.filter(item => item.expr !== source)].slice(0, 100)
    void persistPresets(rows, '已保存到预设库')
  }

  /* ── crontab（等价原 parse/export） ── */
  const parseCrontab = useCallback(() => {
    const lines = crontabText.split('\n')
    const parsed = []
    const errors = []
    for (const [i, line] of lines.entries()) {
      if (!line.trim()) continue
      try {
        const expr = parseCrontabLine(line)
        if (expr) {
          parseExpression(expr, { withSeconds: expr.split(/\s+/).length === 6 })
          parsed.push({ line: i + 1, expr })
        }
      } catch (e) {
        errors.push(`第 ${i + 1} 行：${e.message}`)
      }
    }
    if (errors.length) {
      setCrontabStatus(errors.slice(0, 3).join('；'))
      kitRef.current?.toast(errors[0], 'error')
      return
    }
    if (!parsed.length) {
      setCrontabStatus('没有可解析的行（空行与注释会被跳过）')
      return
    }
    const first = parsed[0]
    setDraft(readDraft(first.expr))
    setCrontabStatus(`已解析 ${parsed.length} 行，构建器载入第 ${first.line} 行`)
    kitRef.current?.toast(`已载入第 ${first.line} 行表达式`, 'success')
  }, [crontabText])

  const exportCrontab = useCallback(() => {
    if (!schedule) return
    const body = crontabText.trimEnd()
    const exists = body.split('\n').some(line => {
      try { return parseCrontabLine(line) === schedule.raw } catch { return false }
    })
    const entry = `${withSeconds ? schedule.raw : expression.trim()}  # ${humanize}`
    const output = exists ? body : [body, entry].filter(Boolean).join('\n')
    kitRef.current?.copy(output).catch(error => kitRef.current?.toast(error.message, 'error'))
  }, [crontabText, expression, humanize, schedule, withSeconds])

  /* ── Quick / 初始化（latest-ref 桥接；hooks 规则：effect 在条件 return 之前） ── */
  const copyRef = useRef(null)
  copyRef.current = () => {
    if (schedule) kitRef.current?.copy(expression.trim()).catch(error => kitRef.current?.toast(error.message, 'error'))
  }

  useEffect(() => {
    const kit = window.PluginKit.create({
      title: 'Cron 工具',
      quickPlaceholder: '粘贴 cron 表达式，即时解析并预览执行时间',
      height: 460,
      defaults: { withSeconds: false, timezone: 'local', previewCount: '10' },
      onQuery: value => setDraft(readDraft(String(value))),
      onAction: action => { if (action === 'submit') copyRef.current() },
    })
    kitRef.current = kit
    let alive = true
    void (async () => {
      await kit.ready
      if (!alive) return
      const [saved, savedZone, rawCount] = await Promise.all([
        kit.load(PRESET_KEY, null), kit.load(TZ_KEY, kit.settings.timezone), kit.load(COUNT_KEY, kit.settings.previewCount),
      ])
      if (!alive) return
      if (Array.isArray(saved)) setUserPresets(saved.slice(0, 100))
      if (kit.settings.withSeconds === true) setDraft(current => current === initialDraft ? readDraft(`0 ${current.expression}`) : current)
      if (savedZone === 'UTC') setTimezone('UTC')
      const savedCount = Number(rawCount)
      setPreviewCount(PREVIEW_COUNTS.includes(savedCount) ? savedCount : 10)
      setPreferencesReady(true)
    })().catch(() => { if (alive) kit.toast('无法读取 Cron 设置', 'error') })
    return () => { alive = false; kit.destroy(); if (kitRef.current === kit) kitRef.current = null }
  }, [])

  return (
    <main className="cron-app">
      <section className="workbench">
        {/* 常用规则按时间横向浏览，可收起给表达式与预览腾出高度。 */}
        <section className="presets shell-only" id="presets" aria-label="预设库">
          <div className="presets-head">
            <button className="preset-toggle" type="button" aria-expanded={showPresets} aria-controls="preset-list"
              onClick={() => setShowPresets(value => !value)}>预设库
              <span dangerouslySetInnerHTML={{ __html: pkIcon(showPresets ? 'chevronUp' : 'chevronDown', 14) }} />
            </button>
            <span className="hint" id="preset-source">{userPresets.length ? `自定义 ${userPresets.length}` : `内置 ${PRESETS.length}`}</span>
          </div>
          <ul ref={presetsRef} id="preset-list" className="preset-list" hidden={!showPresets}>
            {PRESETS.map((p, i) => (
              <li key={`b${i}`} data-preset={`b${i}`}>
                <button type="button" className="preset-action" title={p.expr} aria-pressed={p.expr === expression.trim()} onClick={() => onPresetClick(p)}>
                  <span className="name">{p.name}</span><span className="expr">{p.expr}</span>
                </button>
              </li>
            ))}
            {userPresets.map((p, i) => (
              <li key={`u${i}`} data-preset={`u${i}`}>
                <button type="button" className="preset-action" title={p.expr} aria-pressed={p.expr === expression.trim()} onClick={() => onPresetClick(p)}>
                  <span className="name">{p.name}</span><span className="expr">{p.expr}</span>
                </button>
                <button type="button" className="del" data-del-preset={i} aria-label={`删除 ${p.name}`} disabled={savingPresets}
                  onClick={() => void persistPresets(userPresets.filter(item => item !== p))}>×</button>
              </li>
            ))}
          </ul>
          <div className="presets-foot">
            {showPresets && <>
              <button type="button" className="pk-iconbtn" aria-label="上一组预设" onClick={() => movePresets(-1)} dangerouslySetInnerHTML={{ __html: pkIcon('chevronLeft') }} />
              <button type="button" className="pk-iconbtn" aria-label="下一组预设" onClick={() => movePresets(1)} dangerouslySetInnerHTML={{ __html: pkIcon('chevronRight') }} />
            </>}
            <button id="preset-save" type="button" disabled={!schedule || !preferencesReady || savingPresets} onClick={savePreset}>保存当前为预设</button>
            <MoreMenu
              ariaLabel="预设库操作"
              items={[
                { key: 'reset', label: '恢复内置', disabled: !userPresets.length || savingPresets, onSelect: () => void persistPresets([], '已恢复内置预设') },
              ]}
            />
          </div>
        </section>

        <section className="builder">
          {/* 表达式行 */}
          <div className="field">
            <div className="expression-head">
              <label htmlFor="expression">Cron 表达式</label>
              <div className="toolbar pk-float-tools" id="seconds-switch" role="group" aria-label="表达式选项">
                <button id="mode-5" type="button" className={withSeconds ? '' : 'active'} aria-pressed={!withSeconds}
                  onClick={() => switchMode(false)}>5 域</button>
                <button id="mode-6" type="button" className={withSeconds ? 'active' : ''} aria-pressed={withSeconds}
                  onClick={() => switchMode(true)}>6 域（秒）</button>
                <UI.SettingsGear className="pk-set-inline" onClick={() => setSettingsOpen(true)} />
              </div>
            </div>
            <div className="expr-row">
              <input id="expression" className="mono" spellCheck="false" placeholder={withSeconds ? '0 */5 * * * *' : '*/5 * * * *'}
                aria-invalid={!!errorMessage} aria-describedby={errorMessage ? 'expr-error' : 'humanize'}
                value={expression} onInput={event => setDraft(readDraft(event.target.value, withSeconds))} />
              {/* 复制是行内动作：图标按钮 28px 高，与右侧输入框对齐，不再占用表达式行的横向宽度。 */}
              <button id="copy-expression" type="button" className="pk-iconbtn" disabled={!schedule} onClick={() => copyRef.current()}
                aria-label="复制表达式" title="复制表达式" dangerouslySetInnerHTML={{ __html: pkIcon('copy') }} />
            </div>
            <div id="expr-error" className="error-bar" role="alert" hidden={!errorMessage}>{errorMessage}</div>
            <p id="humanize" className="humanize">{humanize}</p>
          </div>

          {fireRows?.length > 0 && <ol className="next-runs shell-only" aria-label="接下来五次执行，点击复制时间">
            {fireRows.slice(0, 5).map((date, index) => {
              const time = utcMode ? formatUtc(date) : formatLocal(date)
              return <li key={date.getTime()}>
                <button type="button" title={`复制 ${time}`} onClick={() => kitRef.current?.copy(time).catch(error => kitRef.current?.toast(error.message, 'error'))}>
                  <span>{index === 0 ? '下一次 · ' + countdown(date.getTime() - now) + '后' : time.slice(5, 10)}</span>
                  <time dateTime={date.toISOString()}>{time.slice(11)}</time>
                </button>
              </li>
            })}
          </ol>}

          {/* 五/六域构建器 */}
          <div id="fields" className="fields" data-fields={order.length}>
            {order.map((domain, index) => {
              const shown = fields[index] || '*'
              return (
                <div className="field-box" key={domain.key} data-domain={domain.key} role="group" aria-label={`${domain.label}域`}>
                  <h3>{domain.label}<span className="mono" data-value title={shown}>{shown}</span></h3>
                  <div className="chips">
                    {FIELD_CHIPS[domain.key].map(chip => (
                      <button key={chip.value} type="button" data-chip={chip.value} title={chip.title || chip.label}
                        aria-pressed={shown === chip.value} onClick={() => setField(index, chip.value)}>{chip.label}</button>
                    ))}
                  </div>
                  <input data-input spellCheck="false" placeholder="*" aria-label={`手动输入${domain.label}域`}
                    value={fields[index] ?? ''} onInput={event => setField(index, event.target.value)} />
                </div>
              )
            })}
          </div>

          {/* 未来执行预览 */}
          <section className="panel">
            <div className="panel-head">
              <h2>未来执行 <span id="upcoming-count" className="mono">{fireRows ? `· ${fireRows.length} 次` : ''}</span></h2>
              <div className="preview-controls">
                <button type="button" className="pk-iconbtn" disabled={!fireRows?.length}
                  aria-label="复制执行时间" title="按当前时区复制执行时间"
                  onClick={() => kitRef.current?.copy(fireRows.map(utcMode ? formatUtc : formatLocal).join('\n'))
                    .catch(error => kitRef.current?.toast(error.message, 'error'))}
                  dangerouslySetInnerHTML={{ __html: pkIcon('copy') }} />
                <div className="segmented compact" id="count-switch" role="group" aria-label="预览次数">
                  {PREVIEW_COUNTS.map((count) => (
                    <button key={count} type="button" data-count={count}
                      className={previewCount === count ? 'active' : ''} aria-pressed={previewCount === count}
                      disabled={!preferencesReady} onClick={() => void updatePreview(COUNT_KEY, count)}>{count} 次</button>
                  ))}
                </div>
                <select id="timezone" aria-label="预览时区" value={timezone} disabled={!preferencesReady}
                  onChange={(e) => void updatePreview(TZ_KEY, e.target.value)}>
                  <option value="local">本地时区</option>
                  <option value="UTC">UTC</option>
                </select>
              </div>
            </div>
            <div className="table-wrap">
              <table className="fire-table">
                <thead>
                  <tr><th className="idx">#</th><th id="tz-label">{utcMode ? 'UTC 时间' : '本地时间'}</th><th id="tz-alt-label">{utcMode ? '本地对照' : 'UTC 对照'}</th><th className="rel-head">相对</th></tr>
                </thead>
                <tbody id="fire-list">
                  {!fireRows ? (
                    <tr><td colSpan={4} className="empty-note">表达式有效后展示未来执行时间。</td></tr>
                  ) : fireRows.map((d, i) => {
                    const primary = utcMode ? formatUtc(d) : formatLocal(d)
                    const alt = utcMode ? formatLocal(d) : formatUtc(d)
                    return (
                      <tr key={i}>
                        <td className="idx mono">{i + 1}</td>
                        <td className="mono">{primary}</td>
                        <td className="mono alt">{alt}</td>
                        <td className="rel">{countdown(d.getTime() - now)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* crontab 粘贴 / 导出 */}
          <section className="panel crontab-panel">
            <h2>crontab 行</h2>
            <div className="crontab-row">
              <textarea id="crontab" rows={3} className="mono" spellCheck="false" value={crontabText}
                placeholder="粘贴 crontab 行，支持 @daily / @hourly 等宏；每行一条，# 开头为注释"
                onInput={(e) => setCrontabText(e.target.value)}></textarea>
            </div>
            <div className="crontab-foot">
              <span id="crontab-status" className="hint">{crontabStatus || (schedule ? `当前：${schedule.raw}` : '表达式无效，无法导出')}</span>
              <span className="spacer"></span>
              <button id="crontab-parse" type="button" onClick={parseCrontab}>解析到构建器</button>
              <MoreMenu
                ariaLabel="crontab 操作"
                items={[
                  { key: 'export', label: '导出复制', disabled: !schedule, onSelect: exportCrontab },
                ]}
              />
            </div>
          </section>
        </section>
      </section>
      <SettingsFrame open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Cron 设置">
        <SettingsGroup title="执行时间预览">
          <SettingsSelect label="预览时区" note="仅预览时区" value={timezone}
            choices={[[ 'local', '本地时区' ], [ 'UTC', 'UTC' ]]} disabled={!preferencesReady}
            onChange={(value) => void updatePreview(TZ_KEY, value)} />
          <SettingsSelect label="预览次数" value={previewCount} choices={PREVIEW_COUNTS.map(value => [value, `${value} 次`])}
            disabled={!preferencesReady} onChange={(value) => void updatePreview(COUNT_KEY, value)} />
        </SettingsGroup>
      </SettingsFrame>
    </main>
  )
}
