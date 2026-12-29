/**
 * 待办清单主界面 —— React 版（原 src/js/main.js 命令式逻辑等价迁移）
 * 数据归一化 / 排序 / 拖拽排序管线与原版逐行等价。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { readPickedFile } from '@enest/plugin-kit/file-inputs'
import { Button, MoreMenu, Dialog, DialogContent, DialogOverlay, DialogTitle, Input } from '../ui/index.jsx'
import { SettingsDialog, SettingsGear } from './SettingsDialog.jsx'
import { KEY, normalize, readTodos, uid } from '../js/tasks.js'

const LABELS = { all: '全部', today: '今天', important: '重要', done: '已完成', archived: '归档' }
const EMPTY_VIEWS = { all: '暂无待办', today: '今天没有到期任务', important: '暂无重要任务', done: '暂无已完成任务', archived: '暂无归档任务' }

/** 共享图标表之外的本地图标：六点拖拽手柄与优先级旗标。
 *  与 pkIcon 同为 24 视图框、圆头圆角，描边 1.7。 */
const GRIP_HTML = {
  __html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><g fill="currentColor" stroke="none"><circle cx="9.5" cy="6.5" r="1.35"/><circle cx="9.5" cy="12" r="1.35"/><circle cx="9.5" cy="17.5" r="1.35"/><circle cx="14.5" cy="6.5" r="1.35"/><circle cx="14.5" cy="12" r="1.35"/><circle cx="14.5" cy="17.5" r="1.35"/></g></svg>'
}

/** 高优先级旗标：比字符 ⚑ 在不同字体下稳定。 */
const FLAG_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4"/><path d="M5 5h9l-1.2 3.2L14.5 11.5H5"/></svg>'

// 按本地日历递增，跨月或夏令时变更仍落在目标日期。
const today = (offset = 0) => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const sameDay = (ts) => {
  const d = new Date(ts), n = new Date()
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate()
}

