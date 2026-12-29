/** 计划切换器悬停可预览，点击后固定，Escape 返回计划按钮。 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { planStats } from '../js/model.mjs'

export function PlanSidebar({ state, activePlan, api, onExport, askText }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const rootRef = useRef(null)
  /* 收起前留 220ms 缓冲，鼠标斜着穿过间隙不闪跳 */
  const hideTimer = useRef(null)

  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const enter = () => { clearTimeout(hideTimer.current); setOpen(true) }
    const leave = () => { clearTimeout(hideTimer.current); hideTimer.current = setTimeout(() => setOpen(false), 220) }
    el.addEventListener('mouseenter', enter)
    el.addEventListener('mouseleave', leave)
    return () => {
      clearTimeout(hideTimer.current)
      el.removeEventListener('mouseenter', enter)
      el.removeEventListener('mouseleave', leave)
    }
  }, [])

  const stats = useMemo(
    () => new Map(state.plans.map(p => [p.id, planStats(p)])),
    [state.plans]
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return state.plans
    return state.plans.filter(p => p.name.toLowerCase().includes(q))
  }, [state.plans, query])

  const planMenu = (plan, e) => {
    e.preventDefault()
    e.stopPropagation()
    api.openMenu(e, [
      ['rename', '重命名'],
      ['export', '导出 Excel'],
      ['exportHtml', '导出 HTML'],
      'sep',
      ['delete', `删除计划（含 ${plan.tasks.length} 个任务）`, { danger: true, disabled: state.plans.length <= 1 }]
    ], (key) => {
      if (key === 'rename') {
        void askText('重命名计划', plan.name).then((name) => {
          if (name) api.renamePlan(plan.id, name)
        })
      } else if (key === 'export') onExport(plan, 'xlsx')
      else if (key === 'exportHtml') onExport(plan, 'html')
      else if (key === 'delete') {
        if (window.confirm(`确定删除计划「${plan.name}」？其 ${plan.tasks.length} 个任务将一并删除。`)) {
          api.deletePlan(plan.id)
        }
      }
    })
  }

  return (
    <aside ref={rootRef} onKeyDown={event => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setPinned(false)
      setOpen(false)
      rootRef.current?.querySelector('.plan-side-handle')?.focus()
    }} className={`plan-sidebar${pinned || open ? ' is-open' : ''}`}>
      <button type="button" className="plan-side-handle"
        aria-expanded={pinned || open} aria-label={pinned ? '收起计划列表' : '展开计划列表'}
        title={pinned ? '收起计划列表' : '展开计划列表（点击固定）'}
        onClick={() => { setPinned(!pinned); setOpen(false) }}>
        <span>计划</span>
        <span className="plan-handle-badge">{state.plans.length}</span>
      </button>
      <div className="plan-side-panel gt-panel">
        <div className="plan-list-head">
          <span>计划</span>
          <span className="plan-count">{state.plans.length}</span>
        </div>
        <div className="plan-search">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索计划" maxLength={60} />
        </div>
        <div className="plan-list">
          {filtered.map(plan => {
            const s = stats.get(plan.id)
            return (
              <button key={plan.id}
                className={`plan-item${plan.id === activePlan?.id ? ' is-active' : ''}`}
                onClick={() => api.setActivePlan(plan.id)}
                onContextMenu={(e) => planMenu(plan, e)}
                title={`${plan.name} · 共 ${s.total} 项 · ${s.leaves} 个末级项 · ${s.progress}%`}>
                <span className="plan-name">{plan.name}</span>
                <span className="plan-count">共 {s.total} 项 · {s.progress}%</span>
                <span className="plan-bar" aria-hidden="true">
                  <span style={{ width: `${s.progress}%` }} />
                </span>
                {s.violations.length > 0 && <span className="plan-warn" title={`${s.violations.length} 处依赖冲突`} />}
              </button>
            )
          })}
          {filtered.length === 0 && <div className="pk-empty-state is-compact"><span>{query.trim() ? '没有匹配的计划' : '暂无计划'}</span></div>}
        </div>
        <button className="plan-add" onClick={() => api.createPlan()}>+ 新建计划</button>
      </div>
    </aside>
  )
}
