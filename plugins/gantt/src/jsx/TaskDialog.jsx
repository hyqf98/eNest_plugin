/**
 * TaskDialog.jsx —— 新建/编辑任务弹窗（Radix Dialog）
 * 名称/开始-结束（原生 date 双输入，仓内惯例）/进度 Slider/颜色色板/里程碑 Switch/
 * 父任务 Select/前置任务多选/备注。编辑时校验：end >= start、里程碑单日、
 * 父任务不能选自己或自己的后代、依赖不能成环。
 */
import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogOverlay, DialogTitle, Input, Switch, Slider, Select } from '../ui/index.jsx'
import { PALETTE_SIZE, cmpDate, fmtDate, wouldCycle, addDays, diffDays, todayStr } from '../js/model.mjs'
import { paletteVar } from './GanttChart.jsx'

export function TaskDialog({ open, onOpenChange, plan, editing, api }) {
  // editing: null=新建 | task 对象 | { task, defaults } 混合（右键新建带日期/父任务）
  const task = editing?.task || editing
  const isEdit = Boolean(task?.id)
  const defaults = editing?.defaults || {}

  const [name, setName] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [autoDur, setAutoDur] = useState(false)
  const [duration, setDuration] = useState(3)
  const [progress, setProgress] = useState(0)
  const [colorIndex, setColorIndex] = useState(0)
  const [milestone, setMilestone] = useState(false)
  const [parentId, setParentId] = useState(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  const [deps, setDeps] = useState([])

  useEffect(() => {
    if (!open) return
    setError('')
    if (isEdit) {
      setName(task.name)
      setStart(task.start)
      setEnd(task.milestone ? task.start : task.end)
      setAutoDur(Boolean(task.duration))
      setDuration(task.duration || diffDays(task.milestone ? task.start : task.end, task.start) + 1)
      setProgress(task.progress)
      setColorIndex(task.colorIndex)
      setMilestone(task.milestone)
      setParentId(task.parentId)
      setNote(task.note || '')
      setDeps(task.deps || [])
    } else {
      const s = defaults.start || todayStr()
      setName('')
      setStart(s)
      setEnd(defaults.end || s)
      setAutoDur(false)
      setDuration(3)
      setProgress(0)
      setColorIndex(defaults.colorIndex ?? (plan.tasks.length % PALETTE_SIZE))
      setMilestone(Boolean(defaults.milestone))
      setParentId(defaults.parentId ?? null)
      setNote('')
      setDeps(defaults.deps || [])
    }
  }, [open, editing]) // eslint-disable-line react-hooks/exhaustive-deps

  /** 可作父任务的候选：排除自己与自己的后代 */
  const parentCandidates = useMemo(() => {
    if (!isEdit) return plan.tasks
    const descendants = new Set([task.id])
    let changed = true
    while (changed) {
      changed = false
      for (const t of plan.tasks) {
        if (t.parentId && descendants.has(t.parentId) && !descendants.has(t.id)) {
          descendants.add(t.id)
          changed = true
        }
      }
    }
    return plan.tasks.filter(t => !descendants.has(t.id))
  }, [plan.tasks, isEdit, task])

  /** 可作前置的任务：排除自己；选择后不能成环 */
  const depCandidates = useMemo(
    () => (isEdit ? plan.tasks.filter(t => t.id !== task.id) : plan.tasks),
    [plan.tasks, isEdit, task]
  )

  const toggleDep = (id) => {
    setDeps(prev => {
      if (prev.includes(id)) return prev.filter(x => x !== id)
      // fromId=id(前置) -> toId=当前任务；wouldCycle(tasks, fromId, toId)
      const target = isEdit ? task.id : '__new__'
      if (isEdit && wouldCycle(plan.tasks, id, task.id)) {
        setError(`不能依赖「${plan.tasks.find(t => t.id === id)?.name}」：会形成循环依赖`)
        return prev
      }
      return [...prev, id]
    })
    setError('')
  }

  const submit = () => {
    const trimmed = name.trim()
    if (!trimmed) { setError('请输入任务名称'); return }
    if (!start) { setError('请选择开始日期'); return }
    /* 自动排期：只提交 start + duration，结束由排期推算（end 传 null） */
    const dur = autoDur && !milestone ? Math.max(1, Math.min(365, Math.round(duration) || 1)) : null
    let e2 = end || start
    if (milestone) e2 = start
    else if (dur) e2 = addDays(start, dur - 1)
    else if (cmpDate(e2, start) < 0) { setError('结束日期不能早于开始日期'); return }
    const patch = { name: trimmed, start, end: e2, duration: dur, progress, colorIndex, milestone, parentId, deps, note }
    if (isEdit) api.patchTask(plan.id, task.id, patch)
    else api.createTask(plan.id, patch)
    onOpenChange(false)
  }

  const shift = (days) => {
    const s = addDays(start, days)
    const len = cmpDate(end, start) >= 0 ? Math.max(0, (new Date(end) - new Date(start)) / 86400000) : 0
    setStart(s)
    setEnd(addDays(s, len))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogOverlay />
      <DialogContent className="gt-dialog" aria-describedby={undefined}>
        <DialogTitle>{isEdit ? '编辑任务' : '新建任务'}</DialogTitle>
        <div className="gt-form">
          <div className="gt-field-row gt-name-row">
            <label className="gt-field">
              <span className="gt-field-label">名称</span>
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：接口联调" maxLength={200}
                onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) submit() }} autoFocus />
            </label>
            <label className="gt-field">
              <span className="gt-field-label">父任务</span>
              <Select value={parentId || '__none__'} onChange={value => setParentId(value === '__none__' ? null : value)}
                ariaLabel="父任务"
                options={[{ value: '__none__', label: '无（顶层任务）' }, ...parentCandidates.map(parent => ({
                  value: parent.id, label: parent.name
                }))]} />
            </label>
          </div>

          <div className="gt-field-row gt-dates">
            <label className="gt-field">
              <span className="gt-field-label">{milestone ? '日期' : '开始'}</span>
              <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            </label>
            {!milestone && !autoDur && (
              <label className="gt-field">
                <span className="gt-field-label">结束</span>
                <Input type="date" value={end} onChange={(e) => setEnd(e.target.value)} min={start} />
              </label>
            )}
            {!milestone && autoDur && (
              <label className="gt-field">
                <span className="gt-field-label">时长（天）</span>
                <Input type="number" min={1} max={365} value={duration}
                  onChange={(e) => setDuration(Number(e.target.value))} />
              </label>
            )}
            <div className="gt-field gt-field-auto gt-field-shift">
              <span className="gt-field-label">前后调整</span>
              <div className="gt-inline-btns">
                <button type="button" className="pk-btn pk-btn-sm gt-shift-btn" title="前 7 天" onClick={() => shift(-7)}>−7</button>
                <button type="button" className="pk-btn pk-btn-sm gt-shift-btn" title="前一天" onClick={() => shift(-1)}>−1</button>
                <button type="button" className="pk-btn pk-btn-sm gt-shift-btn" title="后一天" onClick={() => shift(1)}>+1</button>
                <button type="button" className="pk-btn pk-btn-sm gt-shift-btn" title="后 7 天" onClick={() => shift(7)}>+7</button>
              </div>
            </div>
          </div>

          {!milestone && (
            <label className="gt-field">
              <span className="gt-field-label">进度 {progress}%</span>
              <Slider value={[progress]} onValueChange={([v]) => setProgress(Math.round(v))} min={0} max={100} step={5} />
            </label>
          )}

          <div className="gt-field-row gt-appearance">
            <div className="gt-field">
              <span className="gt-field-label">颜色</span>
              <div className="gt-swatches">
                {Array.from({ length: PALETTE_SIZE }, (_, i) => (
                  <button key={i} type="button" className={`gt-swatch${colorIndex === i ? ' is-active' : ''}`}
                    style={{ background: paletteVar(i) }} onClick={() => setColorIndex(i)}
                    aria-label={`颜色 ${i + 1}`} />
                ))}
              </div>
            </div>
            <div className="gt-field gt-field-auto gt-field-milestone">
              <label className="gt-field-inline" title="开启后只需开始日期与时长，结束自动推算；依赖此任务的任务自动顺延">
                <span className="gt-field-label">自动排期</span>
                <Switch checked={autoDur} onCheckedChange={setAutoDur} disabled={milestone} />
              </label>
              <label className="gt-field-inline">
                <span className="gt-field-label">里程碑</span>
                <Switch checked={milestone} onCheckedChange={setMilestone} />
              </label>
            </div>
          </div>

          <div className="gt-field">
            <span className="gt-field-label">前置任务（完成-开始）</span>
            <div className="gt-deps">
              {depCandidates.length === 0 && <span className="gt-hint">当前计划暂无其他任务</span>}
              {depCandidates.map(t => (
                <label key={t.id} className="gt-dep-chip">
                  <input type="checkbox" checked={deps.includes(t.id)} onChange={() => toggleDep(t.id)} />
                  <span className="gt-dep-dot" style={{ background: paletteVar(t.colorIndex) }} />
                  {t.name}
                </label>
              ))}
            </div>
          </div>

          <label className="gt-field">
            <span className="gt-field-label">备注</span>
            <textarea className="gt-textarea" value={note} onChange={(e) => setNote(e.target.value)}
              rows={2} maxLength={2000} placeholder="补充说明（可选）" />
          </label>

        </div>
        {error && <div role="alert" className="gt-form-error">{error}</div>}
        <div className="gt-form-actions">
          {isEdit && (
            <button type="button" className="pk-btn pk-btn-danger" onClick={() => { if (api.confirmDeleteTask(plan.id, task.id)) onOpenChange(false) }}>
              删除
            </button>
          )}
          <button type="button" className="pk-btn" onClick={() => onOpenChange(false)}>取消</button>
          <button type="button" className="pk-btn pk-btn-primary" onClick={submit}>{isEdit ? '保存' : '创建'}</button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
