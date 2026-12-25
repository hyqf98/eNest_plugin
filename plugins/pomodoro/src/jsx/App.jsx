/**
 * 番茄钟主界面 —— React 版（原 src/js/main.js 命令式逻辑等价迁移）
 * 番茄阶段与历史归本插件，宿主只执行通用 deadlineTasks；WebAudio 提示音复用；
 * 快照渲染（render/renderJournal）等价迁移为派生渲染 + latest-ref 桥接。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { createPomodoroController } from '../timer/pomodoro.js'
import { pomodoroCard } from '../tray.mjs'
import { DURATION_PRESETS, SettingsDialog } from './SettingsDialog.jsx'

const api = window.enest || window.zapi
const timer = createPomodoroController(api)
const phaseLabels = { focus: '专注', break: '短休息', longBreak: '长休息' }
const day = (ts) => new Date(ts).toLocaleDateString()
const RING = 339.292
const DEFAULT_HINT = '关闭插件标签后继续计时。退出 eNest 后暂停，重启可继续。'
const DEFAULTS = { focusMin: 25, breakMin: 5, longBreakMin: 15, longBreakEvery: 4, autoStart: false, notify: true, preset: '25,5', sound: true }
const EMPTY_RECORDS = []

function durationPlan(settings) {
  const preset = String(settings.preset ?? DEFAULTS.preset)
  const durations = /^\d+,\d+$/.test(preset) ? preset.split(',') : [settings.focusMin, settings.breakMin]
  return { focusMin: Number(durations[0]), breakMin: Number(durations[1]) }
}

// 启动命令只负责唤起。卡片在设置就绪后读取下一轮时长，已启动的计时沿用原计划。
function registerTrayCard(kit) {
  if (!api?.tray?.onCardQuery) return
  const offQuery = api.tray.onCardQuery(async ({ reqId }) => {
    let data = null
    try {
      await kit.ready
      const snapshot = await timer.get()
      const idleMinutes = durationPlan(kit.settings).focusMin || DEFAULTS.focusMin
      data = pomodoroCard(snapshot, Date.now(), idleMinutes)
    } catch {
      // 读取失败时返回空状态，卡片仍可打开插件。
    }
    await api.tray.respondCard(reqId, data)
  })
  api.launch?.registerHandlers?.({
    async command(request) {
      if (request.code === 'tray.card') return { type: 'done' }
      throw new Error('不支持的功能')
    },
  }).catch(() => {})
  return offQuery
}

export function App() {
  const kitRef = useRef(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settings, setSettings] = useState(DEFAULTS)
  const [snapshot, setSnapshot] = useState(null)
  const [now, setNow] = useState(Date.now)
  const [task, setTask] = useState('')
  const [hint, setHint] = useState(DEFAULT_HINT)
  const [legacy, setLegacy] = useState(null)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [todayStats, setTodayStats] = useState({ todayCount: 0, minutes: 0, weekCount: 0 })
  const [quickToday, setQuickToday] = useState('')

  const snapshotRef = useRef(snapshot)
  snapshotRef.current = snapshot
  const busyRef = useRef(busy)
  busyRef.current = busy
  const readyRef = useRef(ready)
  readyRef.current = ready
  const taskRef = useRef(task)
  taskRef.current = task
  const journalVersionRef = useRef('')
  const lastPhaseKeyRef = useRef('')
  const audioRef = useRef(null)
  const editIdRef = useRef('')

  // —— WebAudio 合成提示音：无外部资产。专注完成上行双音，休息结束下行双音 ——
  const chime = useCallback((kind) => {
    if (!kitRef.current.settings.sound) return
    try {
      audioRef.current ||= new (window.AudioContext || window.webkitAudioContext)()
      if (audioRef.current.state === 'suspended') void audioRef.current.resume()
      const ctx = audioRef.current
      const now = ctx.currentTime
      const steps = kind === 'focus-done' ? [523.25, 783.99] : [659.25, 440]
      steps.forEach((freq, i) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        const t0 = now + i * 0.16
        osc.type = 'sine'
        osc.frequency.value = freq
        gain.gain.setValueAtTime(0.0001, t0)
        gain.gain.exponentialRampToValueAtTime(0.18, t0 + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.5)
        osc.connect(gain).connect(ctx.destination)
        osc.start(t0)
        osc.stop(t0 + 0.55)
      })
    } catch {
      /* 音频不可用不影响计时 */
    }
  }, [])

  // —— 宿主调用（等价原 call()）——
  const call = useCallback(async (method, ...args) => {
    if (!api?.deadlineTasks || !timer[method]) {
      kitRef.current.toast('当前壳版本不支持后台计时，请更新 eNest', 'error')
      return
    }
    setBusy(true)
    try {
      setSnapshot(await timer[method](...args))
    } catch (e) {
      kitRef.current.toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }, [])

  // —— 开始 / 暂停 / 继续（等价原 toggle()）——
  const toggle = useCallback(async () => {
    if (!readyRef.current || busyRef.current || settingsOpen) return
    const s = snapshotRef.current.state
    if (s.status === 'running') return call('pause')
    if (s.status === 'paused') return call('resume')
    const { focusMin: focus, breakMin: rest } = durationPlan(kitRef.current.settings)
    if (!Number.isFinite(focus) || focus < 1 || focus > 180 || !Number.isFinite(rest) || rest < 1 || rest > 60) {
      kitRef.current.toast('专注需为 1–180 分钟，短休息需为 1–60 分钟', 'error')
      return
    }
    await call('start', {
      ...kitRef.current.settings,
      focusMin: focus,
      breakMin: rest,
      task: taskRef.current.trim(),
    })
  }, [call, settingsOpen])

  const toggleRef = useRef(toggle)
  toggleRef.current = toggle

  // —— 记录编辑 / 导出（等价原 handlers）——
  const openEdit = useCallback((r) => {
    editIdRef.current = r.id
    const dialog = document.getElementById('record-dialog')
    document.getElementById('record-task').value = r.task
    document.getElementById('record-min').value = Math.round(r.durationMs / 30000) / 2
    const counted = document.getElementById('record-counted')
    counted.checked = r.counted
    counted.disabled = r.phase !== 'focus' || r.outcome !== 'completed'
    dialog.showModal()
  }, [])

  const onRecordsClick = useCallback((e) => {
    const edit = e.target.closest('[data-edit]')
    const del = e.target.closest('[data-delete]')
    if (edit) {
      const r = snapshotRef.current.records.find((r) => r.id === edit.dataset.edit)
      openEdit(r)
    }
    if (del && confirm('删除这条专注记录？')) void call('updateRecord', del.dataset.delete, { deleted: true })
  }, [call, openEdit])

  const onRecordSubmit = useCallback(async (e) => {
    e.preventDefault()
    const durationMs = Number(document.getElementById('record-min').value) * 60000
    if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > 10800000) return
    await call('updateRecord', editIdRef.current, {
      task: document.getElementById('record-task').value,
      durationMs,
      counted: document.getElementById('record-counted').checked,
    })
    document.getElementById('record-dialog')?.close()
  }, [call])

  const exportCsv = useCallback(() => {
    const csv = (value) => '"' + String(value).replace(/"/g, '""') + '"'
    const rows = [
      ['任务', '阶段', '结束时间', '分钟', '结果', '计入统计'],
      ...snapshotRef.current.records.map((r) => [
        r.task,
        phaseLabels[r.phase],
        new Date(r.endedAt).toISOString(),
        r.durationMs / 60000,
        r.outcome,
        r.counted ? '是' : '否',
      ]),
    ]
    kitRef.current
      .saveText('专注记录.csv', '﻿' + rows.map((row) => row.map(csv).join(',')).join('\n'))
      .catch((e) => kitRef.current.toast(e.message, 'error'))
  }, [])

  // —— 宿主适配器 + 启动（latest-ref 桥接，等价原初始化段）——
  useEffect(() => {
    const kit = PluginKit.create({
      title: '番茄钟',
      quickPlaceholder: '为这次专注写个任务名称',
      height: 490,
      prefs: true,
      defaults: DEFAULTS,
      onQuery: (value) => {
        const snap = snapshotRef.current
        if (!snap || snap.state.status === 'idle') setTask(value)
      },
      onAction: (action) => {
        if (action === 'submit') void toggleRef.current()
      },
    })
    kitRef.current = kit
    const offTray = registerTrayCard(kit)
    // 设置变化仅更新待启参数；运行中的计时归 deadlineTasks，按启动时快照走完本阶段
    const offSettings = kit.onSettings(next => setSettings({ ...next }))
    const offChange = timer.onChange(setSnapshot, error => kit.toast(error.message, 'error'))
    const offKey = (() => {
      const onKeyDown = (e) => {
        if (e.code === 'Space' && !e.repeat && !e.isComposing && !e.defaultPrevented && !e.target.closest('input,textarea,select,button,dialog,[data-input-context="overlay"]')) {
          e.preventDefault()
          void toggleRef.current()
        }
      }
      document.addEventListener('keydown', onKeyDown)
      return () => document.removeEventListener('keydown', onKeyDown)
    })()
    const initialized = (async () => {
      await kit.ready
      try {
        if (!api?.deadlineTasks) throw Error('请更新 eNest 以使用后台番茄计时')
        setSnapshot(await timer.get())
        const legacyData = await kit.load('pomo_stats_v1', null)
        setLegacy(legacyData)
        if (legacyData && !(await kit.load('pomo_stats_v1_backup', null))) await kit.save('pomo_stats_v1_backup', legacyData)
        setReady(true)
      } catch (e) {
        setHint(e.message)
        kit.toast(e.message, 'error')
      }
    })()
    const offEnter = api?.onEnter?.(async ({ payload }) => {
      await initialized
      if (snapshotRef.current?.state.status !== 'idle') return
      const text = typeof payload === 'string' ? payload : payload?.type === 'text' ? payload.text : ''
      if (typeof text === 'string' && text) setTask(text.slice(0, 500))
    })
    const offClose = api?.onBeforeClose?.(async () => { await initialized; await timer.flush() })
    return () => {
      offTray?.()
      offChange?.()
      offSettings()
      offKey()
      offEnter?.()
      offClose?.()
      kit.destroy?.()
    }
  }, [])

  // —— 快照派生渲染（等价原 render / renderJournal）——
  const s = snapshot?.state
  const records = snapshot?.records ?? EMPTY_RECORDS
  const opts = s?.options || {}

  // Only the visible UI ticks. Hidden/closed renderers do not own the persistent deadline.
  useEffect(() => {
    if (s?.status !== 'running') return
    let timeout
    const update = () => {
      clearTimeout(timeout)
      if (document.hidden) return
      setNow(Date.now())
      timeout = setTimeout(update, 1000 - Date.now() % 1000)
    }
    update()
    document.addEventListener('visibilitychange', update)
    return () => { clearTimeout(timeout); document.removeEventListener('visibilitychange', update) }
  }, [s?.status, s?.deadline])

  // 阶段完成提示音（等价原 render 中 phaseKey 比对）。
  // 两个 effect 必须位于下方 !s 提前 return 之前：否则快照就绪前后 hooks 数量不一致（React #310）
  useEffect(() => {
    if (!s || !ready) return
    const phaseKey = s.phase + '|' + s.cycle + '|' + s.status
    if (lastPhaseKeyRef.current && lastPhaseKeyRef.current !== phaseKey && s.status !== 'idle') {
      const prevPhase = lastPhaseKeyRef.current.split('|')[0]
      if (prevPhase !== s.phase) chime(prevPhase === 'focus' ? 'focus-done' : 'break-done')
    }
    lastPhaseKeyRef.current = phaseKey
  }, [s, ready, chime])

  // 统计摘要（等价原 renderJournal 的统计段）
  useEffect(() => {
    if (!snapshot) return
    const completed = records.filter((r) => r.counted)
    const now = Date.now()
    const today = completed.filter((r) => day(r.endedAt) === day(now))
    const weekStart = new Date()
    weekStart.setHours(0, 0, 0, 0)
    weekStart.setDate(weekStart.getDate() - 6)
    const week = completed.filter((r) => r.endedAt >= weekStart.getTime())
    const minutes = Math.round(today.reduce((sum, r) => sum + r.durationMs, 0) / 60000)
    setTodayStats({ todayCount: today.length, minutes, weekCount: week.length })
    setQuickToday(`今日 ${today.length} 次专注 · ${minutes} 分钟`)
  }, [snapshot, records])

  const status = s?.status ?? 'idle'
  const plan = durationPlan(settings)
  const presetLabel = DURATION_PRESETS.find(([value]) => value === settings.preset)?.[1] ?? '自定义'
  const idleMinutes = plan.focusMin || DEFAULTS.focusMin
  const ms = status === 'idle'
    ? idleMinutes * 60000
    : status === 'running' && s.deadline !== null ? Math.max(0, s.deadline - now) : s.remainingMs
  const seconds = Math.ceil(ms / 1000)
  const timeText = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
  const statusText = status === 'idle' ? '专注 · 待开始' : status === 'running' ? phaseLabels[s.phase] + '进行中' : '已暂停 · ' + phaseLabels[s.phase]
  const toggleText = status === 'running' ? '暂停' : status === 'paused' ? '继续计时' : '开始专注'
  const total = status === 'idle' ? idleMinutes * 60000
    : (s.phase === 'focus' ? opts.focusMin : s.phase === 'break' ? opts.breakMin : opts.longBreakMin) * 60000
  const remaining = total > 0 ? Math.min(1, Math.max(0, ms / total)) : 0
  const ringOffset = RING * (1 - remaining)

  const weekStart = new Date()
  weekStart.setHours(0, 0, 0, 0)
  weekStart.setDate(weekStart.getDate() - 6)
  const completedRecords = records.filter((r) => r.counted)
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart)
    d.setDate(d.getDate() + i)
    return { date: d, count: completedRecords.filter((r) => day(r.endedAt) === day(d)).length }
  })
  const max = Math.max(1, ...days.map((d) => d.count))

  return (
    <div className="app">
      <main className="workspace">
        <section className="focus-panel">
          <input
            id="task"
            className="task-input shell-only"
            maxLength={500}
            placeholder="这一次，想专注完成什么？"
            aria-label="专注任务"
            value={s && s.status !== 'idle' ? (opts.task || '') : task}
            disabled={s && s.status !== 'idle'}
            onChange={(e) => setTask(e.target.value)}
          />
          <div className={`clock${s && s.phase !== 'focus' ? ' is-rest' : ''}${status === 'idle' ? ' is-idle' : ''}`} id="clock">
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <circle className="track" cx="60" cy="60" r="54" fill="none"></circle>
              <circle className="progress" id="ring" cx="60" cy="60" r="54" fill="none"
                strokeLinecap="round"
                style={{ strokeDashoffset: String(ringOffset) }}></circle>
            </svg>
            <div className="clock-center">
              <span id="status" role="status">{statusText}</span><span id="time" role="timer">{timeText}</span>
              <span id="cycle">{s ? '第 ' + s.cycle + ' 轮' : '第 1 轮'}</span>
            </div>
          </div>
          <div className="controls">
            {status !== 'idle' && <button id="stop" className="pk-iconbtn" title="停止本次计时" aria-label="停止本次计时" disabled={busy}
              onClick={() => void call('stop')} dangerouslySetInnerHTML={{ __html: pkIcon('stop') }} />}
            <button id="toggle" className="primary" aria-keyshortcuts="Space" title="空格键开始或暂停" disabled={busy || !ready} onClick={() => void toggle()}>{toggleText}</button>
            {status !== 'idle' && <button id="skip" title="跳过阶段，不计入完成" disabled={busy} onClick={() => void call('skip')}>跳过</button>}
          </div>
          <button type="button" className="duration-plan" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}
            disabled={!ready} aria-label={status === 'idle' ? `时长设置：${presetLabel}，专注 ${idleMinutes} 分钟，短休息 ${plan.breakMin || DEFAULTS.breakMin} 分钟` : '下次计时设置'}>
            {status === 'idle' ? `时长 · ${presetLabel} ${idleMinutes}/${plan.breakMin || DEFAULTS.breakMin} 分钟` : '下次计时设置'}
            <span className="duration-plan-chevron" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('chevronRight') }} />
          </button>
          <div className="keys shell-only">
            <span><kbd>Space</kbd> 开始 / 暂停</span>
          </div>
          <div className={`hint${hint === DEFAULT_HINT ? ' shell-only' : ''}`} id="hint">{hint}</div>
          <div className="quick-today quick-only" id="quick-today">{s && s.status !== 'idle' && opts.task ? `${opts.task} · ` : ''}{quickToday}</div>
        </section>
        <aside className="journal shell-only">
          <div className="journal-head">
            <h2>专注记录</h2>
            <button id="export" onClick={exportCsv} title="导出为逗号分隔值文件，可用表格软件打开">
              <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('download') }} />导出记录
            </button>
          </div>
          <div className="stats">
            <div><b id="today-count">{todayStats.todayCount}</b><span>今日完成</span></div>
            <div><b id="today-min">{todayStats.minutes}</b><span>今日分钟</span></div>
          </div>
          <div className="week-head">
            <span>近七天</span>
            <b id="week-count">{todayStats.weekCount} 次</b>
          </div>
          <div className="week" id="week">
            {days.map((d, i) => (
              <div key={i} className={`day${i === 6 ? ' today' : ''}`} title={`${day(d.date)} · ${d.count} 次`}>
                <div className="bar" style={{ height: `${Math.max(3, (d.count / max) * 62)}px` }}></div>
                <span>{['日', '一', '二', '三', '四', '五', '六'][d.date.getDay()]}</span>
              </div>
            ))}
          </div>
          <div id="legacy" className="small" hidden={!(legacy && legacy.count)}>
            {legacy && legacy.count ? `旧版本统计已保留：${legacy.date} 完成 ${legacy.count} 次（无明细）` : ''}
          </div>
          <div className="records-head">
            <h3>历史记录</h3>
            <span>最近 100 条</span>
          </div>
          <div id="records" onClick={onRecordsClick}>
            {records.length ? (
              records.slice(0, 100).map((r) => (
                <div className="record" key={r.id}>
                  <div className="body">
                    <div className="record-title">{r.task || phaseLabels[r.phase]}</div>
                    <div className="record-meta">
                      {new Date(r.endedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · {({ completed: '已完成', skipped: '已跳过', stopped: '已停止' })[r.outcome]}{r.counted ? '' : ' · 不计统计'}
                    </div>
                  </div>
                  <span className="record-time">{Math.round(r.durationMs / 60000)}′</span>
                  {/* 行内动作改图标：编辑/删除同一排，文字会把 100 条记录的行高撑乱。
                      data-edit 仍挂在按钮上，onRecordsClick 的 closest 委托不受 SVG 子节点影响。 */}
                  <button type="button" className="pk-iconbtn pk-iconbtn--sm" data-edit={r.id} aria-label="编辑这条记录" title="编辑这条记录"
                    dangerouslySetInnerHTML={{ __html: pkIcon('edit') }} />
                  <button type="button" className="pk-iconbtn pk-iconbtn--sm" data-delete={r.id} aria-label="删除记录" title="删除记录"
                    data-tone="danger" dangerouslySetInnerHTML={{ __html: pkIcon('trash') }} />
                </div>
              ))
            ) : (
              <div className="pk-empty-state">
                <strong className="pk-empty-title">暂无专注记录</strong>
                <p className="pk-empty-hint">完成一次专注后，记录会出现在这里。</p>
              </div>
            )}
          </div>
        </aside>
      </main>
      <dialog id="record-dialog">
        <form id="record-form" onSubmit={(e) => void onRecordSubmit(e)}>
          <h3>编辑专注记录</h3>
          <label>任务<input id="record-task" maxLength={500} /></label>
          <label>实际专注分钟<input id="record-min" type="number" min="0" max="180" step="0.5" /></label>
          <label><span><input id="record-counted" type="checkbox" /> 计入完成统计</span></label>
          <div className="actions">
            <button type="button" id="cancel-edit" onClick={() => document.getElementById('record-dialog').close()}>取消</button>
            <button className="primary">保存</button>
          </div>
        </form>
      </dialog>
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChange={(key, value) => { kitRef.current?.setPref(key, value) }}
      />
    </div>
  )
}