export function App({ onReady }) {
  const kitRef = useRef(null)
  const api = window.enest || window.zapi

  const [tasks, setTasks] = useState([])
  const [lists, setLists] = useState(['收件箱'])
  const [query, setQuery] = useState('')
  const [view, setView] = useState('all')
  const [list, setList] = useState('全部清单')
  const [selectedId, setSelectedId] = useState('')
  const [checked, setChecked] = useState(() => new Set())
  const [batchPending, setBatchPending] = useState(false)
  const batchRef = useRef(null)
  const [undoSnapshot, setUndoSnapshot] = useState(null)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [dayStats, setDayStats] = useState({ doneToday: 0, totalToday: 0 })
  const [listFormOpen, setListFormOpen] = useState(false)
  /** 新增任务弹框：文本 + 目标清单。中间那条常驻输入框已移除。 */
  const [composerOpen, setComposerOpen] = useState(false)
  const [composerText, setComposerText] = useState('')
  const [composerList, setComposerList] = useState('')
  const [settings, setSettings] = useState({ showCompleted: false, defaultView: 'all' })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [mode, setMode] = useState(() => api?.getLaunchMode?.() || 'shell')
  const [detailOpen, setDetailOpen] = useState(false)
  const [draft, setDraft] = useState(null) // 详情编辑草稿 { text, due, priority, list, tags, note }
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 540px)').matches)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [navPinned, setNavPinned] = useState(false)
  const [navPeek, setNavPeek] = useState(false)
  const navRef = useRef(null)
  const navToggleRef = useRef(null)
  const navBindingRef = useRef(null)
  const quick = mode === 'quick'
  const compactNav = quick || narrow
  const navCollapsed = compactNav ? !navPinned : sidebarCollapsed

  useEffect(() => {
    const media = window.matchMedia('(max-width: 540px)')
    const update = () => setNarrow(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    const binding = PluginKit.bindHoverPanel(navToggleRef.current, navRef.current, {
      enabled: () => navCollapsed,
      onOpenChange: setNavPeek,
      delay: 120,
      hideDelay: 300,
      handleClick: false,
    })
    navBindingRef.current = binding
    return () => { binding.destroy(); navBindingRef.current = null }
  }, [navCollapsed, mode])

  const listNameRef = useRef(null)
  const tasksRef = useRef(null)
  const detailRef = useRef(null)
  const subInputRef = useRef(null)
  const historySearchRef = useRef(null)
  const saveTimer = useRef(0)
  const stateRef = useRef({})
  stateRef.current = { tasks, lists, query, view, list, selectedId, checked, ready, settings }

  const visible = useCallback(() => {
    const { tasks: ts, list: l, view: v, query: q, settings: s } = stateRef.current
    const day = today()
    const hasOrder = ts.some((t) => t.order !== null)
    return ts
      .filter(
        (t) =>
          (l === '全部清单' || t.list === l) &&
          (v === 'archived' ? t.archived : !t.archived) &&
          (v === 'done'
            ? t.done
            : v === 'today'
              ? !t.done && t.due && t.due <= day
              : v === 'important'
                ? !t.done && (t.pinned || t.priority === 'high')
                : v === 'all'
                  ? s.showCompleted || !t.done
                  : true) &&
          `${t.text} ${t.note} ${t.tags.join(' ')}`.toLowerCase().includes(q.toLowerCase()),
      )
      .sort((a, b) => {
        if (Number(a.done) !== Number(b.done)) return Number(a.done) - Number(b.done)
        if (hasOrder) {
          const ao = a.order ?? Number.MAX_SAFE_INTEGER
          const bo = b.order ?? Number.MAX_SAFE_INTEGER
          if (ao !== bo) return ao - bo
        }
        return (
          Number(b.pinned) - Number(a.pinned) ||
          Number(b.priority === 'high') - Number(a.priority === 'high') ||
          (a.due || '9999').localeCompare(b.due || '9999') ||
          b.createdAt - a.createdAt
        )
      })
  }, [])

  const countFor = useCallback((key) => {
    const { tasks: ts, settings: s } = stateRef.current
    const day = today()
    if (key === 'all') return ts.filter((t) => !t.done && !t.archived && (s.showCompleted || !t.done)).length
    if (key === 'today') return ts.filter((t) => !t.done && !t.archived && t.due && t.due <= day).length
    if (key === 'important') return ts.filter((t) => !t.done && !t.archived && (t.pinned || t.priority === 'high')).length
    if (key === 'done') return ts.filter((t) => t.done && !t.archived).length
    if (key === 'archived') return ts.filter((t) => t.archived).length
    return 0
  }, [])

  // 日常编辑按键排队写入。批量操作和关窗会核对最新快照，写入错误须传回调用方。
  const writeSnapshot = useCallback(({ tasks, lists }) => (
    kitRef.current.save(KEY, { version: 2, tasks, lists })
  ), [])

  const persist = useCallback(async () => {
    if (!stateRef.current.ready) return
    if (batchRef.current) await batchRef.current
    return writeSnapshot(stateRef.current).catch(error => kitRef.current.toast(error.message, 'error'))
  }, [writeSnapshot])

  const saveNow = useCallback((patchTasks, patchLists) => {
    clearTimeout(saveTimer.current)
    const current = stateRef.current
    stateRef.current = { ...current, tasks: patchTasks ?? current.tasks, lists: patchLists ?? current.lists }
    return persist()
  }, [persist])

  const patchTask = useCallback((id, patch) => {
    const now = Date.now()
    const current = stateRef.current
    const tasks = current.tasks.map(task => task.id === id ? { ...task, ...patch, updatedAt: now } : task)
    stateRef.current = { ...current, tasks }
    setTasks(tasks)
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(persist, 250)
  }, [persist])

  /** 快照供撤销（等价原 checkpoint） */
  const checkpoint = useCallback(() => {
    setUndoSnapshot({ tasks: stateRef.current.tasks, lists: stateRef.current.lists })
  }, [])

  // 提交期间允许继续编辑。每次从未应用批量动作的最新列表合并，避免重复导入。
  const applyBatch = async (transform, selection) => {
    const kit = kitRef.current
    if (batchRef.current) {
      kit.toast('上一批任务正在保存，请稍后重试。')
      return false
    }
    setBatchPending(true)
    clearTimeout(saveTimer.current)
    const commit = async () => {
      try {
        await writeSnapshot(stateRef.current)
        await kit.flush()
        let before, result
        do {
          before = stateRef.current
          result = transform(before)
          await api.storage.commit([{ op: 'set', key: KEY, value: { version: 2, ...result } }])
        } while (before.tasks !== stateRef.current.tasks || before.lists !== stateRef.current.lists)

        stateRef.current = { ...stateRef.current, ...result }
        setUndoSnapshot({ tasks: before.tasks, lists: before.lists })
        setTasks(result.tasks)
        setLists(result.lists)
        if (selection) setChecked(current => current === selection ? new Set() : current)
        return true
      } catch (error) {
        // 恢复独立编辑，覆盖上一笔可能已提交的临时结果。批量选择和撤销历史留给重试。
        try {
          await writeSnapshot(stateRef.current)
          await kit.flush()
          kit.toast('批量保存失败，请重试。' + error.message, 'error')
        } catch (restoreError) {
          kit.toast('任务尚未保存，请保留窗口并重试。' + restoreError.message, 'error')
        }
        return false
      } finally {
        batchRef.current = null
        setBatchPending(false)
      }
    }
    batchRef.current = commit()
    return batchRef.current
  }

  const updateSelected = action => {
    const now = Date.now()
    const selected = action === 'archiveDone' ? new Set(tasks.filter(task => task.done && !task.archived).map(task => task.id)) : checked
    void applyBatch(current => ({
      lists: current.lists,
      tasks: current.tasks.map(task => {
        if (!selected.has(task.id)) return task
        return action === 'done' ? { ...task, done: true, updatedAt: now } : { ...task, archived: true, updatedAt: now }
      }),
    }), action === 'archiveDone' ? null : checked)
  }

  /** 添加任务；listOverride 来自新增弹框的清单选择，缺省沿用当前视图的清单。 */
  const addTask = useCallback(
    (text, listOverride) => {
      if (!stateRef.current.ready) return
      const trimmed = text.trim()
      if (!trimmed) return
      const target = listOverride || (stateRef.current.list === '全部清单' ? '收件箱' : stateRef.current.list)
      const t = normalize({ id: uid(), text: trimmed, list: target })
      checkpoint()
      setTasks((prev) => [t, ...prev])
      setSelectedId(t.id)
      setView('all')
      if (!stateRef.current.lists.includes(target)) setLists((prev) => [...prev, target])
      saveNow([t, ...stateRef.current.tasks], stateRef.current.lists.includes(target) ? undefined : [...stateRef.current.lists, target])
    },
    [checkpoint, saveNow],
  )

  /** 勾选完成（等价原 toggle） */
  const toggle = useCallback(
    (id) => {
      const t = stateRef.current.tasks.find((t) => t.id === id)
      if (!t) return
      checkpoint()
      const next = stateRef.current.tasks.map((row) => (row.id === id ? { ...row, done: !row.done, updatedAt: Date.now() } : row))
      setTasks(next)
      saveNow(next)
    },
    [checkpoint, saveNow],
  )

  /** 删除（等价原 remove：含撤销 toast） */
  const removeTask = useCallback(
    (id) => {
      const kit = kitRef.current
      checkpoint()
      const next = stateRef.current.tasks.filter((t) => t.id !== id)
      setTasks(next)
      setChecked((prev) => {
        const n = new Set(prev)
        n.delete(id)
        return n
      })
      saveNow(next)
      kit?.toast('任务已删除，可撤销')
    },
    [checkpoint, saveNow],
  )

  // —— 拖拽排序：Pointer Events + setPointerCapture，1:1 跟随，松手即提交（等价原管线） ——
  const dragRef = useRef(null)
  const rowsIn = (el) => [...el.querySelectorAll('.task:not(.dragging)')]
  const commitOrder = useCallback(
    (orderedIds) => {
      checkpoint()
      const now = Date.now()
      const next = stateRef.current.tasks.map((t) => {
        const i = orderedIds.indexOf(t.id)
        return i >= 0 ? { ...t, order: i, updatedAt: now } : t
      })
      setTasks(next)
      saveNow(next)
    },
    [checkpoint, saveNow],
  )
  const endDrag = useCallback(() => {
    const drag = dragRef.current
    if (!drag) return
    const { row, id, insertAt } = drag
    row.classList.remove('dragging')
    rowsIn(tasksRef.current).forEach((r) => {
      r.classList.remove('shift')
      r.style.transform = ''
    })
    row.style.transform = ''
    dragRef.current = null
    if (insertAt < 0) return
    const ids = visible().map((t) => t.id).filter((x) => x !== id)
    ids.splice(Math.min(insertAt, ids.length), 0, id)
    commitOrder(ids)
  }, [commitOrder, visible])
  const onListPointerDown = useCallback(
    (e) => {
      const handle = e.target.closest('[data-act="drag"]')
      const kit = kitRef.current
      if (!handle || kit?.mode !== 'shell') return
      const row = handle.closest('[data-id]')
      if (!row) return
      e.preventDefault()
      row.setPointerCapture(e.pointerId)
      const rect = row.getBoundingClientRect()
      dragRef.current = { row, id: row.dataset.id, startY: e.clientY, height: rect.height, insertAt: -1 }
      row.classList.add('dragging')
      rowsIn(tasksRef.current).forEach((r) => r.classList.add('shift'))
    },
    [],
  )
  const onListPointerMove = useCallback((e) => {
    const drag = dragRef.current
    if (!drag) return
    const dy = e.clientY - drag.startY
    drag.row.style.transform = `translateY(${dy}px)`
    const rowRect = drag.row.getBoundingClientRect()
    const center = rowRect.top + rowRect.height / 2
    const others = rowsIn(tasksRef.current)
    let insertAt = 0
    others.forEach((other) => {
      const r = other.getBoundingClientRect()
      const mid = r.top + r.height / 2
      const before = drag.row.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING
      let shift = 0
      if (before && center > mid) shift = -drag.height
      if (!before && center < mid) shift = drag.height
      other.style.transform = shift ? `translateY(${shift}px)` : ''
      // 让位后的中点在拖行中心之上 → 插入点后移一位
      if (mid + shift < center) insertAt++
    })
    drag.insertAt = insertAt
  }, [])

  const onRowClick = useCallback(
    (e, id) => {
      const act = e.target.closest('[data-act]')?.dataset.act
      if (act === 'drag') return
      if (act === 'done') return toggle(id)
      if (act === 'delete') return removeTask(id)
      if (act === 'select') return
      const t = stateRef.current.tasks.find((t) => t.id === id)
      if (!t) return
      setSelectedId(id)
      setDraft({
        id,
        text: t.text,
        due: t.due,
        priority: t.priority,
        list: t.list,
        tags: t.tags.join(', '),
        note: t.note,
      })
      setDetailOpen(true)
    },
    [removeTask, toggle],
  )

  const onListKeyDown = useCallback(
    (e) => {
      if (e.defaultPrevented || e.isComposing) return
      const row = e.target.closest('[data-id]')
      if (!row || e.target !== row) return
      const kit = kitRef.current
      if (row && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault()
        toggle(row.dataset.id)
      }
      // 键盘排序：Ctrl/Cmd + 上下箭头 移动任务
      if (
        row &&
        (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
        (e.metaKey || e.ctrlKey) &&
        kit?.mode === 'shell' &&
        stateRef.current.view !== 'archived' &&
        stateRef.current.view !== 'done'
      ) {
        e.preventDefault()
        const rows = visible().map((t) => t.id)
        const i = rows.indexOf(row.dataset.id)
        const j = i + (e.key === 'ArrowUp' ? -1 : 1)
        if (i < 0 || j < 0 || j >= rows.length) return
        ;[rows[i], rows[j]] = [rows[j], rows[i]]
        commitOrder(rows)
        requestAnimationFrame(() => tasksRef.current?.querySelector(`[data-id="${CSS.escape(row.dataset.id)}"]`)?.focus())
      }
    },
    [commitOrder, toggle, visible],
  )

  // —— 详情子任务操作 ——
  const selectedTask = tasks.find((t) => t.id === selectedId)
  const toggleSub = useCallback(
    (index, value) => {
      const t = stateRef.current.tasks.find((t) => t.id === stateRef.current.selectedId)
      if (!t) return
      const subtasks = t.subtasks.map((s, i) => (i === index ? { ...s, done: value } : s))
      const next = stateRef.current.tasks.map((row) => (row.id === t.id ? { ...row, subtasks } : row))
      setTasks(next)
      saveNow(next)
    },
    [saveNow],
  )
  const removeSub = useCallback(
    (index) => {
      const t = stateRef.current.tasks.find((t) => t.id === stateRef.current.selectedId)
      if (!t) return
      const subtasks = t.subtasks.filter((_, i) => i !== index)
      const next = stateRef.current.tasks.map((row) => (row.id === t.id ? { ...row, subtasks } : row))
      setTasks(next)
      saveNow(next)
    },
    [saveNow],
  )
  const addSub = useCallback(
    (text) => {
      const t = stateRef.current.tasks.find((t) => t.id === stateRef.current.selectedId)
      if (!t) return
      const trimmed = text.trim()
      if (!trimmed) return
      const subtasks = [...t.subtasks, { text: trimmed, done: false }]
      const next = stateRef.current.tasks.map((row) => (row.id === t.id ? { ...row, subtasks } : row))
      setTasks(next)
      saveNow(next)
    },
    [saveNow],
  )

  const closeDetail = useCallback(() => {
    setDetailOpen(false)
    setDraft(null)
  }, [])

  useEffect(() => {
    if (draft && (!selectedTask || draft.id !== selectedId)) closeDetail()
  }, [draft, selectedId, selectedTask, closeDetail])

  // —— 派生视图数据 ——
  const day = today()
  const open = tasks.filter((t) => !t.done && !t.archived)
  const doneToday = tasks.filter((t) => t.done && !t.archived && t.updatedAt && sameDay(t.updatedAt)).length
  const pendingToday = tasks.filter((t) => !t.done && !t.archived && t.due && t.due <= day).length
  const totalToday = doneToday + pendingToday
  const pct = totalToday ? Math.round((doneToday / totalToday) * 100) : 0
  useEffect(() => {
    setDayStats({ doneToday, totalToday })
  }, [doneToday, totalToday])

  const rows = useMemo(() => (ready ? visible() : []), [ready, tasks, query, view, list, settings, visible])
  useEffect(() => {
    if (!ready) return
    if (!rows.some((t) => t.id === selectedId)) setSelectedId(rows[0]?.id || '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, rows.length, view, list, query])

  const dueState = (t) => {
    if (!t.due || t.done) return ''
    if (t.due < day) return 'overdue'
    if (t.due === day) return 'due-today'
    return ''
  }
  const dueLabel = (t) => {
    if (!t.due) return ''
    const state = dueState(t)
    if (state === 'overdue') return `已过期 ${t.due.slice(5)}`
    if (state === 'due-today') return '今天到期'
    return t.due
  }
  // —— latest-ref 桥接（kit 回调用） ——
  const actionsRef = useRef({})
  actionsRef.current = {
    toggle,
    removeTask,
    visible,
    selectedId,
    setSelected: (id) => {
      setSelectedId(id)
      const t = stateRef.current.tasks.find((t) => t.id === id)
      if (t) {
        setDraft({ id, text: t.text, due: t.due, priority: t.priority, list: t.list, tags: t.tags.join(', '), note: t.note })
        setDetailOpen(true)
      }
    },
  }

  useEffect(() => {
    const kit = PluginKit.create({
      title: '待办清单',
      quickPlaceholder: '搜索待办',
      height: 480,
      prefs: true,
      defaults: { defaultView: 'all', showCompleted: false },
      onQuery: (value) => {
        setQuery(value)
      },
      onAction: (action) => {
        if (!stateRef.current.ready) return
        const rowsNow = actionsRef.current.visible()
        let i = rowsNow.findIndex((t) => t.id === actionsRef.current.selectedId)
        if (action === 'next' || action === 'previous') {
          i = Math.max(0, Math.min(rowsNow.length - 1, i + (action === 'next' ? 1 : -1)))
          actionsRef.current.setSelected(rowsNow[i]?.id || '')
        }
        if (action === 'submit' && actionsRef.current.selectedId) actionsRef.current.toggle(actionsRef.current.selectedId)
      },
    })
    kitRef.current = kit
    setMode(kit.mode)
    kit.onSettings(() => {
      setSettings({ ...kit.settings })
    })
    kit.onMode(() => {
      setMode(kit.mode)
      setNavPinned(false)
    })
    let alive = true
    const initialized = (async () => {
      try {
        await kit.ready
        if (!alive) return
        setSettings({ ...kit.settings })
        const initialView = Object.hasOwn(LABELS, kit.settings.defaultView) ? kit.settings.defaultView : 'all'
        setView(initialView)
        const savedView = await kit.load('todos.view.v1', {})
        if (!alive) return
        setSidebarCollapsed(savedView?.sidebarCollapsed === true)
        const { tasks, lists, legacy } = await readTodos(kit.load)
        if (!alive) return
        if (legacy) {
          await kit.save('todos_v1_backup', legacy)
          await kit.save(KEY, { version: 2, tasks, lists })
        }
        if (!alive) return
        setTasks(tasks)
        setLists(lists)
        setReady(true)
      } catch (e) {
        if (!alive) return
        setFailed(true)
        kit.toast(e.message, 'error')
      }
    })()
    const offClose = api?.onBeforeClose?.(async () => {
      await initialized
      if (batchRef.current) await batchRef.current
      clearTimeout(saveTimer.current)
      if (stateRef.current.ready) await writeSnapshot(stateRef.current)
      return kit.flush()
    })
    return () => {
      alive = false
      offClose?.()
      kit.destroy?.()
      clearTimeout(saveTimer.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submitSub = (e) => {
    e.preventDefault()
    const text = subInputRef.current?.value.trim()
    if (text) {
      addSub(text)
      if (subInputRef.current) subInputRef.current.value = ''
    }
  }

  const archiveTask = () => {
    if (!selectedTask) return
    checkpoint()
    patchTask(selectedTask.id, { archived: !selectedTask.archived })
  }

  const archiveRow = (id) => {
    checkpoint()
    const next = stateRef.current.tasks.map((row) => (row.id === id ? { ...row, archived: !row.archived } : row))
    setTasks(next)
    saveNow(next)
  }

  const copyRow = (id) => {
    const t = stateRef.current.tasks.find((row) => row.id === id)
    if (!t) return
    kitRef.current?.copy(t.text).catch((e) => kitRef.current?.toast(e.message, 'error'))
  }

  const toggleTaskPin = (id) => {
    const tasks = stateRef.current.tasks
    if (!tasks.some((row) => row.id === id)) return
    const next = tasks.map((row) => row.id === id ? { ...row, pinned: !row.pinned } : row)
    setTasks(next)
    saveNow(next)
  }

  const rowMenu = (task, event) => {
    event.preventDefault()
    PluginKit.openMenu(
      event,
      [
        ['copy', '复制任务文本'],
        ['pin', task.pinned ? '取消置顶' : '置顶'],
        ['archive', task.archived ? '恢复到清单' : '归档'],
        { sep: true },
        ['delete', '删除任务', { danger: true }],
      ],
      (key) => {
        if (key === 'copy') copyRow(task.id)
        if (key === 'pin') toggleTaskPin(task.id)
        if (key === 'archive') archiveRow(task.id)
        if (key === 'delete') removeTask(task.id)
      },
      { align: 'end' },
    )
  }

  const openComposer = () => {
    setComposerList(list === '全部清单' ? '收件箱' : list)
    setComposerText('')
    setComposerOpen(true)
  }

  const toggleNavigation = () => {
    navBindingRef.current?.hide()
    if (compactNav) setNavPinned(navCollapsed)
    else {
      const next = !sidebarCollapsed
      setSidebarCollapsed(next)
      void kitRef.current?.save('todos.view.v1', { sidebarCollapsed: next }).catch((e) => kitRef.current?.toast(e.message, 'error'))
    }
  }

  const selectList = name => {
    setList(name)
    if (compactNav) setNavPinned(false)
    navBindingRef.current?.hide()
  }

  const submitListForm = (e) => {
    e.preventDefault()
    const name = listNameRef.current?.value.trim()
    if (!name || name === '全部清单' || lists.includes(name)) {
      kitRef.current?.toast(!name ? '请填写清单名称' : '清单名称已使用，请换一个名称', 'error')
      listNameRef.current?.focus()
      return
    }
    const next = [...lists, name]
    setLists(next)
    selectList(name)
    setListFormOpen(false)
    if (listNameRef.current) listNameRef.current.value = ''
    saveNow(undefined, next)
  }

  // —— MCP 工具面：复用现有 mutation + persist 路径（checkpoint / saveNow / patchTask），
  // 不绕过撤销快照机制；结构变更走立即保存，字段编辑走详情面板同款防抖保存。 ——
  const setListState = setList
  const mcpApiRef = useRef(null)
  if (!mcpApiRef.current) {
    mcpApiRef.current = {
      listTasks({ list, done, tags, keyword, includeArchived, limit }) {
        const { tasks } = stateRef.current
        const kw = String(keyword || '').toLowerCase()
        const tagSet = tags?.length ? new Set(tags.map((tag) => String(tag).toLowerCase())) : null
        const filtered = tasks
          .filter(
            (t) =>
              (!list || t.list === list) &&
              (done === undefined || t.done === done) &&
              (includeArchived || !t.archived) &&
              (!tagSet || t.tags.some((tag) => tagSet.has(String(tag).toLowerCase()))) &&
              (!kw || `${t.text} ${t.note} ${t.tags.join(' ')}`.toLowerCase().includes(kw)),
          )
          .sort((a, b) => {
            if (Number(a.done) !== Number(b.done)) return Number(a.done) - Number(b.done)
            const ao = a.order ?? Number.MAX_SAFE_INTEGER
            const bo = b.order ?? Number.MAX_SAFE_INTEGER
            if (ao !== bo) return ao - bo
            return (
              Number(b.pinned) - Number(a.pinned) ||
              Number(b.priority === 'high') - Number(a.priority === 'high') ||
              (a.due || '9999').localeCompare(b.due || '9999') ||
              b.createdAt - a.createdAt
            )
          })
        const cap = Math.max(1, Math.min(Number(limit) || 200, 1000))
        return { tasks: filtered.slice(0, cap), total: filtered.length, truncated: filtered.length > cap }
      },
      addTask(patch) {
        if (!stateRef.current.ready) throw new Error('数据尚未就绪')
        const text = String(patch.text || '').trim()
        if (!text) throw new Error('text 不能为空')
        const t = normalize({
          id: uid(),
          text: text.slice(0, 500),
          due: patch.due || '',
          priority: patch.priority || 'normal',
          list: patch.list || '收件箱',
          tags: Array.isArray(patch.tags) ? patch.tags : [],
          note: String(patch.note || ''),
        })
        checkpoint()
        setTasks((prev) => [t, ...prev])
        saveNow([t, ...stateRef.current.tasks])
        return t
      },
      updateTask(id, patch) {
        const t = stateRef.current.tasks.find((row) => row.id === id)
        if (!t) throw new Error(`未找到 id 为 ${id} 的任务`)
        const { pinned, archived, ...fields } = patch
        const structural = {}
        if (pinned !== undefined) structural.pinned = Boolean(pinned)
        if (archived !== undefined) structural.archived = Boolean(archived)
        if (Object.keys(structural).length) {
          // 置顶/归档与 UI 右键菜单同路径：快照 + 立即保存
          checkpoint()
          const now = Date.now()
          const next = stateRef.current.tasks.map((row) => (row.id === id ? { ...row, ...structural, updatedAt: now } : row))
          setTasks(next)
          saveNow(next)
        }
        if (Object.keys(fields).length) patchTask(id, fields)
        return { ...t, ...structural, ...(Object.keys(fields).length ? fields : {}), updatedAt: Date.now() }
      },
      toggleTask(id, done) {
        const t = stateRef.current.tasks.find((row) => row.id === id)
        if (!t) throw new Error(`未找到 id 为 ${id} 的任务`)
        const target = done === undefined ? !t.done : Boolean(done)
        if (t.done === target) return { ...t, changed: false }
        checkpoint()
        const now = Date.now()
        const next = stateRef.current.tasks.map((row) => (row.id === id ? { ...row, done: target, updatedAt: now } : row))
        setTasks(next)
        saveNow(next)
        return { ...t, done: target, updatedAt: now, changed: true }
      },
      deleteTask(id) {
        const t = stateRef.current.tasks.find((row) => row.id === id)
        if (!t) throw new Error(`未找到 id 为 ${id} 的任务`)
        removeTask(id)
        return t
      },
      listLists() {
        const { tasks, lists } = stateRef.current
        return {
          lists: lists.map((name) => ({
            name,
            open: tasks.filter((t) => t.list === name && !t.done && !t.archived).length,
            done: tasks.filter((t) => t.list === name && t.done && !t.archived).length,
            archived: tasks.filter((t) => t.list === name && t.archived).length,
          })),
        }
      },
      addList(name) {
        if (name === '全部清单') throw new Error('请换一个清单名称')
        const { lists } = stateRef.current
        if (lists.includes(name)) return { name, existed: true }
        const next = [...lists, name]
        setLists(next)
        saveNow(undefined, next)
        return { name, existed: false }
      },
      renameList(from, to) {
        if (to === '全部清单') throw new Error('请换一个清单名称')
        const { tasks, lists } = stateRef.current
        if (!lists.includes(from)) throw new Error(`未找到清单「${from}」`)
        if (lists.includes(to)) throw new Error(`清单「${to}」已存在`)
        checkpoint()
        const moved = tasks.filter((t) => t.list === from).length
        const nextTasks = tasks.map((t) => (t.list === from ? { ...t, list: to } : t))
        const nextLists = lists.map((name) => (name === from ? to : name))
        setTasks(nextTasks)
        setLists(nextLists)
        if (stateRef.current.list === from) setListState('全部清单')
        saveNow(nextTasks, nextLists)
        return { from, to, moved }
      },
      deleteList(name) {
        const { tasks, lists } = stateRef.current
        if (name === '收件箱') throw new Error('收件箱是默认清单，不能删除')
        if (!lists.includes(name)) throw new Error(`未找到清单「${name}」`)
        checkpoint()
        const moved = tasks.filter((t) => t.list === name).length
        const nextTasks = tasks.map((t) => (t.list === name ? { ...t, list: '收件箱' } : t))
        const nextLists = lists.filter((l) => l !== name)
        setTasks(nextTasks)
        setLists(nextLists)
        if (stateRef.current.list === name) setListState('全部清单')
        saveNow(nextTasks, nextLists)
        return { deleted: name, moved }
      },
    }
  }
  // 首次提交后才能接收带文本的进入事件；卡片和工具始终读取同一份当前状态。
  useEffect(() => {
    if (failed) onReady(null)
    if (ready) onReady({ getTasks: () => stateRef.current.tasks, addTask, mcp: mcpApiRef.current })
  }, [ready, failed, onReady, addTask])

  const importTasks = async () => {
    const kit = kitRef.current
    try {
      const [f] = await api.localFiles.pick({ kind: 'file', access: 'read' })
      if (!f) return
      const data = JSON.parse(await readPickedFile(api.localFiles, f, { maxBytes: 5e6, tooLarge: '导入文件不能超过 5 MB' }))
      const incoming = Array.isArray(data) ? data : data?.tasks
      const listNames = Array.isArray(data) ? [] : data?.lists ?? []
      if (!Array.isArray(incoming) || incoming.some(t => !t || typeof t.text !== 'string')) throw Error('任务文件格式不正确')
      if (!Array.isArray(listNames) || listNames.some(name => typeof name !== 'string' || !name.trim())) throw Error('清单名称格式不正确')
      const imported = incoming.map(t => normalize({ ...t, id: uid() }))
      const saved = await applyBatch(current => ({
        tasks: [...current.tasks, ...imported],
        lists: [...new Set([...current.lists, ...listNames, ...imported.map(t => t.list)])],
      }))
      if (!saved) return
      kit.toast(`已导入 ${incoming.length} 条任务`)
    } catch (e) {
      kit?.toast(e.message, 'error')
    }
  }

  const exportTasks = () =>
    kitRef.current
      .saveText('待办清单.json', JSON.stringify({ version: 2, tasks, lists }, null, 2))
      .catch((e) => kitRef.current.toast(e.message, 'error'))

  const detailValue = (field) => (draft ? draft[field] : '')
  const onDetailField = (field, value) => {
    if (!selectedTask) return
    setDraft((prev) => ({ ...prev, [field]: value }))
    const patch =
      field === 'tags'
        ? { tags: value.split(/[,，]/).map((s) => s.trim()).filter(Boolean) }
        : { [field]: value }
    patchTask(selectedTask.id, patch)
  }

  // 详情（无选中时占位）
  const subDone = selectedTask ? selectedTask.subtasks.filter((s) => s.done).length : 0
  const subAll = selectedTask ? selectedTask.subtasks.length : 0
  const subPct = subAll ? Math.round((subDone / subAll) * 100) : 0
  const doneCount = tasks.filter(task => task.done && !task.archived).length
  const selectedCount = tasks.filter(task => checked.has(task.id)).length
  const hiddenCount = selectedCount - rows.filter(task => checked.has(task.id)).length
  const hasQuery = Boolean(query.trim())
  const emptyTitle = hasQuery ? '没有匹配的任务' : EMPTY_VIEWS[view]
  const emptyHint = hasQuery ? '换个关键词或调整筛选。'
    : view === 'all' ? '点击「新增任务」添加第一条任务。' : '切换到「全部」查看其他任务。'

  const navigationToggle = (
    <button ref={navToggleRef} type="button" className="pk-btn pk-btn-ghost nav-toggle"
      aria-controls="todo-navigation" aria-expanded={!navCollapsed || navPeek}
      aria-label={navCollapsed ? '展开清单导航' : '收起清单导航'}
      title={navCollapsed ? '展开清单导航' : '收起清单导航'} onClick={toggleNavigation}
      dangerouslySetInnerHTML={{ __html: pkIcon('sidebar') }} />
  )

  return (
    <>
      <header className="shell-only todo-head">
        {!quick && navigationToggle}
        <div className="todo-date">
          {list !== '全部清单' && <strong>{list}</strong>}
          <time dateTime={day}>{new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })}</time>
        </div>
        <input
          className="search"
          id="search"
          type="search"
          placeholder="搜索任务、标签、备注"
          aria-label="搜索任务"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            kitRef.current?.setQuery(e.target.value)
          }}
        />
        {!quick && <button type="button" className="pk-btn pk-btn-primary task-add" disabled={!ready} onClick={openComposer}>新增任务</button>}
        {!quick && <MoreMenu
          label="更多"
          ariaLabel="待办操作"
          buttonClassName="header-more"
          items={[
            { key: 'export', label: '导出任务…', disabled: !ready, onSelect: exportTasks },
            ...(compactNav ? [{ key: 'import', label: '导入任务…', disabled: !ready || batchPending, onSelect: importTasks }] : []),
          ]}
        />}
        {!quick && <SettingsGear onClick={() => setSettingsOpen(true)} />}
      </header>
      <div className={`workspace${navCollapsed ? ' sidebar-collapsed' : ''}`} data-detail={detailOpen} data-nav-compact={compactNav ? 'true' : 'false'}>
        <nav className="list-navigation" id="todo-navigation" ref={navRef} aria-label="清单导航">
          <div className="eyebrow">清单</div>
          <div id="lists">
            {ready
              ? ['全部清单', ...lists].map((name) => {
                  const count =
                    name === '全部清单'
                      ? open.length
                      : tasks.filter((t) => t.list === name && !t.done && !t.archived).length
                  return (
                    <button key={name} data-list={name} title={name} aria-pressed={name === list}
                      className={`pk-btn pk-btn-ghost nav-item${name === list ? ' active' : ''}`} onClick={() => selectList(name)}>
                      <span className="nav-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(name === '全部清单' ? 'grid' : 'list') }} />
                      <span className="nav-name">{name}</span>
                      <span className="nav-count" aria-label={count + ' 项未完成'}>{count}</span>
                    </button>
                  )
                })
              : failed && <p className="pk-empty-state is-compact"><span>清单暂不可用</span></p>}
          </div>
          <button id="new-list" className="pk-btn pk-btn-ghost" disabled={!ready} onClick={() => {
            setListFormOpen(true)
            requestAnimationFrame(() => listNameRef.current?.focus())
          }}>
            新建清单
          </button>
          <form id="list-form" hidden={!listFormOpen} onSubmit={submitListForm}>
            <input id="list-name" ref={listNameRef} placeholder="清单名称" maxLength={50} aria-label="新清单名称" />
            <div className="list-form-actions">
              <button type="button" id="cancel-list" className="pk-btn pk-btn-ghost pk-btn-sm" onClick={() => {
                if (listNameRef.current) listNameRef.current.value = ''
                setListFormOpen(false)
              }}>取消</button>
              <button type="submit" className="pk-btn pk-btn-primary pk-btn-sm">创建</button>
            </div>
          </form>
          {!compactNav && <>
            <hr />
            <button id="import" className="pk-btn pk-btn-ghost" disabled={!ready || batchPending} onClick={importTasks}>
              <span className="nav-glyph" aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('upload') }} />
              导入任务
            </button>
          </>}
        </nav>
        <section className="list-pane">
          {!quick && ready && <section className="todo-overview" data-empty={!totalToday} aria-label="今日进度">
            <button type="button" className="today-progress" onClick={() => setView('today')} aria-label="查看今天到期和已过期的任务">
              <span className="today-ring" style={{ '--done-angle': pct * 3.6 + 'deg' }} aria-hidden="true" />
              <span><strong>今天完成 {doneToday} 项</strong><small>{pendingToday ? '还有 ' + pendingToday + ' 项待处理' : '今天没有待办到期'}</small></span>
            </button>
          </section>}
          <div className="list-toolbar">
            <div className="list-filters">
              {quick && navigationToggle}
              <div className="filters" id="filters" role="group" aria-label="任务筛选" hidden={!ready}>
                {Object.entries(LABELS).map(([key, label]) => {
                  const count = countFor(key)
                  return (
                    <Button key={key} data-view={key} variant="ghost" size="sm" pressed={view === key}
                      className={view === key ? 'active' : ''} onClick={() => setView(key)}>
                      {label}
                      {count ? <span className="f-count">{count}</span> : ''}
                    </Button>
                  )
                })}
              </div>
              {quick && <div className="list-filters-tail">
                <button type="button" id="composer-open" className="pk-btn pk-btn-primary pk-btn-sm" disabled={!ready} onClick={openComposer}>新增任务</button>
                <MoreMenu label="更多" ariaLabel="待办操作" items={[
                  { key: 'settings', label: '待办清单设置', onSelect: () => setSettingsOpen(true) },
                  { key: 'export', label: '导出任务…', disabled: !ready, onSelect: exportTasks },
                  { key: 'import', label: '导入任务…', disabled: !ready || batchPending, onSelect: importTasks },
                ]} />
              </div>}
            </div>
          </div>
          <div
            id="tasks"
            role={rows.length ? 'list' : undefined}
            ref={tasksRef}
            onPointerDown={onListPointerDown}
            onPointerMove={onListPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onClick={(e) => {
              const row = e.target.closest('[data-id]')
              if (row) onRowClick(e, row.dataset.id)
            }}
            onKeyDown={onListKeyDown}
          >
            {failed ? (
              <div className="pk-empty-state" role="alert">
                <strong className="pk-empty-title">无法读取任务</strong>
                <p className="pk-empty-hint">原数据已保留，请重新打开插件。</p>
              </div>
            ) : !ready ? (
              <div className="pk-loading-state" role="status">正在读取任务…</div>
            ) : rows.length ? (
              rows.map((t) => {
                const ds = dueState(t)
                const subDone2 = t.subtasks.filter((s) => s.done).length
                const subAll2 = t.subtasks.length
                return (
                  <div
                    key={t.id}
                    className={`task ${t.done ? 'done' : ''} ${selectedId === t.id && (quick || detailOpen) ? 'selected' : ''}`}
                    role="listitem"
                    data-id={t.id}
                    data-row-actions
                    tabIndex={0}
                    onContextMenu={(e) => rowMenu(t, e)}
                  >
                    <span className="drag-handle shell-only" data-act="drag" aria-label="拖动排序" title="拖动排序"
                      dangerouslySetInnerHTML={GRIP_HTML} />
                    <input
                      className="shell-only"
                      type="checkbox"
                      data-act="select"
                      aria-label="选择任务"
                      checked={checked.has(t.id)}
                      onChange={event => {
                        const selected = event.target.checked
                        setChecked(previous => {
                          const next = new Set(previous)
                          if (selected) next.add(t.id)
                          else next.delete(t.id)
                          return next
                        })
                      }}
                    />
                    <button className="check" data-act="done" aria-label={t.done ? '标记未完成' : '完成任务'}>
                      <span className="check-mark" aria-hidden />
                    </button>
                    <div className="task-body">
                      <div className="task-title">{t.text}</div>
                      <div className="meta">
                        {compactNav && t.pinned && <span className="flag">已置顶</span>}
                        {t.due ? <span className={ds}>{dueLabel(t)}</span> : ''}
                        <span>{t.list}</span>
                        {t.priority === 'high' ? <span className="flag flag-high">
                          <span className="flag-glyph" aria-hidden dangerouslySetInnerHTML={{ __html: FLAG_SVG }} />
                          高优先级
                        </span> : ''}
                        {subAll2 ? (
                          <span className="subtask-progress">
                            <span className="subtask-mini">
                              <i style={{ width: Math.round((subDone2 / subAll2) * 100) + '%' }}></i>
                            </span>
                            {subDone2}/{subAll2}
                          </span>
                        ) : (
                          ''
                        )}
                        {t.tags.map((tag) => (
                          <span key={tag}>#{tag}</span>
                        ))}
                      </div>
                    </div>
                    <div className="pk-row-actions task-actions" onClick={(e) => e.stopPropagation()}>
                      {!compactNav && <button data-act="pin" className="pk-btn pk-btn-ghost pk-btn-sm pin" aria-label={t.pinned ? '取消置顶' : '置顶'} onClick={() => toggleTaskPin(t.id)}>
                        <span className="pin-glyph" data-pinned={t.pinned ? 'true' : undefined} aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('pin') }} />
                      </button>}
                      <MoreMenu
                        buttonClassName="pk-btn-sm"
                        ariaLabel="更多任务操作"
                        items={[
                          { key: 'copy', label: '复制任务文本', onSelect: () => copyRow(t.id) },
                          ...(compactNav ? [{ key: 'pin', label: t.pinned ? '取消置顶' : '置顶', onSelect: () => toggleTaskPin(t.id) }] : []),
                          { key: 'archive', label: t.archived ? '恢复到清单' : '归档', onSelect: () => archiveRow(t.id) },
                          { sep: true },
                          { key: 'delete', label: '删除任务', danger: true, onSelect: () => removeTask(t.id) },
                        ]}
                      />
                    </div>
                  </div>
                )
              })
            ) : (
              <div className="pk-empty-state">
                <strong className="pk-empty-title">{emptyTitle}</strong>
                <p className="pk-empty-hint">{emptyHint}</p>
              </div>
            )}
          </div>
          <div className="batch shell-only" hidden={!ready || (!selectedCount && !doneCount)}>
            {selectedCount > 0 && <span role="status">{batchPending ? '保存中，' : ''}已选 {selectedCount} 项{hiddenCount > 0 && '，含隐藏 ' + hiddenCount + ' 项'}</span>}
            <button id="batch-done" className="pk-btn pk-btn-sm" disabled={batchPending} hidden={!selectedCount}
              onClick={() => updateSelected('done')}>完成已选</button>
            <button id="batch-archive" className="pk-btn pk-btn-sm" disabled={batchPending} hidden={!selectedCount}
              onClick={() => updateSelected('archive')}>归档已选</button>
            <button id="clear-done" className="pk-btn pk-btn-sm" disabled={batchPending} hidden={!doneCount}
              onClick={() => updateSelected('archiveDone')}>归档所有清单已完成项（{doneCount}）</button>
          </div>
          <footer>
            <button
              id="undo"
              className="pk-btn pk-btn-ghost pk-btn-sm"
              disabled={batchPending} hidden={!undoSnapshot}
              onClick={() => {
                if (undoSnapshot) {
                  setTasks(undoSnapshot.tasks)
                  setLists(undoSnapshot.lists)
                  setUndoSnapshot(null)
                  saveNow(undoSnapshot.tasks, undoSnapshot.lists)
                }
              }}
            >
              撤销
            </button>
            {/* 今日完成度挪到底部居中：顶部那条常驻的统计条占掉了工具栏的视觉重心。 */}
            <div className="progress-wrap" title="今日完成度" role="status">
              <div className="progress-track">
                <div className="progress-fill" style={{ width: pct + '%' }}></div>
              </div>
              <span className="progress-label">
                今日 <b>{doneToday}</b>/{totalToday}
              </span>
            </div>
          </footer>
        </section>
        <aside className={`detail${detailOpen ? ' open' : ''}`} id="detail" ref={detailRef}>
          {!ready && !failed ? null : !selectedTask || !draft ? (
            <div className="pk-empty-state">
              <strong className="pk-empty-title">{failed ? '暂无任务可显示' : '尚未选择任务'}</strong>
              {ready && rows.length > 0 && <p className="pk-empty-hint">从列表选择一项，查看或编辑任务详情。</p>}
              {quick && <Button variant="ghost" onClick={closeDetail}>返回列表</Button>}
            </div>
          ) : (
            <>
              <div className="detail-actions">
                <h2>任务详情</h2>
                <button id="close-detail" className="pk-btn pk-btn-ghost pk-btn-sm detail-close" onClick={closeDetail}>收起</button>
              </div>
              <div className="detail-fields">
                <label className="detail-wide">
                  任务
                  <input data-field="text" value={detailValue('text')} maxLength={500} onChange={(e) => onDetailField('text', e.target.value)} />
                </label>
                <div className="detail-wide due-field">
                  <label>
                    截止日期
                    <input data-field="due" type="date" value={detailValue('due')} onChange={(e) => onDetailField('due', e.target.value)} />
                  </label>
                  <div className="due-choices" role="group" aria-label="快速设置截止日期">
                    {[[day, '今天'], [today(1), '明天'], [today(7), '一周后'], ['', '无期限']].map(([date, label]) => (
                      <button key={label} type="button" className="pk-btn pk-btn-ghost pk-btn-sm" aria-pressed={detailValue('due') === date}
                        onClick={() => onDetailField('due', date)}>{label}</button>
                    ))}
                  </div>
                </div>
                <label>
                  优先级
                  <select data-field="priority" value={detailValue('priority')} onChange={(e) => onDetailField('priority', e.target.value)}>
                    <option value="normal">普通</option>
                    <option value="high">高</option>
                    <option value="low">低</option>
                  </select>
                </label>
                <label>
                  清单
                  <select data-field="list" value={detailValue('list')} onChange={(e) => onDetailField('list', e.target.value)}>
                    {lists.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  标签（逗号分隔）
                  <input data-field="tags" value={detailValue('tags')} onChange={(e) => onDetailField('tags', e.target.value)} />
                </label>
                <label className="detail-wide">
                  备注
                  <textarea data-field="note" rows={4} value={detailValue('note')} onChange={(e) => onDetailField('note', e.target.value)} />
                </label>
              </div>
              <label>子任务</label>
              {subAll ? (
                <div className="sub-progress">
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: subPct + '%' }}></div>
                  </div>
                  <span>{subDone}/{subAll}</span>
                </div>
              ) : (
                ''
              )}
              <div>
                {selectedTask.subtasks.map((s, i) => (
                  <div className="subtask" key={i}>
                    <input type="checkbox" data-sub={i} checked={s.done} aria-label="完成子任务" onChange={(e) => toggleSub(i, e.target.checked)} />
                    <span className={s.done ? 'subtask-done' : undefined}>{s.text}</span>
                    <button data-remove-sub={i} className="pk-btn pk-btn-ghost pk-btn-sm" aria-label="删除子任务" onClick={() => removeSub(i)}
                      dangerouslySetInnerHTML={{ __html: pkIcon('close') }} />
                  </div>
                ))}
              </div>
              <form id="subform" onSubmit={submitSub}>
                <input className="pk-input" id="subinput" ref={subInputRef} placeholder="添加子任务" aria-label="新子任务" maxLength={300} />
                <Button type="submit" aria-label="添加子任务" className="pk-iconbtn" dangerouslySetInnerHTML={{ __html: pkIcon('plus') }} />
              </form>
              <div className="detail-actions detail-actions-bottom">
                <button id="archive-task" className="pk-btn" onClick={archiveTask}>{selectedTask.archived ? '恢复到清单' : '归档任务'}</button>
                <button id="delete-task" className="pk-btn pk-btn-danger" onClick={() => removeTask(selectedTask.id)}>删除</button>
              </div>
            </>
          )}
        </aside>
      </div>
      {/* 新增任务弹框：替代原来常驻在列表上方的输入框。 */}
      <Dialog open={composerOpen} onOpenChange={(open) => { if (!open) setComposerOpen(false) }}>
        <DialogOverlay />
        <DialogContent className="pk-prompt todo-composer" aria-label="新增任务">
          <DialogTitle>新增任务</DialogTitle>
          <form
            className="todo-composer-form"
            onSubmit={(e) => {
              e.preventDefault()
              if (!composerText.trim()) return
              addTask(composerText, composerList || undefined)
              setComposerOpen(false)
              setComposerText('')
            }}
          >
            <Input
              autoFocus
              aria-label="任务内容"
              placeholder="下一件要做的事…"
              maxLength={500}
              value={composerText}
              onChange={(e) => setComposerText(e.target.value)}
            />
            <label className="todo-composer-list">
              <span>清单</span>
              {/* 用原生 select：kit 的 upgradeSelects 会自动把它包成 pk-select-trigger。
                  Radix Select 内部还会渲染一个隐藏的 native select，会被同一套升级逻辑
                  再包一层，弹框里就会出现两个下拉。 */}
              <select
                aria-label="目标清单"
                value={composerList || '收件箱'}
                onChange={(e) => setComposerList(e.target.value)}
              >
                {['收件箱', ...lists].filter((v, i, a) => a.indexOf(v) === i).map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </label>
            <div className="todo-composer-actions">
              <button type="button" className="pk-btn pk-btn-ghost pk-btn-sm" onClick={() => setComposerOpen(false)}>取消</button>
              <button type="submit" className="pk-btn pk-btn-primary pk-btn-sm" disabled={!composerText.trim()}>添加</button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChange={(key, value) => {
          setSettings((prev) => ({ ...prev, [key]: value }))
          kitRef.current?.setPref(key, value)
        }}
      />
    </>
  )
}
